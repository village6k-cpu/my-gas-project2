-- Simulated trades and payment snapshots in the isolated fixture database only.
begin;
-- Exercise both transports even if this isolated test runs at night.
create or replace function village.offer_delivery_hours() returns boolean language sql stable
security invoker set search_path='' as $$ select current_setting('test.daylight',true)='yes' $$;
set local test.daylight='yes';
do $$
declare
  actor uuid:=(select user_id from village.dashboard_members limit 1);
  k bytea:=village.customer_key('검증고객','01092928877');
  today date:=(now() at time zone 'Asia/Seoul')::date;
  info jsonb;
  booking text:='991201-971';
  later text:='991201-972';
  claim jsonb;
  job uuid;
  tpl text:='027010000030';
begin
  assert not has_function_privilege('anon','village.return_offer_for_booking(text)','execute');
  assert to_regprocedure('village.request_return_offer(text,text)') is null;
  assert not has_table_privilege('authenticated','village.return_offer_channel_jobs','select');
  assert not has_function_privilege('anon','village.claim_return_offer_channel(uuid,text)','execute');
  assert not has_table_privilege('anon','village.return_offer_requests','insert');
  insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,discount_type,contract_status,amount)
  values(booking,'검증고객','01092928877',now(),now()+interval '1 day','일반','예약',80000);
  assert village.return_offer_for_booking(booking)->>'state'='preview';
  assert not exists(select from village.return_offer_audience where trade_id=booking),'inactive gate';
  update village.return_offer_gate set enabled=true,checked_at=now(),code=tpl,template_state='pending';
  assert village.return_offer_for_booking(booking)->>'notice' is null,'preview must not show opt-in';
  assert not exists(select from village.return_offer_audience where trade_id=booking),'valid number cannot pre-enroll';
  insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,contract_status,return_done,
    return_done_at,amount,deposit_status)
    values('991201-973','확인누락','01092928879',now(),now()+interval '1 day','반납완료',true,now(),80000,'입금완료');
  assert not exists(select from village.return_offer_audience where trade_id='991201-973'),'missing pickup identity proof';
  assert village.next_return_offer_notice(tpl) is null,'not returned';
  perform village.confirm_pickup_identity(actor,booking,village.pickup_identity_cards(array[booking])->booking->>'revision',true,'not_student');
  update village.trades set setup_done=true,setup_done_at=now(),contract_status='반출',deposit_status='입금완료' where trade_id=booking;
  assert not exists(select from village.return_offer_audience where trade_id=booking),'handover and payment are insufficient before return';
  update village.trades set contract_status='반납완료',return_done=true,
    return_done_at=now()-interval '3 minutes',deposit_status='부분입금' where trade_id=booking;
  assert village.return_offer_for_booking(booking) is null,'payment incomplete';
  assert not exists(select from village.return_offer_audience where trade_id=booking),'no request on partial payment';
  assert village.next_return_offer_notice(tpl) is null,'not paid';
  update village.trades set deposit_status='입금완료' where trade_id=booking;
  info:=village.return_offer_for_booking(booking);
  assert info is not null and info->>'rate'='10' and info->>'cap'='20000' and (info->>'until')::date=today+30;
  assert not (info ?| array['source','trade','verified','proof','phone','name','staff']);
  assert not (info ? 'notice') and info->>'state'='available';
  assert village.next_return_offer_notice(null) is null;
  assert not exists(select from village.return_offer_requests),'missing settlement';
  insert into village.payment_account_balances values(booking,80000,80000,0,false,'입금완료');
  update village.trades set note_checkout='카톡 수신 거부' where trade_id=booking;
  perform village.next_return_offer_notice(null);
  assert not exists(select from village.return_offer_requests),'opt out';
  update village.trades set note_checkout=null where trade_id=booking;
  assert village.next_return_offer_notice(null) is null,'pending';
  assert village.next_return_offer_notice(null) is null,'no duplicates';
  select dispatch_id into strict job from village.return_offer_requests where state='queued';
  assert not exists(select from village.return_offer_channel_jobs),'pending cannot trigger fallback';
  update village.return_offer_gate set template_state='approved',checked_at=now()-interval '16 minutes';
  assert village.next_return_offer_notice(tpl) is null,'stale template';
  update village.return_offer_gate set checked_at=now();
  update village.payment_account_balances set balance=50,paid_amount=79950 where trade_id=booking;
  assert village.next_return_offer_notice(tpl) is null,'unpaid balance despite status';
  update village.payment_account_balances set balance=0,paid_amount=80000,needs_projection=true where trade_id=booking;
  assert village.next_return_offer_notice(tpl) is null,'stale projection';
  update village.payment_account_balances set needs_projection=false,review_required=true where trade_id=booking;
  assert village.next_return_offer_notice(tpl) is null,'settlement changed';
  update village.payment_account_balances set review_required=false where trade_id=booking;
  assert village.next_return_offer_notice('026120000124') is null,'wrong template';
  perform set_config('test.daylight','no',true);
  assert village.next_return_offer_notice(tpl) is null,'nighttime';
  perform set_config('test.daylight','yes',true);
  perform set_config('role','service_role',true);
  info:=village.next_return_offer_notice(tpl);
  assert info is not null and info->>'op'='send' and info->>'phone'='01092928877';
  assert village.next_return_offer_notice(tpl) is null,'no duplicate';
  update village.return_offer_requests set attempted_at=now()-interval '90 seconds';
  assert village.next_return_offer_notice(null)->>'op'='status','lookup only on timeout';
  assert not village.claim_return_offer_channel(job,'chat:123456'),'unknown delivery';
  update village.return_offer_requests set state='delivered';
  assert not village.claim_return_offer_channel(job,'chat:123456'),'delivered';
  update village.return_offer_requests set state='channel_ready',route_reason='delivery_failed';
  assert (select count(*) from village.return_offer_channel_jobs)=1,'confirmed failure';
  perform set_config('role','none',true);
  update village.return_offer_requests set state='queued',route_reason=null,attempted_at=null,code=null;
  update village.return_offer_gate set template_state='rejected';
  assert village.next_return_offer_notice(null) is null;
  assert (select count(*) from village.return_offer_channel_jobs)=1;
  update village.trades set deposit_status='미입금' where trade_id=booking;
  assert not village.claim_return_offer_channel(job,'chat:123456'),'eligibility changed';
  update village.trades set deposit_status='입금완료' where trade_id=booking;
  assert not village.claim_return_offer_channel(job,'preview:123456');
  assert village.claim_return_offer_channel(job,'chat:123456');
  assert not village.claim_return_offer_channel(job,'chat:123456'),'concurrent agent';
  update village.return_offer_gate set template_state='approved';
  assert village.next_return_offer_notice(tpl) is null,'no popbill after fallback';
  -- Clear the simulated notice to test eligibility independently of deduplication.
  delete from village.return_offer_requests where subject=k;
  insert into village.pickup_history(subject,mobile_key,source_ref,legacy_count) values
    (k,village.customer_mobile_key('01092928877'),'visits',3);
  assert village.return_offer_for_booking(booking) is null,'annual reset must not create a first rental';
  assert not exists(select from village.return_offer_audience where trade_id=booking),'prior customer';
  delete from village.pickup_history where subject=k;
  update village.trades set contract_status='취소' where trade_id=booking;
  assert village.return_offer_for_booking(booking) is null;
  assert not exists(select from village.return_offer_audience where trade_id=booking),'cancelled';
  update village.trades set contract_status='반납완료' where trade_id=booking;
  insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,contract_status,contract_url,amount)
   values(later,'공유번호','01092928877',now()+interval '1 day',now()+interval '2 days','예약','test',400000);
  assert village.return_offer_for_booking(booking) is null,'shared number';
  assert not exists(select from village.return_offer_audience where trade_id=booking),'ambiguous mobile';
  update village.trades set customer_name='검증고객' where trade_id=later;
  assert not exists(select from village.return_offer_audience where trade_id=later),'different signed booking';
  assert village.return_offer_for_booking(later)->>'state'='available';
  update village.customer_profiles set milestones=jsonb_set(milestones,'{0,until}',to_jsonb(today-1)) where subject=k;
  assert village.return_offer_for_booking(later) is null,'expired';
  assert not exists(select from village.return_offer_audience where trade_id=booking),'expired';
  perform village.refresh_customer(k);
  begin
    perform village.customer_claim(actor,later,'검증고객','01092928877',1,400000);
    assert false,'unreconciled';
  exception when raise_exception then null; end;
  insert into village.payment_account_balances values(later,400000,0,400000,false,'미입금');
  claim:=village.customer_claim(actor,later,'검증고객','01092928877',1,400000);
  assert claim->>'cap'='20000';
  assert not exists(select from village.return_offer_audience where trade_id=booking),'already applying';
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
  assert not exists(select from village.return_offer_audience where trade_id=booking),'already applied';
  assert not exists(select from village.return_offer_requests);
  assert village.customer_approve(later,(claim->>'claim')::uuid,380000);
  insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,contract_status,return_done,return_done_at,amount,deposit_status)
     select '991230-'||i,'검증고객','01092928877',now(),now()+interval '1 day','반납완료',true,now(),90000,'입금완료' from generate_series(901,930) i;
  assert village.customer_card(actor,null,'검증고객','01092928877')#>>'{benefits,0,state}'='applied';
  assert (select reward_count=31 and milestones='[]'::jsonb from village.customer_profiles where subject=k),'no recurring credits';
end $$;
rollback;
