-- The staff customer database is a projection. Never change a reservation or
-- assume document verification from an old rental, customer row or discount.
alter table village.pickup_history add column legacy_count integer not null default 1 check(legacy_count>0);
create table village.customer_rentals (
  trade_id text primary key,
  subject bytea not null,
  mobile_key bytea not null,
  scheduled timestamptz not null,
  visit_day date,
  observed boolean not null,
  returned date,
  completed boolean not null,
  eligible boolean not null,
  proof jsonb
);
create index customer_rentals_subject on village.customer_rentals(subject);
create table village.customer_profiles (
  subject bytea primary key,
  mobile_key bytea not null,
  rental_count integer not null,
  legacy_count integer not null,
  earliest_day date,
  observed boolean not null,
  milestones jsonb not null,
  last_day date,
  first_eligible timestamptz,
  history boolean not null,
  incident timestamptz,
  proofs jsonb not null,
  verified jsonb,
  updated_at timestamptz not null default clock_timestamp()
);
create index customer_profiles_phone on village.customer_profiles(mobile_key);
create index customer_alert_subject on village.pickup_identity_alerts(subject);
alter table village.customer_profiles enable row level security;
alter table village.customer_rentals enable row level security;
revoke all on village.customer_profiles,village.customer_rentals from public,anon,authenticated,service_role;
grant select on village.customer_profiles,village.customer_rentals to service_role;

create function village.customer_key(p_name text,p_phone text) returns bytea
language sql immutable strict security invoker set search_path='' as $$
  select sha256(convert_to(village.rental_mobile(btrim(p_phone,E' \t\r\n'))||':'||btrim(p_name),'UTF8'))
    where length(btrim(p_name)) between 2 and 80 and btrim(p_name) not in ('미정','미상','고객','테스트','예약자')
$$;
create function village.customer_mobile_key(p_phone text) returns bytea
language sql immutable strict security invoker set search_path='' as $$
  select sha256(convert_to('pickup-mobile:'||village.rental_mobile(btrim(p_phone,E' \t\r\n')),'UTF8'))
$$;

-- One event per trade even if it is also present in the pre-rollout sheet.
-- An active reservation without a handover is worth zero. A real, pre-rollout
-- handover is retained even if the legacy system lacks a return flag.
create view village.customer_live_source with (security_invoker=true) as
select t.trade_id, village.customer_key(t.customer_name,t.customer_phone) as subject,
  village.customer_mobile_key(t.customer_phone) as mobile_key, t.checkout_at scheduled,
  case when x.dispatched then
    (case when t.setup_done_at between t.checkout_at-interval '1 day' and t.return_at
       then t.setup_done_at else t.checkout_at end at time zone 'Asia/Seoul')::date end as visit_day,
  coalesce(x.dispatched and t.setup_done_at between t.checkout_at-interval '1 day' and t.return_at,false) as observed,
  case when x.back then (case when t.return_done_at between t.checkout_at-interval '1 day' and now()+interval '1 day'
    then t.return_done_at else least(t.return_at,now()) end at time zone 'Asia/Seoul')::date end as returned,
  x.back or (x.dispatched and x.old and t.return_at<timestamptz '2027-01-01 00:00+09') as completed,
  x.dispatched and (x.old or c.revision is not null) as eligible,
  case when c.revision is not null then jsonb_build_object('proof',c.student_proof,'at',c.verified_at,
    'staff',s.display_name,'trade',t.trade_id,'scheduled',t.checkout_at,'revision',c.revision) end as proof
from village.trades t
left join village.pickup_identity_checks c on c.revision=village.pickup_revision(t)
left join village.return_staff s on s.auth_id=c.verified_by
cross join lateral (select
    coalesce(t.return_done or t.contract_status='반납완료',false) as back,
    coalesce(t.setup_done or t.return_done or t.contract_status in ('반출','반납완료'),false) as dispatched,
    t.checkout_at<timestamptz '2027-01-01 00:00+09' as old) x
where t.contract_status<>'취소' and t.checkout_at is not null
  and village.customer_key(t.customer_name,t.customer_phone) is not null;
revoke all on village.customer_live_source from public,anon,authenticated,service_role;

create function village.refresh_customer(p_key bytea) returns void language plpgsql
security invoker set search_path='' as $$
declare
  m bytea;
  issue timestamptz;
  recent jsonb;
begin
  if p_key is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(encode(p_key,'hex'),1239));
  select mobile_key into m from (
    select mobile_key from village.customer_rentals where subject=p_key
    union all select mobile_key from village.pickup_history where subject=p_key
  ) a limit 1;
  if m is null then
    delete from village.customer_profiles where subject=p_key;
    return;
  end if;
  select max(opened_at) into issue from village.pickup_identity_alerts where subject=p_key;
  select proof into recent from village.customer_rentals where subject=p_key and proof is not null
    order by (proof->>'at')::timestamptz desc limit 1;
  with archive as (
    select h.source_ref, h.rental_day, h.legacy_count
    from village.pickup_history h left join village.trades t on t.trade_id=h.source_ref
    where h.subject=p_key and (t.trade_id is null or
      (t.contract_status<>'취소' and village.customer_key(t.customer_name,t.customer_phone)=p_key
       and (t.checkout_at at time zone 'Asia/Seoul')::date=h.rental_day))
  ), activity as (
    select r.trade_id as id, r.visit_day as d,r.observed,r.returned as finished, r.completed as counted,
      case when r.eligible then r.scheduled end as prior, r.proof
    from village.customer_rentals r where r.subject=p_key
    union all
    select source_ref,rental_day,false,null,true,rental_day::timestamp at time zone 'Asia/Seoul',null
      from archive where source_ref<>'visits' and not exists(
        select 1 from village.customer_rentals r where r.trade_id=archive.source_ref and r.visit_day is not null)
  ), totals as (
    select count(distinct id) filter(where counted) n, min(d) as earliest, max(d) as latest, min(prior) as first_at,
      coalesce(jsonb_object_agg(id,proof) filter(where proof is not null),'{}'::jsonb) proofs
    from activity
  ), old as (
    select coalesce(max(legacy_count) filter(where source_ref='visits'),0) n, count(*)>0 has_history from archive
  ), ranked as (
    select a.id,coalesce(a.finished,a.d) as earned,old.n+row_number() over(order by coalesce(a.finished,a.d),a.id) as pos
    from activity a cross join old where counted
  ), tiers as (
    select coalesce(jsonb_agg(jsonb_build_object('n',pos,'rate',case when pos%10=3 then 5 else 10 end,
      'earned',earned,'source',id,'until',(earned+interval '2 months')::date) order by pos)
      filter(where pos%10 in (0,3) and earned is not null),'[]'::jsonb) as items from ranked
  )
  insert into village.customer_profiles(subject,mobile_key,rental_count,legacy_count,earliest_day,observed,milestones,last_day,first_eligible,
    history,incident,proofs,verified)
  select p_key,m,(z.n+old.n)::int,old.n,z.earliest,
    exists(select from activity where d=z.earliest and observed),tiers.items,z.latest,z.first_at,old.has_history,issue,z.proofs,recent
    from totals z cross join old cross join tiers
  on conflict(subject) do update set
    rental_count=excluded.rental_count,legacy_count=excluded.legacy_count,earliest_day=excluded.earliest_day,
    observed=excluded.observed,milestones=excluded.milestones,last_day=excluded.last_day,first_eligible=excluded.first_eligible,history=excluded.history,incident=excluded.incident,
    proofs=excluded.proofs,verified=excluded.verified,updated_at=clock_timestamp();
end $$;

insert into village.customer_rentals select * from village.customer_live_source;
do $$ declare k bytea; begin
  for k in select subject from village.pickup_history union select subject from village.customer_rentals
  loop perform village.refresh_customer(k); end loop;
end $$;

create function village.customer_changed() returns trigger language plpgsql
security definer set search_path='' as $$
declare
  tid text;
  prior_key bytea;
  next_key bytea;
  historic bytea;
begin
  if tg_table_name in ('pickup_identity_alerts','pickup_history') then
    if tg_op<>'INSERT' then prior_key:=old.subject; end if;
    if tg_op<>'DELETE' then next_key:=new.subject; end if;
  else
    tid:=case when tg_op='DELETE' then old.trade_id else new.trade_id end;
    if tg_table_name='trades' and tg_op='UPDATE' then
      if (new.customer_name,new.customer_phone,new.checkout_at,new.return_at,new.setup_done,new.setup_done_at,new.return_done,
          new.return_done_at,new.contract_status,new.discount_type) is not distinct from
         (old.customer_name,old.customer_phone,old.checkout_at,old.return_at,old.setup_done,old.setup_done_at,old.return_done,
          old.return_done_at,old.contract_status,old.discount_type) then return null; end if;
    end if;
    delete from village.customer_rentals where trade_id=tid returning subject into prior_key;
    insert into village.customer_rentals select * from village.customer_live_source where trade_id=tid
      returning subject into next_key;
    select subject into historic from village.pickup_history where source_ref=tid and source_ref<>'visits';
  end if;
  for tid in select distinct encode(k,'hex') from unnest(array[prior_key,next_key,historic]) k where k is not null order by 1
  loop perform village.refresh_customer(decode(tid,'hex')); end loop;
  return null;
end $$;
create trigger customer_rollup_trade after insert or update of customer_phone,customer_name,checkout_at,return_at,setup_done,setup_done_at,
  return_done,return_done_at,contract_status,discount_type or delete on village.trades
  for each row execute function village.customer_changed();
create trigger customer_rollup_proof after insert or update or delete on village.pickup_identity_checks
  for each row execute function village.customer_changed();
create trigger customer_rollup_alert after insert or update or delete on village.pickup_identity_alerts
  for each row execute function village.customer_changed();
create trigger customer_rollup_history after insert or update or delete on village.pickup_history
  for each row execute function village.customer_changed();

revoke all on function village.customer_key(text,text),village.customer_mobile_key(text),
  village.customer_changed(),village.refresh_customer(bytea) from public,anon,authenticated,service_role;
grant execute on function village.customer_key(text,text),village.customer_mobile_key(text) to service_role;

-- No historical scan on a staff request. A missing or shared identity cannot borrow a check.
create or replace function village.pickup_identity_state(t village.trades)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  k bytea := village.customer_key(t.customer_name,t.customer_phone);
  p village.customer_profiles;
  shared boolean := true;
  prior boolean := false;
  rev text := village.pickup_revision(t);
  own jsonb;
  summary jsonb;
  student boolean;
begin
  if t.trade_id is null or t.contract_status='취소' then return null; end if;
  select * into p from village.customer_profiles where subject=k;
  if found then
    shared := exists(select 1 from village.customer_profiles c where c.mobile_key=p.mobile_key and c.subject<>k);
    prior := not shared and (
      (p.legacy_count>0 and t.checkout_at>=timestamptz '2027-01-01 00:00+09') or
      coalesce(p.first_eligible<least(t.checkout_at,now()),false));
    own := p.proofs->t.trade_id;
    if own->>'revision' is distinct from rev then own:=null; end if;
  else
    -- A customer with no usable phone can verify this booking only.
    select jsonb_build_object('proof',c.student_proof,'at',c.verified_at,'staff',s.display_name)
      into own from village.pickup_identity_checks c left join village.return_staff s on s.auth_id=c.verified_by
      where c.revision=rev;
  end if;
  student:=p.incident is not null or coalesce(t.discount_type like '%학생%',false);
  if p.incident is not null then
    if (own->>'at')::timestamptz<p.incident or own->>'proof'='not_student' then own:=null; end if;
    if own is null and not shared then
      select v into own from jsonb_each(p.proofs) as x(id,v)
        where (v->>'at')::timestamptz>=p.incident and v->>'proof'<>'not_student'
          and (v->>'scheduled')::timestamptz<=least(t.checkout_at,now())
        order by (v->>'at')::timestamptz desc limit 1;
    end if;
  end if;
  summary:=case when shared then '{}'::jsonb else jsonb_build_object(
    'rentals',p.rental_count,'firstDay',case when p.legacy_count=0 then p.earliest_day end,
    'undated',p.legacy_count>0,'lastDay',p.last_day) end;
  if own is not null then
    return summary||jsonb_build_object('status','verified','proof',own->>'proof','at',own->>'at','staff',own->>'staff');
  end if;
  if p.incident is null and (prior or (t.checkout_at<timestamptz '2027-01-01 00:00+09'
      and (t.setup_done or t.contract_status='반출'))) then
    return summary||jsonb_build_object('status','repeat','history',coalesce(p.history,false));
  end if;
  return summary||jsonb_build_object('status','pending','revision',rev,'student',student,
    'missed',p.incident is not null,'uncertain',shared);
end $$;
