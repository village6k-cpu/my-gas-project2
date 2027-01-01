-- Synthetic rentals only, in an isolated DB. Never edit live customer balances.
begin;
do $$
declare
  actor uuid := (select s.auth_id from village.return_staff s join village.dashboard_members d on d.user_id=s.auth_id where s.active limit 1);
  k bytea := village.customer_key('고객검증','010-9090-8311');
  today date := (now() at time zone 'Asia/Seoul')::date;
  card jsonb;
  claim jsonb;
  price bigint;
begin
  assert actor is not null;
  assert not has_table_privilege('anon','village.customer_profiles','select');
  assert not has_function_privilege('authenticated','village.customer_export(text)','execute');
  insert into village.pickup_history(subject,mobile_key,source_ref,rental_day,legacy_count)
    values(k,village.customer_mobile_key('01090908311'),'visits',null,9),
      (k,village.customer_mobile_key('01090908311'),'261229-995','2026-12-29',1);
  insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,contract_status,return_done,amount,deposit_status)
    values('261229-995','고객검증','01090908311','2026-12-29 09:00+09','2026-12-30 09:00+09','반납완료',true,90000,'입금완료');
  card:=village.customer_card(actor,null,'고객검증','1090908311');
  assert card->>'rentals'='10' and card->>'points'='0' and card->>'undated'='9' and card->>'proof' is null;
  insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,contract_status,return_done,return_done_at,setup_done,setup_done_at,amount,deposit_status)
    select '991229-'||i,'고객검증','01090908311',now(),now()+interval '1 day','반납완료',true,now(),true,now(),100000,'입금완료' from generate_series(901,913) i;
  card:=village.customer_card(actor,null,'고객검증','01090908311');
  assert card->>'rentals'='23' and card->>'points'='13' and card->>'next'='20';
  assert jsonb_array_length(card->'benefits')=3 and card#>>'{benefits,0,rate}'='5' and card#>>'{benefits,1,rate}'='10';
  update village.trades set return_done=true where trade_id='991229-903';
  update village.trades set contract_status='취소' where trade_id='991229-912';
  update village.trades set deposit_status='부분입금' where trade_id='991229-911';
  update village.trades set amount=0 where trade_id='991229-910';
  update village.trades set return_done=false,contract_status='예약' where trade_id='991229-909';
  card:=village.customer_card(actor,null,'고객검증','01090908311');
  assert card->>'points'='9' and card->>'next'='10' and jsonb_array_length(card->'benefits')=1;
  insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,amount,contract_url,contract_status)
    values('991229-920','고객검증','01090908311',now()+interval '1 day',now()+interval '2 days',100000,'test','예약');
  begin
    perform village.customer_claim(actor,'991229-920','고객검증','01090908311',3,100000);
    assert false,'unreconciled payment must block';
  exception when raise_exception then null; end;
  insert into village.payment_account_balances values('991229-920',100000,0,100000,false,'미입금');
  claim:=village.customer_claim(actor,'991229-920','고객검증','01090908311',3,100000);
  assert claim->>'rate'='5';
  begin
    perform village.customer_claim(actor,'991229-920','고객검증','01090908311',3,100000);
    assert false,'double click';
  exception when raise_exception then null; end;
  assert not village.customer_approve('991229-920',(claim->>'claim')::uuid,null);
  claim:=village.customer_claim(actor,'991229-920','고객검증','01090908311',3,100000);
  update village.payment_account_balances set balance=95000,billed_amount=95000 where trade_id='991229-920';
  assert village.customer_approve('991229-920',(claim->>'claim')::uuid,95000);
  assert village.customer_approve('991229-920',(claim->>'claim')::uuid,95000);
  assert (select amount=95000 from village.trades where trade_id='991229-920');
  assert village.customer_card(actor,'991229-920','고객검증','01090908311')#>>'{benefits,0,state}'='applied';
  insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,contract_status,return_done,return_done_at,amount,deposit_status)
    values ('991229-944','첫방문검증','01090908322',now(),now()+interval '1 day','반납완료',true,now(),80000,'입금완료');
  card:=village.customer_card(actor,null,'첫방문검증','01090908322');
  assert card->>'points'='1' and card#>>'{benefits,0,state}'='later';
  assert (card#>>'{benefits,0,from}')::date=today+15 and (card#>>'{benefits,0,until}')::date=today+60;
  assert card#>>'{benefits,0,min}'='70000';
  assert village.customer_export(village.customer_export('')->>'version')->>'unchanged'='true';
end $$;
rollback;
