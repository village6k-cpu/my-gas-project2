-- Deposit matching is always owner-only. Staff can request a decision on
-- just the blocked step and resume the same invoice after owner confirmation.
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
 moment:=greatest(now(),w.actionable_at);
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


update village.service_tasks t set lane='decision',assigned='owner',version=version+1,changed=now()
 where phase<>'closed' and lane in ('staff','archive') and kind<>'tax_invoice'
 and (kind='payment_check' or exists(select from village.service_links l join public.work_items_v2 w on w.id=l.source_id
 where l.active and l.task_id=t.id and w.payload->>'action_family'='payment_reconcile'));
create or replace function village.service_act(p_actor uuid,p_id uuid,p_version int,p_action text,p_note text,p_next timestamptz)
returns int language plpgsql security definer set search_path='' as $$
declare me village.return_staff; x village.service_tasks; l record; c jsonb; sh record; n int; result int; updated int;
begin
 select s.* into me from village.return_staff s join village.dashboard_members m on m.user_id=s.auth_id
    where s.auth_id=p_actor and s.active;
 if not found then raise insufficient_privilege; end if;
 if p_action is null or p_action not in ('start','wait','handover','decision','resume','done','checked','interim')
  or length(trim(coalesce(p_note,''))) not between 3 and 600 then raise exception '처리 근거를 입력해 주세요'; end if;
 -- Lock source rows first (same order as ingestion). Never complete changed evidence.
 perform 1 from public.work_items_v2 i join village.service_links a on a.source_id=i.id
  where a.task_id=p_id and a.active order by i.id for update of i;
 select * into x from village.service_tasks where id=p_id for update;
 if not found or x.phase='closed' or x.version is distinct from p_version then raise serialization_failure; end if;
 select * into sh from village.service_shift(now());
 if not me.manager and (x.lane<>'staff' or x.assigned is distinct from me.staff_key or sh.staff is distinct from me.staff_key
    or now()<sh.begins or sh.begins is null) then raise insufficient_privilege; end if;
 if x.lane='legacy' and p_action not in ('done','checked','wait','start','interim') then raise insufficient_privilege; end if;
 if x.lane='decision' and p_action not in ('resume','done','checked') then raise insufficient_privilege; end if;
 if p_action in ('wait','interim') and (p_next is null or p_next<now()+interval '1 min' or p_next>now()+interval '31 days')
    then raise exception '다음 확인 시간이 필요합니다'; end if;
 if p_action='wait' and p_next>x.deadline and x.lane='staff' then raise exception '기한을 넘길 때는 고객에게 중간 안내 후 새 약속을 남겨주세요';end if;
 if p_action='resume' and (not me.manager or x.lane<>'decision') then raise insufficient_privilege; end if;
 if p_action='resume' and (x.kind='payment_check' or exists(
    select from village.service_links a join public.work_items_v2 w on w.id=a.source_id
      where a.task_id=x.id and a.active and w.payload->>'action_family'='payment_reconcile' and x.kind<>'tax_invoice'))
   then raise exception '입금 대조는 대표만 처리할 수 있습니다'; end if;
 if p_action='decision' and (length(trim(p_note))<8 or me.manager) then raise exception '판단할 내용과 제안을 남겨주세요'; end if;
 if p_action in ('done','checked') then
   if p_action='checked' and (length(trim(p_note))<10 or p_note !~ '(확인|완료|취소|오류|오탐|중복|반영|불필요|해결|대상 아님|해당 없음)') then raise exception '원장 또는 대화 확인 근거가 필요합니다'; end if;
   if x.kind='tax_invoice' and (p_action='done' or p_note !~ '(기발행|발행 확인|발행 불필요|오탐|중복|취소|발행 대상 아님)') then raise exception '계산서 작업대에서 발행 여부를 확인하세요';end if;
   if x.kind='payment_check' and (p_action='done' or p_note !~ '(오탐|중복|취소|대상 아님)') and not exists(
       select from village.payment_account_balances b where b.trade_id=x.trade_id and b.balance=0
       and b.review_required is false and b.needs_projection is false)
     then raise exception '수납 원장 반영을 먼저 확인하세요'; end if;
   if (select count(*) from village.service_links where task_id=x.id and active)>1 and position('전체 대조' in p_note)=0 then raise exception '묶인 기록을 모두 대조하세요'; end if;
   if length(trim(p_note))<6 or trim(p_note) in ('처리했습니다','확인했습니다','완료했습니다') then raise exception '조치와 근거를 구체적으로 작성하세요'; end if;
   select count(*) into n from village.service_links where task_id=x.id and active;
   updated:=0;
   for l in select * from village.service_links where task_id=x.id and active order by source_id loop
     if not exists(select from public.work_items_v2 w where w.id=l.source_id and w.version=l.source_version
             and w.pending_action='{}'::jsonb and w.state in ('open','in_progress','snoozed')) then raise serialization_failure; end if;
     c:=public.complete_heybilli_work_item_v2(l.source_id,l.source_version,'heybilli:'||p_actor::text);
     if (c->>'applied')::boolean is not true then raise serialization_failure; end if;
     updated:=updated+1;
   end loop;
   if n<>updated or (x.origin='work' and n=0) then raise serialization_failure; end if;
   update village.service_tasks set phase='closed',proof=trim(p_note),reason=trim(p_note),version=version+1,changed=now()
     where id=x.id returning version into result;
 else
   if p_action='handover' then select * into sh from village.service_shift(sh.ends); end if;
   if p_action='interim' and length(trim(p_note))<8 then raise exception '고객 안내 기록이 필요합니다';end if;
   update village.service_tasks set
     phase=case when p_action in ('wait','interim','handover') then 'waiting' when p_action='start' then 'working' else 'ready' end,
     assigned=case when p_action='decision' then 'owner' when p_action in ('resume','handover') then sh.staff else x.assigned end,
     lane=case when p_action='decision' then 'decision' when p_action='resume' then 'staff' else x.lane end,
     reason=trim(p_note),version=version+1,changed=now(),
     next_at=case when p_action in ('wait','interim') then p_next when p_action='handover' then sh.begins end,
     deadline=case when p_action='interim' then p_next else x.deadline end
    where id=x.id returning version into result;
 end if;
 insert into village.service_activity(task_id,actor,event,note,at_time)
 values(x.id,me.staff_key,p_action,trim(p_note),case when p_action='handover' then sh.begins else p_next end);
 return result;
end $$;


-- Group before paging. A conversation is one card; distinct actions retain
-- their own version, evidence, timer and actor. No merging via customer name.
create or replace function village.service_inbox(p_actor uuid,p_view text,p_search text,p_page int)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me village.return_staff; result jsonb; v text; brief jsonb;
begin
 select s.* into me from village.return_staff s join village.dashboard_members m on m.user_id=s.auth_id
  where s.auth_id=p_actor and s.active;
 if not found then raise insufficient_privilege;end if;
 v:=case when p_view='home' then case when me.manager then 'decision' else 'staff' end else p_view end;
 if v not in ('staff','decision','legacy','archive','waiting','closed','brief') or p_page not between 0 and 3000
   or length(p_search)>70 then raise invalid_parameter_value;end if;
 if v in ('legacy','archive','decision') and not me.manager then raise insufficient_privilege;end if;
 brief:=village.service_brief()||jsonb_build_object('who',me.staff_key,'manager',me.manager,'display',me.display_name,
 'view',v,'names',(select jsonb_object_agg(staff_key,display_name) from village.return_staff where active),
 'invoice',(select count(*) from village.service_tasks where lane='staff' and phase<>'closed' and kind='tax_invoice' and coalesce(next_at,now())<=now()),
 'issues',(select count(*) from village.field_quality_followups));
 if v='brief' then return brief; end if;
 with filtered as materialized (
   select t.* from village.service_tasks t where
    (case when v='closed' then phase='closed' and (me.manager or lane='staff')
      when v='waiting' then lane='staff' and phase<>'closed' and next_at>now()
      else lane=v and phase<>'closed' and (v<>'staff' or coalesce(next_at,now())<=now()) end)
    and (p_search='' or strpos(lower(concat_ws(' ',title,detail,trade_id,room,reason)),lower(p_search))>0)
 ), rooms as (
   select room, min(case when priority='p0' and not historical then 0 when deadline<now() then 1
    when priority='urgent' then 2 else 3 end) urgency, min(deadline) as due, max(changed) as last_change
   from filtered group by room
 ), page as (
   select row_number() over(order by case when v='closed' then last_change end desc,
     urgency,due,room) as pos,room from rooms order by 1 limit 18 offset 18*p_page
 ), entries as (
   select p.pos, f.room,jsonb_agg(jsonb_build_object(
     'id',f.id,'v',f.version,'title',f.title,'detail',left(f.detail,800),'tip',left(f.next_step,600),
     'kind',f.kind,'actor',f.assigned,'phase',f.phase,'priority',f.priority,'old',f.historical,
     'due',f.deadline,'at',f.next_at,'note',f.reason,'tid',f.trade_id,'start',f.opened,'last',f.touched,
     'bank',f.kind='payment_check' or (f.kind<>'tax_invoice' and exists(select from village.service_links l join public.work_items_v2 w on w.id=l.source_id where l.task_id=f.id and w.payload->>'action_family'='payment_reconcile')),
     'origin',f.origin,'changed',f.changed,
     'refs',(select jsonb_agg(i.first_opened_at order by i.first_opened_at) from village.service_links l
        join public.work_items_v2 i on i.id=l.source_id where l.task_id=f.id and (l.active or v='closed')),
     'history',(select jsonb_agg(to_jsonb(h) order by h.logged desc) from
       (select a.actor,a.event,a.note,a.at_time,a.logged from village.service_activity a where a.task_id=f.id
        and a.event<>'source_closed' order by seq desc limit 8) h)
    ) order by f.deadline, f.opened, f.id) as steps
    from page p join filtered f on f.room=p.room group by 1,2
 )
 select jsonb_build_object('total',(select count(*) from rooms),'count',(select count(*) from filtered),
   'cards',coalesce((select jsonb_agg(to_jsonb(entries) order by pos) from entries),'[]'::jsonb),
   'repairs',coalesce((select jsonb_agg(to_jsonb(i) order by i.due_date) from village.field_quality_followups i),'[]'::jsonb))
 into result;
 return brief||result;
end $$;

-- The invoice workspace closes its work item only after successful issuance.
-- Once its verified receipt is linked, require a separate delivery confirmation.
create function village.invoice_delivery_check() returns trigger language plpgsql security definer set search_path='' as $$
declare k text:=new.resolution_evidence#>>'{taxInvoice,mgtKey}'; tr text:=new.resolution_evidence#>>'{taxInvoice,tradeId}'; sh record;
begin
 if coalesce(k,'')='' or new.room_key !~ '^chat:[0-9]{5,26}$' or tr !~ '^[0-9]{6}-[0-9]{3}$' then return null;end if;
 select * into sh from village.service_shift(now());
 perform village.service_intake(null,'invoice:'||md5(k),new.room_key,tr,'계산서 발행 후 전달 확인',
   tr||' · 재발행하지 마세요. 발행 결과와 지정 이메일 전달 상태를 확인하고 고객 안내를 기록하세요.',
   least(sh.ends,greatest(sh.begins,now())+interval '15 min'),'promise');
 return null;
end $$;
revoke all on function village.invoice_delivery_check() from public,anon,authenticated;
create trigger village_invoice_delivery after update of resolution_evidence on public.work_items_v2
 for each row when (new.work_type='tax_invoice' and new.state='resolved' and
   new.resolution_evidence->'taxInvoice' is distinct from old.resolution_evidence->'taxInvoice')
 execute function village.invoice_delivery_check();
notify pgrst,'reload schema';
