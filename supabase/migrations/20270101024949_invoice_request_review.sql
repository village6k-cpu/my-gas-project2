-- A multi-trade draft has no single issue target. Keep the existing single-trade
-- trigger and its permissions, including its check against cancelled contracts.
create or replace function village.service_invoice_link() returns trigger
language plpgsql security definer set search_path='' as $$
declare tr text:=new.resolution_evidence#>>'{invoiceDraft,tradeId}';
begin
 if jsonb_typeof(new.resolution_evidence#>'{invoiceDraft,tradeIds}')='array' then
   tr:=null;
 elsif tr is null or tr !~ '^[0-9]{6}-[0-9]{3}$' or not exists(
   select from village.trades where trade_id=tr and contract_status<>'취소') then
   return null;
 end if;
 update village.service_tasks t set trade_id=tr,version=t.version+1,changed=now()
   from village.service_links l where l.source_id=new.id and l.task_id=t.id and l.active and t.trade_id is distinct from tr;
 return null;
end $$;
revoke all on function village.service_invoice_link() from public,anon,authenticated;

-- A review only closes the work. service_act checks the assignment and shift,
-- locks the linked work, records the operator and closes the desk in this transaction.
create function village.complete_invoice_review(
 p_actor uuid, p_source uuid, p_version int, p_task uuid, p_task_version int,
 p_note text, p_review jsonb
) returns int language plpgsql security invoker set search_path='' as $$
declare w public.work_items_v2; refs text; n int; applied int;
begin
 select * into w from public.work_items_v2 where id=p_source and version=p_version
   and work_type='tax_invoice' and state in ('open','in_progress','snoozed') and pending_action='{}' for update;
 if not found or not exists (
   select from village.service_links l join village.service_tasks t on l.task_id=t.id
   where l.source_id=p_source and l.active and l.source_version=p_version and t.id=p_task
     and t.kind='tax_invoice' and t.version=p_task_version and t.phase<>'closed'
     and t.lane in ('staff','archive') and coalesce(t.next_at,now())<=now()
 ) then raise serialization_failure; end if;
 if (select count(*) from village.service_links where task_id=p_task and active)<>1 then
   raise exception '다른 요청이 함께 묶여 있습니다. 근무 후속업무에서 전체 대조하세요.';
 end if;
 select count(distinct j->>'tradeId'),string_agg(j->>'tradeId',' ' order by i) into n,refs
 from jsonb_array_elements(p_review->'trades') with ordinality as r(j,i)
 where j->>'tradeId' ~ '^[0-9]{6}-[0-9]{3}$' and j->'issued'='true'::jsonb and (j->>'amount')::bigint>0;
 if n not between 1 and 200 or n<>jsonb_array_length(p_review->'trades') then
   raise exception '모든 거래의 발행 기록을 확인하세요.';
 end if;
 perform village.service_act(p_actor,p_task,p_task_version,'checked',p_note,null);
 -- Completion clears the draft. Retain existing proof and the checked line items,
 -- without writing taxInvoice or invoking a delivery/issuance operation.
 update public.work_items_v2 set resolution_evidence=
   (coalesce(w.resolution_evidence,'{}')-'invoiceDraft'::text)||coalesce(resolution_evidence,'{}')||
   jsonb_build_object('invoiceReview',p_review,'serviceAudit',
     jsonb_build_object('note',p_note,'refs',refs,'task',p_task,'checkedAt',now()))
 where id=p_source and version=p_version+1 and state='resolved' returning version into applied;
 if not found then raise serialization_failure; end if;
 return applied;
end $$;
revoke all on function village.complete_invoice_review(uuid,uuid,int,uuid,int,text,jsonb) from public,anon,authenticated;
grant execute on function village.complete_invoice_review(uuid,uuid,int,uuid,int,text,jsonb) to service_role;
notify pgrst,'reload schema';
