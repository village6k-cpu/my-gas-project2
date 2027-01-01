-- Run in a test database with the standard schema and one test dashboard_member.
begin;
insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,discount_type,contract_status)
values
 ('991230-960','원장검증','+82 10 9090 8841',now(),now()+interval '1 day','일반','예약'),
 ('991230-961','이전방문','01090908842',now(),now()+interval '1 day','일반','예약'),
 ('991230-962','첫방문검증','010-9090-8843',now()-interval '1 hour',now()+interval '1 day','일반','예약'),
 ('991230-963','첫방문검증','1090908843',now()+interval '2 day',now()+interval '3 day','일반','예약');
insert into village.pickup_history(subject,mobile_key,source_ref,rental_day) values
 (sha256(convert_to('01090908841:원장검증','UTF8')),sha256(convert_to('pickup-mobile:01090908841','UTF8')),'260101-999','2026-01-01'),
 (sha256(convert_to('01090908842:이전방문','UTF8')),sha256(convert_to('pickup-mobile:01090908842','UTF8')),'visits',null);
do $$
declare
  actor uuid := (select user_id from village.dashboard_members limit 1);
  ids text[] := array['991230-960','991230-961','991230-962','991230-963'];
  states jsonb;
begin
  assert not has_table_privilege('anon','village.pickup_history','select');
  assert not has_table_privilege('authenticated','village.pickup_history','select');
  assert not has_table_privilege('service_role','village.pickup_history','insert');
  states := village.pickup_identity_cards(ids);
  assert states->ids[1]->>'status'='repeat' and states->ids[1]->>'history'='true';
  assert states->ids[2]->>'status'='repeat' and states->ids[2]->>'history'='true';
  assert states->ids[3]->>'status'='pending' and states->ids[4]->>'status'='pending';
  update village.trades set customer_name='다른이름' where trade_id=ids[2];
  assert village.pickup_identity_cards(ids)->ids[2]->>'status'='pending', 'same number cannot waive';
  update village.trades set customer_name='이전방문',customer_phone='01090908846' where trade_id=ids[2];
  assert village.pickup_identity_cards(ids)->ids[2]->>'status'='pending', 'same name cannot waive';
  insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,return_at,contract_status)
    values ('260101-999','원장검증','01090908841','2026-01-01 10:00+09','2026-01-01 11:00+09','취소');
  assert village.pickup_identity_cards(ids)->ids[1]->>'status'='pending', 'live cancellation overrides archive';
  update village.trades set contract_status='반납완료' where trade_id='260101-999';
  insert into village.pickup_identity_alerts(trade_id,subject)
    values('260101-999',sha256(convert_to('01090908841:원장검증','UTF8')));
  states := village.pickup_identity_cards(ids);
  assert states->ids[1]->>'status'='pending' and states->ids[1]->>'student'='true', 'alert overrides history';
  begin
    perform village.lock_checked_checkout(ids[1],'setup',true,'test');
    assert false, 'unresolved alert must block';
  exception when sqlstate 'P1001' then null; end;
  perform village.confirm_pickup_identity(actor,ids[3],states->ids[3]->>'revision',true,'not_student');
  assert village.pickup_identity_cards(ids)->ids[4]->>'status'='pending', 'confirmation alone is not a pickup';
  update village.trades set setup_done=true where trade_id=ids[3];
  assert village.pickup_identity_cards(ids)->ids[4]->>'status'='repeat', 'automatic after verified pickup';
  update village.trades set setup_done=false where trade_id=ids[3];
  assert village.pickup_identity_cards(ids)->ids[4]->>'status'='pending', 'undo immediately re-evaluated';
  update village.trades set setup_done=true,customer_phone='01090908849' where trade_id=ids[3];
  assert village.pickup_identity_cards(ids)->ids[4]->>'status'='pending', 'phone correction invalidates history';
  insert into village.pickup_history(subject,mobile_key,source_ref,rental_day) values
    (sha256(convert_to('01090908842:공유번호','UTF8')),sha256(convert_to('pickup-mobile:01090908842','UTF8')),'visits',null);
  update village.trades set customer_phone='01090908842' where trade_id=ids[2];
  states := village.pickup_identity_cards(ids);
  assert states->ids[2]->>'status'='pending' and states->ids[2]->>'uncertain'='true', 'shared phone';
end $$;
rollback;
