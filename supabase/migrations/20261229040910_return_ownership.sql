-- Mappings are provisioned separately from verified auth accounts, never from editable profiles.
create table village.return_staff (
  staff_key text primary key check (staff_key ~ '^[a-z_]{2,24}$'),
  auth_id uuid unique not null references auth.users(id),
  display_name text not null check (length(trim(display_name)) between 1 and 40),
  manager boolean not null default false,
  active boolean not null default true
);
create table village.return_ownership (
  trade_id text not null,
  revision integer not null check (revision > 0),
  previous_staff text references village.return_staff(staff_key),
  assigned_staff text not null references village.return_staff(staff_key),
  changed_by text references village.return_staff(staff_key),
  source text not null check (source in ('history','shift','packing','quantity','completion','claim','handover')),
  reason text not null check (length(trim(reason)) between 1 and 240),
  changed_at timestamptz not null default clock_timestamp(),
  primary key (trade_id,revision)
);
alter table village.return_staff enable row level security;
alter table village.return_ownership enable row level security;
revoke all on village.return_staff,village.return_ownership from public, anon, authenticated;
grant select on village.return_staff,village.return_ownership to service_role;

-- A trade lock serializes automatic assignment with deliberate handovers.
-- The first verified inspection can supersede a shift placeholder, never a deliberate transfer.
create function village.record_return_inspection(p_trade text,p_actor uuid,p_source text)
returns void language plpgsql security definer set search_path='' as $$
declare
  staff text;
  prior village.return_ownership%rowtype;
begin
  if p_source not in ('packing','quantity','completion','shift') then raise exception '잘못된 배정 경로'; end if;
  select staff_key into staff from village.return_staff where auth_id=p_actor and active and not manager;
  if staff is null then return; end if;
  perform 1 from village.trades where trade_id=p_trade and contract_status<>'취소' for update;
  if not found then return; end if;
  select * into prior from village.return_ownership where trade_id=p_trade order by revision desc limit 1;
  if found and (prior.source<>'shift' or p_source='shift') then return; end if;
  insert into village.return_ownership(trade_id,revision,previous_staff,assigned_staff,changed_by,source,reason)
  values(p_trade,coalesce(prior.revision,0)+1,prior.assigned_staff,staff,
    case when p_source<>'shift' then staff end,p_source,
    case p_source when 'packing' then '구성품 반납 검수 저장' when 'quantity' then '반납 수량 저장'
    when 'completion' then '반납완료 처리' else '검수 전 근무 배정' end);
end $$;
revoke all on function village.record_return_inspection(text,uuid,text) from public,anon,authenticated;
grant execute on function village.record_return_inspection(text,uuid,text) to service_role;

create function village.track_return_inspection() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='packing_audit' then
    perform village.record_return_inspection(new.trade_id,new.actor,'packing');
  elsif auth.uid() is not null then
    perform village.record_return_inspection(new.trade_id,auth.uid(),'quantity');
  end if;
  return new;
end $$;
revoke all on function village.track_return_inspection() from public,anon,authenticated;
create trigger return_owner_receive after insert on village.packing_audit
for each row when (new.action='receive') execute function village.track_return_inspection();
create trigger return_owner_quantity after update of return_counts on village.trades
for each row when (new.return_counts is distinct from old.return_counts and new.return_counts <> '{}'::jsonb)
execute function village.track_return_inspection();

-- The dashboard server passes only its authenticated user, and only a committed
-- completion can claim the trade. Replayed or superseded mutations are harmless.
create function village.apply_staff_return_completion(
  p_trade_id text,p_kind text,p_done boolean,p_done_at timestamptz,p_contract_status text,p_revision bigint,p_actor uuid
) returns jsonb language plpgsql set search_path='' as $$
declare saved jsonb;
begin
  if p_kind is distinct from 'return' or p_actor is null then raise exception '반납 담당 계정 확인 필요'; end if;
  saved := village.apply_trade_completion(p_trade_id,p_kind,p_done,p_done_at,p_contract_status,p_revision);
  if (saved->>'applied')::boolean and (saved->>'done')::boolean then
    perform village.record_return_inspection(p_trade_id,p_actor,'completion');
  end if;
  return saved;
end $$;
revoke all on function village.apply_staff_return_completion(text,text,boolean,timestamptz,text,bigint,uuid) from public,anon,authenticated;
grant execute on function village.apply_staff_return_completion(text,text,boolean,timestamptz,text,bigint,uuid) to service_role;

-- No emails or auth IDs leave this read interface.
create function village.return_owner_cards(p_ids text[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare viewer village.return_staff%rowtype;
begin
  select * into viewer from village.return_staff where auth_id=auth.uid() and active;
  if not found then raise exception '반납 담당 계정 등록 필요' using errcode='42501'; end if;
  if cardinality(p_ids)>100 then raise exception '거래 조회 범위 초과'; end if;
  return jsonb_build_object('me',viewer.staff_key,'manager',viewer.manager,
    'staff',(select jsonb_object_agg(staff_key,display_name) from village.return_staff),
    'choices',coalesce((select jsonb_agg(staff_key order by display_name) from village.return_staff where active and not manager),'[]'::jsonb),
    'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.trade_id,e.revision desc)
      from village.return_ownership e where e.trade_id=any(p_ids)),'[]'::jsonb));
end $$;
revoke all on function village.return_owner_cards(text[]) from public,anon,authenticated;
grant execute on function village.return_owner_cards(text[]) to authenticated;

create function village.transfer_return_owner(p_trade text,p_viewer text,p_expected integer,p_to text,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare viewer village.return_staff%rowtype; prior village.return_ownership%rowtype;
begin
  select * into viewer from village.return_staff where auth_id=auth.uid() and active;
  if not found or viewer.staff_key is distinct from p_viewer then
    raise exception '로그인 계정이 바뀌었습니다. 새로고침해 주세요.' using errcode='42501';
  end if;
  if p_reason is null or length(trim(p_reason)) not between 2 and 240 or p_reason !~ '[^[:space:]]' then
    raise exception '인계 사유를 2~240자로 입력해 주세요.';
  end if;
  perform 1 from village.trades where trade_id=p_trade and contract_status<>'취소' for update;
  if not found then raise exception '거래를 다시 확인해 주세요.'; end if;
  select * into prior from village.return_ownership where trade_id=p_trade order by revision desc limit 1;
  if p_expected is distinct from coalesce(prior.revision,0) then
    raise exception '담당자가 변경됐습니다. 새 이력을 확인해 주세요.' using errcode='40001';
  end if;
  if not viewer.manager and coalesce(prior.assigned_staff,p_to) is distinct from viewer.staff_key then
    raise exception '현재 담당자나 대표만 인계할 수 있습니다.' using errcode='42501';
  end if;
  if p_to=prior.assigned_staff or not exists(select 1 from village.return_staff where staff_key=p_to and active and not manager)
    then raise exception '인수할 직원을 다시 선택해 주세요.'; end if;
  insert into village.return_ownership(trade_id,revision,previous_staff,assigned_staff,changed_by,source,reason)
  values(p_trade,p_expected+1,prior.assigned_staff,p_to,viewer.staff_key,
    case when p_expected=0 then 'claim' else 'handover' end,trim(p_reason));
  return jsonb_build_object('revision',p_expected+1,'assigned',p_to);
end $$;
revoke all on function village.transfer_return_owner(text,text,integer,text,text) from public,anon,authenticated;
grant execute on function village.transfer_return_owner(text,text,integer,text,text) to authenticated;
notify pgrst,'reload schema';
