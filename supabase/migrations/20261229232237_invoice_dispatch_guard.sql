-- Both the local invoice monitor and the staff workbench must reserve the
-- same trade before the first external issue call. An uncertain result is
-- durable and must be checked at the provider before any retry.
create table village.service_invoice_attempts(
 trade_id text primary key references village.trades(trade_id),
 source_id uuid not null unique references public.work_items_v2(id),
 path text not null check(path in ('staff','monitor')),
 actor text not null, attempted_at timestamptz not null default now()
);
alter table village.service_invoice_attempts enable row level security;
revoke all on village.service_invoice_attempts from public,anon,authenticated,service_role;
grant select on village.service_invoice_attempts to service_role;

create function village.service_claim_invoice(p_trade text,p_source uuid,p_version int,p_actor uuid,p_path text)
returns boolean language plpgsql security definer set search_path='' as $$
declare w public.work_items_v2; task village.service_tasks; me village.return_staff; sh record;
begin
 if p_trade is null or p_trade !~ '^[0-9]{6}-[0-9]{3}$' or p_source is null or p_version is null then return false; end if;
 select * into w from public.work_items_v2 where id=p_source and version=p_version and work_type='tax_invoice'
      and state in ('open','in_progress') for update;
 if not found or (w.resolution_evidence ?| array['popbill','taxInvoice']) or
     concat_ws(' ',w.title,w.summary,w.payload->>'owner_request_summary') ~ '현금영수증' then return false;end if;
 select t.* into task from village.service_links l join village.service_tasks t on l.task_id=t.id
    where l.source_id=p_source and l.active and l.source_version=p_version and t.phase<>'closed'
      and t.lane in ('staff','archive') and coalesce(t.next_at,now())<=now() for update of t;
 if not found or task.trade_id is distinct from p_trade then return false;end if;
 if p_path='staff' and p_actor is not null then
   select * into sh from village.service_shift(now());
   select s.* into me from village.return_staff s join village.dashboard_members m on m.user_id=s.auth_id
     where s.auth_id=p_actor and s.active;
   if not found or (not me.manager and (task.lane<>'staff' or sh.begins is null or now()<sh.begins or
         task.assigned is distinct from me.staff_key or sh.staff<>me.staff_key)) then return false;end if;
 elsif p_path='monitor' and p_actor is null then
   if w.state<>'open' or task.phase<>'ready' or w.resolution_evidence?'invoiceDraft' or w.work_key like 'staff-invoice:%' then return false;end if;
 else return false;
 end if;
 if not exists(select from village.trades where trade_id=p_trade and contract_status<>'취소') or exists(
    select from public.work_items_v2 i where i.work_type='tax_invoice' and
     (i.resolution_evidence#>>'{taxInvoice,tradeId}'=p_trade or i.resolution_evidence#>'{popbill,tradeIds}' ? p_trade))
    then return false;end if;
 insert into village.service_invoice_attempts(trade_id,source_id,path,actor)
   values(p_trade,p_source,p_path,coalesce(me.staff_key,'monitor')) on conflict do nothing;
 return found;
end $$;
revoke all on function village.service_claim_invoice(text,uuid,int,uuid,text) from public,anon,authenticated;
grant execute on function village.service_claim_invoice(text,uuid,int,uuid,text) to service_role;

-- A manual evidence check must not destroy a verified receipt. For newly
-- auto-issued invoices create just the delivery step, once per receipt.
create function village.invoice_keep_proof() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.resolution_evidence?'popbill' and not (new.resolution_evidence?'popbill') then
   new.resolution_evidence:=new.resolution_evidence||jsonb_build_object('popbill',old.resolution_evidence->'popbill');
 end if;
 return new;
end $$;
revoke all on function village.invoice_keep_proof() from public,anon,authenticated;
create trigger village_invoice_keep_proof before update of resolution_evidence on public.work_items_v2
 for each row when (old.work_type='tax_invoice' and new.state='resolved') execute function village.invoice_keep_proof();

create function village.invoice_monitor_delivery() returns trigger language plpgsql security definer set search_path='' as $$
declare k text:=new.resolution_evidence#>>'{popbill,proofs,0,key}'; tr text:=new.resolution_evidence#>>'{popbill,tradeIds,0}'; sh record;
begin
 if coalesce(k,'')='' or coalesce(tr,'') !~ '^[0-9]{6}-[0-9]{3}$' then return null;end if;
 select * into sh from village.service_shift(now());
 perform village.service_intake(null,'invoice:'||md5(k),
   case when new.room_key ~ '^chat:[0-9]{5,26}$' then new.room_key else 'manual:'||new.id end,tr,'계산서 발행 후 전달 확인',
   tr||' · 자동 발행 기록이 있습니다. 재발행하지 마세요. 수신처와 전달 결과를 확인하고 고객 안내를 기록하세요.',
   least(sh.ends,greatest(sh.begins,now())+interval '15 min'),'promise');
 return null;
end $$;
revoke all on function village.invoice_monitor_delivery() from public,anon,authenticated;
create trigger village_invoice_monitor_delivery after update of resolution_evidence on public.work_items_v2
 for each row when (new.work_type='tax_invoice' and new.state='resolved' and new.resolution_evidence#>>'{popbill,auto}'='true'
   and new.resolution_evidence#>>'{popbill,proofs,0,key}' is distinct from old.resolution_evidence#>>'{popbill,proofs,0,key}')
 execute function village.invoice_monitor_delivery();
notify pgrst,'reload schema';
