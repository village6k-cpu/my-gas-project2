-- Cash and card data reach Slack, the ledger and the rental UI at different times.
-- Verify the source feeds inside the same transaction that selects the receipt.
-- This function is private, with no permission to reconcile payments.
create function village.return_notice_sources_ok(p_bank jsonb, p_completed timestamptz)
returns boolean language plpgsql stable set search_path='' as $$
declare
  kst_today date := (now() at time zone 'Asia/Seoul')::date;
  since_at timestamptz := (kst_today-27)::timestamp at time zone 'Asia/Seoul';
  checked_at timestamptz := (p_bank->>'checked')::timestamptz;
  n bigint;
  fingerprint text;
begin
  if checked_at is null or p_completed is null or checked_at < p_completed
     or checked_at not between now()-interval '90 seconds' and now()+interval '3 seconds'
     or p_bank->>'start' is distinct from to_char(kst_today-27,'YYYYMMDD')
     or p_bank->>'end' is distinct from to_char(kst_today,'YYYYMMDD') then return false; end if;

  -- The digest covers the business account, transaction ID, amount and time of
  -- every deposit. A single missing or different receipt suppresses billing.
  select count(*), encode(sha256(convert_to(string_agg(
      r.source_id||'|'||r.amount::text||'|'||to_char(r.occurred_at at time zone 'Asia/Seoul','YYYYMMDDHH24MISS'),
      E'\n' order by r.source_id collate "C"), 'UTF8')), 'hex')
    into n,fingerprint
    from village.payment_receipts r where r.source='bank' and r.occurred_at>=since_at and r.status='active';
  if n=0 or n::text is distinct from p_bank->>'count'
      or fingerprint is distinct from p_bank->>'digest' then return false; end if;

  -- An SMS can beat both the bank collection and the ledger.
  if exists(select from finance.sms_inbox s where s.created_at>=checked_at-interval '1 minute'
            and (s.raw_text like '%입금%' or s.status is distinct from 'parsed')) then return false; end if;

  -- A signed approval is visible here even while the slower Slack or ledger job is queued.
  -- Require actual recent traffic, completed writebacks, and both directions of the
  -- Toss/terminal receipt mapping. A quiet or partial feed is not proof of nonpayment.
  if not exists(select from finance.toss_webhook_inbox e
       where e.signature_ok is true and e.event_type='payment.payment.approved.v1'
         and e.created_at between now()-interval '24 hours' and now()) then return false; end if;
  if exists(
    select from finance.toss_webhook_inbox e
    left join village.payment_receipt_aliases x on x.source='toss'
      and x.source_id=(e.payload#>>'{data,payment,merchantId}')||':'||(e.payload#>>'{data,payment,id}')
    left join village.payment_receipts r on r.id=x.receipt_id
    where e.created_at>=since_at and e.event_type in ('payment.payment.approved.v1','payment.payment.cancelled.v1')
      and (e.signature_ok is not true or r.id is null
        or r.amount::text is distinct from e.payload#>>'{data,payment,amount}'
        or e.writeback->>'success' is distinct from 'true'
        or e.writeback->>'receiptId' is distinct from r.id::text
        or coalesce(e.writeback->>'status','') not in ('allocated','unmatched','duplicate','cancelled')
        or (e.event_type='payment.payment.cancelled.v1' and r.status is distinct from 'cancelled'))
  ) then return false; end if;
  if exists(
    select from village.payment_receipts r
    where r.source in ('front','toss') and r.occurred_at>=since_at and r.status='active'
      and not exists(select from finance.toss_webhook_inbox e
        where e.created_at>=since_at and e.event_type='payment.payment.approved.v1'
          and e.signature_ok is true and e.writeback->>'receiptId'=r.id::text)
  ) then return false; end if;
  return true;
end $$;

create function village.return_notice_payment_candidate(p_id text)
returns bigint language plpgsql stable set search_path='' as $$
declare
  t village.trades%rowtype;
  due bigint;
  first_at timestamptz;
  customer text;
begin
  due := village.return_notice_balance(p_id);
  if due is null then return null; end if;
  select * into t from village.trades where trade_id=p_id;
  first_at := least(t.created_at,t.checkout_at) - interval '2 days';
  if t.created_at is null or t.checkout_at is null or t.return_done_at is null
    or first_at < (((now() at time zone 'Asia/Seoul')::date-27)::timestamp at time zone 'Asia/Seoul')
    then return null; end if;
  customer := lower(regexp_replace(t.customer_name,'[[:space:]().㈜_-]','','g'));
  if coalesce(length(customer),0)<2 then return null; end if;

  -- Even without an allocation, look for third-party transfers, card prepayments,
  -- partial and combined payments. Do not allocate or change a balance here.
  if exists(
    select from village.payment_receipt_balances r
    where r.occurred_at>=first_at and r.status is distinct from 'cancelled'
      and (r.status is distinct from 'active' or r.review_reason is not null or r.remaining_amount>0)
      and (r.explicit_trade_id=p_id or r.amount in (due,t.amount) or r.remaining_amount in (due,t.amount)
        or strpos(lower(regexp_replace(coalesce(r.payer_name,''),'[[:space:]().㈜_-]','','g')),customer)>0
        or r.occurred_at>=least(t.created_at,t.checkout_at-interval '1 hour')
        or r.occurred_at>=now()-interval '1 hour')
  ) then return null; end if;
  return due;
end $$;

-- Remove the old path: even an older worker with a payment code gets a plain
-- receipt unless it supplies fresh evidence. Only one outgoing request per rental.
drop function village.claim_return_notice_variant(text,bigint,text,jsonb,text);
create function village.claim_return_notice_variant(p_id text,p_revision bigint,p_code text,p_seen jsonb,
  p_payment_code text,p_bank jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare req text; due bigint; selected text:=p_code;
begin
  req:=village.claim_return_notice(p_id,p_revision,p_code,p_seen);
  if req is null then return null; end if;
  if p_payment_code ~ '^[0-9]{12}$' and p_payment_code<>p_code and p_bank is not null then
    begin
      -- Same transaction lock as payment ingestion, reversals and allocations. Never wait to bill.
      if pg_try_advisory_xact_lock(20261020,90000) then
        perform 1 from village.payment_accounts where trade_id=p_id for share nowait;
        if found and village.return_notice_sources_ok(p_bank,(p_seen#>>'{trade,return_done_at}')::timestamptz) then
          due:=village.return_notice_payment_candidate(p_id);
        end if;
      end if;
    exception when others then due:=null;
    end;
    if due>0 then
      selected:=p_payment_code;
      update village.return_notices set code=selected,notice_balance=due
        where trade_id=p_id and request_num=req;
    end if;
  end if;
  return jsonb_build_object('request',req,'code',selected,'balance',due);
end $$;

revoke all on function village.return_notice_sources_ok(jsonb,timestamptz) from public,anon,authenticated,service_role;
revoke all on function village.return_notice_payment_candidate(text),
  village.claim_return_notice_variant(text,bigint,text,jsonb,text,jsonb) from public,anon,authenticated;
grant execute on function village.return_notice_payment_candidate(text),
  village.claim_return_notice_variant(text,bigint,text,jsonb,text,jsonb) to service_role;
