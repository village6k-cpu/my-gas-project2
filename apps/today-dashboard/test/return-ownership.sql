-- Isolated PostgreSQL fixture only. Never run against store data.
begin;
insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002'),('00000000-0000-0000-0000-000000000003');
insert into village.return_staff(staff_key,auth_id,display_name,manager) values
 ('one','00000000-0000-0000-0000-000000000001','직원 하나',false),
 ('two','00000000-0000-0000-0000-000000000002','직원 둘',false),
 ('manager','00000000-0000-0000-0000-000000000003','대표',true);
insert into village.trades(trade_id) values ('T1'),('T2'),('T3'),('T4'),('T5');
set local role service_role;
insert into village.packing_audit values ('T1','00000000-0000-0000-0000-000000000001','receive');
insert into village.packing_audit values ('T1','00000000-0000-0000-0000-000000000002','receive');
select village.record_return_inspection('T2','00000000-0000-0000-0000-000000000002','shift');
select village.apply_staff_return_completion('T3','return',true,now(),'반납완료',1,'00000000-0000-0000-0000-000000000001');
select village.apply_staff_return_completion('T3','return',true,now(),'반납완료',1,'00000000-0000-0000-0000-000000000002');
set local role authenticated;
set local test.uid='00000000-0000-0000-0000-000000000001';
update village.trades set return_counts='{"item":{"good":1}}' where trade_id='T2';
do $$
begin
  assert village.return_owner_cards(array['T1'])#>>'{events,0,assigned_staff}'='one';
  assert village.return_owner_cards(array['T2'])#>>'{events,0,assigned_staff}'='one';
  assert village.return_owner_cards(array['T3'])#>>'{events,0,assigned_staff}'='one';
  assert village.return_owner_cards(array['T4'])#>'{events}'='[]'::jsonb;
  perform village.transfer_return_owner('T1','one',1,'two','배터리 반납 확인');
  assert village.return_owner_cards(array['T1'])#>>'{events,0,previous_staff}'='one';
  assert village.return_owner_cards(array['T1'])#>>'{events,0,assigned_staff}'='two';
  begin
    perform village.transfer_return_owner('T1','one',1,'two','오래된 화면');
    raise exception 'stale transfer accepted';
  exception when serialization_failure then null; end;
  begin
    perform village.transfer_return_owner('T1','one',2,'one','권한 없는 변경');
    raise exception 'non-owner transfer accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform village.transfer_return_owner('T1','two',2,'one','계정 변경');
    raise exception 'wrong viewer accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform village.record_return_inspection('T4','00000000-0000-0000-0000-000000000001','shift');
    raise exception 'direct write accepted';
  exception when insufficient_privilege then null; end;
  perform village.transfer_return_owner('T4','one',0,'one','직접 담당');
end $$;
update village.trades set return_counts='{"item":{"good":1}}' where trade_id='T1';
set local test.uid='00000000-0000-0000-0000-000000000003';
do $$
begin
  assert village.return_owner_cards(array['T1'])#>>'{events,0,assigned_staff}'='two';
  perform village.transfer_return_owner('T1','manager',2,'one','대표 재배정');
  assert village.return_owner_cards(array['T1'])#>>'{events,0,changed_by}'='manager';
end $$;
set local test.uid='00000000-0000-0000-0000-000000000099';
do $$
begin
  begin
    perform village.return_owner_cards(array['T1']);
    raise exception 'unregistered reader accepted';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
