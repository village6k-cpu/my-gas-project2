/**
 * 토스 프론트 플러그인 대비 — 예약 조회 API
 *
 * GET /api/lookup?phone=01012341234       (전화번호 끝 8자리 매칭)
 * GET /api/lookup?reservation=<trade_id>  (거래ID 정확매칭)
 *
 * 보안: x-lookup-token 헤더 == env LOOKUP_TOKEN (서버사이드 가드)
 * TODO: 토스 SDK 승인 후 토스 공식 인증(서명·HMAC 등)으로 교체 예정.
 *
 * village 스키마 PostgREST 노출 필요:
 *   Supabase Dashboard > Settings > API > Exposed schemas 에 'village' 추가
 *   (현재 anon 정책 proto_all 또는 lockdown.sql 실행 여부에 따라 service role 키 필요)
 */

import { after, NextRequest, NextResponse } from "next/server";
import { checkTerminalReservation, prepareTerminalLookup } from "@/lib/server/paymentLedgerHandoff";
import { createClient } from "@supabase/supabase-js";
import { gasPost } from "@/lib/server/gasPublic";
import { getPayablePaymentBalances, paymentLedgerEnabled } from "@/lib/server/paymentLedger";
import { normalizePhoneLast8 } from "@/lib/server/phoneNormalize";

export const runtime = "nodejs";
export const preferredRegion = "icn1";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

// ── 환경변수 ──────────────────────────────────────────────────────
const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const LOOKUP_TOKEN = process.env.LOOKUP_TOKEN;

// 토스 프론트 플러그인은 plugin-dev/plugin origin에서 실행되어 preflight가 발생한다.
const LOOKUP_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-lookup-token",
  "Access-Control-Max-Age": "86400",
};

function lookupJson(body: unknown, init: ResponseInit = {}): NextResponse {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store, max-age=0");
  for (const [key, value] of Object.entries(LOOKUP_CORS_HEADERS)) {
    headers.set(key, value);
  }
  return NextResponse.json(body, { ...init, headers });
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: LOOKUP_CORS_HEADERS });
}

// ── 토큰 가드 ─────────────────────────────────────────────────────
function checkToken(req: NextRequest): NextResponse | null {
  if (!LOOKUP_TOKEN) {
    return lookupJson(
      { error: "LOOKUP_TOKEN 환경변수가 설정되지 않았습니다. 서버 관리자에게 문의하세요." },
      { status: 503 }
    );
  }
  const provided = req.headers.get("x-lookup-token") ?? "";
  if (provided !== LOOKUP_TOKEN) {
    return lookupJson({ error: "인증 실패" }, { status: 401 });
  }
  return null;
}

// ── Supabase 서비스클라이언트 (village 스키마) ────────────────────
function makeServiceClient() {
  if (!SUPA_URL) return null;
  // service role 우선(RLS 우회), 없으면 anon 폴백
  const key = SERVICE_KEY ?? ANON_KEY;
  if (!key) return null;
  return createClient(SUPA_URL, key, {
    db: { schema: "village" },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// 요청마다 createClient를 새로 만들지 않도록 모듈 레벨 재사용
let serviceClient: ReturnType<typeof makeServiceClient> = null;
function getServiceClient() {
  if (!serviceClient) serviceClient = makeServiceClient();
  return serviceClient;
}

// 전화번호 조회 결과 상한 (영수증 라우트의 readLimit 패턴)
const LOOKUP_LIMIT = readLimit("TOSS_FRONT_LOOKUP_LIMIT", 200);

function readLimit(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(Math.floor(parsed), 5000);
}

// ── 응답 타입 ─────────────────────────────────────────────────────
interface LookupMatch {
  tradeId: string;
  customerName: string;
  itemSummary: string | null;
  amount: number | null;
  checkoutAt: string;
  depositStatus: string | null;
  billedAmount?: number | null;
  paidAmount?: number;
}

// ── 품목 요약 (최대 3개 + 나머지) ─────────────────────────────────
function buildItemSummary(items: Array<{ name: string }>): string | null {
  if (!items || items.length === 0) return null;
  const names = items.map((i) => i.name);
  const preview = names.slice(0, 3);
  const rest = names.length - 3;
  return rest > 0 ? `${preview.join(", ")} 외 ${rest}건` : preview.join(", ");
}

// ── 핸들러 ────────────────────────────────────────────────────────
export async function GET(req: NextRequest): Promise<NextResponse> {
  // 1) 토큰 검증
  const tokenErr = checkToken(req);
  if (tokenErr) return tokenErr;

  // 2) 파라미터 파싱
  const sp = req.nextUrl.searchParams;
  const rawPhone = sp.get("phone") ?? "";
  const reservation = sp.get("reservation") ?? "";

  if (!rawPhone && !reservation) {
    return lookupJson(
      { error: "phone 또는 reservation 파라미터가 필요합니다." },
      { status: 400 }
    );
  }

  // 3) Supabase 클라이언트 확인
  const sb = getServiceClient();
  if (!sb) {
    return lookupJson(
      { error: "Supabase 환경변수(SUPABASE_SERVICE_ROLE_KEY 또는 NEXT_PUBLIC_SUPABASE_ANON_KEY) 미설정" },
      { status: 503 }
    );
  }

  try {
    // 4) 거래 조회
    // 수납 기록이 없는 예약만 무인 결제 가능. NULL은 미기록으로 취급한다.
    const baseSelect = sb
      .from("trades")
      .select("trade_id, customer_name, customer_phone, amount, checkout_at, deposit_status, contract_status")
      .order("checkout_at", { ascending: false, nullsFirst: false })
      .order("trade_id", { ascending: false });

    type Row = {
      trade_id: string;
      customer_name: string;
      customer_phone: string | null;
      amount: number | null;
      checkout_at: string;
      deposit_status: string | null;
      contract_status: string;
      billedAmount?: number | null;
      paidAmount?: number;
    };

    let rows: Row[] = [];
    if (reservation) {
      // 거래ID 정확매칭
      const { data, error } = await baseSelect.eq("trade_id", reservation);
      if (error) throw error;
      rows = (data ?? []) as Row[];
    } else {
      // 전화번호: 서버측 끝자리 매칭 + limit
      // (구 방식의 전량 다운로드+JS 필터는 데이터 증가에 비례해 느려지고,
      //  PostgREST max-rows(기본 1000)에 걸리면 오래된 미결제 건이 조용히 누락됐다)
      // 저장 형식이 제각각(01012345678 / 010-1234-5678 / +82 10-1234-5678 등)이라
      // 어떤 표기에서도 연속으로 남는 '끝 4자리' ilike로 서버에서 좁힌 뒤,
      // 최종 확정은 기존과 동일하게 하이픈 제거 끝 8자리 비교로 한다 — 응답 형태 불변.
      const needle = normalizePhoneLast8(rawPhone);
      if (needle.length !== 8) return lookupJson({ matches: [] });
      const tail = needle.slice(-4);
      const { data, error } = await baseSelect
        .ilike("customer_phone", `%${tail}%`)
        .or('deposit_status.is.null,deposit_status.eq."",deposit_status.eq.미입금')
        .neq("contract_status", "취소") // contract_status는 not null (schema.sql)
        .limit(LOOKUP_LIMIT);
      if (error) throw error;
      rows = ((data ?? []) as Row[]).filter(
        (t) => t.customer_phone && normalizePhoneLast8(t.customer_phone) === needle
      );
    }

    // 전화번호 조회와 승인 직전 거래ID 재조회에 동일한 차단 조건을 적용한다.
    const candidates = rows.filter(
      (t) => ["", "미입금"].includes(String(t.deposit_status ?? "").trim()) &&
        !["취소", "계약누락"].includes(String(t.contract_status ?? "").trim())
    );
    if (candidates.length === 0) return lookupJson({ matches: [] });

    // 번호로 고르는 화면만 최근 동기화분을 허용한다. 단말은 승인 전에 반드시
    // reservation으로 금액을 재검증한다. 두 파라미터가 모두 있으면 재검증이 우선이다.
    const candidateIds = candidates.map(t => t.trade_id);
    const itemQuery = sb.from("schedule_items").select("trade_id, name, sort")
      .in("trade_id", candidateIds).order("sort", { ascending: true });
    type PaymentState = {
      found: boolean; canPay: boolean; amount: number | null;
      depositStatus: string; paymentMethod: string;
    };
    const trades: Row[] = [];
    const ledger = paymentLedgerEnabled();
    const [itemResult, payment] = await Promise.all([
      itemQuery,
      !ledger ? null : reservation ? checkTerminalReservation(candidateIds[0])
        : getPayablePaymentBalances(candidateIds, candidates).then(balances => ({ balances, source: "preview" })),
    ]);
    const balances = payment?.balances;
    if (balances) {
      const byId = new Map(balances.map(a => [a.trade_id, a]));
      // 잔액 뷰의 반환 순서는 보장되지 않는다. 반출일 내림차순으로 조회한 예약 순서를 유지한다.
      for (const candidate of candidates) {
        const current = byId.get(candidate.trade_id);
        if (!current) continue;
        trades.push({ ...candidate, amount: current.balance, deposit_status: current.status,
          billedAmount: current.billed_amount, paidAmount: current.paid_amount });
      }
    } else {
      const state = await gasPost({ action: "terminalPaymentState", tids: candidates.map(t => t.trade_id) }) as
        { success?: boolean; items?: Record<string, PaymentState>; error?: string } | null;
      if (!state || state.success !== true || state.error || !state.items) {
        throw new Error("현재 장부의 결제 상태를 확인하지 못했습니다. 다시 조회해주세요.");
      }
      for (const candidate of candidates) {
        const current = state.items[candidate.trade_id];
        if (!current || typeof current.found !== "boolean" || typeof current.canPay !== "boolean") {
          throw new Error("예약의 현재 결제 상태가 누락되었습니다. 다시 조회해주세요.");
        }
        if (!current.found || !current.canPay) continue;
        if (!Number.isSafeInteger(current.amount) || Number(current.amount) <= 0 ||
            !["", "미입금"].includes(current.depositStatus)) {
          throw new Error("예약의 현재 청구 금액 또는 입금 상태를 확인하지 못했습니다.");
        }
        trades.push({ ...candidate, amount: current.amount, deposit_status: current.depositStatus });
      }
    }

    if (trades.length === 0) {
      return lookupJson({ matches: [] });
    }

    const { data: items, error: itemsErr } = itemResult;
    if (itemsErr) {
      // 품목 조회 실패는 경고만 — 거래 목록은 그대로 반환
      console.warn("[lookup] schedule_items 조회 실패:", itemsErr.message);
    }

    // 6) 품목을 trade_id별로 그룹핑
    const itemsByTrade = new Map<string, Array<{ name: string }>>();
    for (const it of items ?? []) {
      const list = itemsByTrade.get(it.trade_id) ?? [];
      list.push({ name: it.name });
      itemsByTrade.set(it.trade_id, list);
    }

    // 7) 응답 조립
    const matches: LookupMatch[] = trades.map((t) => ({
      tradeId: t.trade_id,
      customerName: t.customer_name,
      itemSummary: buildItemSummary(itemsByTrade.get(t.trade_id) ?? []),
      amount: t.amount,
      checkoutAt: t.checkout_at,
      depositStatus: t.deposit_status,
      ...(t.billedAmount !== undefined ? { billedAmount: t.billedAmount, paidAmount: t.paidAmount } : {}),
    }));

    if (ledger && !reservation) {
      after(async () => {
        try { await prepareTerminalLookup(matches.map(t => t.tradeId)); }
        catch { /* Optional connection only. A normal request still reads the ledger. */ }
      });
    }
    return lookupJson({ matches }, { headers: { "Server-Timing": payment?.source || "direct" } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[lookup] 조회 오류:", msg);
    return lookupJson({ error: "조회 중 오류: " + msg }, { status: 502 });
  }
}
