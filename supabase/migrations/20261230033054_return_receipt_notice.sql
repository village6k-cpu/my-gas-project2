-- The staff completion transaction is the only producer. No scan of previous returns.
create table village.return_notice_gate (
  id boolean primary key default true check(id),
  code text not null check(code ~ '^[0-9]{12}$'), enabled_from timestamptz not null default clock_timestamp(),
  checked_at timestamptz not null default clock_timestamp()
);
create table village.return_notices (
  trade_id text primary key, revision bigint not null, binding text not null,
  code text not null, queued_at timestamptz not null default clock_timestamp(),
  next_at timestamptz not null default (clock_timestamp()+interval '90 seconds'),
  state text not null default 'queued' check(state in
    ('queued','held','void','expired','sending','accepted','unknown','failed','delivered')),
  reason text, request_num text unique, receipt text, attempted_at timestamptz, delivered_at timestamptz
);
create index return_notices_due on village.return_notices(next_at)
  where state in ('queued','held','sending','accepted');
alter table village.return_notice_gate enable row level security;
alter table village.return_notices enable row level security;
revoke all on village.return_notices,village.return_notice_gate from public,anon,authenticated;
grant select,insert,update on village.return_notices,village.return_notice_gate to service_role;

-- Only the sender calls this after checking the live account, markup and template status.
create function village.return_notice_ready(p_code text) returns timestamptz
language sql set search_path='' as $$
  insert into village.return_notice_gate as g(code) values (p_code)
    on conflict(id) do update set checked_at=clock_timestamp(),code=excluded.code,
      enabled_from=case when g.code=excluded.code then g.enabled_from else clock_timestamp() end
    returning enabled_from;
$$;

create function village.return_notice_binding(p_name text, p_phone text) returns text
language sql immutable set search_path='' as $$
  select encode(sha256(convert_to(coalesce(p_name,'')||'|'||coalesce(p_phone,''),'UTF8')),'hex');
$$;

create or replace function village.apply_staff_return_completion(
  p_trade_id text,p_kind text,p_done boolean,p_done_at timestamptz,p_contract_status text,p_revision bigint,p_actor uuid
) returns jsonb language plpgsql set search_path='' as $$
declare saved jsonb; prior village.trades%rowtype; gate village.return_notice_gate%rowtype;
begin
  if p_kind is distinct from 'return' or p_actor is null then raise exception '반납 담당 계정 확인 필요'; end if;
  select * into prior from village.trades where trade_id=p_trade_id for update;
  saved := village.apply_trade_completion(p_trade_id,p_kind,p_done,p_done_at,p_contract_status,p_revision);
  if not (saved->>'applied')::boolean then return saved; end if;
  if (saved->>'done')::boolean then
    perform village.record_return_inspection(p_trade_id,p_actor,'completion');
    select * into gate from village.return_notice_gate where id;
    if gate.code is not null and not prior.return_done and prior.contract_status not in ('취소','반납완료')
       and p_done_at>=gate.enabled_from and p_done_at between now()-interval '2 hours' and now()+interval '1 minute'
       and saved->>'contractStatus'='반납완료'
       and exists(select 1 from village.return_staff s where auth_id=p_actor and active)
       and p_trade_id ~ '^[0-9]{6}-[0-9]{3}$' then
      insert into village.return_notices as n(trade_id,revision,binding,code)
        values(p_trade_id,p_revision,village.return_notice_binding(prior.customer_name,prior.customer_phone),gate.code)
        on conflict(trade_id) do update set revision=p_revision,code=excluded.code,binding=excluded.binding,
          queued_at=clock_timestamp(),next_at=clock_timestamp()+interval '90 seconds',state='queued',reason=null
        where n.request_num is null and n.state in ('queued','held','void','expired');
    end if;
  else
    update village.return_notices set state='void',reason='반납 취소'
      where trade_id=p_trade_id and request_num is null;
  end if;
  return saved;
end $$;

-- No settlement, invoice or message history is used in the eligibility decision.
create function village.return_notice_snapshot(p_id text) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'trade', jsonb_build_object('trade_id',t.trade_id,'customer_name',t.customer_name,
      'customer_phone',t.customer_phone,'return_done',t.return_done,'return_done_at',t.return_done_at,
      'contract_status',t.contract_status,'return_counts',t.return_counts,'packing_manifest',t.packing_manifest,
      'checkout_at',t.checkout_at,'return_at',t.return_at),
    'revision',t.return_state_revision,
    'items',(select coalesce(jsonb_agg(to_jsonb(i) - 'memo_checkout' - 'memo_checkin' - 'settlement' order by i.sort,i.schedule_id),'[]')
       from village.schedule_items i where i.trade_id=t.trade_id and i.removed_at is null),
    'incident',exists(select 1 from village.field_quality_followups f where f.trade_id=t.trade_id)
      or exists(select 1 from village.incident_evidence e where e.trade_id=t.trade_id and not coalesce((
        select r.evidence_hash=e.evidence_hash and r.state in ('해결','제외') from village.incident_reviews r
        where r.case_key=e.case_key order by r.revision desc limit 1),false))
  ) from village.trades t where t.trade_id=p_id;
$$;

-- Claim once against exactly the quantities, case state, customer and revision checked by the worker.
-- If the response is lost, the next tick only looks up request_num. It never submits a second time.
create function village.claim_return_notice(p_id text,p_revision bigint,p_code text,p_seen jsonb)
returns text language plpgsql set search_path='' as $$
declare t village.trades%rowtype; request text;
begin
  select * into t from village.trades where trade_id=p_id for update;
  if not found or not t.return_done or t.contract_status is distinct from '반납완료'
    or t.return_state_revision is distinct from p_revision or t.return_done_at is null
    or t.return_done_at<now()-interval '2 hours' or t.packing_completion_until>now()
    or p_seen is distinct from village.return_notice_snapshot(p_id)
    or (p_seen->>'incident')::boolean is distinct from false
    or not exists(select 1 from village.return_notice_gate g where g.id and g.code=p_code
      and g.checked_at>now()-interval '15 minutes' and t.return_done_at>=g.enabled_from) then return null; end if;
  update village.return_notices set state='sending', request_num='VR1-'||p_id,
      attempted_at=clock_timestamp(),next_at=clock_timestamp()+interval '1 minute',reason=null
    where trade_id=p_id and revision=p_revision and code=p_code and request_num is null
      and state in ('queued','held') and next_at<=now()
      and binding=village.return_notice_binding(t.customer_name,t.customer_phone)
    returning request_num into request;
  return request;
end $$;

revoke all on function village.return_notice_ready(text),village.return_notice_binding(text,text),
  village.return_notice_snapshot(text),village.claim_return_notice(text,bigint,text,jsonb),
  village.apply_staff_return_completion(text,text,boolean,timestamptz,text,bigint,uuid) from public,anon,authenticated;
grant execute on function village.return_notice_ready(text),village.return_notice_binding(text,text),
  village.return_notice_snapshot(text),village.claim_return_notice(text,bigint,text,jsonb),
  village.apply_staff_return_completion(text,text,boolean,timestamptz,text,bigint,uuid) to service_role;

-- Existing authenticated batch lookup. Only expose delivery state, never phone or provider credentials.
create or replace function village.return_owner_cards(p_ids text[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare viewer village.return_staff%rowtype;
begin
  select * into viewer from village.return_staff where auth_id=auth.uid() and active;
  if not found then raise exception '반납 담당 계정 등록 필요' using errcode='42501'; end if;
  if cardinality(p_ids)>100 then raise exception '거래 조회 범위 초과'; end if;
  return jsonb_build_object('me',viewer.staff_key,'manager',viewer.manager,
    'staff',(select jsonb_object_agg(staff_key,display_name) from village.return_staff),
    'choices',coalesce((select jsonb_agg(staff_key order by display_name) from village.return_staff where active and not manager),'[]'::jsonb),
    'notices',coalesce((select jsonb_object_agg(n.trade_id,jsonb_build_object('state',n.state,'reason',n.reason))
      from village.return_notices n where n.trade_id=any(p_ids) and n.state<>'void'),'{}'::jsonb),
    'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.trade_id,e.revision desc)
      from village.return_ownership e where e.trade_id=any(p_ids)),'[]'::jsonb));
end $$;
