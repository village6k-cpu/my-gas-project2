-- Work items are source receipts. Only service_tasks are actionable cards.
-- Keep every source ID/version for auditing, including after consolidation.
create table village.service_policy (
 singleton boolean primary key default true check(singleton),
 started_at timestamptz not null default transaction_timestamp(),
 settlement_cutover timestamptz not null default '2026-12-29 12:58:43+09'
);
insert into village.service_policy default values;
create table village.service_legacy_settlements (trade_id text primary key);
create table village.service_shifts (
 staff text references village.return_staff(staff_key), weekdays int[] not null,
 starts int not null, ends int not null, primary key(staff,starts),
 check(starts>=0 and starts<ends and ends<=24)
);
insert into village.service_shifts values
 ('jang','{1,2,3}',7,10), ('jang','{1,2,3}',18,21), ('lee','{5,6,7}',7,12);
create table village.service_tasks (
 id uuid primary key default gen_random_uuid(), identity_key text not null,
 room text not null, trade_id text, kind text not null, title text not null, detail text not null,
 next_step text not null, priority text not null,
 lane text not null check(lane in ('staff','archive','legacy','decision')),
 assigned text references village.return_staff(staff_key),
 phase text not null default 'ready' check(phase in ('ready','working','waiting','closed')),
 opened timestamptz not null, touched timestamptz not null, deadline timestamptz not null,
 next_at timestamptz, picked_shift timestamptz, reason text not null default '',
 proof text, version integer not null default 1, changed timestamptz not null default now(),
 origin text not null default 'work', historical boolean not null default false
);
create unique index service_task_active on village.service_tasks(identity_key) where phase<>'closed';
create index service_task_queue on village.service_tasks(lane,phase,next_at,deadline);
create index service_task_trade on village.service_tasks(trade_id) where phase<>'closed';
create index service_task_room on village.service_tasks(room,touched desc);
create table village.service_links (
 source_id uuid primary key references public.work_items_v2(id), task_id uuid not null references village.service_tasks(id),
 source_version int not null, fingerprint text not null, active boolean not null
);
create index service_links_task on village.service_links(task_id) where active;
create table village.service_activity (
 seq bigint generated always as identity primary key, task_id uuid not null references village.service_tasks(id),
 actor text not null, event text not null, note text not null, at_time timestamptz, logged timestamptz not null default now()
);
create index service_history on village.service_activity(task_id,seq desc);
create table village.service_watch_receipts(
 source_key text primary key, task_id uuid references village.service_tasks(id), received timestamptz not null default now()
);
do $$
declare t text;
begin
 foreach t in array array['service_policy','service_legacy_settlements','service_shifts','service_tasks','service_links','service_activity','service_watch_receipts'] loop
  execute format('alter table village.%I enable row level security',t);
  execute format('revoke all on village.%I from public,anon,authenticated',t);
  execute format('grant select on village.%I to service_role',t);
 end loop;
end $$;
grant insert on village.service_legacy_settlements to service_role;

create function village.service_shift(p_at timestamptz)
returns table(staff text,begins timestamptz,ends timestamptz)
language sql stable set search_path='' as $$
 select s.staff, (days.d + make_interval(hours=>s.starts)) at time zone 'Asia/Seoul',
        (days.d + make_interval(hours=>s.ends)) at time zone 'Asia/Seoul'
 from village.service_shifts s cross join lateral
   (select (p_at at time zone 'Asia/Seoul')::date + i as d from generate_series(0,7) as i) days
 join village.return_staff r on r.staff_key=s.staff and r.active and not r.manager
 where extract(isodow from days.d)::int=any(s.weekdays)
 and (days.d+make_interval(hours=>s.ends)) at time zone 'Asia/Seoul' > p_at
 order by 2 limit 1
$$;

create function village.open_service_promises(p_trade text) returns integer
language sql stable security definer set search_path='' as $$
 select count(*)::int from village.service_tasks t where t.phase<>'closed'
   and (t.trade_id=p_trade or (t.trade_id is null and (t.title||' '||t.detail) like '%'||p_trade||'%'))
$$;

-- Bind evidence to the actual trade when it is unambiguous. RQ numbers are not trades.
create function village.service_source(w public.work_items_v2) returns void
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
   when (w.work_type='payment_check' or family='payment_reconcile') and
     (w.created_at<=p.settlement_cutover or trade is null
       or exists(select from village.service_legacy_settlements g where g.trade_id=any(ids))
       or not exists(select from village.trades t where t.trade_id=trade and t.return_at>p.settlement_cutover))
     then 'legacy'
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
   if link.fingerprint=fingerprint0 and link.source_version=w.version and x.touched>=latest and x.priority=w.priority and (w.due_at is null or x.deadline<=w.due_at) then return; end if;
   if (link.fingerprint=fingerprint0 and not (lane0='legacy' and x.lane<>'legacy')) or not exists(select from village.service_links
           where task_id=x.id and active and source_id<>w.id) then
     update village.service_links set source_version=w.version,fingerprint=fingerprint0 where source_id=w.id;
     update village.service_tasks set version=version+1,changed=now(),touched=greatest(touched,latest),
       title=w.title,detail=w.summary,next_step=nextstep,kind=w.work_type,trade_id=trade,
       identity_key=case when link.fingerprint=fingerprint0 then identity_key else 'revised:'||w.id::text end,
       priority=case when x.priority='p0' then 'p0' else w.priority end, deadline=least(deadline,coalesce(w.due_at,deadline)),
       lane=case when lane0='legacy' then 'legacy' when lane='archive' and latest>=p.started_at then 'staff' else lane end,
       assigned=case when lane0='legacy' then 'owner' when lane='archive' and latest>=p.started_at then sh.staff else assigned end,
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
   case when lane0='legacy' then 'owner' when lane0='staff' then sh.staff end,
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

create function village.sync_service_source() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and new.version=old.version and new.state=old.state and new.work_type=old.work_type
  and new.title=old.title and new.summary is not distinct from old.summary
  and new.payload is not distinct from old.payload and new.due_at is not distinct from old.due_at
  and new.last_activity_at is not distinct from old.last_activity_at then return null; end if;
 perform village.service_source(new);
 return null;
end $$;
create trigger village_service_capture after insert or update on public.work_items_v2
for each row execute function village.sync_service_source();

-- Batch the backfill separately. Never rewrite source snapshots or notify old customers.
create function village.service_backfill(p_limit int default 250) returns int
language plpgsql security definer set search_path='' as $$
declare w public.work_items_v2; n int:=0;
begin
 for w in select i.* from public.work_items_v2 i
   where i.state in ('open','snoozed','in_progress') and not exists(
    select from village.service_links l where l.source_id=i.id)
   order by i.created_at desc limit least(500,p_limit) for update of i skip locked loop
   perform village.service_source(w); n:=n+1;
 end loop;
 return n;
end $$;

-- This runs even without a browser session. Advance only three historic conversations
-- per shift. Changing the on-duty responder never erases the prior employee's notes.
create function village.service_rotate() returns int
language plpgsql security definer set search_path='' as $$
declare sh record; n int; r record;
begin
 select * into sh from village.service_shift(now());
 if sh.begins is null or now()<sh.begins then return 0; end if;
 perform pg_advisory_xact_lock(8062201);
 if not exists(select from village.service_tasks where picked_shift=sh.begins) then
   with picks as (select room from village.service_tasks where lane='archive' and phase<>'closed'
       and coalesce(next_at,now())<=now() group by room order by max(touched) desc,room limit 3)
   update village.service_tasks set picked_shift=sh.begins,lane='staff',assigned=sh.staff,changed=now(),
       deadline=sh.ends,version=version+1
     where lane='archive' and room in (select room from picks) and phase<>'closed' and coalesce(next_at,now())<=now();
 end if;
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
end $$;

-- One write path for manually recorded promises and deduplicated channel signals.
create function village.service_intake(p_who uuid,p_key text,p_room text,p_trade text,p_title text,p_detail text,p_due timestamptz,p_origin text)
returns uuid language plpgsql security definer set search_path='' as $$
declare who text; tid uuid; sh record; k text; route text; ref text;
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
 ref:=p_room;
 if p_origin='channel' then
    -- Same incoming request already recorded by the reservation or reply worker.
    select id into tid from village.service_tasks where room=p_room and origin='channel' and phase in ('ready','working') and touched>=now()-interval '2 hours' order by touched desc limit 1;
    if tid is null then
    select id into tid from village.service_tasks where room=p_room and origin='work'
       and kind in ('reply_needed','reservation_review','schedule_check','quote_send','tax_invoice','return_extension','contract_document')
       and touched>=p_due-interval '30 minutes' and lane='staff' and phase in ('ready','working')
       order by touched desc limit 1;
    end if;
    if tid is not null then update village.service_tasks set version=version+1,changed=now(),touched=now(),deadline=least(deadline,p_due) where id=tid and phase<>'closed'; if not found then tid:=null;end if;end if;
 end if;
 select * into sh from village.service_shift(now());
 if tid is null then
   insert into village.service_tasks as q(identity_key,room,trade_id,kind,title,detail,next_step,priority,lane,assigned,opened,touched,deadline,origin)
   values(md5(jsonb_build_array(p_origin,p_room,p_trade,trim(p_title),trim(p_detail))::text),
    ref,p_trade,'reply_needed',trim(p_title),trim(p_detail),
    '카톡 원문과 최근 답변을 대조하고 약속한 내용을 처리한 뒤 결과를 기록하세요.','normal','staff',sh.staff,now(),now(),p_due,p_origin)
   on conflict(identity_key) where phase<>'closed' do update set
     touched=now(), deadline=least(q.deadline,p_due),version=q.version+1,changed=now(),
     phase='ready',next_at=null returning id into tid;
 end if;
 update village.service_watch_receipts set task_id=tid where source_key=k;
 insert into village.service_activity(task_id,actor,event,note,at_time)
 values(tid,coalesce(who,'system'),p_origin,trim(p_detail),p_due);
 return tid;
end $$;

create function village.service_act(p_actor uuid,p_id uuid,p_version int,p_action text,p_note text,p_next timestamptz)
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
 if p_action='resume' and (not me.manager or x.lane<>'decision') then raise insufficient_privilege; end if;
 if p_action='decision' and (length(trim(p_note))<8 or me.manager) then raise exception '판단할 내용과 제안을 남겨주세요'; end if;
 if p_action in ('done','checked') then
   if p_action='checked' and (length(trim(p_note))<10 or p_note !~ '(확인|완료|취소|오류|오탐|중복|반영|불필요|해결|대상 아님|해당 없음)') then raise exception '원장 또는 대화 확인 근거가 필요합니다'; end if;
   if x.kind='tax_invoice' and p_action='done' then raise exception '계산서 작업대에서 발행 여부를 확인하세요';end if;
   if x.kind='payment_check' and p_action='done' and not exists(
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

-- Expose minimal, server-only reads. A source close from invoice work or the original
-- bridge is reflected immediately; the original producer retains its own lifecycle.
create view village.service_queue with (security_invoker=true) as
 select t.id,t.room,t.trade_id,t.kind,t.title,t.detail,t.next_step,t.priority,t.lane,t.assigned,t.phase,
   t.opened,t.touched,t.deadline,t.next_at,t.picked_shift,t.reason,t.proof,t.version,t.changed,t.origin,t.historical,
   (select count(*)::int from village.service_links l where l.task_id=t.id and l.active) as sources
 from village.service_tasks t;
revoke all on village.service_queue from public,anon,authenticated;
grant select on village.service_queue to service_role;
create function village.service_brief() returns jsonb language sql stable security definer set search_path='' as $$
 with current_shift as (select * from village.service_shift(now())),
 totals as (select count(*) filter(where lane='archive') archive,
    count(*) filter(where lane='legacy') legacy,
    count(*) filter(where lane='decision') decision,
    count(*) filter(where lane='staff' and coalesce(next_at,now())<=now()) ready,
    count(*) filter(where lane='staff' and coalesce(next_at,now())>now()) waiting,
    count(*) filter(where lane='staff' and deadline<now() and coalesce(next_at,now())<=now()) overdue
    from village.service_tasks where phase<>'closed'),
 weekly as (select count(*) filter(where event='decision') escalated,
    count(*) filter(where event='done') done,
    count(*) filter(where event='checked') checked,
    count(*) filter(where event='interim') interim from village.service_activity where logged>=now()-interval '7 days')
 select jsonb_build_object('shift',(select to_jsonb(s) from current_shift s),'counts',(select to_jsonb(t) from totals t),
 'week',(select to_jsonb(w) from weekly w),'now',now())
$$;
do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='village' and p.proname in ('service_shift','service_source','sync_service_source','service_backfill',
    'service_rotate','service_intake','service_act','open_service_promises','service_brief') loop
   execute format('revoke all on function %s from public, anon, authenticated',f);
   execute format('grant execute on function %s to service_role',f);
 end loop;
end $$;
notify pgrst, 'reload schema';
