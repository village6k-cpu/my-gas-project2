-- Staff attest to what they saw. Do not store document numbers, images or free text.
create table village.pickup_identity_checks (
  revision text primary key,
  trade_id text not null,
  student_proof text not null check (student_proof in ('card','enrollment','not_student')),
  verified_by uuid not null,
  verified_at timestamptz not null default clock_timestamp()
);
create index pickup_identity_trade_idx on village.pickup_identity_checks(trade_id);

-- A missed student check can be reported even when the booking has a general rate.
-- Only the original customer can carry it forward. No alert grants clearance.
create table village.pickup_identity_alerts (
  trade_id text primary key,
  subject bytea not null,
  opened_at timestamptz not null default clock_timestamp()
);
alter table village.pickup_identity_checks enable row level security;
alter table village.pickup_identity_alerts enable row level security;
revoke all on village.pickup_identity_checks, village.pickup_identity_alerts from public, anon, authenticated, service_role;
grant select, insert on village.pickup_identity_checks to service_role;
grant select on village.pickup_identity_alerts to service_role;

-- Use only built-ins in the index. Ordinary dashboard writers cannot execute the
-- private mobile validator. The full validated number and name are still mandatory.
create index trades_pickup_mobile_idx on village.trades (right(regexp_replace(customer_phone,'[^0-9]','','g'),8))
  where contract_status <> '취소';

create function village.pickup_revision(t village.trades)
returns text language sql stable security invoker set search_path='' as $$
  select encode(sha256(convert_to(jsonb_build_array(t.trade_id, btrim(t.customer_name), t.customer_phone,
    extract(epoch from t.checkout_at), t.discount_type)::text,'UTF8')), 'hex')
$$;

create function village.pickup_identity_state(t village.trades)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  mobile text := village.rental_mobile(t.customer_phone);
  person text := btrim(t.customer_name);
  rev text := village.pickup_revision(t);
  proof village.pickup_identity_checks;
  related text[];
  shared boolean;
  prior boolean := false;
  incident timestamptz;
  student boolean;
begin
  if t.trade_id is null or t.contract_status='취소' then return null; end if;
  if mobile is not null and coalesce(length(person),0) between 2 and 80
     and person not in ('미정','미상','고객','테스트','예약자') then
    select array_agg(h.trade_id) filter (where btrim(h.customer_name)=person),
      bool_or(btrim(h.customer_name) is distinct from person) into related, shared
    from village.trades h where h.contract_status<>'취소'
      and right(regexp_replace(h.customer_phone,'[^0-9]','','g'),8)=right(mobile,8)
      and village.rental_mobile(h.customer_phone)=mobile;
    select max(a.opened_at) into incident from village.pickup_identity_alerts a
      where a.subject=sha256(convert_to(mobile||':'||person,'UTF8'));
    if not shared then
      -- Completed rentals before rollout remain valid history. Later, a return alone
      -- must not turn an unchecked first-time customer into a repeat customer.
      select exists(
        select 1 from village.trades h
        where h.trade_id=any(related) and h.trade_id<>t.trade_id
          and h.checkout_at<least(t.checkout_at,now())
          and (h.setup_done or h.return_done or h.contract_status in ('반출','반납완료'))
          and (h.checkout_at<timestamptz '2027-01-01 00:00+09' or exists (
            select 1 from village.pickup_identity_checks c where c.revision=village.pickup_revision(h)
          ))
      ) into prior;
    end if;
  end if;
  student := incident is not null or coalesce(t.discount_type like '%학생%',false);
  select c.* into proof from village.pickup_identity_checks c
    where c.revision=rev and (incident is null or
      (c.verified_at>=incident and c.student_proof<>'not_student'));
  if incident is not null and proof.revision is null and not shared then
    select c.* into proof from village.pickup_identity_checks c
      join village.trades h on h.trade_id=c.trade_id
      where h.trade_id=any(related) and h.checkout_at<=t.checkout_at and h.checkout_at<=now()
        and c.revision=village.pickup_revision(h)
        and c.verified_at>=incident and c.student_proof<>'not_student'
      order by c.verified_at desc limit 1;
  end if;
  if proof.revision is not null then
    return jsonb_build_object('status','verified','proof',proof.student_proof,'at',proof.verified_at,
      'staff',(select display_name from village.return_staff where auth_id=proof.verified_by));
  end if;
  if incident is null and (prior or (t.checkout_at<timestamptz '2027-01-01 00:00+09'
      and (t.setup_done or t.contract_status='반출'))) then
    return jsonb_build_object('status','repeat');
  end if;
  return jsonb_build_object('status','pending','revision',rev,'student',student,
    'missed',incident is not null,'uncertain',shared is distinct from false);
end $$;

create function village.pickup_identity_cards(p_ids text[])
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_object_agg(t.trade_id,village.pickup_identity_state(t)),'{}'::jsonb)
  from village.trades t where t.trade_id=any(p_ids) and t.contract_status<>'취소'
    and cardinality(p_ids) between 1 and 80
$$;

create function village.confirm_pickup_identity(p_actor uuid, p_trade text, p_revision text,
  p_id_checked boolean, p_proof text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  t village.trades;
  state jsonb;
begin
  if not exists(select 1 from village.dashboard_members where user_id=p_actor) then
    raise insufficient_privilege;
  end if;
  select * into strict t from village.trades where trade_id=p_trade for update;
  if t.contract_status in ('취소','반납완료') or t.return_done or p_revision is distinct from village.pickup_revision(t) then
    raise exception '예약 상태가 바뀌었습니다. 다시 조회해 주세요.';
  end if;
  state := village.pickup_identity_state(t);
  if state->>'status'='verified' then return state; end if;
  if state->>'status' is distinct from 'pending' or p_id_checked is not true or p_proof is null
     or p_proof not in ('card','enrollment','not_student')
     or ((state->>'student')::boolean and p_proof='not_student') then
    raise exception '신분증과 학생 증빙을 확인해 주세요.';
  end if;
  insert into village.pickup_identity_checks(revision,trade_id,student_proof,verified_by)
    values(p_revision,p_trade,p_proof,p_actor);
  return village.pickup_identity_state(t);
end $$;

-- This gate runs in the same request as the existing packing lease, before any GAS write.
-- A missing manifest is not an exemption. Returns and undo still use the original RPC.
create function village.lock_checked_checkout(p_trade_id text, p_kind text, p_done boolean, p_token text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare
  t village.trades;
  state jsonb;
begin
  select * into strict t from village.trades where trade_id=p_trade_id for update;
  state := village.pickup_identity_state(t);
  if state is null or coalesce(state->>'status','') not in ('verified','repeat') then
    raise exception '첫 방문 신분증과 학생 여부를 먼저 확인해 주세요.' using errcode='P1001';
  end if;
  return village.lock_packing_completion(p_trade_id,p_kind,p_done,p_token);
end $$;

revoke all on function village.pickup_revision(village.trades), village.pickup_identity_state(village.trades),
  village.pickup_identity_cards(text[]), village.confirm_pickup_identity(uuid,text,text,boolean,text),
  village.lock_checked_checkout(text,text,boolean,text) from public, anon, authenticated;
grant execute on function village.pickup_revision(village.trades), village.pickup_identity_state(village.trades),
  village.pickup_identity_cards(text[]), village.confirm_pickup_identity(uuid,text,text,boolean,text),
  village.lock_checked_checkout(text,text,boolean,text) to service_role;
notify pgrst,'reload schema';
