-- Use a test database with the dashboard schema and a synthetic dashboard member.
begin;
insert into village.trades(trade_id, customer_name, customer_phone, checkout_at, return_at, discount_type, contract_status)
values
  ('991231-980','방문테스트','010-9876-5234',now()-interval '2 hour',now()+interval '2 hour','일반','예약'),
  ('991231-981','방문테스트','+82 10 9876 5234',now()+interval '2 day',now()+interval '3 day','일반','예약'),
  ('991231-982','방문테스트','01098765234',now()-interval '4 day',now()-interval '3 day','학생','취소'),
  ('991231-983','학생테스트',null,now(),now()+interval '1 day','학생','예약'),
  ('991231-984','방문테스트','010-9876-5235',now(),now()+interval '1 day','일반','예약'),
  ('991231-985','이력테스트','010-9876-5236','2026-11-01','2026-11-02','일반','반납완료'),
  ('991231-986','이력테스트','01098765236',now(),now()+interval '1 day','일반','예약');

do $$
declare
  actor uuid := (select user_id from village.dashboard_members limit 1);
  a text := '991231-980';
  b text := '991231-981';
  st text := '991231-983';
  res jsonb;
  rev text;
begin
  assert actor is not null;
  assert not has_table_privilege('authenticated','village.pickup_identity_checks','select');
  assert not has_function_privilege('anon','village.confirm_pickup_identity(uuid,text,text,boolean,text)','execute');
  res := village.pickup_identity_cards(array[a,b,st,'991231-982','991231-986']);
  assert res->a->>'status'='pending' and res->b->>'status'='pending', 'an earlier reservation is not a pickup';
  assert not (res ? '991231-982') and res->'991231-986'->>'status'='repeat';
  assert (res->st->>'uncertain')::boolean and (res->st->>'student')::boolean;
  begin
    perform village.lock_checked_checkout(a,'setup',true,'test');
    assert false, 'must block even without a packing manifest';
  exception when sqlstate 'P1001' then null; end;
  assert not village.lock_packing_completion(a,'return',true,'test');
  assert not village.lock_packing_completion(a,'setup',false,'test');
  rev := res->st->>'revision';
  begin
    perform village.confirm_pickup_identity(null,st,rev,true,'card');
    assert false, 'dashboard membership required';
  exception when insufficient_privilege then null; end;
  begin
    perform village.confirm_pickup_identity(actor,st,rev,false,'card');
    assert false, 'ID required';
  exception when raise_exception then null; end;
  begin
    perform village.confirm_pickup_identity(actor,st,rev,true,'not_student');
    assert false, 'student evidence required';
  exception when raise_exception then null; end;
  assert village.confirm_pickup_identity(actor,st,rev,true,'enrollment')->>'status'='verified';
  assert not village.lock_checked_checkout(st,'setup',true,'test'), 'cleared, no packing lease needed';
  update village.trades set customer_name='다른 학생' where trade_id=st;
  begin
    perform village.confirm_pickup_identity(actor,st,rev,true,'card');
    assert false, 'stale form';
  exception when raise_exception then null; end;
  assert village.pickup_identity_cards(array[st])->st->>'status'='pending';

  update village.trades set setup_done=true where trade_id=a;
  insert into village.pickup_identity_alerts(trade_id,subject)
    values(a,sha256(convert_to('01098765234:방문테스트','UTF8')));
  res := village.pickup_identity_cards(array[a,b]);
  assert (res->a->>'missed')::boolean and (res->b->>'student')::boolean;
  begin
    perform village.confirm_pickup_identity(actor,b,res->b->>'revision',true,'not_student');
    assert false, 'a reported omission overrides general discount';
  exception when raise_exception then null; end;
  update village.trades set return_done=true where trade_id=a;
  assert village.pickup_identity_cards(array[b])->b->>'status'='pending', 'return cannot clear missed check';
  update village.trades set return_done=false where trade_id=a;
  rev := res->a->>'revision';
  assert village.confirm_pickup_identity(actor,a,rev,true,'card')->>'status'='verified';
  assert village.confirm_pickup_identity(actor,a,rev,true,'card')->>'status'='verified';
  assert (select count(*) from village.pickup_identity_checks where trade_id=a)=1;
  assert village.pickup_identity_cards(array[b])->b->>'status'='verified', 'corrected at return';
  res := village.pickup_identity_cards(array['991231-984'])->'991231-984';
  assert res->>'status'='pending' and not (res->>'student')::boolean, 'name alone cannot inherit a check';
  assert village.confirm_pickup_identity(actor,'991231-984',res->>'revision',true,'not_student')->>'status'='verified';
  update village.trades set customer_phone='01098765236' where trade_id='991231-984';
  assert village.pickup_identity_cards(array['991231-986'])->'991231-986'->>'status'='pending', 'shared mobile';
end $$;
rollback;
