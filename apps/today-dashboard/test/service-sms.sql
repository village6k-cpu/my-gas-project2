-- No production writes. service-desk.sql wraps all fixtures in one rollback.
create schema finance;
create table finance.sms_inbox(raw_text text, received_at timestamptz, status text, txn_id bigint);
create table finance.transactions(id bigserial primary key, amount bigint, source text, source_subtype text);
\ir ../../../supabase/migrations/20261230065842_service_bank_sms.sql

create function pg_temp.sms(person text, fee int, age interval default '1 minute',
  mask text default '000000', kind text default '입금', ending int default 56000)
returns void language plpgsql as $$
declare k bigint; msg text;
begin
  insert into finance.transactions(amount,source,source_subtype)
  values(fee,'bank','SMS속보') returning id into k;
  msg:=format(E'[Web발신]\n우리 %s\n*%s\n%s %s원\n%s\n잔액 %s원',
    to_char((now()-age) at time zone 'Asia/Seoul','MM/DD HH24:MI'),mask,kind,
    to_char(fee,'FM999,999,990'),person,ending);
  insert into finance.sms_inbox values(msg,now(),'parsed',k);
end $$;
do $$
declare a uuid; v jsonb; before_count int; receipt uuid;
begin
  select auth_id into a from village.return_staff where staff_key='jang';
  assert not has_function_privilege('anon','village.service_bank_sms(uuid,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','village.service_bank_sms(uuid,text,text)','EXECUTE');
  assert has_function_privilege('service_role','village.service_bank_sms(uuid,text,text)','EXECUTE');
  assert not has_table_privilege('authenticated','village.service_bank_sms_cache','SELECT');
  assert not has_table_privilege('service_role','village.service_bank_sms_cache','SELECT');
  perform pg_temp.rent('270121-014','현장 고객',13000);
  begin
    perform village.service_bank_sms((select auth_id from village.return_staff where staff_key='lee'),'270121-014','');
    raise exception 'off shift';
  exception when insufficient_privilege then null; end;
  assert village.service_bank_sms(a,'270121-005','') is null;
  assert village.service_bank_sms(a,'270121-999','') is null;
  select count(*) into before_count from village.payment_receipts;
  perform pg_temp.sms('현장고객',13000,'33 minutes');
  perform pg_temp.sms('현장고객',13000,'2 minutes','111111');
  perform pg_temp.sms('현장고객',13000,'1 minute','000000','출금취소');
  perform pg_temp.sms('현장고객',13000,'1 minute','000000','출금');
  perform pg_temp.sms('타인입금',13000);
  perform pg_temp.sms('다른금액',31000);
  assert village.service_bank_sms(a,'270121-014','')->'rows'='[]'::jsonb;
  assert village.service_bank_sms(a,'270121-014','타인')->'rows'='[]'::jsonb;
  assert village.service_bank_sms(a,'270121-014','다른금액')->'rows'='[]'::jsonb;
  v:=village.service_bank_sms(a,'270121-014','타인 입금');
  assert v#>>'{rows,0,named}'='false',v::text;
  insert into village.service_bank_sms_cache
    select sha256(convert_to(to_char((now()-interval '1 minute') at time zone 'Asia/Seoul','MM/DD HH24:MI')||'|13000|56000','UTF8')),
      sha256(convert_to(bank_prefix,'UTF8')),date_trunc('minute',now())-interval '1 minute',now(),13000,'현장고객'
    from village.service_bank_policy;
  insert into village.service_bank_sms_health(checked_at) values(now());
  v:=village.service_bank_sms(a,'270121-014','');
  assert v->>'mirror'='true' and jsonb_array_length(v->'rows')=1,v::text;
  perform pg_temp.sms('현장고객',13000);
  perform pg_temp.sms('현장고객',13000);
  v:=village.service_bank_sms(a,'270121-014','');
  assert jsonb_array_length(v->'rows')=1 and v#>>'{rows,0,stage}'='sms',v::text;
  assert v#>>'{rows,0,named}'='true' and v#>>'{rows,0,amount}'='13000' and v->>'review'='false',v::text;
  assert v::text not like '%잔액%' and v::text not like '%*000000%';
  assert (v#>'{rows,0}')-array['at','received','amount','sender','named','overlap','stage']='{}'::jsonb;
  assert (select count(*) from village.payment_receipts)=before_count;
  assert (select balance=13000 from village.payment_account_balances where trade_id='270121-014');
  perform pg_temp.rent('270121-015','현장고객',13000);
  receipt:=pg_temp.pay('현장고객',13000,'1 minute');
  v:=village.service_bank_sms(a,'270121-014','');
  assert v#>>'{rows,0,overlap}'='true' and v#>>'{rows,0,stage}'='ledger',v::text;
  perform village.service_bank_staff(a,'270121-015','',receipt,1,13000,'고객이 현장에서 확인한 거래번호');
  assert village.service_bank_sms(a,'270121-014','')#>>'{rows,0,stage}'='other';
  assert village.service_bank_sms(a,'270121-015','')#>>'{rows,0,stage}'='linked';
  perform pg_temp.sms('현장고객',13000,'1 minute','000000','입금',69000);
  assert jsonb_array_length(village.service_bank_sms(a,'270121-014','')->'rows')=2;
end $$;
