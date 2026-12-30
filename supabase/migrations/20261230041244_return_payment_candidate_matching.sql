-- Unrelated unmatched revenue on a multi-day rental does not identify its payer.
-- Include handover timing, early payment, split sums and the existing name/amount checks.
create or replace function village.return_notice_payment_candidate(p_id text)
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
    with unresolved as materialized (
      select r.id,r.explicit_trade_id,r.amount,r.remaining_amount,r.occurred_at,r.review_reason,
        lower(regexp_replace(coalesce(r.payer_name,''),'[[:space:]().㈜_-]','','g')) as sender
      from village.payment_receipt_balances r
      where r.occurred_at>=first_at and r.status is distinct from 'cancelled'
        and (r.status is distinct from 'active' or r.review_reason is not null or r.remaining_amount>0)
    )
    select from unresolved r
    where r.explicit_trade_id=p_id or r.amount in (due,t.amount) or r.remaining_amount in (due,t.amount)
      or strpos(r.sender,customer)>0 or r.review_reason is not null
      or r.occurred_at between t.checkout_at-interval '1 hour' and t.checkout_at+interval '1 hour'
      or r.occurred_at between t.created_at-interval '1 hour' and t.created_at+interval '1 hour'
      or r.occurred_at>=least(t.return_done_at,now())-interval '1 hour'
      or exists(select from unresolved other where other.id<>r.id and r.remaining_amount>0 and other.remaining_amount>0
        and r.remaining_amount+other.remaining_amount in (due,t.amount))
      or (r.sender<>'' and (select sum(s.remaining_amount) from unresolved s where s.sender=r.sender) in (due,t.amount))
  ) then return null; end if;
  return due;
end $$;
