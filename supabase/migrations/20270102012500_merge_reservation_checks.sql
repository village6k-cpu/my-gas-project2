-- Fold only identical reservation-change intents. Keep the newest instructions,
-- all versioned worker sources and the earliest due date on a single staff card.
create or replace function village.merge_reservation_checks() returns integer
language plpgsql security invoker set search_path='' as $$
declare pair record; moved int; total int:=0;
begin
 for pair in
   with eligible as materialized (
     select distinct t.id,t.room,t.trade_id,t.version,t.touched,t.deadline,t.priority,t.title,t.detail,t.next_step,
       w.payload->>'owner_case_key' c,w.payload->>'owner_task_key' k
     from village.service_tasks t join village.service_links l on l.task_id=t.id and l.active
       join public.work_items_v2 w on w.id=l.source_id
     where t.phase='ready' and t.lane='staff' and t.origin='work' and t.trade_id is not null
       and t.kind in ('reservation_review','schedule_check') and t.room ~ '^chat:[0-9]+$'
       and not t.historical and t.reason='' and t.next_at is null
       and w.room_key=t.room and w.payload->>'business_key'=t.trade_id
       and w.payload->>'action_family'='reservation_change'
       and length(trim(w.payload->>'owner_case_key'))>5 and length(trim(w.payload->>'owner_task_key'))>5
       and w.state='open' and w.version=l.source_version and w.pending_action='{}'::jsonb
       and not exists(select from village.service_activity a where a.task_id=t.id and a.actor<>'system')
       and not exists(select from village.service_links z join public.work_items_v2 v on v.id=z.source_id
          where z.task_id=t.id and z.active and (v.version<>z.source_version or v.state<>'open'
            or v.pending_action<>'{}'::jsonb or v.room_key<>t.room or (v.id<>w.id
            and not coalesce((v.work_type='reply_needed' and v.summary like '%document receipt%'
                    and v.payload->>'owner_case_key'=w.payload->>'owner_case_key'),false)
            and (v.payload->>'action_family',v.payload->>'business_key',v.payload->>'owner_case_key',v.payload->>'owner_task_key')
              is distinct from ('reservation_change'::text,t.trade_id,w.payload->>'owner_case_key',w.payload->>'owner_task_key'))))
   ), ranked as (
     select e.*,first_value(id) over(partition by room,trade_id,c,k order by touched desc,id) as keep
       from eligible e
   ), prices as (
     select e.*,count(*) over(partition by room) n from ranked e
       where e.id=e.keep and (e.title||' '||e.detail||' '||e.next_step) ~ '(금액|대여료|가격|요금).{0,30}(안내|답변|회신|전달|미발송)'
   )
   select r.id,r.version,r.keep,r.deadline,r.priority,false as channel, p.version as keep_version from ranked r join ranked p on p.id=r.keep where r.id<>r.keep
   union all
   select t.id,t.version,p.id,t.deadline,t.priority,true,p.version from village.service_tasks t join prices p on t.room=p.room and p.n=1
    where t.lane='staff' and t.phase='ready' and t.origin='channel' and t.kind='reply_needed'
      and t.title='고객 답변 확인' and t.detail like '% · 대여료 확인 후 답변 · %'
      and t.trade_id is null and t.reason='' and t.next_at is null and not t.historical
      and p.touched between t.opened-interval '15 minutes' and t.opened+interval '6 hours'
      and not exists(select from village.service_activity a where a.task_id=t.id and a.actor<>'system')
      and not exists(select from village.service_tasks o where o.room=t.room and o.lane='staff' and o.phase<>'closed'
        and o.trade_id is distinct from p.trade_id and o.id<>t.id)
 loop
   perform 1 from village.service_tasks where id in (pair.id,pair.keep) order by id for update skip locked;
   get diagnostics moved=row_count;
   if moved<>2 or (select count(*) from village.service_tasks where id in(pair.id,pair.keep)
     and phase='ready' and lane='staff' and reason='' and next_at is null
     and ((id=pair.keep and version>=pair.keep_version and changed<=now()) or (id=pair.id and version=pair.version)))<>2 then continue; end if;
   if pair.channel then
     if exists(select from village.service_links where task_id=pair.id and active) then continue; end if;
     update village.service_watch_receipts set task_id=pair.keep where task_id=pair.id;
   else
     update village.service_links set task_id=pair.keep where task_id=pair.id and active;
   end if;
   get diagnostics moved=row_count;
   if moved<1 then continue;end if;
   update village.service_tasks set phase='closed',proof='동일 요청 통합 · '||pair.keep,version=version+1,changed=now()
     where id=pair.id;
   update village.service_tasks set version=version+1,changed=now(),deadline=least(deadline,pair.deadline),
     next_step=case when pair.channel and position('최신 카톡에서 대여료 답변 여부 확인' in next_step)=0
                then '최신 카톡에서 대여료 답변 여부 확인 · '||next_step else next_step end,
     priority=case when 'p0' in (priority,pair.priority) then 'p0' when 'urgent' in(priority,pair.priority) then 'urgent' else priority end
     where id=pair.keep;
   insert into village.service_activity(task_id,actor,event,note) values
     (pair.id,'system','merged','같은 예약 변경 요청 · '||pair.keep),
     (pair.keep,'system','merged',case when pair.channel then '카톡 대여료 답변도 확인 · ' else '변경 요청 대조 · ' end||pair.id);
   total:=total+1;
 end loop;
 return total;
end $$;
revoke all on function village.merge_reservation_checks() from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION village.service_rotate()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare sh record; n int; r record;
begin
 select * into sh from village.service_shift(now());
 if sh.begins is null or now()<sh.begins then return 0; end if;
 perform pg_advisory_xact_lock(8062201);
 perform village.service_tidy();
 perform village.merge_reservation_checks();
 n:=0;
 for r in update village.service_tasks set assigned=sh.staff,version=version+1,changed=now(),
   phase=case when phase in ('working','waiting') then 'ready' else phase end
   where lane='staff' and phase<>'closed' and coalesce(next_at,now())<=now()
   and (assigned is distinct from sh.staff or phase='waiting')
   returning id loop
   insert into village.service_activity(task_id,actor,event,note) values(r.id,'system','shift',sh.staff);
   n:=n+1;
 end loop;
 return n;
end $function$
;
