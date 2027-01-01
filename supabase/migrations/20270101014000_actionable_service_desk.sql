CREATE OR REPLACE FUNCTION village.service_source(w work_items_v2)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 if family='payment_reconcile' and w.work_type<>'tax_invoice' then w.work_type:='payment_check';end if;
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
   when w.work_type<>'tax_invoice' and (w.work_type='payment_check' or family='payment_reconcile') then 'staff'
   when is_old or w.room_key in ('invoice-watch:owner-review','reservation-reconciliation:current') then 'archive'
   else 'staff' end;
 due:=coalesce(w.due_at,least(sh.ends,greatest(sh.begins,moment)+
       case when w.priority in ('p0','urgent') then interval '15 min' else interval '30 min' end));
 -- Only collapse identical requests in the same conversation, with compatible
 -- business references. Other actions share a room card but retain independent proof.
 fingerprint0:=md5(jsonb_build_array(w.room_key,w.work_type,trade,
   case when family='capture_reconciliation' then biz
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
       lane=case when lane0 in ('legacy','decision') then lane0 when lane='archive' and lane0='staff' and
         (latest>x.touched or link.fingerprint<>fingerprint0) then 'staff' else lane end,
       assigned=case when lane0 in ('legacy','decision') then 'owner' when lane='archive' and lane0='staff' and
         (latest>x.touched or link.fingerprint<>fingerprint0) then sh.staff else assigned end,
       historical=case when latest>x.touched then is_old else historical end,
       proof=case when lane='archive' and lane0='staff' and (latest>x.touched or link.fingerprint<>fingerprint0) then null else proof end,
       phase=case when phase='waiting' and latest>touched and w.state<>'snoozed' then 'ready' else phase end,
       next_at=case when w.state='snoozed' then w.snoozed_until when latest>touched then null else next_at end
       where id=x.id;
     return;
   end if;
   update village.service_tasks set version=version+1 where id=x.id;
 end if;
 ident:=fingerprint0||':'||lane0||':'||case when family='capture_reconciliation' then 'review'
      when biz='gateway:'||w.room_key and w.work_type='reply_needed' and w.summary like '%document receipt%' then 'document-check'
      else coalesce(trade, (latest at time zone 'Asia/Seoul')::date::text) end;
 insert into village.service_tasks as q(identity_key,room,trade_id,kind,title,detail,next_step,priority,lane,assigned,opened,touched,deadline,historical,phase,next_at)
 values(ident,w.room_key,trade,w.work_type,w.title,w.summary,nextstep,w.priority,lane0,
   case when lane0 in ('legacy','decision') then 'owner' when lane0='staff' then sh.staff end,
   w.first_opened_at,latest,due,is_old,
   case when w.state='snoozed' or w.actionable_at>now() or (family='capture_reconciliation' and latest>now()-interval '10 minutes') then 'waiting' else 'ready' end,
   case when w.state='snoozed' then w.snoozed_until when w.actionable_at>now() then w.actionable_at when family='capture_reconciliation' and latest>now()-interval '10 minutes' then latest+interval '10 minutes' end)
 on conflict(identity_key) where phase<>'closed' do update set
   version=q.version+1,changed=now(),opened=least(q.opened,excluded.opened),
   phase=case when excluded.touched>q.touched and q.phase='waiting' then 'ready' else q.phase end,
   next_at=case when excluded.touched>q.touched and q.phase='waiting' then null else q.next_at end,
   touched=greatest(q.touched,excluded.touched),deadline=least(q.deadline,excluded.deadline),
   priority=case when q.priority='p0' or excluded.priority='p0' then 'p0' when q.priority='urgent' then 'urgent' else q.priority end
 returning * into x;
 insert into village.service_links values(w.id,x.id,w.version,fingerprint0,true)
 on conflict(source_id) do update set task_id=excluded.task_id,source_version=w.version,fingerprint=fingerprint0,active=true;
end $function$
;

-- Keep staff work and the original work receipts separate. Archives are reversible,
-- a later substantive source revision can restore a task. Never impersonate an employee.
create or replace function village.service_tidy() returns void
language plpgsql security invoker set search_path='' as $$
declare item record; moved int;
begin
 with candidates as materialized (
  select t.id,t.version,case
   when t.historical then '이전 업무 내역 보관'
   when t.room in ('invoice-watch:owner-review','reservation-reconciliation:current')
    then '개별 업무와 별도인 자동 점검 보고서'
   when t.kind in ('schedule_check','reservation_review','return_extension') and t.origin='work'
    and r.return_done and r.return_done_at between t.touched and now() and r.contract_status='반납완료'
    and t.title ~ '(반납 (처리|완료|실물|검수)|반납품 확인|픽업$|반출 준비$|픽업 장비 인도 대조$)'
    and concat_ws(' ',t.title,t.detail,t.next_step) !~ '(미수|결제|입금|정산|별도|금액|대여료|청구|증빙|[0-9]원|계산서|견적|환불|파손|고장|분실|부족|불일치|누락|미반납|연장|보상|오류|수리|이상|분쟁|다음 대여|재발송)'
    then '장부 반납 완료 확인 · '||r.trade_id
   end as why
  from village.service_tasks t left join village.trades r on r.trade_id=t.trade_id
  where t.lane='staff' and t.phase='ready' and t.next_at is null and t.reason='' and t.origin='work'
    and not exists(select from village.service_activity a where a.task_id=t.id and a.actor<>'system')
    and not exists(select from village.service_links l join public.work_items_v2 w on w.id=l.source_id
        where l.task_id=t.id and l.active and (w.pending_action<>'{}'::jsonb or w.state<>'open' or w.version<>l.source_version))
 ), archived as (
   update village.service_tasks q set lane='archive',assigned=null,proof=c.why,
    changed=now(),version=q.version+1 from candidates c
    where q.id=c.id and q.version=c.version and c.why is not null returning q.id,q.proof
 ) insert into village.service_activity(task_id,actor,event,note)
    select id,'system','auto_archive',proof from archived;

 -- Repeated document receipt warnings share a check, but every original remains
 -- linked, versioned and must be reviewed. Never conflate two distinct documents.
 for item in
   with eligible as (
     select t.id,t.version,t.room,t.title,t.detail,t.next_step,t.opened,t.deadline,l.fingerprint
     from village.service_tasks t join village.service_links l on l.task_id=t.id and l.active
     join public.work_items_v2 w on w.id=l.source_id
     where t.kind='reply_needed' and t.origin='work' and t.lane='staff' and t.phase='ready'
      and t.reason='' and t.next_at is null and not t.historical and t.trade_id is null
      and t.detail like '%document receipt%' and w.payload->>'business_key'='gateway:'||t.room
      and l.source_version=w.version and w.state='open' and w.pending_action='{}'::jsonb
      and not exists(select from village.service_activity a where a.task_id=t.id and a.actor<>'system')
   ), ranked as (
     select distinct id,version,opened,deadline,
       first_value(id) over(partition by room,title,detail,next_step,fingerprint order by opened,id) as keep_id
     from eligible
   ) select * from ranked where id<>keep_id
 loop
  perform 1 from village.service_tasks where id in (item.id,item.keep_id) order by id for update;
  if (select count(*) from village.service_tasks where id in(item.id,item.keep_id) and lane='staff' and phase='ready'
    and reason='' and next_at is null and (id<>item.id or version=item.version))<>2 then continue; end if;
  update village.service_links set task_id=item.keep_id where task_id=item.id and active;
  get diagnostics moved=row_count;
  if moved=0 then continue;end if;
  update village.service_tasks set version=version+1,changed=now(),deadline=least(deadline,item.deadline)
    where id=item.keep_id;
  update village.service_tasks set version=version+1,changed=now(),phase='closed',proof='동일한 견적서 발송 확인에 통합'
    where id=item.id;
  insert into village.service_activity(task_id,actor,event,note) values
    (item.id,'system','merged','동일한 발송 확인으로 통합 · '||item.keep_id),
    (item.keep_id,'system','merged','동일한 발송 확인을 묶음 · '||item.id);
 end loop;
end $$;
revoke all on function village.service_tidy() from public,anon,authenticated,service_role;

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

-- Only these snapshots can be reconciled by the Mac collector. No message
-- bodies, payer names or contact details are exchanged in either direction.
create or replace view village.service_observations with (security_invoker=true) as
 select t.id,t.room,t.version,t.opened,t.origin,t.title,t.detail,t.touched,
   case when t.origin='work' then (select w.payload->>'business_key'
      from village.service_links l join public.work_items_v2 w on w.id=l.source_id
      where l.active and l.task_id=t.id and w.version=l.source_version and w.state='open'
        and w.pending_action='{}'::jsonb and w.payload->>'action_family'='capture_reconciliation'
        and w.payload->>'business_key' ~ '^capture-reconciliation:dom-[0-9a-f]+$' limit 1)
   else (select r.source_key from village.service_watch_receipts r where r.task_id=t.id limit 1) end as source
 from village.service_tasks t
 where t.lane='staff' and not t.historical and t.room ~ '^chat:[0-9]{5,26}$'
   and t.trade_id is null and t.reason='' and t.touched>=now()-interval '8 days'
   and not exists(select from village.service_activity a where a.task_id=t.id and a.actor<>'system')
   and ((t.origin='work' and t.kind='human_review' and t.title like '%대화 처리 누락 확인'
        and t.phase in ('waiting','ready')
        and (select count(*) from village.service_links l where l.task_id=t.id and l.active)=1)
    or (t.origin in ('channel','promise') and t.kind='reply_needed' and t.phase='ready' and t.next_at is null
        and t.title in ('고객 답변 확인','회신 약속 확인','긴급 현장 문의 확인')
        and (select count(*) from village.service_watch_receipts r where r.task_id=t.id)=1));
revoke all on village.service_observations from public,anon,authenticated;
grant select on village.service_observations to service_role;

create or replace function village.service_observe(p_id uuid,p_version int,p_source text,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
declare why text; x record;
begin
 perform 1 from village.service_tasks where id=p_id and version=p_version for update;
 if not found then return false; end if;
 select * into x from village.service_observations where id=p_id and version=p_version and source=p_source;
 if not found then return false; end if;
 why:=case
   when x.origin='work' and p_reason='outgoing' then '대화 복구 후 빌리지 발신 안내 확인'
   when x.origin='channel' and p_reason='answered' then '동일 문의에 대한 카톡 답변 확인'
   when x.origin='promise' and p_reason='conditional' then '고객이 먼저 자료를 보내야 하는 조건부 안내'
   when x.origin in ('promise','channel') and p_reason='replay' then '같은 대화가 다시 수집된 기록'
 end;
 if why is null then return false; end if;
 update village.service_tasks set lane='archive',assigned=null,proof=why,version=version+1,changed=now()
 where id=p_id and version=p_version;
 if not found then return false; end if;
 insert into village.service_activity(task_id,actor,event,note) values(p_id,'system','auto_archive',why);
 return true;
end $$;
revoke all on function village.service_observe(uuid,int,text,text) from public,anon,authenticated;
grant execute on function village.service_observe(uuid,int,text,text) to service_role;

CREATE OR REPLACE FUNCTION village.service_act(p_actor uuid, p_id uuid, p_version integer, p_action text, p_note text, p_next timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 if p_action='handover' and x.deadline<sh.ends and not x.historical and length(trim(p_note))<8 then raise exception '남은 일과 고객 안내 여부를 남겨주세요'; end if;
 if p_action='wait' and p_next>x.deadline and x.lane='staff' then raise exception '기한을 넘길 때는 고객에게 중간 안내 후 새 약속을 남겨주세요';end if;
 if p_action='resume' and (not me.manager or x.lane<>'decision') then raise insufficient_privilege; end if;
 if p_action='decision' and (length(trim(p_note))<8 or me.manager) then raise exception '판단할 내용과 제안을 남겨주세요'; end if;
 if p_action in ('done','checked') then
   if p_action='checked' and (length(regexp_replace(trim(p_note),'[[:space:]]','','g'))<4
     or p_note !~ '(확인|완료|취소|오류|오탐|중복|반영|불필요|해결|대상 아님|해당 없음|기발행|전달|처리|발송|응답|답변|반납|체크)'
     or trim(p_note) in ('확인완료','처리완료','확인 완료','처리 완료','확인했어요','처리했어요')) then raise exception '원장 또는 대화 확인 근거가 필요합니다'; end if;
   if x.kind='tax_invoice' and (p_action='done' or p_note !~ '(기발행|발행 확인|발행 불필요|오탐|중복|취소|발행 대상 아님)') then raise exception '계산서 작업대에서 발행 여부를 확인하세요';end if;
   if x.kind='payment_check' and (p_action='done' or p_note !~ '(오탐|중복|취소|대상 아님)') and not exists(
       select from village.payment_account_balances b where b.trade_id=coalesce(x.trade_id,substring(p_note from '\m([0-9]{6}-[0-9]{3})\M')) and b.balance=0
       and b.review_required is false and b.needs_projection is false)
     then raise exception '수납 원장 반영을 먼저 확인하세요'; end if;
   if (select count(*) from village.service_links where task_id=x.id and active)>1 and position('전체 대조' in p_note)=0 then raise exception '묶인 기록을 모두 대조하세요'; end if;
   if (p_action='done' and length(trim(p_note))<6) or trim(p_note) in ('처리했습니다','확인했습니다','완료했습니다') then raise exception '조치와 근거를 구체적으로 작성하세요'; end if;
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
end $function$
;

select village.service_tidy();
