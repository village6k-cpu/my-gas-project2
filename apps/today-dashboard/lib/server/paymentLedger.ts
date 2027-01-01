import { createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { gasPost } from "./gasPublic";
import { getVillageGasInternalKey } from "./gasInternalKey.mjs";

export const paymentLedgerEnabled = () => process.env.PAYMENT_LEDGER_ENABLED === "true";
export function validPaymentInternalKey(value: string | null) {
  if (!value) return false;
  const expected = getVillageGasInternalKey();
  return value.length === expected.length && timingSafeEqual(Buffer.from(value), Buffer.from(expected));
}
export function paymentDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("수납 서버 연결 설정이 없습니다.");
  return createClient(url, key, { db: { schema: "village" }, auth: { persistSession: false } });
}
type Row = Record<string, any>;
type Db = ReturnType<typeof paymentDb>;
function checked<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}
function keyFor(prefix: string, value: unknown) {
  return prefix + ":" + createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export async function allPaymentRows(table: string, db = paymentDb()): Promise<Row[]> {
  const rows: Row[] = [];
  for (let offset = 0; offset < 50000; offset += 1000) {
    const data = checked(await db.from(table).select("*").order(table.includes("account") ? "trade_id" : "id").range(offset, offset + 999));
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return rows;
  }
  throw new Error("수납 조회 범위를 초과했습니다. 관리자 확인이 필요합니다.");
}
export async function refreshPaymentAccounts(tids?: string[], supplied?: Row[], db = paymentDb(), options: { terminalLookup?: boolean } = {}) {
  let accounts = supplied;
  if (!accounts) {
    const result = await gasPost({ action: "paymentLedgerSnapshot", ...(tids ? { tids } : {}) }) as Row;
    if (result?.success !== true || !Array.isArray(result.accounts)) throw new Error(result?.error || "현재 청구액을 확인하지 못했습니다.");
    accounts = result.accounts;
  }
  if (!Array.isArray(accounts)) throw new Error("청구액 목록 오류");
  if (tids) {
    const observed = new Set(accounts.map(a => String(a.trade_id)));
    if (!options.terminalLookup && tids.some(id => !observed.has(id))) throw new Error("장부에서 예약을 찾지 못했습니다. 수납 관리에서 확인해주세요.");
    accounts = accounts.filter(a => tids.includes(String(a.trade_id)));
  }
  if (!accounts.length) return [];
  checked(await db.rpc("payment_refresh_accounts", { p_accounts: accounts }));
  // 조회 중 갱신 경합으로 잔액 뷰가 다른 스냅샷을 가리켜도 이번 시트의 완료 표시를 존중한다.
  return accounts.filter(a => !options.terminalLookup || unmarkedOrUnpaid(a.deposit_status))
    .map(a => String(a.trade_id));
}
export async function paymentBalances(tids?: string[], db = paymentDb()) {
  if (!tids) return allPaymentRows("payment_account_balances", db);
  if (!tids.length) return [];
  return checked(await db.from("payment_account_balances").select("*").in("trade_id", tids)) ?? [];
}
export function projectionItem(a: Row) {
  return { tradeId: a.trade_id, billedAmount: a.billed_amount, paidAmount: a.paid_amount,
    balance: a.balance, credit: a.credit, status: a.status, revision: a.revision,
    reviewRequired: a.review_required, method: a.payment_method === "카드" ? "카드결제" : null };
}
export async function acknowledgePaymentProjections(applied: Row[], rejected: Row[], db = paymentDb()) {
  for (const row of applied) {
    if (!row.tradeId || !Number.isSafeInteger(row.revision)) throw new Error("수납 반영 확인값 오류");
    checked(await db.from("payment_accounts").update({ projected_revision: row.revision, projection_error: null })
      .eq("trade_id", row.tradeId).eq("revision", row.revision));
  }
  for (const row of rejected) {
    checked(await db.from("payment_accounts").update({ projection_error: String(row.reason || "반영 대기") }).eq("trade_id", row.tradeId));
  }
}
export async function projectPaymentBalances(tids?: string[], db = paymentDb()) {
  const accounts = (await paymentBalances(tids, db)).filter(a => a.needs_projection && !a.review_required && a.billed_amount !== null && a.contract_status !== "취소" && a.contract_status !== "계약누락");
  if (!accounts.length) return [];
  const warnings: string[] = [];
  for (let offset = 0; offset < accounts.length; offset += 50) {
    const batch = accounts.slice(offset, offset + 50);
    try {
      const result = await gasPost({ action: "paymentLedgerProjection", items: batch.map(projectionItem) }) as Row;
      if (result?.success !== true || !Array.isArray(result.applied)) throw new Error(result?.error || "장부 반영 확인 실패");
      await acknowledgePaymentProjections(result.applied, result.rejected ?? [], db);
      for (const row of result.rejected ?? []) warnings.push(`${row.tradeId}: ${row.reason}`);
      // 직원 화면용 복사본에도 동일 잔액 상태를 반영한다. 동시 변경은 revision 재조회로 보호한다.
      for (const applied of result.applied) {
        const current = (await paymentBalances([applied.tradeId], db))[0];
        if (current?.revision === applied.revision) {
          checked(await db.from("trades").update({ deposit_status: current.status }).eq("trade_id", applied.tradeId));
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      warnings.push(message);
      await acknowledgePaymentProjections([], batch.map(a => ({ tradeId: a.trade_id, reason: message })), db);
      break; // 원본/배분은 커밋되어 있다. 실패는 다음 동기화에서 재시도한다.
    }
  }
  return warnings;
}
function normalizedName(value: unknown) { return String(value ?? "").replace(/[\s()㈜.\-_]/g, "").toLowerCase(); }
export function receiptCandidates(receipt: Row, accounts: Row[]) {
  const name = normalizedName(receipt.payer_name);
  const at = Date.parse(receipt.occurred_at);
  return accounts.filter(a => {
    if (a.review_required || a.billed_amount == null || a.balance <= 0 || ["취소", "계약누락"].includes(a.contract_status)) return false;
    if (receipt.source === "bank") {
      return [a.payer_name, a.customer_name].some(v => {
        const candidate = normalizedName(v);
        return candidate.length >= 2 && name.includes(candidate);
      });
    }
    const checkout = Date.parse(a.checkout_at ?? "");
    return a.balance === receipt.remaining_amount && Number.isFinite(checkout) && Math.abs(at - checkout) <= 2 * 86400000;
  });
}
// Bank allocation is serialized with all other payment mutations in PostgreSQL.
// The same policy runs on import and on retry. Never infer payment from SMS.
export async function reconcileBank(db = paymentDb(), project = true) {
  const result = checked(await db.rpc("service_bank_sweep", { p_auto: true })) as Row;
  if (!result || !Array.isArray(result.project)) throw new Error("입금 대조 결과 미확인");
  const warnings: string[] = [];
  if (project && result.project.length) {
    warnings.push(...await projectPaymentBalances(result.project, db));
    const after = await paymentBalances(result.project, db);
    if (after.length !== result.project.length || after.some(a => a.needs_projection))
      warnings.push("수납 장부 반영 재시도 대기");
    if (!warnings.length) checked(await db.rpc("service_bank_sweep", { p_auto: false }));
  }
  return { enabled: result.enabled === true, matched: result.matched ?? 0, warnings };
}
export async function allocatePayment(input: Row, actor: string, allowOverpay = false, db = paymentDb()) {
  if (!Array.isArray(input.allocations) || typeof input.requestId !== "string" || !input.requestId.trim()) throw new Error("배분 요청 형식 오류");
  const allocations = input.allocations.map((a: Row) => ({ trade_id: String(a.tradeId ?? a.trade_id ?? "").trim(), amount: a.amount }));
  if (allocations.some((a: Row) => !a.trade_id || !Number.isSafeInteger(a.amount) || a.amount < 0)) throw new Error("배분 금액은 0원 이상의 정수여야 합니다.");
  const tids = [...new Set(allocations.map((a: Row) => a.trade_id))] as string[];
  // 제거된 연결의 상태도 갱신해야 한다.
  const before = checked(await db.from("payment_allocations").select("trade_id").eq("receipt_id", input.receiptId)) ?? [];
  const affected = [...new Set([...tids, ...before.map(a => String(a.trade_id))])];
  await refreshPaymentAccounts(affected, undefined, db);
  const result = checked(await db.rpc("payment_set_allocations", {
    p_receipt_id: input.receiptId, p_allocations: allocations,
    p_expected_revision: input.expectedRevision, p_request_id: input.requestId,
    p_actor: actor, p_note: String(input.note ?? ""), p_allow_overpay: allowOverpay,
  }));
  const syncWarnings = await projectPaymentBalances(affected, db);
  return { ...result, syncWarnings };
}
export function receiptTime(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const d = new Date(value < 100000000000 ? value * 1000 : value);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  let text = String(value ?? "").trim();
  if (/^\d{10}$|^\d{13}$/.test(text)) return receiptTime(Number(text));
  if (/^\d{14}$/.test(text)) text = `${text.slice(0,4)}-${text.slice(4,6)}-${text.slice(6,8)}T${text.slice(8,10)}:${text.slice(10,12)}:${text.slice(12,14)}+09:00`;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(text)) text = text.replace(" ", "T") + "+09:00";
  const d = new Date(text);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

/** 단말의 실제 승인 원본은 먼저 보존한다. 장부 반영 실패가 승인 원본을 지우지 않는다. */
export async function recordFrontPayment(input: Row) {
  const db = paymentDb();
  const sourceId = String(input.paymentKey ?? "").trim();
  if (!sourceId) throw new Error("결제 원본 키가 필요합니다.");
  const tradeId = String(input.tradeId ?? "").trim();
  const alias = checked(await db.from("payment_receipt_aliases").select("receipt_id,financial_identity").eq("source", "front").eq("source_id", sourceId).maybeSingle());
  const existing = alias ? checked(await db.from("payment_receipts").select("*").eq("id", alias.receipt_id).single()) as Row : null;
  const actualTime = receiptTime(input.timestamp) || receiptTime(alias?.financial_identity?.occurred_at);
  const result = await ingestPayment({ source: "front", sourceId, amount: input.paidAmount,
    occurredAt: actualTime || existing?.occurred_at || new Date().toISOString(),
    approvalNumber: input.approvalNumber || alias?.financial_identity?.approval_number || null,
    merchantId: input.merchantId || alias?.financial_identity?.merchant_id || null,
    payerName: input.customerName || "", status: input.cancelled ? "cancelled" : "active",
    reviewReason: actualTime ? null : "승인 시각 확인 필요",
    raw: { tradeId: tradeId.startsWith("manual-") ? null : tradeId, approvalTimeEstimated: !actualTime },
  }, "front_terminal", { auto: false, project: false, refresh: false }, db);
  let receipt = result.receipt;
  if (input.cancelled) {
    const tids = (receipt.allocations ?? []).map((a: Row) => a.trade_id);
    if (!tids.length && tradeId && !tradeId.startsWith("manual-")) {
      await refreshPaymentAccounts([tradeId], undefined, db);
      const account = (await paymentBalances([tradeId], db))[0];
      if (account?.opening_paid > 0 && Date.parse(receipt.occurred_at) <= Date.parse(account.baseline_at)) {
        checked(await db.rpc("payment_require_review", { p_trade_id: tradeId,
          p_request_id: `historical-cancel:${receipt.id}:${tradeId}`,
          p_note: "전환 이전 카드 승인이 취소되었습니다. 기초 수납에 포함된 금액을 확인해주세요." }));
        return { ok: true, receiptId: receipt.id, pendingReview: true,
          syncWarnings: ["기존 카드 승인 취소: 수납 관리에서 기초 수납 확인이 필요합니다."] };
      }
    }
    return { ok: true, receiptId: receipt.id, syncWarnings: await projectPaymentBalances(tids, db) };
  }
  if (tradeId && !tradeId.startsWith("manual-") && !receipt.review_reason && receipt.status === "active") {
    const allocations = receipt.allocations ?? [];
    if (allocations.length === 0 && receipt.revision === 1) {
      const expectedRevision = receipt.revision;
      const allocation = await allocatePayment({ receiptId: receipt.id, expectedRevision: receipt.revision,
        allocations: [{ tradeId, amount: receipt.amount }], requestId: `front:${sourceId}`,
        note: "단말에서 선택한 예약의 카드 승인 원본 연결" }, "front_terminal", true, db);
      receipt = checked(await db.from("payment_receipt_balances").select("*").eq("id", receipt.id).single()) as Row;
      // allocatePayment가 이미 시트 반영과 revision 대조를 마쳤다. 경고·경합 시에만 재시도.
      if (!allocation.syncWarnings.length && receipt.allocations?.length === 1 &&
          receipt.allocations[0].trade_id === tradeId && receipt.revision === expectedRevision + 1) {
        return { ok: true, receiptId: receipt.id, pendingReview: !!receipt.review_reason,
          allocatedAmount: receipt.allocated_amount, unallocatedAmount: receipt.remaining_amount, syncWarnings: [] };
      }
    } else if (allocations.length > 0 && !allocations.some((a: Row) => a.trade_id === tradeId)) {
      throw new Error("이 결제는 다른 예약에 연결되어 있습니다. 수납 관리에서 확인해주세요.");
    }
  }
  const tids = (receipt.allocations ?? []).map((a: Row) => a.trade_id);
  const syncWarnings = await projectPaymentBalances(tids, db);
  return { ok: true, receiptId: receipt.id, pendingReview: !!receipt.review_reason,
    allocatedAmount: receipt.allocated_amount, unallocatedAmount: receipt.remaining_amount, syncWarnings };
}

function unmarkedOrUnpaid(status: unknown) {
  return ["", "미입금"].includes(String(status ?? "").trim());
}

type PhoneCandidate = { trade_id: string; amount: number | null; contract_status: string };
export type TerminalRead = { tradeId: string; observedAt: string; eligible: boolean;
  revision?: { amount: number; contractStatus: string } };
// 정기 수납 동기화 한 주기를 넘기면 단말 조회에서도 원장을 다시 읽는다.
const PHONE_PREVIEW_MAX_AGE = 12 * 60_000;

// 화면 선택용. 결제 권한이나 응답을 캐시하지 않고 매번 실시간 잔액과 승인 이력을 대조한다.
async function terminalAccounts(db: Db, tids: string[], preview?: PhoneCandidate[], fresh?: TerminalRead) {
  // Only the server can supply a one-use, post-click observation. If a
  // concurrent sync won the race, repeat the authoritative read.
  if (!preview && fresh && tids.length === 1 && tids[0] === fresh.tradeId) {
    if (!fresh.eligible) return [];
    const current = await paymentBalances(tids, db);
    if (current.length === 1 && current[0].trade_id === fresh.tradeId) {
      const account = current[0];
      if (fresh.revision) {
        // A matching Drive revision proves the indexed billing and contract
        // fields are unchanged. Payment state and approvals still come from live DB.
        if (account.billed_amount === fresh.revision.amount &&
            account.contract_status === fresh.revision.contractStatus && !account.needs_projection) return current;
      } else if (Date.parse(account.observed_at) === Date.parse(fresh.observedAt)) return current;
    }
  }
  if (preview && tids.length) {
    const accounts = await paymentBalances(tids, db);
    const byId = new Map(accounts.map(a => [a.trade_id, a]));
    if (preview.length === tids.length && preview.every((trade, index) => {
      const a = byId.get(trade.trade_id);
      if (!a || trade.trade_id !== tids[index]) return false;
      const age = Date.now() - Date.parse(a.observed_at);
      return age >= 0 && age <= PHONE_PREVIEW_MAX_AGE && !a.needs_projection &&
        a.billed_amount === trade.amount && a.contract_status === trade.contract_status;
    })) return accounts;
  }
  // 승인 직전 또는 오래되거나 불일치하는 목록은 이번 시트가 확인한 거래만 사용한다.
  const currentIds = await refreshPaymentAccounts(tids, undefined, db, { terminalLookup: true });
  return paymentBalances(currentIds, db);
}

export async function getPayablePaymentBalances(tids: string[], preview?: PhoneCandidate[], fresh?: TerminalRead) {
  const db = paymentDb();
  const accounts = await terminalAccounts(db, tids, preview, fresh);
  // 현장 추가분이나 부분 수납 잔액은 직원 정산 대상이다. 단말에서는 최초 결제만 받는다.
  const unpaid = accounts.filter(a =>
    a.status === "미입금" && unmarkedOrUnpaid(a.deposit_status) && !a.review_required &&
    !["취소", "계약누락"].includes(a.contract_status) &&
    a.paid_amount === 0 && a.credit === 0 && Number.isSafeInteger(a.balance) &&
    a.balance > 0 && a.balance === a.billed_amount
  );
  if (!unpaid.length) return [];
  // 배분 대기 중이거나 이미 배분된 승인 모두 차단한다. 다른 예약의 승인은 조회하지 않는다.
  // Don't present a stale amount while a coupon write is in flight. Check in
  // parallel with receipts so the terminal never waits on Sheets for benefits.
  const ids = unpaid.map(a => a.trade_id);
  const [result, holds] = await Promise.all([
    db.from("payment_receipt_balances").select("explicit_trade_id", { count: "exact" })
      .eq("status", "active").in("explicit_trade_id", ids),
    db.from("customer_redemptions").select("trade_id,state,final_amount").in("trade_id", ids),
  ]);
  const approvals = checked(result);
  if (!approvals || approvals.length !== result.count) throw new Error("예약 승인 이력을 확인하지 못했습니다.");
  const blocked = new Set(approvals.map(r => r.explicit_trade_id));
  const discounts = new Map(checked(holds)?.map(row => [row.trade_id, row]));
  return unpaid.filter(a => {
    const discount = discounts.get(a.trade_id);
    return !blocked.has(a.trade_id) && (!discount ||
      (discount.state === "applied" && discount.final_amount === a.billed_amount));
  });
}
export async function ingestPayment(input: Row, actor: string, options: { refresh?: boolean; project?: boolean; auto?: boolean } = {}, db = paymentDb()) {
  if (!["bank", "toss", "front"].includes(input.source) || !String(input.sourceId ?? "").trim()) throw new Error("수납 원본 ID가 필요합니다.");
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error("수납액은 양수 정수여야 합니다.");
  const occurredAt = receiptTime(input.occurredAt);
  if (!occurredAt) throw new Error("승인/입금 시각을 확인할 수 없습니다.");
  const receipt = {
    source: input.source, source_id: String(input.sourceId).trim(), amount: input.amount,
    occurred_at: occurredAt, payer_name: String(input.payerName ?? ""),
    approval_number: input.approvalNumber || null, merchant_id: input.merchantId || null,
    status: input.status === "cancelled" ? "cancelled" : "active", raw: input.raw ?? {}, review_reason: input.reviewReason || null,
  };
  const result = checked(await db.rpc("payment_ingest_receipt", {
    p_receipt: receipt, p_request_id: keyFor("ingest", receipt), p_actor: actor,
  }));
  if (options.refresh !== false) await refreshPaymentAccounts(undefined, undefined, db);
  // Older terminal versions omitted timestamp. The signed provider event is
  // authoritative and can resolve only this specific missing-evidence hold.
  if (input.source === "toss") {
    checked(await db.rpc("payment_reconcile_front_approval", { p_receipt_id: result.receiptId }));
  }
  let stored = checked(await db.from("payment_receipt_balances").select("*").eq("id", result.receiptId).single()) as Row;
  const cutover = Date.parse(process.env.PAYMENT_LEDGER_CUTOVER_AT ?? "");
  const newReceipt = Number.isFinite(cutover) && Date.parse(occurredAt) >= cutover;
  if (options.auto !== false && stored.source === "bank" && stored.revision === 1 && stored.status === "active" && !stored.review_reason && stored.allocated_amount === 0 && newReceipt) {
    await reconcileBank(db, false);
    stored = checked(await db.from("payment_receipt_balances").select("*").eq("id", stored.id).single()) as Row;
  }
  const tids = (stored.allocations ?? []).map((a: Row) => a.trade_id);
  const syncWarnings = options.project === false ? [] : await projectPaymentBalances(tids, db);
  return { success: true, receiptId: stored.id, revision: stored.revision,
    status: stored.status === "cancelled" ? "cancelled" : stored.remaining_amount === 0 ? "allocated" : "unmatched",
    duplicate: result.duplicate, reviewReason: stored.review_reason, syncWarnings, receipt: stored };
}
export async function getPaymentWorkspace(search = "", refresh = true) {
  const db = paymentDb();
  if (refresh) await refreshPaymentAccounts(undefined, undefined, db);
  const pending = (await paymentBalances(undefined, db)).filter(a => a.needs_projection).slice(0, 50).map(a => a.trade_id);
  const syncWarnings = await projectPaymentBalances(pending, db);
  const [accounts, receipts] = await Promise.all([paymentBalances(undefined, db), allPaymentRows("payment_receipt_balances", db)]);
  const needle = normalizedName(search);
  const trades = accounts.map(a => ({ tradeId: a.trade_id, customerName: a.customer_name || "", billedAmount: a.billed_amount,
    paidAmount: a.paid_amount, supplyAdjustment: a.supply_adjustment ?? 0, openingPaid: a.opening_paid, reviewRequired: a.review_required,
    balance: a.balance, credit: a.credit, status: a.status, revision: a.revision }));
  const filtered = receipts.filter(r => !needle || normalizedName([r.payer_name, r.source_id, ...(r.allocations ?? []).map((a: Row) => a.trade_id)].join(" ")).includes(needle) || receiptCandidates(r, accounts).some(a => normalizedName(a.trade_id + a.customer_name).includes(needle)));
  return {
    receipts: filtered.sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at)).map(r => ({
      id: r.id, source: r.source, sourceId: r.source_id, amount: r.amount, allocatedAmount: r.allocated_amount,
      unallocatedAmount: r.remaining_amount, occurredAt: r.occurred_at, payerName: r.payer_name || "",
      status: r.status, revision: r.revision, reviewReason: r.review_reason,
      allocations: (r.allocations ?? []).map((a: Row) => ({ tradeId: a.trade_id, amount: a.amount })),
      candidates: receiptCandidates(r, accounts).map(a => a.trade_id),
    })), trades,
    counts: { unmatched: receipts.filter(r => r.status === "active" && r.remaining_amount > 0 && r.allocated_amount === 0).length,
      partial: receipts.filter(r => r.status === "active" && r.remaining_amount > 0 && r.allocated_amount > 0).length,
      credit: accounts.filter(a => a.credit > 0).length },
    syncWarnings: [...syncWarnings, ...accounts.filter(a => a.projection_error).map(a => `${a.trade_id}: ${a.projection_error}`)],
  };
}
