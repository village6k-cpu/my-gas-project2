create or replace function village.return_notice_sources_ok(p_bank jsonb, p_completed timestamptz)
returns boolean language plpgsql stable set search_path='' as $$
declare
  kst_today date := (now() at time zone 'Asia/Seoul')::date;
  since_at timestamptz := (kst_today-27)::timestamp at time zone 'Asia/Seoul';
  checked_at timestamptz := (p_bank->>'checked')::timestamptz;
  n bigint;
  fingerprint text;
  timeout_mode boolean := coalesce(p_bank->'timeout'='true'::jsonb, false);
  unavailable boolean := p_bank='{"timeout":true,"unavailable":true}'::jsonb;
begin
  if p_completed is null or p_bank is null then return false; end if;
  if timeout_mode then
    -- Only bank freshness can be waived, and only after the full wait.
    if p_completed > now()-interval '30 minutes' then return false; end if;
  elsif checked_at is null or checked_at < p_completed
     or checked_at not between now()-interval '90 seconds' and now()+interval '3 seconds' then
    return false;
  end if;
  if not unavailable and (p_bank->>'start' is distinct from to_char(kst_today-27,'YYYYMMDD')
     or p_bank->>'end' is distinct from to_char(kst_today,'YYYYMMDD')) then return false; end if;

  -- The digest covers the business account, transaction ID, amount and time of
  -- every deposit. A single missing or different receipt suppresses billing.
  select count(*), encode(sha256(convert_to(string_agg(
      r.source_id||'|'||r.amount::text||'|'||to_char(r.occurred_at at time zone 'Asia/Seoul','YYYYMMDDHH24MISS'),
      E'\n' order by r.source_id collate "C"), 'UTF8')), 'hex')
    into n,fingerprint
    from village.payment_receipts r where r.source='bank' and r.occurred_at>=since_at and r.status='active';
  if n=0 or (not unavailable and (n::text is distinct from p_bank->>'count'
      or fingerprint is distinct from p_bank->>'digest')) then return false; end if;

  -- An SMS can beat both the bank collection and the ledger.
  if exists(select from finance.sms_inbox s where s.created_at>=(case when timeout_mode then p_completed else checked_at end)-interval '1 minute'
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
revoke all on function village.return_notice_sources_ok(jsonb,timestamptz) from public,anon,authenticated,service_role;
