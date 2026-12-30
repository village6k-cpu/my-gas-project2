create or replace function village.service_source(w public.work_items_v2) returns void
language plpgsql security definer set search_path='' as $$
declare
 link village.service_links%rowtype;
 x village.service_tasks%rowtype;
 p village.service_policy%rowtype;
 sh record;
 ids text[]; trade text; biz text; family text; lane0 text; fingerprint0 text; ident text;
 moment timestamptz; due timestamptz; latest timestamptz; nextstep text; is_old boolean; source_state boolean;
begin
 select * into link from village.service_links where source_id=w.id for update;
 source_state:=w.state in ('open','in_progress','snoozed');
 if not source_state then
   if link.active then
     update village.service_links set active=false,source_version=w.version where source_id=w.id;
     update village.service_tasks set version=version+1, changed=now(),
       phase=case when exists(select from village.service_links l where l.task_id=link.task_id and l.active)
                  then phase else 'closed' end
       where id=link.task_id and phase<>'closed';
     insert into village.service_activity(task_id,actor,event,note)
       values(link.task_id,'system','source_closed',w.id::text||' · '||w.state);
   end if;
   return;
 end if;
 select * into p from village.service_policy;
 -- Work items may cite old pickup dates. Normalize the local copy once, before
 -- every branch (including source replay). Keep real missed promises overdue.
 if w.due_at < greatest(w.first_opened_at,w.created_at) then w.due_at:=null; end if;
 moment:=greatest(now(),w.actionable_at,w.first_opened_at,w.created_at);
 latest:=coalesce(w.last_activity_at,w.created_at);
 select * into sh from village.service_shift(moment);
 biz:=coalesce(w.payload->>'business_key','');
 family:=coalesce(w.payload->>'action_family','');
 nextstep:=left(coalesce(nullif(w.payload->>'recommended_action',''),w.payload->>'owner_next_action_summary','원문과 처리 내역을 대조하세요.'),1000);
 select array_agg(distinct m[1]) into ids
   from regexp_matches(regexp_replace(concat_ws(' ',biz,w.title,w.summary,w.payload->>'owner_task_key'),
     'RQ-[0-9]{6}-[0-9]{3,5}','','gi'),'\m([0-9]{6}-[0-9]{3})\M','g') as m;
 if cardinality(ids)=1 then trade:=ids[1]; end if;
 is_old:=w.created_at<p.started_at and latest<p.started_at;
 lane0:=case
   when w.work_type<>'tax_invoice' and (w.work_type='payment_check' or family='payment_reconcile') and
     (w.created_at<=p.settlement_cutover
       or exists(select from village.service_legacy_settlements g where g.trade_id=any(ids))
       or exists(select from village.trades t where t.trade_id=trade and t.return_at<=p.settlement_cutover))
     then 'legacy'
   when w.work_type<>'tax_invoice' and (w.work_type='payment_check' or family='payment_reconcile') then 'decision'
   when is_old and latest<p.started_at-interval '24 hours' then 'archive'
   else 'staff' end;
 due:=coalesce(w.due_at,least(sh.ends,greatest(sh.begins,moment)+
       case when w.priority in ('p0','urgent') then interval '15 min' else interval '30 min' end));
 -- Only collapse identical requests in the same conversation, with compatible
 -- business references. Other actions share a room card but retain independent proof.
 fingerprint0:=md5(jsonb_build_array(w.room_key,w.work_type,trade,
   case when family='capture_reconciliation' then 'capture'
        when biz ~* '^RQ-' or trade is null then biz else '' end, w.title,w.summary,nextstep,
   case when length(trim(w.summary))<12 or w.work_type in ('tax_invoice','payment_check','contract_document')
     then coalesce(nullif(w.payload->>'owner_task_key',''),w.work_key) end)::text);
 if link.source_id is not null and link.active then
   select * into x from village.service_tasks where id=link.task_id for update;
   if (lane0 not in ('decision','legacy') or x.lane=lane0) and link.fingerprint=fingerprint0 and link.source_version=w.version and x.touched>=latest and x.priority=w.priority and (w.due_at is null or x.deadline<=w.due_at) then return; end if;
   if (link.fingerprint=fingerprint0 and not (lane0 in ('legacy','decision') and x.lane<>lane0)) or not exists(select from village.service_links
           where task_id=x.id and active and source_id<>w.id) then
     update village.service_links set source_version=w.version,fingerprint=fingerprint0 where source_id=w.id;
     update village.service_tasks set version=version+1,changed=now(),touched=greatest(touched,latest),
       title=w.title,detail=w.summary,next_step=nextstep,kind=w.work_type,trade_id=trade,
       identity_key=case when link.fingerprint=fingerprint0 then identity_key else 'revised:'||w.id::text end,
       priority=case when x.priority='p0' then 'p0' else w.priority end, deadline=least(deadline,coalesce(w.due_at,deadline)),
       lane=case when lane0 in ('legacy','decision') then lane0 when lane='archive' and latest>=p.started_at then 'staff' else lane end,
       assigned=case when lane0 in ('legacy','decision') then 'owner' when lane='archive' and latest>=p.started_at then sh.staff else assigned end,
       phase=case when phase='waiting' and latest>touched and w.state<>'snoozed' then 'ready' else phase end,
       next_at=case when w.state='snoozed' then w.snoozed_until when latest>touched then null else next_at end
       where id=x.id;
     return;
   end if;
   update village.service_tasks set version=version+1 where id=x.id;
 end if;
 ident:=fingerprint0||':'||lane0||':'||case when family='capture_reconciliation' then 'review'
      else coalesce(trade, (latest at time zone 'Asia/Seoul')::date::text) end;
 insert into village.service_tasks as q(identity_key,room,trade_id,kind,title,detail,next_step,priority,lane,assigned,opened,touched,deadline,historical,phase,next_at)
 values(ident,w.room_key,trade,w.work_type,w.title,w.summary,nextstep,w.priority,lane0,
   case when lane0 in ('legacy','decision') then 'owner' when lane0='staff' then sh.staff end,
   w.first_opened_at,latest,due,is_old,
   case when w.state='snoozed' or w.actionable_at>now() then 'waiting' else 'ready' end,
   case when w.state='snoozed' then w.snoozed_until when w.actionable_at>now() then w.actionable_at end)
 on conflict(identity_key) where phase<>'closed' do update set
   version=q.version+1,changed=now(),opened=least(q.opened,excluded.opened),
   phase=case when excluded.touched>q.touched and q.phase='waiting' then 'ready' else q.phase end,
   next_at=case when excluded.touched>q.touched and q.phase='waiting' then null else q.next_at end,
   touched=greatest(q.touched,excluded.touched),deadline=least(q.deadline,excluded.deadline),
   priority=case when q.priority='p0' or excluded.priority='p0' then 'p0' when q.priority='urgent' then 'urgent' else q.priority end
 returning * into x;
 insert into village.service_links values(w.id,x.id,w.version,fingerprint0,true)
 on conflict(source_id) do update set task_id=excluded.task_id,source_version=w.version,fingerprint=fingerprint0,active=true;
end $$;

create or replace function village.service_intake(p_who uuid,p_key text,p_room text,p_trade text,p_title text,p_detail text,p_due timestamptz,p_origin text)
returns uuid language plpgsql security definer set search_path='' as $$
declare who text; tid uuid; sh record; k text; route text; ref text; bank boolean:=p_origin='channel' and p_title='입금 대조 확인';
begin
 if p_origin='manual' then
  select staff_key into who from village.return_staff join village.dashboard_members on user_id=auth_id where active and auth_id=p_who;
  if who is null then raise insufficient_privilege; end if;
 elsif p_origin not in ('channel','promise') or p_who is not null then raise insufficient_privilege; end if;
 if p_key is null or length(p_key) not between 8 and 160 or length(trim(coalesce(p_title,''))) not between 2 and 170
   or length(trim(coalesce(p_detail,''))) not between 2 and 650 or p_due is null or p_due>now()+interval '180 days'
   or p_room is null or p_room !~ '^(chat:[0-9]{5,26}|manual:[0-9a-f-]{36})$' then raise exception 'invalid request'; end if;
 if p_trade is not null and not exists(select from village.trades where trade_id=p_trade and contract_status<>'취소') then
    raise exception '거래를 확인해 주세요'; end if;
 k:=p_origin||':'||p_key;
 insert into village.service_watch_receipts(source_key) values(k) on conflict do nothing;
 if not found then select task_id into tid from village.service_watch_receipts where source_key=k; return tid; end if;
 -- An observation can be delivered long after its timer, e.g. after a shift gap.
 select * into sh from village.service_shift(now());
 if p_due<now() then
   p_due:=least(sh.ends,greatest(sh.begins,now())+
     case when p_title='긴급 현장 문의 확인' then interval '5 minutes'
          when p_origin='promise' then interval '20 minutes' else interval '15 minutes' end);
 end if;
 ref:=p_room;
 perform pg_advisory_xact_lock(hashtextextended(p_room,41239));
 if bank then
    select id into tid from village.service_tasks where room=p_room and lane='decision' and kind='payment_check'
      and phase<>'closed' and touched>=now()-interval '2 hours' order by touched desc limit 1;
 elsif p_origin='channel' then
    -- Same incoming request already recorded by the reservation or reply worker.
    select id into tid from village.service_tasks where room=p_room and origin='channel' and lane='staff' and kind='reply_needed' and title=p_title and phase in ('ready','working') and touched>=now()-interval '2 hours' order by touched desc limit 1;
    if tid is null then
    select id into tid from village.service_tasks where room=p_room and origin='work'
       and (kind='reply_needed' or (p_title='계산서 문의 확인' and kind='tax_invoice'))
       and touched>=now()-interval '30 minutes' and lane='staff' and phase in ('ready','working')
       order by touched desc limit 1;
    end if;
    if tid is not null then update village.service_tasks set version=version+1,changed=now(),touched=now(),deadline=least(deadline,p_due) where id=tid and phase<>'closed'; if not found then tid:=null;end if;end if;
 end if;
 if tid is null then
   insert into village.service_tasks as q(identity_key,room,trade_id,kind,title,detail,next_step,priority,lane,assigned,opened,touched,deadline,origin)
   values(md5(jsonb_build_array(p_origin,p_room,p_trade,trim(p_title),trim(p_detail))::text),
    ref,p_trade,case when bank then 'payment_check' else 'reply_needed' end,trim(p_title),trim(p_detail),
    case when bank then '최근 카톡과 입금 원장을 대조하고 거래번호와 결과를 남기세요.' else '카톡 원문과 최근 답변을 대조하고 약속한 내용을 처리한 뒤 결과를 기록하세요.' end,
    'normal',case when bank then 'decision' else 'staff' end,case when bank then 'owner' else sh.staff end,now(),now(),p_due,p_origin)
   on conflict(identity_key) where phase<>'closed' do update set
     touched=now(), deadline=least(q.deadline,p_due),version=q.version+1,changed=now(),
     phase='ready',next_at=null returning id into tid;
 end if;
 update village.service_watch_receipts set task_id=tid where source_key=k;
 insert into village.service_activity(task_id,actor,event,note,at_time)
 values(tid,coalesce(who,'system'),p_origin,trim(p_detail),p_due);
 return tid;
end $$;

-- Repairs affect internal review time only, never the source, payment data or customer promises.
-- Keep already assigned responsibility and avoid consuming an extra archive slot.
with fixes as (
 select t.id,t.version,t.deadline as previous,least(s.ends,greatest(s.begins,now(),t.next_at,t.opened)+
   case when t.priority in ('p0','urgent') then interval '15 minutes' else interval '30 minutes' end) as due
 from village.service_tasks t
 cross join lateral village.service_shift(greatest(now(),t.next_at,t.opened)) s
 where t.phase<>'closed' and t.lane in ('staff','archive') and t.deadline<t.opened
), repaired as (
 update village.service_tasks t set deadline=f.due,version=t.version+1,changed=now()
 from fixes f where t.id=f.id and t.version=f.version and t.deadline<t.opened
 returning t.id, f.previous, t.deadline
)
insert into village.service_activity(task_id,actor,event,note,at_time)
select id,'system','deadline_repaired',
 '접수 전 날짜가 기한으로 지정되어 근무표 기준으로 조정했습니다. 이전 기한 '||
 to_char(previous at time zone 'Asia/Seoul','YYYY-MM-DD HH24:MI'), deadline from repaired;
