-- Group before paging. A conversation is one card; distinct actions retain
-- their own version, evidence, timer and actor. No merging via customer name.
create function village.service_inbox(p_actor uuid,p_view text,p_search text,p_page int)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me village.return_staff; result jsonb; v text; brief jsonb;
begin
 select s.* into me from village.return_staff s join village.dashboard_members m on m.user_id=s.auth_id
  where s.auth_id=p_actor and s.active;
 if not found then raise insufficient_privilege;end if;
 v:=case when p_view='home' then case when me.manager then 'decision' else 'staff' end else p_view end;
 if v not in ('staff','decision','legacy','archive','waiting','closed','brief') or p_page not between 0 and 3000
   or length(p_search)>70 then raise invalid_parameter_value;end if;
 if v in ('legacy','archive') and not me.manager then raise insufficient_privilege;end if;
 brief:=village.service_brief()||jsonb_build_object('who',me.staff_key,'manager',me.manager,'display',me.display_name,
 'view',v,'names',(select jsonb_object_agg(staff_key,display_name) from village.return_staff where active),
 'issues',(select count(*) from village.field_quality_followups));
 if v='brief' then return brief; end if;
 with filtered as materialized (
   select t.* from village.service_tasks t where
    (case when v='closed' then phase='closed' and (me.manager or lane='staff')
      when v='waiting' then lane='staff' and phase<>'closed' and next_at>now()
      else lane=v and phase<>'closed' and (v<>'staff' or coalesce(next_at,now())<=now()) end)
    and (p_search='' or strpos(lower(concat_ws(' ',title,detail,trade_id,room,reason)),lower(p_search))>0)
 ), rooms as (
   select room, min(case when priority='p0' and not historical then 0 when deadline<now() then 1
    when priority='urgent' then 2 else 3 end) urgency, min(deadline) as due, max(changed) as last_change
   from filtered group by room
 ), page as (
   select row_number() over(order by case when v='closed' then last_change end desc,
     urgency,due,room) as pos,room from rooms order by 1 limit 18 offset 18*p_page
 ), entries as (
   select p.pos, f.room,jsonb_agg(jsonb_build_object(
     'id',f.id,'v',f.version,'title',f.title,'detail',left(f.detail,800),'tip',left(f.next_step,600),
     'kind',f.kind,'actor',f.assigned,'phase',f.phase,'priority',f.priority,'old',f.historical,
     'due',f.deadline,'at',f.next_at,'note',f.reason,'tid',f.trade_id,'start',f.opened,'last',f.touched,
     'origin',f.origin,'changed',f.changed,
     'refs',(select jsonb_agg(i.first_opened_at order by i.first_opened_at) from village.service_links l
        join public.work_items_v2 i on i.id=l.source_id where l.task_id=f.id and (l.active or v='closed')),
     'history',(select jsonb_agg(to_jsonb(h) order by h.logged desc) from
       (select a.actor,a.event,a.note,a.at_time,a.logged from village.service_activity a where a.task_id=f.id
        and a.event<>'source_closed' order by seq desc limit 8) h)
    ) order by f.deadline, f.opened, f.id) as steps
    from page p join filtered f on f.room=p.room group by 1,2
 )
 select jsonb_build_object('total',(select count(*) from rooms),'count',(select count(*) from filtered),
   'cards',coalesce((select jsonb_agg(to_jsonb(entries) order by pos) from entries),'[]'::jsonb),
   'repairs',coalesce((select jsonb_agg(to_jsonb(i) order by i.due_date) from village.field_quality_followups i),'[]'::jsonb))
 into result;
 return brief||result;
end $$;
revoke all on function village.service_inbox(uuid,text,text,int) from public,anon,authenticated;
grant execute on function village.service_inbox(uuid,text,text,int) to service_role;
-- Only narrowly scoped security-definer functions write to operational tables.
revoke insert,update,delete,truncate,references,trigger on village.service_policy,village.service_tasks,village.service_shifts,
 village.service_links,village.service_activity,village.service_watch_receipts,village.service_queue from service_role;
revoke update,delete,truncate,references,trigger on village.service_legacy_settlements from service_role;
notify pgrst,'reload schema';
