-- Run only in an empty, disposable PostgreSQL database. All fixtures roll back.
\set ON_ERROR_STOP on
begin;
do $$begin if not exists(select from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;end$$;
create schema village;
create table village.dashboard_members(user_id uuid primary key);
create table village.return_staff(staff_key text primary key,auth_id uuid,display_name text,manager boolean,active boolean);
insert into village.return_staff select name,gen_random_uuid(),name,name='owner',true from unnest(array['jang','lee','owner']) name;
insert into village.dashboard_members select auth_id from village.return_staff;
create table village.trades(trade_id text primary key,return_at timestamptz,contract_status text);
create table village.payment_account_balances(trade_id text,balance int,review_required boolean,needs_projection boolean);
create table public.work_items_v2 (
 id uuid primary key default gen_random_uuid(),work_key text default gen_random_uuid()::text, room_key text default 'chat:123456',
 title text default '대여 확인',summary text default '기존 대여 요청을 재확인한 뒤 처리하세요', work_type text default 'reply_needed',
 priority text default 'normal',state text default 'open', created_at timestamptz default now(),actionable_at timestamptz default now(),
 due_at timestamptz,snoozed_until timestamptz,first_opened_at timestamptz default now(),last_activity_at timestamptz default now(),
 version int default 1,payload jsonb default '{}',resolution_evidence jsonb default '{}',pending_action jsonb default '{}'
);
create function public.complete_heybilli_work_item_v2(uuid,int,text) returns jsonb language sql as $$
 update public.work_items_v2 set state='resolved',version=version+1 where id=$1 and version=$2 returning '{"applied":true}'::jsonb
$$;
insert into public.work_items_v2 (payload) values('{"business_key":"270101-001"}'),('{"business_key":"270101-001"}'),('{"business_key":"270101-002"}');
\ir ../../../supabase/migrations/20261229230621_service_desk.sql
create table village.field_quality_followups(trade_id text,due_date date);
\ir ../../../supabase/migrations/20261229230733_service_inbox.sql
\ir ../../../supabase/migrations/20261229231103_service_responsibility.sql
\ir ../../../supabase/migrations/20261229231757_service_intake_routing.sql
\ir ../../../supabase/migrations/20261229231917_service_review_limits.sql
\ir ../../../supabase/migrations/20261229232237_invoice_dispatch_guard.sql
do $$
declare x village.service_tasks; boss uuid; worker uuid; k uuid;
begin
 select auth_id into boss from village.return_staff where manager;
 select auth_id into worker from village.return_staff where staff_key='jang';
 assert (select staff from village.service_shift('2026-12-30 18:00+09'))='jang';
 assert (select staff from village.service_shift('2026-12-31 07:00+09'))='lee';
 assert (select begins from village.service_shift('2026-12-31 07:00+09'))='2027-01-01 07:00+09'::timestamptz;
 assert (select begins from village.service_shift('2027-01-03 12:00+09'))='2027-01-04 07:00+09'::timestamptz;
 assert not has_function_privilege('authenticated','village.service_rotate()','EXECUTE');
 assert village.service_backfill()=3; assert village.service_backfill()=0;
 assert (select count(*) from village.service_tasks)=2;
 assert village.open_service_promises('270101-001')=1;
 select * into x from village.service_tasks where trade_id='270101-001';
 begin perform village.service_act(gen_random_uuid(),x.id,x.version,'done','고객 요청 처리 근거',null);
  raise exception 'unregistered accepted';exception when insufficient_privilege then null;end;
 perform village.service_act(boss,x.id,x.version,'wait','다음 근무에서 회신',now()+interval '3 minutes');
 begin perform village.service_act(boss,x.id,x.version,'done','고객에게 카톡 회신',null);
  raise exception 'stale version accepted';exception when serialization_failure then null;end;
 begin perform village.service_act(boss,x.id,x.version+1,'done','고객에게 카톡 회신',null);
  raise exception 'merged evidence not verified';exception when raise_exception then assert sqlerrm like '묶인 기록%';end;
 perform village.service_act(boss,x.id,x.version+1,'done','전체 대조 후 고객에게 카톡 회신',null);
 assert village.open_service_promises('270101-001')=0;
 assert village.open_service_promises('270101-002')=1;
 assert (select count(*) from public.work_items_v2 where state='resolved')=2;
 insert into village.trades values('261201-001','2026-12-03','완료'), ('270101-003',now()+interval '2 days','예약');
 insert into public.work_items_v2(work_type,payload) values('payment_check','{"business_key":"270101-003"}');
 select * into x from village.service_tasks where trade_id='270101-003';
 assert x.assigned='owner' and x.lane='decision';
 begin perform village.service_act(boss,x.id,x.version,'resume','다음 직원 처리',null);raise exception 'should fail';
 exception when raise_exception then assert sqlerrm like '입금 대조%';end;
 begin perform village.service_inbox(worker,'decision','',0); raise exception 'no staff access';exception when insufficient_privilege then null;end;
 assert village.service_inbox(boss,'home','',0)->>'view'='decision';
 assert village.service_inbox(worker,'home','',0)->>'view'='staff';
 insert into public.work_items_v2(work_type,payload) values('tax_invoice','{"business_key":"270101-003","action_family":"invoice_issue"}');
 assert exists(select from village.service_tasks where lane='staff' and kind='tax_invoice');
 update public.work_items_v2 set state='resolved',resolution_evidence='{"taxInvoice":{"mgtKey":"fixture","tradeId":"270101-003"}}' where work_type='tax_invoice';
 assert exists(select from village.service_tasks where title like '계산서 발행 후%' and lane='staff');
 insert into public.work_items_v2(work_type,payload) values('payment_check','{"business_key":"261201-001"}');
 assert exists(select from village.service_tasks where lane='legacy' and assigned='owner');
 insert into public.work_items_v2(created_at,last_activity_at,room_key,title)
 select now()-interval '9 days',now()-interval '9 days','chat:987651','과거 업무 '||i from generate_series(1,10) i;
 assert (select count(*) from village.service_tasks where lane='archive')=10;
 delete from village.service_shifts;
 insert into village.service_shifts values ('jang','{1,2,3,4,5,6,7}',0,24);
 perform village.service_rotate(); perform village.service_rotate();
 assert (select count(*) from village.service_tasks where picked_shift is not null)=3;
 k:=village.service_intake(worker,'signal-011','chat:000000',null,'회신 예정','통화 후 재확인',now()+interval '1 hour','manual');
 assert k=village.service_intake(worker,'signal-011','chat:000000',null,'회신 예정','통화 후 재확인',now()+interval '1 hour','manual');
 assert (select count(*) from village.service_queue where origin='manual')=1;
 k:=village.service_invoice_request(boss,gen_random_uuid(),'chat:111111','270101-003','발행처 확인 후 요청 접수');
 assert exists(select from village.service_tasks where id=k and kind='tax_invoice' and lane='staff');
 begin perform village.service_invoice_request(boss,gen_random_uuid(),'chat:111111','270101-003','카톡에서 재차 발행 요청');
  raise exception 'duplicate invoice';exception when raise_exception then assert sqlerrm like '기존 계산서%';end;
 k:=village.service_intake(null,'abcdefgh','chat:999999',null,'입금 대조 확인','입금 증빙 확인 요청',now()+interval '10 minutes','channel');
 assert exists(select from village.service_tasks where id=k and lane='decision' and assigned='owner');
 assert village.service_intake(null,'other0001','chat:999999',null,'고객 답변 확인','매장 방문 확인 요청',now()+interval '10 min','channel')<>k;
 select * into x from village.service_tasks where kind='tax_invoice' and phase<>'closed' limit 1;
 perform village.service_act(worker,x.id,x.version,'decision','입금 대조 요청 · 거래 확인 필요',null);
 assert exists(select from village.service_tasks where id=x.id and assigned='owner' and lane='decision');
 perform village.service_act(boss,x.id,x.version+1,'resume','입금 확인 후 발행 요청',null);
 assert exists(select from village.service_tasks where id=x.id and assigned='jang' and lane='staff' and kind='tax_invoice');
 insert into village.trades values ('270101-004',now(),'반납완료');
 insert into public.work_items_v2(work_type,payload) values ('tax_invoice','{"business_key":"270101-004"}') returning id into k;
 assert not village.service_claim_invoice('270101-004',k,1,gen_random_uuid(),'staff');
 assert not village.service_claim_invoice('270101-003',k,1,worker,'staff');
 assert village.service_claim_invoice('270101-004',k,1,null,'monitor');
 assert not village.service_claim_invoice('270101-004',k,1,worker,'staff');
 update public.work_items_v2 set state='resolved',resolution_evidence='{"popbill":{"tradeIds":["270101-004"],"proofs":[{"key":"proof"}],"auto":true}}' where id=k;
 assert (select count(*) from village.service_tasks where trade_id='270101-004' and origin='promise')=1;
 update public.work_items_v2 set resolution_evidence='{}' where id=k;
 assert (select resolution_evidence?'popbill' from public.work_items_v2 where id=k);
 assert village.service_brief() ? 'counts';
end $$;
-- Historical references in an incoming work item cannot become pre-opening deadlines.
insert into public.work_items_v2(room_key,title,due_at,priority) values
 ('chat:100001','잘못된 과거 기한',now()-interval '11 months','urgent'),
 ('chat:100002','지켜야 하는 약속',now()+interval '8 minutes','normal');
insert into public.work_items_v2(room_key,title,first_opened_at,created_at,due_at)
 values('chat:100003','실제 기한 지남',now()-interval '1 day',now()-interval '1 day',now()-interval '2 hours');
\ir ../../../supabase/migrations/20261230060739_service_deadlines.sql
do $$
declare x village.service_tasks; expected timestamptz; k uuid;
begin
 select least(ends,now()+interval '15 min') into expected from village.service_shift(now());
 select * into strict x from village.service_tasks where room='chat:100001';
 assert x.deadline=expected, 'invalid existing deadline was not repaired';
 assert (select due_at<first_opened_at from public.work_items_v2 where room_key=x.room);
 assert (select deadline=now()+interval '8 minutes' from village.service_tasks where room='chat:100002');
 assert (select deadline=now()-interval '2 hours' from village.service_tasks where room='chat:100003');
 update public.work_items_v2 set version=version+1 where room_key=x.room;
 assert (select deadline=expected from village.service_tasks where id=x.id), 'source replay undid repair';
 insert into public.work_items_v2(room_key,title,priority,due_at)
 values('chat:100004','과거 일정 대조','urgent',now()-interval '1 day') returning id into k;
 select * into strict x from village.service_tasks where room='chat:100004';
 assert x.deadline=expected, 'past due applied during insertion';
 update public.work_items_v2 set due_at=now()+interval '2 minutes' where id=k;
 update public.work_items_v2 set due_at=now()-interval '1 day' where id=k;
 assert (select deadline=least(expected,now()+interval '2 minutes') from village.service_tasks where id=x.id);
 insert into public.work_items_v2(room_key,title,due_at,actionable_at)
 values('chat:100005','다음 근무부터 처리',now()-interval '4 days',now()+interval '1 day');
 assert (select deadline>=now()+interval '1 day' from village.service_tasks where room='chat:100005');
 k:=village.service_intake(null,'late-capture','chat:100006',null,'고객 답변 확인','수집 대기 후 등록',now()-interval '5 min','channel');
 assert (select deadline=expected from village.service_tasks where id=k);
 assert not has_function_privilege('authenticated','village.service_source(public.work_items_v2)','EXECUTE');
end $$;
\ir service-bank.sql
\ir service-sms.sql
\ir service-supply.sql
\ir service-vat.sql
rollback;
