import { getInventoryAuditServiceClient } from "@/lib/server/inventoryAuditDb";

export async function serviceAccess(id:string) {
  try {
    const db = getInventoryAuditServiceClient();
    const {data,error} = await db.rpc("service_inbox", {p_actor:id,p_view:"brief",p_search:"",p_page:0});
    if(error || !data?.who) return null;
    const now = Date.parse(data.now);
    return {
      manager: data.manager === true,
      onDuty: data.shift?.staff === data.who && Date.parse(data.shift.begins) <= now && now < Date.parse(data.shift.ends)
    };
  } catch { return null; }
}

export async function invoiceAvailable(id:string, version:number, manager:boolean) {
  const db = getInventoryAuditServiceClient();
  const link=await db.from("service_links").select("task_id").eq("source_id",id)
    .eq("active",true).eq("source_version",version).maybeSingle();
  if (link.error || !link.data) return false;
  const task=await db.from("service_tasks").select("id,lane,phase,next_at").eq("id",link.data.task_id)
    .eq("kind","tax_invoice").maybeSingle();
  return !task.error && !!task.data && task.data.phase !== "closed" &&
    (task.data.lane === "staff" || (manager && task.data.lane === "archive")) &&
    (!task.data.next_at || Date.parse(task.data.next_at) <= Date.now());
}
