-- Simulated trades and payment snapshots in the isolated fixture database only.
begin;
do $$
declare
  actor uuid:=(select user_id from village.dashboard_members limit 1);
  k bytea:=village.customer_key('검증고객','01092928877');
  today date:=(now() at time zone 'Asia/Seoul')::date;
  info jsonb;
  booking text:='991201-971';
  later text:='991201-972';
  claim jsonb;
begin
  assert not has_function_privilege('anon','village.return_offer_for_booking(text)','execute');
  insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,discount_type,contract_status,amount)
  values(booking,'검증고객','01092928877',now(),now()+interval '1 day','일반','예약',80000);
  assert village.return_offer_for_booking(booking)->>'state'='preview';
  assert not village.request_return_offer(booking,'01092928877'),'inactive gate';
  update village.return_offer_gate set enabled=true,checked_at=now(),code='026120000123';
  assert not village.request_return_offer(booking,'01092928899'),'different phone';
  assert village.request_return_offer(booking,'01092928877');
  assert not village.request_return_offer(booking,'01092928877'),'one request';
  assert village.next_return_offer_notice('026120000123') is null,'not returned';
  perform village.confirm_pickup_identity(actor,booking,village.pickup_identity_cards(array[booking])->booking->>'revision',true,'not_student');
  update village.trades set setup_done=true,setup_done_at=now(),contract_status='반납완료',return_done=true,
    return_done_at=now(),deposit_status='부분입금' where trade_id=booking;
  assert village.return_offer_for_booking(booking) is null,'payment incomplete';
  assert village.next_return_offer_notice('026120000123') is null,'not paid';
  update village.trades set deposit_status='입금완료' where trade_id=booking;
  info:=village.return_offer_for_booking(booking);
  assert info is not null and info->>'rate'='10' and info->>'cap'='20000' and (info->>'until')::date=today+30;
  assert not (info ?| array['source','trade','verified','proof','phone','name','staff']);
  assert village.next_return_offer_notice('026120000124') is null,'wrong template';
  if (now() at time zone 'Asia/Seoul')::time between time '09:00' and time '19:59' then
    info:=village.next_return_offer_notice('026120000123');
    assert info is not null and info->>'op'='send' and info->>'phone'='01092928877';
    assert village.next_return_offer_notice('026120000123') is null,'no duplicate';
    update village.return_offer_requests set attempted_at=now()-interval '90 seconds';
    assert village.next_return_offer_notice(null)->>'op'='status','lookup only on timeout';
    update village.return_offer_requests set state='delivered';
  else
    assert village.next_return_offer_notice('026120000123') is null,'nighttime';
  end if;
  insert into village.pickup_history(subject,mobile_key,source_ref,legacy_count) values
    (k,village.customer_mobile_key('01092928877'),'visits',3);
  assert village.return_offer_for_booking(booking) is null,'annual reset must not create a first rental';
  delete from village.pickup_history where subject=k;
  update village.trades set contract_status='취소' where trade_id=booking;
  assert village.return_offer_for_booking(booking) is null;
  update village.trades set contract_status='반납완료' where trade_id=booking;
  insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,contract_status,contract_url,amount)
   values(later,'공유번호','01092928877',now()+interval '1 day',now()+interval '2 days','예약','test',400000);
  assert village.return_offer_for_booking(booking) is null,'shared number';
  update village.trades set customer_name='검증고객' where trade_id=later;
  assert village.return_offer_for_booking(later)->>'state'='available';
  update village.customer_profiles set milestones=jsonb_set(milestones,'{0,until}',to_jsonb(today-1)) where subject=k;
  assert village.return_offer_for_booking(later) is null,'expired';
  perform village.refresh_customer(k);
  begin
    perform village.customer_claim(actor,later,'검증고객','01092928877',1,400000);
    assert false,'unreconciled';
  exception when raise_exception then null; end;
  insert into village.payment_account_balances values(later,400000,0,400000,false,'미입금');
  claim:=village.customer_claim(actor,later,'검증고객','01092928877',1,400000);
  assert claim->>'cap'='20000';
  assert not village.customer_approve(later,(claim->>'claim')::uuid,null);
  claim:=village.customer_claim(actor,later,'검증고객','01092928877',1,400000);
  begin
    perform village.customer_claim(actor,later,'검증고객','01092928877',1,400000);
    assert false,'double application';
  exception when raise_exception then null; end;
  update village.payment_account_balances set balance=360000,billed_amount=360000 where trade_id=later;
  begin
    perform village.customer_approve(later,(claim->>'claim')::uuid,360000);
    assert false,'over cap';
  exception when raise_exception then null; end;
  update village.payment_account_balances set balance=380000,billed_amount=380000 where trade_id=later;
  assert village.customer_approve(later,(claim->>'claim')::uuid,380000);
  assert village.return_offer_for_booking(later)->>'state'='applied';
  assert village.customer_approve(later,(claim->>'claim')::uuid,380000);
  insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,contract_status,return_done,return_done_at,amount,deposit_status)
     select '991230-'||i,'검증고객','01092928877',now(),now()+interval '1 day','반납완료',true,now(),90000,'입금완료' from generate_series(901,930) i;
  assert village.customer_card(actor,null,'검증고객','01092928877')#>>'{benefits,0,state}'='applied';
  assert (select reward_count=31 and milestones='[]'::jsonb from village.customer_profiles where subject=k),'no recurring credits';
end $$;
rollback;
