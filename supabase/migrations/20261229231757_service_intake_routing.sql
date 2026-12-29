-- Preserve skip/hold decisions, prioritize old invoices during internal review.
create or replace function village.service_rotate() returns int
language plpgsql security definer set search_path='' as $$
declare sh record; n int; r record;
begin
 select * into sh from village.service_shift(now());
 if sh.begins is null or now()<sh.begins then return 0; end if;
 perform pg_advisory_xact_lock(8062201);
 if not exists(select from village.service_tasks where picked_shift=sh.begins) then
   with picks as (select room from village.service_tasks where lane='archive' and phase<>'closed'
       and coalesce(next_at,now())<=now() group by room order by bool_or(kind='tax_invoice') desc,max(touched) desc,room limit 3)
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
 ref:=p_room;
 perform pg_advisory_xact_lock(hashtextextended(p_room,41239));
 if bank then
    select id into tid from village.service_tasks where room=p_room and lane='decision' and kind='payment_check'
      and phase<>'closed' and touched>=now()-interval '2 hours' order by touched desc limit 1;
 elsif p_origin='channel' then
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
 if p_action='handover' and x.deadline<sh.ends and not x.historical and length(trim(p_note))<8 then raise exception '남은 일과 고객 안내 여부를 남겨주세요'; end if;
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
       select from village.payment_account_balances b where b.trade_id=coalesce(x.trade_id,substring(p_note from '\m([0-9]{6}-[0-9]{3})\M')) and b.balance=0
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



-- Staff-confirmed missing requests enter the existing workbench. No issuance here.
create function village.service_invoice_request(p_actor uuid,p_key uuid,p_room text,p_trade text,p_detail text)
returns uuid language plpgsql security definer set search_path='' as $$
declare sh record; me village.return_staff; tid uuid; src uuid;
begin
 select * into sh from village.service_shift(now());
 select s.* into me from village.return_staff s join village.dashboard_members m on m.user_id=s.auth_id
  where s.auth_id=p_actor and s.active;
 if not found or (not me.manager and (sh.begins is null or now()<sh.begins or sh.staff<>me.staff_key))
 then raise insufficient_privilege;end if;
 if p_key is null or coalesce(p_room,'') !~ '^chat:[0-9]{5,26}$' or coalesce(p_trade,'') !~ '^[0-9]{6}-[0-9]{3}$'
   or length(trim(coalesce(p_detail,''))) not between 6 and 550
   or not exists(select from village.trades where trade_id=p_trade and contract_status<>'취소')
 then raise exception '카톡 대화방, 거래번호와 고객 발행 요청 근거를 확인해 주세요';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_trade,62191));
 select l.task_id into tid from public.work_items_v2 w join village.service_links l on l.source_id=w.id
  where w.work_key='staff-invoice:'||p_key::text;
 if found then return tid;end if;
 if exists(select from village.service_tasks t where t.kind='tax_invoice' and t.phase<>'closed'
    and (t.trade_id=p_trade or (t.room=p_room and t.trade_id is null) or exists(
      select from village.service_links l join public.work_items_v2 w on w.id=l.source_id
       where l.task_id=t.id and l.active and w.resolution_evidence#>>'{invoiceDraft,tradeId}'=p_trade)))
 then raise exception '기존 계산서 요청이 있습니다. 작업대에서 먼저 대조하세요';end if;
 insert into public.work_items_v2(work_key,room_key,work_type,title,summary,payload,due_at)
 values('staff-invoice:'||p_key::text,p_room,'tax_invoice',p_trade||' 계산서 발행 요청',trim(p_detail),
   jsonb_build_object('action_family','invoice_issue','business_key',p_trade,'recommended_action','발행처와 거래 금액을 대조한 후 발행하고 전달을 확인하세요.'),
   least(sh.ends,greatest(now(),sh.begins)+interval '15 minutes')) returning id into src;
 select task_id into strict tid from village.service_links where source_id=src and active;
 insert into village.service_activity(task_id,actor,event,note) values(tid,me.staff_key,'manual',trim(p_detail));
 return tid;
end $$;
revoke all on function village.service_invoice_request(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function village.service_invoice_request(uuid,uuid,text,text,text) to service_role;
notify pgrst,'reload schema';
