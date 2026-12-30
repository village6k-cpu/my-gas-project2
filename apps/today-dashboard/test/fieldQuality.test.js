const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

function load(file, mocks = {}) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, require: id => mocks[id] ?? require(id), structuredClone, process: { env: { PAYMENT_LEDGER_ENABLED: "true" } } });
  return module.exports;
}
const packing = load("lib/domain/packing.ts", { "./packingCatalog": load("lib/domain/packingCatalog.ts") });
const status = load("lib/domain/status.ts", { "./packing": packing });
const domain = load("lib/domain/fieldQuality.ts", { "./packing": packing, "./status": status });
const mappers = load("lib/data/mappers.ts");
const { InspectionCard, HandoffSlip } = load("components/FieldQuality.tsx", { "@/lib/data/authFetch": {}, "@/lib/domain/fieldQuality": domain });
const tradeId = "261229-999";
const checkout = "2026-12-29T08:00:00+09:00";

function harness() {
  const staff = { active: true, staff_key: "staff", display_name: "점검자", auth_id: "actor" };
  const trade = { trade_id: tradeId, customer_name: "예시고객", customer_phone: "고객연락처", contract_status: "예약",
    checkout_at: checkout, return_done: false, amount: 10000, deposit_status: "입금완료", proof_type: "세금계산서", issue_status: "발행완료" };
  const item = { trade_id: tradeId, schedule_id: "line", name: "대여 삼각대", qty: 3, actual_name: "교체 삼각대", actual_taken_qty: 2, checkout_state: "taken" };
  const bill = { trade_id: tradeId, billed_amount: 10000, deposit_status: "입금완료", contract_status: "반납완료" };
  const balance = { billed_amount: 10000, status: "입금완료", balance: 0, credit: 0, needs_projection: false, projection_error: null };
  const events = [];
  const tables = { trades: [trade], schedule_items: [item, { ...item, schedule_id: "drop", checkout_state: "excluded", name: "제외 대상", actual_name: null }],
    return_staff: [staff], field_quality_events: events, payment_account_balances: [balance], incident_evidence: [], incident_reviews: [] };
  balance.trade_id = tradeId;
  const ctx = { staff, trade, item, bill, balance, events, tables, loggedIn: true, promises: 0 };
  const db = {
    from(name) {
      let rows = tables[name], one = false;
      const q = {
        select: () => q, order: () => q, is: () => q,
        range: (a, b) => { rows = rows.slice(a, b + 1); return q; },
        eq: (key, value) => { rows = rows.filter(row => row[key] === value); return q; },
        single: () => { one = true; return q; }, maybeSingle: () => q.single(), limit: () => q,
        insert: event => {
          assert.equal(name, "field_quality_events");
          const row = { ...event, created_at: new Date().toISOString() };
          events.push(row);
          rows = [row];
          return q;
        },
        then: resolve => resolve({ data: one ? rows[0] ?? null : rows, count: rows.length, error: null }),
      };
      return q;
    },
    rpc: async (name, args) => {
      assert.equal(name, "open_service_promises");
      assert.equal(args.p_trade, tradeId);
      return { data: ctx.promises };
    },
  };
  const api = load("app/api/field-quality/route.ts", {
    "next/server": { NextResponse: Response },
    "@/lib/data/mappers": mappers, "@/lib/domain/fieldQuality": domain,
    "@/lib/server/authCache": { getAuthedUser: async () => ctx.loggedIn ? { id: "actor" } : null },
    "@/lib/server/inventoryAuditDb": { getInventoryAuditServiceClient: () => db },
    "@/lib/server/gasPublic": { gasPost: async input => {
      assert.equal(input.action, "paymentLedgerSnapshot");
      assert.equal(input.tids[0], tradeId);
      return { success: true, accounts: [bill] };
    } },
  });
  ctx.get = (id = tradeId) => api.GET({ nextUrl: new URL("https://unit.test/?tradeId=" + id) });
  ctx.read = async () => (await ctx.get()).json();
  ctx.post = (data, command) => api.POST({ json: async () => ({
    tradeId, day: data.day, snapshot: data.snapshot, revision: command.action === "shop" ? data.shopRevision : data.revision, ...command,
  }) });
  return ctx;
}

test("로그인·활성 명부를 확인하고 요청의 직원명은 신뢰하지 않는다", async () => {
  const h = harness();
  h.loggedIn = false;
  assert.equal((await h.get()).status, 401);
  h.loggedIn = true; h.staff.active = false;
  assert.equal((await h.get()).status, 403);
  h.staff.active = true;
  const old = await h.read();
  assert.equal(old.customerPhone, undefined);
  const command = { action: "prep", topic: "quantity", state: "확인", staff_key: "other", staff_name: "다른이" };
  const saved = await h.post(old, command);
  assert.equal(saved.status, 200);
  assert.equal(h.events[0].staff_key, "staff");
  assert.equal((await saved.json()).checks.quantity.staff_name, "점검자");
  assert.equal((await h.post(old, command)).status, 409);
  const before = await h.read();
  h.item.actual_taken_qty = 1;
  assert.equal((await h.post(before, { ...command, topic: "function" })).status, 409);
  assert.deepEqual((await h.read()).checks, {});
  assert.equal(h.events.length, 1);
});

test("수량·분리 기준은 해당 없음 불가, 선택 항목은 근거 필수, 매장 확인은 거래와 별도", async () => {
  const h = harness(), data = await h.read();
  for (const cmd of [
    { action: "prep", topic: "quantity", state: "해당 없음", note: "예외" },
    { action: "prep", topic: "lens", state: "해당 없음", note: "  " },
    { action: "shop", topic: "return", state: "해당 없음", note: "예외" },
  ]) assert.equal((await h.post(data, cmd)).status, 422);
  h.item.category = "렌즈";
  const withLens = await h.read();
  assert.equal((await h.post(withLens, { action: "prep", topic: "lens", state: "해당 없음", note: "렌즈 없음" })).status, 422);
  const result = await h.post(data, { action: "shop", topic: "return", state: "확인" });
  assert.equal(result.status, 200);
  assert.equal(h.events[0].scope_key, "shop:" + data.day);
  assert.equal((await result.json()).revision, 0);
  assert.equal((await h.post(data, { action: "shop", topic: "front", state: "확인" })).status, 409);
  assert.equal((await h.post(await h.read(), { action: "shop", topic: "return", state: "취소" })).status, 200);
  assert.deepEqual((await h.read()).shop, {});
});

test("취소·누락된 점검은 인쇄 불가, 실물과 확인자만 고객 카드에 포함", async () => {
  const h = harness();
  let data = await h.read();
  const render = data => renderToStaticMarkup(React.createElement(InspectionCard, { data }));
  assert.equal(render(data), "");
  assert.equal((await h.post(data, { action: "print" })).status, 422);
  for (const { key } of domain.PREP) {
    const res = await h.post(data, { action: "prep", topic: key, state: key === "lens" ? "해당 없음" : "확인", note: "비공개근거" });
    assert.equal(res.status, 200);
    data = await res.json();
  }
  const printed = await h.post(data, { action: "print" });
  assert.equal(printed.status, 200);
  const html = render(await printed.json());
  for (const text of ["교체 삼각대", "× 2", "예시고객", "점검자", "해당 없음"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /대여 삼각대|비공개근거|제외 대상|고객연락처/);
  await h.post(data, { action: "prep", topic: "lens", state: "취소" });
  assert.equal(render(await h.read()), "");
});

test("고장 대응은 한국 날짜 다음 날과 실제 중간 조치 양쪽을 확인한다", async () => {
  const h = harness();
  assert.equal(domain.koreaDay("2026-12-31T15:00:00.000Z", 1), "2027-01-02");
  let data = await h.read();
  data = await (await h.post(data, { action: "issue", stage: "고장 접수", note: "장비 출력 불량" })).json();
  const issueId = data.issues[0][0].issue_id;
  const done = { action: "issue", issueId, stage: domain.RESOLVED, note: "통화로 결과 확인" };
  assert.equal((await h.post(data, done)).status, 422);
  data = await (await h.post(data, { ...done, stage: "퀵 발송", note: "교체품 발송 안내" })).json();
  assert.equal((await h.post(data, done)).status, 422);
  h.events[0].created_at = new Date(Date.now() - 86400000).toISOString();
  assert.equal((await h.post(data, done)).status, 200);
  assert.equal((await h.post(await h.read(), done)).status, 422);
  assert.equal(h.events.length, 3);
});

test("마감 초안은 전량 정상 반납·결제·증빙·약속·사건 대조 모두 필요하고 원장을 쓰지 않는다", async () => {
  const h = harness(), data = await h.read();
  const draft = (reviewed = true) => h.post(data, { action: "draft", reviewed });
  assert.equal((await draft()).status, 422);
  h.trade.return_done = true;
  assert.equal((await draft()).status, 422);
  h.trade.return_counts = { line: { good: 2, damaged: 0, lost: 0 } };
  assert.equal((await draft(false)).status, 422);
  for (const [obj, prop, bad] of [
    [h, "promises", 1], [h, "promises", null], [h.trade, "issue_status", "미발행"],
    [h.trade, "payment_warning", true], [h.bill, "billed_amount", 9000], [h.balance, "credit", 100],
    [h.balance, "needs_projection", true], [h.trade.return_counts.line, "damaged", 1],
  ]) {
    const original = obj[prop]; obj[prop] = bad;
    assert.equal((await draft()).status, 422, prop);
    obj[prop] = original;
  }
  h.tables.incident_evidence.push({ case_key: tradeId, evidence_hash: "new" });
  h.tables.incident_reviews.push({ case_key: tradeId, evidence_hash: "old", state: "해결" });
  assert.equal((await draft()).status, 422);
  h.tables.incident_reviews[0].evidence_hash = "new";
  const result = await draft();
  assert.equal(result.status, 200);
  assert.match((await result.json()).draft, /10,000원 결제와 세금계산서/);
  h.trade.payment_method = "카드결제";
  h.trade.proof_type = "미발행";
  assert.equal((await draft()).status, 422);
  h.balance.payment_method = "카드";
  const card = await (await draft()).json();
  assert.match(card.draft, /카드 결제/);
  assert.doesNotMatch(card.draft, /발행/);
  assert.equal(h.events.length, 0);
});

test("동봉 품목은 포장표에서 한 번만 합산하고 미점검·미확정 품목의 인쇄를 막는다", () => {
  const accessory = { scheduleId: "cable", name: "케이블", qty: 3, checkoutState: "taken", isComponent: true };
  const t = {
    contractStatus: "반출", customerName: "고객", setupDone: true,
    equipments: [{ scheduleId: "gear", name: "카메라", category: "바디", qty: 1, checkoutState: "taken" }, accessory],
    packing: { phase: "sealed", counts: {}, sources: [{ id: "cable", name: "케이블", qty: 3 }], entries: [
      { id: "a", name: "HDMI 케이블", partId: "hdmi", qty: 2, checked: true },
      { id: "b", name: "HDMI 케이블", partId: "hdmi", qty: 1, checked: true },
    ] },
  };
  const result = domain.fieldInventory(t);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[1].qty, 3);
  assert.equal(result.prepBlock, "");
  for (const key of ["body", "parts", "cable"]) assert.ok(result.required.includes(key));
  t.packing.entries[0].checked = false;
  assert.match(domain.fieldInventory(t).prepBlock, /구성품/);
  t.packing.entries[0].unresolved = true;
  assert.match(domain.fieldInventory(t).prepBlock, /구성품/);
});

test("마감의 매장 정리는 예약 없는 날에도 가능하고 다른 거래 기록을 허용하지 않는다", async () => {
  const h = harness();
  h.tables.trades = [];
  const get = async () => (await h.get("shop")).json();
  const info = await get();
  assert.equal(info.tradeId, "shop");
  const save = { action: "shop", tradeId: "shop", topic: "front", state: "확인" };
  assert.equal((await h.post(info, save)).status, 200);
  assert.equal((await get()).shop.front.staff_name, "점검자");
  assert.equal((await h.post(info, save)).status, 409);
  for (const action of ["issue", "prep", "draft", "handoff", "print"]) {
    assert.equal((await h.post(info, { action, tradeId: "shop" })).status, 400);
  }
  assert.equal(h.events.length, 1);
  h.staff.active = false;
  assert.equal((await h.get("shop")).status, 403);
});

test("인수표는 반출 뒤 실제 품목과 반납 예정만 인쇄하고 점검 완료를 주장하지 않는다", async () => {
  const h = harness();
  const print = data => h.post(data, { action: "handoff", handoffAt: data.handoffAt });
  const render = data => renderToStaticMarkup(React.createElement(HandoffSlip, { data }));
  h.trade.return_at = "2026-12-31T10:00:00+09:00";
  const before = await h.read();
  assert.equal(render(before), "");
  assert.equal((await print(before)).status, 409);
  h.trade.setup_done = true;
  const data = await h.read(), response = await print(data);
  assert.equal(response.status, 200);
  const html = render(await response.json());
  assert.match(html, /교체 삼각대/);
  assert.match(html, /× 2/);
  assert.match(html, /반납 예정/);
  assert.doesNotMatch(html, /제외 대상|고객연락처|점검자|점검 완료/);
  assert.equal((await h.post(data, { action: "print" })).status, 422);
  h.trade.return_at = "2026-12-31T12:00:00+09:00";
  assert.equal((await print(data)).status, 409);
  const current = await h.read();
  h.item.actual_taken_qty = 1;
  assert.equal((await print(current)).status, 409);
  h.trade.return_done = true;
  assert.equal(render(await h.read()), "");
  assert.equal(h.events.length, 0);
});
