-- Included in the isolated service-desk fixture, inside its rollback.
drop table village.payment_account_balances;
\ir ../supabase/migrations/20261020090000_payment_ledger.sql
alter table village.trades add customer_name text,add return_done boolean default false,
 add return_done_at timestamptz,add payment_warning boolean default false,add amount numeric,
 add payment_method text,add created_at timestamptz,add checkout_at timestamptz,add deposit_status text;
\ir ../../../supabase/migrations/20261230062741_service_bank_matching.sql
\ir ../../../supabase/migrations/20261230063122_service_bank_queue.sql
create function pg_temp.rent(tid text, person text, fee int) returns void language plpgsql as $$
begin
 insert into village.trades(trade_id,customer_name,amount,checkout_at,return_at,created_at,contract_status,deposit_status)
 values(tid,person,fee,now()-interval '1 day',now()+interval '1 day',now()-interval '2 days','반출','미입금');
 perform village.payment_refresh_accounts(jsonb_build_array(jsonb_build_object('trade_id',tid,
  'billed_amount',fee,'customer_name',person,'contract_status','반출','observed_at',now(),'deposit_status','미입금',
  'checkout_at',now()-interval '1 day')));
end $$;
create function pg_temp.pay(person text, fee int, age interval default '10 minutes') returns uuid language plpgsql as $$
declare k text:=gen_random_uuid()::text; id uuid;
begin
 insert into village.payment_receipts(source,source_id,amount,occurred_at,payer_name,raw)
 values('bank','0020:0000000000000:'||k,fee,now()-age,person,
 jsonb_build_object('tid',k,'accIn',fee,'accOut',0,'trdt',to_char((now()-age) at time zone 'Asia/Seoul','YYYYMMDDHH24MISS'),'remark1',person))
 returning payment_receipts.id into id;
 return id;
end $$;
do $$
declare a uuid; b uuid; r uuid; k uuid; v jsonb; x village.service_tasks;
begin
 select auth_id into a from village.return_staff where staff_key='jang';
 select auth_id into b from village.return_staff where staff_key='lee';
 assert not has_function_privilege('authenticated','village.service_bank_sweep(boolean)','EXECUTE');
 assert not has_table_privilege('authenticated','village.service_bank_open','SELECT');
 assert not (village.service_bank_sweep(true)->>'enabled')::boolean;
 update village.service_bank_policy set enabled_at=now()-interval '1 hour',bank_prefix='0020:0000000000000:';
 perform pg_temp.rent('270121-001','가나다',10000);
 perform pg_temp.pay('가나다',10000);
 perform pg_temp.rent('270121-002','라라마',21000);
 perform pg_temp.rent('270121-003','라라마',21000);
 r:=pg_temp.pay('라라마',21000);
 perform pg_temp.rent('270121-004','입금자',32000);
 perform pg_temp.pay('다른입금자',32000);
 perform pg_temp.rent('270121-005','과거고객',31000);
 insert into village.service_legacy_settlements values('270121-005');
 perform pg_temp.pay('과거고객',31000);
 perform pg_temp.rent('270121-006','부분입금',41000);
 perform pg_temp.pay('부분입금',9000);
 perform pg_temp.rent('270121-007','기존수납',43000);
 perform pg_temp.pay('기존수납',43000,'3 hours');
 perform pg_temp.rent('270121-008','중복수납',14000);
 perform pg_temp.pay('중복수납',14000);perform pg_temp.pay('중복수납',14000);
 perform pg_temp.rent('270121-009','재연결금지',23000);
 k:=pg_temp.pay('재연결금지',23000);
 update village.payment_receipts set revision=3 where id=k;
 perform pg_temp.rent('270121-010','위험보류',51000);perform pg_temp.pay('위험보류',51000);
 update village.trades set payment_warning=true where trade_id='270121-010';
 perform pg_temp.rent('270121-011','원본불일치',18000);k:=pg_temp.pay('원본불일치',18000);
 update village.payment_receipts set raw=raw||'{"accIn":0}' where id=k;
 v:=village.service_bank_sweep(true);
 assert v->>'matched'='1', v::text;
 assert (select count(*) from village.payment_allocations)=1;
 assert (select balance=0 and needs_projection from village.payment_account_balances where trade_id='270121-001');
 assert village.service_bank_sweep(true)->>'opened'='0';
 assert (select count(*) from village.service_tasks where identity_key='bank-receipt:'||r::text and origin='bank' and assigned='jang')=1;
 begin perform village.service_bank_staff(b,'270121-002','',null,null,null,'');raise exception 'off shift';
 exception when insufficient_privilege then null; end;
 begin perform village.service_bank_staff(a,'270121-005','',null,null,null,'');raise exception 'legacy visible';
 exception when raise_exception then assert sqlerrm like '이번 근무%';end;
 v:=village.service_bank_staff(a,'270121-002','',null,null,null,'');
 assert jsonb_array_length(v->'rows')=1;
 assert village.service_bank_staff(a,'270121-004','',null,null,null,'')->'rows'='[]'::jsonb;
 assert jsonb_array_length(village.service_bank_staff(a,'270121-004','다른입금자',null,null,null,'')->'rows')=1;
 begin perform village.service_bank_staff(a,'270121-002','',r,9,21000,'고객 카톡 거래번호 확인'); raise exception 'stale';
 exception when raise_exception then assert sqlerrm like '입금 근거%'; end;
 begin perform village.service_bank_staff(a,'270121-002','',r,1,21000,'확인'); raise exception 'without proof';
 exception when raise_exception then assert sqlerrm like '입금 근거%'; end;
 perform village.service_bank_staff(a,'270121-002','',r,1,21000,'고객 카톡 거래번호 확인');
 begin perform village.service_bank_staff(a,'270121-003','',r,1,21000,'고객 카톡 거래번호 확인'); raise exception 'double';
 exception when raise_exception then assert sqlerrm like '입금 근거%'; end;
 assert (select count(*) from village.payment_allocations)=2;
 update village.trades set deposit_status='입금완료' where trade_id='270121-002';
 update village.payment_accounts set deposit_status='입금완료',projected_revision=revision where trade_id='270121-002';
 assert village.service_bank_sweep(false)->>'settled'='1';
 k:=village.service_intake(null,'fresh-bank','chat:999001',null,'입금 대조 확인','카톡 입금 확인',now()+interval '15 min','channel');
 assert exists(select from village.service_tasks where id=k and lane='staff' and assigned='jang' and kind='payment_check');
 insert into public.work_items_v2(room_key,work_type,payload) values('chat:998811','payment_check','{"business_key":"270121-003"}');
 select * into strict x from village.service_tasks where room='chat:998811';
 assert x.lane='staff' and x.assigned='jang';
 perform village.service_act(a,x.id,x.version,'decision','예외 환불 처리 판단 필요',null);
 perform village.service_act((select auth_id from village.return_staff where manager),x.id,x.version+1,'resume','계좌 확인 후 직원 처리',null);
 assert (select lane='staff' from village.service_tasks where id=x.id);
end $$;
