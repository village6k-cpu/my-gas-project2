-- Return confirmation is independent of settlement. Only add payment instructions
-- to the single outgoing receipt when the live records agree on a positive balance.
alter table village.return_notices add column notice_balance bigint check (notice_balance > 0);

create function village.return_notice_balance(p_id text) returns bigint
language plpgsql stable set search_path='' as $$
declare
  t village.trades%rowtype;
  a village.payment_account_balances%rowtype;
  mobile text;
  notes text;
  holder text;
begin
  select * into t from village.trades where trade_id=p_id;
  if not found or t.return_done is not true or t.contract_status is distinct from '반납완료'
      or t.payment_warning is not false or t.contract_regen_pending is not false
      or nullif(btrim(t.contract_url),'') is null
      or coalesce(t.deposit_status,'') not in ('미입금','부분입금') then return null; end if;
  select * into a from village.payment_account_balances where trade_id=p_id;
  if not found or a.status is distinct from t.deposit_status or a.deposit_status is distinct from a.status
      or coalesce(a.contract_status,'') not in ('예약','반출','반납완료')
      or a.review_required is not false or a.needs_projection is not false or a.projection_error is not null
      or a.projected_revision is distinct from a.revision or a.observed_at is null
      or a.observed_at not between now()-interval '30 minutes' and now()+interval '1 minute'
      or a.billed_amount is distinct from t.amount or a.credit is distinct from 0
      or coalesce(a.balance,0)<=0 or coalesce(a.paid_amount,-1)<0
      or a.billed_amount is distinct from a.balance+a.paid_amount
      or (a.status='미입금')<>(a.paid_amount=0)
      or a.balance<>trunc(a.balance) or a.balance>9007199254740991
    then return null; end if;
  mobile:=village.rental_mobile(t.customer_phone);
  holder:=lower(regexp_replace(t.customer_name,'[[:space:]]','','g'));
  if mobile is null or coalesce(length(holder),0)<2 or a.customer_name is distinct from t.customer_name
      or (nullif(btrim(a.payer_name),'') is not null and btrim(a.payer_name)<>btrim(t.customer_name))
      or exists(select from village.service_legacy_settlements where trade_id=p_id)
    then return null; end if;

  -- Deferred billing and unresolved payment discussions suppress a request, not a return.
  select concat_ws(' ',t.note_checkout,t.note_checkin,t.packing_manifest->>'note',
    (select request_note from village.rental_preferences where customer_key=
      sha256(convert_to(mobile||':'||btrim(t.customer_name),'UTF8'))),
    (select string_agg(concat_ws(' ',i.memo_checkout,i.memo_checkin),' ') from village.schedule_items i
      where i.trade_id=p_id and i.removed_at is null),
    (select string_agg(concat_ws(' ',s.title,s.detail,s.reason),' ') from village.service_tasks s
      where s.trade_id=p_id and s.phase<>'closed'))
    into notes;
  if regexp_replace(notes,'[[:space:]]','','g') ~
      '(후불|월말|월정산|월단위|월마감|합산|한꺼번에|모아서|일괄|묶음|익월|다음달|다음주|외상|추후정산|후정산|선결제|선입금|대납|입금예정|입금완료|결제예정|결제완료|결제링크|별도정산|결제보류|청구보류|결제안내제외|청구제외|면제|무상|협찬|환불|정산완료|대조중|금액변경)'
     or exists(select from village.service_tasks s where s.trade_id=p_id and s.phase<>'closed'
          and (s.kind='payment_check' or s.lane in ('decision','legacy') or s.reason like '입금 대조%'))
     or exists(select from village.trades other where other.trade_id<>p_id and
         other.contract_status<>'취소' and village.rental_mobile(other.customer_phone)=mobile
         and (other.customer_name is distinct from t.customer_name or
          (other.deposit_status in ('미입금','부분입금') and
            other.checkout_at<=t.return_at and other.return_at>=t.checkout_at)))
    then return null; end if;

  -- Don't equate missing allocation with nonpayment. A candidate receipt only suppresses the request.
  if exists(select from village.payment_receipt_balances r
    where r.status is distinct from 'cancelled' and
      ((r.explicit_trade_id=p_id and (r.status is distinct from 'active' or r.remaining_amount>0 or r.review_reason is not null))
       or ((r.remaining_amount>0 or r.status is distinct from 'active') and
           r.occurred_at between least(t.created_at,t.checkout_at)-interval '2 days' and now()+interval '5 minutes'
           and (strpos(lower(regexp_replace(coalesce(r.payer_name,''),'[[:space:]]','','g')),holder)>0
                or (r.remaining_amount in (a.balance,a.billed_amount) and
                    (r.occurred_at>=t.checkout_at-interval '2 days' or r.source='bank')))))) then return null; end if;
  if exists(select from village.payment_allocations alloc join village.payment_receipt_balances r on r.id=alloc.receipt_id
      where alloc.trade_id=p_id and (r.remaining_amount>0 or r.status is distinct from 'active' or r.review_reason is not null))
    then return null; end if;
  return a.balance::bigint;
end $$;

-- One durable claim for both variants. Payment lookup failures must never turn into a payment request.
create function village.claim_return_notice_variant(p_id text,p_revision bigint,p_code text,p_seen jsonb,p_payment_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare req text; due bigint; selected text:=p_code;
begin
  req:=village.claim_return_notice(p_id,p_revision,p_code,p_seen);
  if req is null then return null; end if;
  if p_payment_code ~ '^[0-9]{12}$' and p_payment_code<>p_code then
    begin
      perform 1 from village.payment_accounts where trade_id=p_id for share nowait;
      if found then due:=village.return_notice_balance(p_id); end if;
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

revoke all on function village.return_notice_balance(text),
  village.claim_return_notice_variant(text,bigint,text,jsonb,text) from public,anon,authenticated;
grant execute on function village.return_notice_balance(text),
  village.claim_return_notice_variant(text,bigint,text,jsonb,text) to service_role;
