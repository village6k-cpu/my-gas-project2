import { randomUUID } from "node:crypto";
import { gasPost } from "./gasPublic";
import { getPayablePaymentBalances, paymentDb, refreshPaymentAccounts, type TerminalRead } from "./paymentLedger";

// The phone preview and the final lookup can run on separate instances. Only
// a pending connection is shared. Each tap creates a new, single-use request.
const TABLE = "terminal_lookup_handoff";
const WAIT_MS = 15_000;
// In Seoul the post-click read normally completes in 2.5–4 s. A worker
// failure discards its ticket immediately. Only hedge a stalled connection.
const HEDGE_MS = 4_000;
const TRADE_ID = /^\d{6}-\d{3,6}$/;
const since = (ms: number) => new Date(Date.now() - ms).toISOString();
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Db = ReturnType<typeof paymentDb>;

async function discard(db: Db, ticket: string) {
  await db.from(TABLE).delete().eq("ticket", ticket).abortSignal(AbortSignal.timeout(350));
}

// Called by Apps Script over the existing authenticated internal payments route.
// This is a read-only wait. An abandoned order never triggers a sheet refresh.
export async function awaitTerminalLookup(db: Db, ticket: unknown) {
  if (typeof ticket !== "string" || !/^[0-9a-f-]{36}$/.test(ticket)) throw new Error("요청 번호 오류");
  const stop = Date.now() + WAIT_MS;
  while (Date.now() < stop) {
    const { data, error } = await db.from(TABLE).select("trade_id,request_id")
      .eq("ticket", ticket).gte("created_at", since(20_000)).abortSignal(AbortSignal.timeout(850)).maybeSingle();
    if (error) throw new Error("단말 요청 확인 불가");
    if (!data) break;
    if (data.request_id) return { success: true, requestId: data.request_id, tradeId: data.trade_id };
    await delay(225);
  }
  return { success: true };
}

// Runs after responding to the phone search. Never persist the sheet payload,
// contact details or an approval decision in the handoff table.
export async function prepareTerminalLookup(ids: string[]) {
  const trades = [...new Set(ids.filter(id => TRADE_ID.test(id)))].slice(0, 20);
  if (!trades.length) return;
  const db = paymentDb();
  // No warm Apps Script worker is needed while per-tap version checks are online.
  if (await revisionOnline(db).catch(() => false)) return;
  await db.from(TABLE).delete().lt("created_at", since(60_000));
  const pending = await db.from(TABLE).select("ticket").is("request_id", null)
    .contains("trade_ids", trades).gte("created_at", since(10_000)).limit(1);
  if (pending.error || pending.data?.length) return;
  const { data } = await db.from(TABLE).insert({ trade_ids: trades }).select("ticket").single();
  if (!data?.ticket) return;
  const ticket = data.ticket;
  let received = false;
  try {
    // tids: [] ensures that an older GAS deployment never returns a full snapshot.
    const result = await gasPost({ action: "paymentLedgerSnapshot", terminalTicket: ticket, tids: [] }) as Record<string, any>;
    if (!result?.success || !result.requestId || !trades.includes(result.tradeId) ||
        !Array.isArray(result.accounts) || result.accounts.length > 1 || !Number.isFinite(Date.parse(result.observedAt))) return;
    const account = result.accounts[0];
    if (account && (account.trade_id !== result.tradeId || account.observed_at !== result.observedAt)) return;
    const request = await db.from(TABLE).select("ticket").eq("ticket", ticket)
      .eq("request_id", result.requestId).eq("trade_id", result.tradeId).maybeSingle();
    if (!request.data) return;
    const refreshed = await refreshPaymentAccounts([result.tradeId], result.accounts, db, { terminalLookup: true });
    const eligible = refreshed.includes(result.tradeId) && Number.isSafeInteger(account?.billed_amount) &&
      account.billed_amount > 0 && !["취소", "계약누락"].includes(account.contract_status);
    const saved = await db.from(TABLE).update({ observed_at: result.observedAt, eligible })
      .eq("ticket", ticket).eq("request_id", result.requestId).select("ticket").maybeSingle();
    received = !!saved.data;
  } finally {
    if (!received) await discard(db, ticket);
  }
}

// A compare-and-set binds the check to exactly one tap. Missing, expired or
// failed preparation falls through to the normal live sheet read.
export async function claimTerminalLookup(id: string): Promise<TerminalRead | undefined> {
  if (!TRADE_ID.test(id)) return;
  const db = paymentDb();
  const requestId = randomUUID();
  const { data } = await db.from(TABLE).select("ticket,request_id,trade_id").contains("trade_ids", [id])
    .gte("created_at", since(WAIT_MS)).order("created_at", { ascending: false })
    .limit(1).abortSignal(AbortSignal.timeout(450)).maybeSingle();
  if (!data) return;
  if (data.request_id) {
    if (data.trade_id === id) return { tradeId: id, observedAt: "", eligible: false };
    return;
  }
  const ticket = data.ticket;
  const claim = await db.from(TABLE).update({ request_id: requestId, trade_id: id })
    .eq("ticket", ticket).is("request_id", null).select("ticket").abortSignal(AbortSignal.timeout(450)).maybeSingle();
  if (claim.error) return;
  if (!claim.data) return { tradeId: id, observedAt: "", eligible: false };
  try {
    const stop = Date.now() + 7_000;
    const signal = AbortSignal.timeout(7_000);
    while (Date.now() < stop) {
      const { data: result } = await db.from(TABLE).select("observed_at,eligible")
        .eq("ticket", ticket).eq("request_id", requestId).eq("trade_id", id).abortSignal(signal).maybeSingle();
      if (!result) return;
      if (typeof result.eligible === "boolean" && result.observed_at)
        return { tradeId: id, observedAt: result.observed_at, eligible: result.eligible };
      await delay(100);
    }
  } finally {
    await discard(db, ticket);
  }
}

async function revisionOnline(db: Db) {
  const {data}=await db.from("terminal_revision_health").select("ready")
    .eq("singleton",true).gte("heartbeat",since(45_000)).abortSignal(AbortSignal.timeout(300)).maybeSingle();
  return data?.ready===true;
}

// Only an internal worker can bind the unchanged sheet versions to this tap.
// The preview, older challenges and client input are never revision evidence.
export async function readTerminalRevision(id: string): Promise<TerminalRead | undefined> {
  if (!TRADE_ID.test(id)) return;
  const db=paymentDb(), ticket=randomUUID();
  const signal=AbortSignal.timeout(1250);
  const {data:stage,error}=await db.rpc("open_terminal_revision",{p_trade:id,p_id:ticket}).abortSignal(signal);
  if(error || stage==="offline") return;
  if(stage==="busy") return {tradeId:id,observedAt:"",eligible:false};
  if(stage!=="waiting") return;
  // Wait for the metadata round trip without occupying a database connection.
  await delay(270);
  while(!signal.aborted) {
    const result=await db.from("terminal_revision_checks").select("id,trade_id,checked,amount,contract_status")
      .eq("id",ticket).eq("trade_id",id).abortSignal(signal).maybeSingle();
    const r=result.data;
    if(result.error || !r || r.id!==ticket || r.trade_id!==id || r.checked===false) return;
    if(r.checked===true) {
      if(!Number.isSafeInteger(r.amount) || r.amount<=0 || !r.contract_status ||
         ["취소","계약누락"].includes(r.contract_status)) return;
      return {tradeId:id,observedAt:"",eligible:true,
        revision:{amount:r.amount,contractStatus:r.contract_status}};
    }
    await delay(26);
  }
}

// Do not wait for a disconnected warm worker and then start another full GAS
// round trip. Both contenders must read the ledger after this request began.
export async function checkTerminalReservation(id: string) {
  const version=await readTerminalRevision(id).catch(() => undefined);
  if(version) {
    if(!version.eligible) return {balances:[],source:"busy"};
    const balances=await getPayablePaymentBalances([id],undefined,version);
    return {balances,source:"revision"};
  }
  const prepared = claimTerminalLookup(id).catch(() => undefined);
  const direct = async () => ({ balances: await getPayablePaymentBalances([id]), source: "direct" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const delayed = new Promise<"slow">(resolve => { timer = setTimeout(() => resolve("slow"), HEDGE_MS); });
  const first = await Promise.race([prepared, delayed]);
  clearTimeout(timer);
  if (!first) return direct();
  if (first !== "slow") return { balances: await getPayablePaymentBalances([id], undefined, first), source: "prepared" };
  const fallback = direct();
  return Promise.race([fallback, prepared.then(async read => read
    ? { balances: await getPayablePaymentBalances([id], undefined, read), source: "prepared-overlap" }
    : fallback)]);
}
