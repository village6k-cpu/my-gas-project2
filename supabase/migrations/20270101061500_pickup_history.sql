-- Private lookup for the closed pre-rollout ledger. The ongoing, indexed
-- village.trades read below sees new checkouts, corrections and cancellations
-- immediately, without a sheet request, schedule or append-only customer flag.
create table village.pickup_history (
  subject bytea not null check (octet_length(subject)=32),
  mobile_key bytea not null check (octet_length(mobile_key)=32),
  source_ref text not null,
  rental_day date,
  primary key(subject,source_ref),
  check ((source_ref='visits' and rental_day is null) or
    (source_ref ~ '^[0-9]{6}-[0-9]{3,5}$' and rental_day is not null and rental_day<date '2027-01-01'))
);
create index pickup_history_mobile_idx on village.pickup_history(mobile_key);
create unique index pickup_history_reference_idx on village.pickup_history(source_ref) where source_ref<>'visits';
alter table village.pickup_history enable row level security;
revoke all on village.pickup_history from public, anon, authenticated, service_role;
grant select on village.pickup_history to service_role;

create or replace function village.pickup_identity_state(t village.trades)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  mobile text := village.rental_mobile(btrim(t.customer_phone,E' \t\r\n'));
  person text := btrim(t.customer_name);
  rev text := village.pickup_revision(t);
  proof village.pickup_identity_checks;
  related text[];
  shared boolean;
  prior boolean := false;
  legacy_match boolean := false;
  other_name boolean;
  identity_key bytea;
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
      and village.rental_mobile(btrim(h.customer_phone,E' \t\r\n'))=mobile;
    identity_key := sha256(convert_to(mobile||':'||person,'UTF8'));
    select max(a.opened_at) into incident from village.pickup_identity_alerts a
      where a.subject=identity_key;

    -- The undated visit register was closed before rollout. Never use the
    -- current customer counter, future reservations or this trade as history.
    if t.checkout_at>=timestamptz '2027-01-01 00:00+09' then
      select coalesce(bool_or(p.subject=identity_key),false),
             coalesce(bool_or(p.subject<>identity_key),false)
        into legacy_match, other_name
        from village.pickup_history p
        left join village.trades original on original.trade_id=p.source_ref
        where p.mobile_key=sha256(convert_to('pickup-mobile:'||mobile,'UTF8'))
          and p.source_ref<>t.trade_id
          and (p.source_ref='visits' or p.rental_day<(least(t.checkout_at,now()) at time zone 'Asia/Seoul')::date)
          and (original.trade_id is null or (
            original.contract_status<>'취소' and (original.checkout_at at time zone 'Asia/Seoul')::date=p.rental_day
            and village.rental_mobile(btrim(original.customer_phone,E' \t\r\n'))=mobile
            and sha256(convert_to(mobile||':'||btrim(original.customer_name),'UTF8'))=p.subject
          ));
      shared := shared or other_name;
    end if;
    if not shared then
      -- Completed rentals before rollout remain valid history. Later, a return alone
      -- must not turn an unchecked first-time customer into a repeat customer.
      select legacy_match or exists(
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
    return jsonb_build_object('status','repeat','history',legacy_match);
  end if;
  return jsonb_build_object('status','pending','revision',rev,'student',student,
    'missed',incident is not null,'uncertain',shared is distinct from false);
end $$;

revoke all on function village.pickup_identity_state(village.trades) from public, anon, authenticated;
grant execute on function village.pickup_identity_state(village.trades) to service_role;
