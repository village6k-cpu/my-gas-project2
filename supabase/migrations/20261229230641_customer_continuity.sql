-- Staff-only rental requests. No raw customer identity, payment details, message or profile copy.
create table village.rental_preferences (
  customer_key bytea primary key,
  revision integer not null check (revision > 0),
  pickup text not null check (pickup in ('','방문','대리 수령','퀵','택배')),
  dropoff text not null check (dropoff in ('','방문','대리 반납','퀵','택배')),
  request_note text not null check (length(request_note)<=180),
  recorded_by text not null references village.return_staff(staff_key),
  recorded_at timestamptz not null default clock_timestamp()
);
alter table village.rental_preferences enable row level security;
revoke all on village.rental_preferences from public, anon, authenticated, service_role;
grant select, insert, update on village.rental_preferences to service_role;

-- Only complete KR mobile numbers. Sheets may have dropped the first zero.
create function village.rental_mobile(raw text) returns text
language sql immutable strict security invoker set search_path='' as $$
  with normalized as (
    select regexp_replace(regexp_replace(raw,'[ ().-]','','g'), '^(0|[+]?82)?10', '010') as n
    where raw ~ '^[+]?[0-9 ().-]+$'
  )
  select n from normalized where n ~ '^010[0-9]{8}$' and n !~ '^010([0-9])\1{7}$'
    and n not in ('01012345678','01000001234')
$$;
revoke all on function village.rental_mobile(text) from public, anon, authenticated;
grant execute on function village.rental_mobile(text) to service_role;

-- Authenticated server supplies the actor. The draft inquiry path is read-only.
-- A changed trade, shared number or incomplete contact cannot carry a request across customers.
create function village.customer_continuity(
  p_actor uuid, p_trade text, p_name text, p_phone text, p_change jsonb default null
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  actor_key text;
  full_phone text := village.rental_mobile(p_phone);
  full_name text := btrim(p_name);
  identity_key bytea;
  related text[];
  shared_number boolean;
  cutoff timestamptz := now();
  prefs village.rental_preferences%rowtype;
  expected integer;
  rentals jsonb;
  proof jsonb;
  pending jsonb;
begin
  select s.staff_key into actor_key from village.return_staff s
  join village.dashboard_members m on m.user_id=s.auth_id
  where s.active and s.auth_id=p_actor;
  if actor_key is null then raise insufficient_privilege; end if;
  if full_phone is null or coalesce(length(full_name),0) not between 2 and 80
      or full_name in ('미정','미상','고객','테스트','예약자') then
    return '{"status":"incomplete"}'::jsonb;
  end if;
  if p_trade is not null then
    select least(now(), checkout_at) into cutoff from village.trades t
    where t.trade_id=p_trade and t.contract_status<>'취소'
      and btrim(t.customer_name)=full_name and village.rental_mobile(t.customer_phone)=full_phone
    for share;
    if not found then return '{"status":"changed"}'::jsonb; end if;
  elsif p_change is not null then
    raise insufficient_privilege;
  end if;

  select array_agg(t.trade_id) filter (where btrim(t.customer_name)=full_name),
    bool_or(btrim(t.customer_name) is distinct from full_name)
  into related, shared_number
  from village.trades t
  where t.contract_status<>'취소' and village.rental_mobile(t.customer_phone)=full_phone;
  if related is null then return '{"status":"none"}'::jsonb; end if;
  if shared_number then return '{"status":"shared"}'::jsonb; end if;

  identity_key := sha256(convert_to(full_phone || ':' || full_name,'UTF8'));
  if p_change is not null then
    expected := (p_change->>'revision')::integer;
    if expected is null or expected<0 or (p_change->'confirmed') is distinct from 'true'::jsonb
        or p_change->>'note' ~ '(@|[0-9]([ .()-]*[0-9]){7}|https?://)' then
      raise invalid_parameter_value;
    end if;
    -- One row per matching identity, including a cleared record. A stale tab cannot overwrite a later edit.
    if expected=0 then
      insert into village.rental_preferences(customer_key,revision,pickup,dropoff,request_note,recorded_by)
      values(identity_key,1,p_change->>'pickup',p_change->>'dropoff',btrim(p_change->>'note'),actor_key)
      on conflict do nothing;
    else
      update village.rental_preferences
      set revision=revision+1,pickup=p_change->>'pickup',dropoff=p_change->>'dropoff',
          request_note=btrim(p_change->>'note'),recorded_by=actor_key,recorded_at=clock_timestamp()
      where customer_key=identity_key and revision=expected;
    end if;
    if not found then raise serialization_failure; end if;
  end if;
  select * into prefs from village.rental_preferences where customer_key=identity_key;

  -- Never treat a booking as a previous rental until the return is confirmed.
  with recent as (
    select trade_id, checkout_at, return_at, packing_manifest as kit
    from village.trades where trade_id=any(related) and trade_id is distinct from p_trade
      and contract_status='반납완료' and return_done and checkout_at<cutoff
    order by checkout_at desc,trade_id desc limit 3
  )
  select jsonb_agg(jsonb_build_object(
    'checkout',to_char(r.checkout_at at time zone 'Asia/Seoul','YYYY.MM.DD HH24:MI'),
    'return',to_char(r.return_at at time zone 'Asia/Seoul','YYYY.MM.DD HH24:MI'),
    'items',coalesce((
      select jsonb_agg(jsonb_build_object(
        'name',coalesce(nullif(btrim(i.actual_name),''),nullif(r.kit->'deviceModels'->>i.schedule_id,''),i.name),
        'qty',coalesce(i.actual_taken_qty,i.taken_qty,i.qty),
        'component',i.is_component
      ) order by i.sort, i.schedule_id)
      from village.schedule_items i
      where i.trade_id=r.trade_id and i.removed_at is null and i.checkout_state<>'excluded'
        and coalesce(i.actual_taken_qty,i.taken_qty,i.qty)>0
        and not (coalesce(r.kit->>'phase','')='sealed' and exists (
          select 1 from jsonb_array_elements(r.kit->'sources') src
          where src->>'id'=i.schedule_id and (src->>'device') is distinct from 'true'
        ))
    ),'[]'::jsonb),
    'parts',coalesce((
      select jsonb_agg(jsonb_build_object('name',part->>'name','qty',(part->>'qty')::integer))
      from jsonb_array_elements(r.kit->'entries') part
      where r.kit->>'phase'='sealed' and part->>'checked'='true'
        and (part->>'unresolved') is distinct from 'true' and (part->>'retired') is distinct from 'true'
        and (part->>'qty')::integer>0
    ),'[]'::jsonb)
  ) order by r.checkout_at desc,r.trade_id desc) into rentals from recent r;

  -- The ledger can mark '미발행' as '발행완료'. Check the document type as well.
  select jsonb_build_object('kind',proof_type,
    'company',case when proof_type='세금계산서' and length(btrim(billing_company)) between 2 and 50
      and billing_company !~ '(@|[0-9]([ .()-]*[0-9]){5}|https?://)' then btrim(billing_company) end,
    'date',to_char(checkout_at at time zone 'Asia/Seoul','YYYY.MM.DD'))
  into proof from village.trades
  where trade_id=any(related) and trade_id is distinct from p_trade and checkout_at<cutoff
    and contract_status='반납완료' and return_done and issue_status='발행완료'
    and proof_type in ('세금계산서','현금영수증')
  order by checkout_at desc,trade_id desc limit 1;

  -- Owner-only incidents stay private. Provide a handoff signal without case descriptions.
  select jsonb_build_object(
    'followup', exists (select 1 from unnest(related) t(id) where village.open_service_promises(t.id)>0),
    'equipment', exists (select 1 from village.field_quality_followups f where f.trade_id=any(related)),
    'billing', exists (select 1 from village.trades t where t.trade_id=any(related)
       and (t.payment_warning or t.issue_status='전송실패')),
    'manager', exists (
      select 1 from village.incident_evidence e
      left join lateral (
        select state,evidence_hash from village.incident_reviews ir
        where ir.case_key=e.case_key order by revision desc limit 1
      ) last_review on true
      where e.trade_id=any(related) and (last_review.evidence_hash is distinct from e.evidence_hash
        or coalesce(last_review.state,'') not in ('해결','제외'))
    )
  ) into pending;
  return jsonb_build_object('status','ok','history',coalesce(rentals,'[]'::jsonb),
    'proof',proof,'pending',pending,'preferences',jsonb_build_object(
      'revision',coalesce(prefs.revision,0),'pickup',coalesce(prefs.pickup,''),
      'dropoff',coalesce(prefs.dropoff,''),'note',coalesce(prefs.request_note,''),
      'date',to_char(prefs.recorded_at at time zone 'Asia/Seoul','YYYY.MM.DD')
    ));
end $$;
revoke all on function village.customer_continuity(uuid,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function village.customer_continuity(uuid,text,text,text,jsonb) to service_role;
notify pgrst, 'reload schema';
