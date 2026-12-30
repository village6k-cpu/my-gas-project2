-- Preserve skip/hold decisions, prioritize old invoices during internal review.
create or replace function village.service_rotate() returns int
language plpgsql security definer set search_path='' as $$
declare sh record; n int; r record;
begin
 select * into sh from village.service_shift(now());
 if sh.begins is null or now()<sh.begins then return 0; end if;
 perform pg_advisory_xact_lock(8062201);
 if not exists(select from village.service_tasks where picked_shift=sh.begins) then
   with picks as (select id from village.service_tasks where lane='archive' and phase<>'closed'
       and coalesce(next_at,now())<=now() order by (kind='tax_invoice') desc,touched desc,id limit 3)
   update village.service_tasks set picked_shift=sh.begins,lane='staff',assigned=sh.staff,changed=now(),
       deadline=sh.ends,version=version+1
     where lane='archive' and id in (select id from picks) and phase<>'closed' and coalesce(next_at,now())<=now();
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
    select id into tid from village.service_tasks where room=p_room and origin='channel' and lane='staff' and kind='reply_needed' and title=p_title and phase in ('ready','working') and touched>=now()-interval '2 hours' order by touched desc limit 1;
    if tid is null then
    select id into tid from village.service_tasks where room=p_room and origin='work'
       and (kind='reply_needed' or (p_title='계산서 문의 확인' and kind='tax_invoice'))
       and touched>=now()-interval '30 minutes' and lane='staff' and phase in ('ready','working')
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

create or replace function village.invoice_delivery_check() returns trigger language plpgsql security definer set search_path='' as $$
declare k text:=new.resolution_evidence#>>'{taxInvoice,mgtKey}'; tr text:=new.resolution_evidence#>>'{taxInvoice,tradeId}'; sh record;
begin
 if coalesce(k,'')='' or tr !~ '^[0-9]{6}-[0-9]{3}$' then return null;end if;
 select * into sh from village.service_shift(now());
 perform village.service_intake(null,'invoice:'||md5(k),case when new.room_key ~ '^chat:[0-9]{5,26}$' then new.room_key else 'manual:'||new.id end,tr,'계산서 발행 후 전달 확인',
   tr||' · 재발행하지 마세요. 발행 결과와 지정 이메일 전달 상태를 확인하고 고객 안내를 기록하세요.',
   least(sh.ends,greatest(sh.begins,now())+interval '15 min'),'promise');
 return null;
end $$;

-- A verified draft/issue may change the trade reference. Never let that hide a
-- prior decision or let the old trade key suppress a different conversation.
create function village.service_invoice_link() returns trigger language plpgsql security definer set search_path='' as $$
declare tr text:=new.resolution_evidence#>>'{invoiceDraft,tradeId}';
begin
 if tr ~ '^[0-9]{6}-[0-9]{3}$' and exists(select from village.trades where trade_id=tr and contract_status<>'취소') then
   update village.service_tasks t set trade_id=tr,version=t.version+1,changed=now()
     from village.service_links l where l.source_id=new.id and l.task_id=t.id and l.active and t.trade_id is distinct from tr;
 end if;
 return null;
end $$;
revoke all on function village.service_invoice_link() from public,anon,authenticated;
create trigger village_service_invoice_link after update of resolution_evidence on public.work_items_v2
 for each row when (new.work_type='tax_invoice' and new.state in ('open','snoozed','in_progress')
   and new.resolution_evidence->'invoiceDraft' is distinct from old.resolution_evidence->'invoiceDraft')
 execute function village.service_invoice_link();
notify pgrst,'reload schema';

