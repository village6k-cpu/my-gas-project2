import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(file, mocks = {}, globals = {}) {
  const source = fs.readFileSync(new URL("../" + file, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  vm.runInNewContext(compiled.outputText, { module, exports: module.exports, require: key => mocks[key] ?? require(key), ...globals });
  return module.exports;
}

const domain = load("lib/domain/customerContinuity.ts");
const identity = { customerName: "가상 고객", phone: "010-2345-6789", tradeId: "260101-004" };
const change = { revision: 2, pickup: "퀵", dropoff: "방문", note: "HDMI 별도 포장", confirmed: true };
const history = [{
  checkout: "2026.01.03 09:00", return: "2026.01.03 18:00",
  items: [{ name: "FX3", qty: 2, component: false }, { name: "카드", qty: 4, component: true }],
  parts: [{ name: "SDI", qty: 1 }],
}];
const data = {
  status: "ok", history, proof: { kind: "세금계산서", date: "2026.01.03", company: "테스트상사" },
  preferences: { ...change, revision: 3, date: "2026.01.03" },
  pending: { followup: true, equipment: true, manager: true, billing: false },
};
function route({ actor = { id: "server-actor" }, response = { data } } = {}) {
  const calls = [];
  const api = load("app/api/customer/continuity/route.ts", {
    "next/server": { NextResponse: Response },
    "@/lib/domain/customerContinuity": domain,
    "@/lib/server/authCache": { getAuthedUser: async () => actor },
    "@/lib/server/inventoryAuditDb": { getInventoryAuditServiceClient() {
      return { rpc: async (name, args) => { calls.push([name, args]); return response; } };
    } },
  });
  return { calls, send: (body, method = "POST") => api[method]({ json: async () => body }) };
}

test("로그인 전에는 조회하지 않고 직원을 거부한 응답에는 DB 정보가 남지 않는다", async () => {
  const anonymous = route({ actor: null });
  assert.equal((await anonymous.send(identity)).status, 401);
  assert.equal(anonymous.calls.length, 0);
  for (const [code, status] of [["42501", 403], ["40001", 409], ["other", 503]]) {
    const response = await route({ response: { error: { code, message: "private trace" } } }).send(identity);
    assert.equal(response.status, status);
    assert.doesNotMatch(await response.text(), /private trace|010-/);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
});
test("문의·조회에 수정값을 넣어도 읽기만 하며 로그인한 직원만 전달한다", async () => {
  const api = route();
  const response = await api.send({ ...identity, tradeId: undefined, actor: "spoof", change });
  assert.equal(response.status, 200);
  const [name, args] = api.calls[0];
  assert.equal(name, "customer_continuity");
  assert.equal(args.p_actor, "server-actor");
  assert.equal(args.p_change, null);
  assert.equal(args.p_trade, null);
  assert.equal(args.p_phone, identity.phone);
  assert.equal(args.p_name, identity.customerName);
  assert.doesNotMatch(await response.text(), /가상 고객|2345-6789/);
});
test("확인되지 않은 메모, 연락처, 임의의 수령 방식, 거래 없는 변경은 저장하지 않는다", async () => {
  const api = route();
  for (const invalid of [{ confirmed: false }, { note: "010 2345 6789" }, { note: "name@example.com" },
    { note: "x".repeat(181) }, { pickup: "불명" }, { revision: -1 }]) {
    assert.equal((await api.send({ ...identity, change: { ...change, ...invalid } }, "PATCH")).status, 400);
  }
  assert.equal((await api.send({ ...identity, tradeId: undefined, change }, "PATCH")).status, 400);
  assert.equal(api.calls.length, 0);
  assert.equal((await api.send({ ...identity, change }, "PATCH")).status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(api.calls[0][1].p_change)), change);
  for (const result of [{ status: "shared" }, { ...data, preferences: { revision: 2 } }]) {
    assert.equal((await route({ response: { data: result } }).send({ ...identity, change }, "PATCH")).status, 409);
  }
});
test("문의 작성에는 현재 목록의 주 장비만 복사하고 미등록 장비가 있으면 부분 복사하지 않는다", () => {
  const [rental] = history;
  const copy = value => JSON.parse(JSON.stringify(domain.inquiryKit(value, ["FX3", "카드"])));
  assert.deepEqual(copy(rental), [{ name: "FX3", qty: 2 }]);
  assert.deepEqual(copy({ ...rental, items: [...rental.items, { name: "종료된 모델", qty: 1, component: false }] }), []);
  assert.deepEqual(copy({ ...rental, items: [{ name: "FX3", qty: 0, component: false }] }), []);
});
function render(open, state) {
  let index = 0;
  const { CustomerContinuity } = load("components/CustomerContinuity.tsx", {
    react: { ...React, useState: initial => [[open, state][index++] ?? initial, () => {}] },
    "@/lib/domain/customerContinuity": domain,
    "@/lib/data/authFetch": { authFetch() { throw new Error("No automatic lookups"); } },
  });
  return renderToStaticMarkup(React.createElement(CustomerContinuity, identity));
}
test("접힌 카드와 공유 번호에는 이전 고객 정보가 없고, 열면 증빙 재확인과 필요한 후속 조치를 안내한다", () => {
  assert.doesNotMatch(render(false, null), /FX3|테스트상사|2345-6789/);
  assert.match(render(true, { status: "shared" }), /여러 이름/);
  const html = render(true, data);
  for (const label of ["발행처는 고객에게 다시 확인", "테스트상사", "남은 약속", "장비 문제 후속 조치", "대표와 확인", "HDMI 별도 포장", "FX3 ×2", "카드 ×4", "SDI ×1"]) {
    assert.ok(html.includes(label), label);
  }
  assert.doesNotMatch(html, /2345-6789|가상 고객|이 장비 목록을 문의에 넣기/);
});
test("고객명 탭은 정확히 일치하는 조회를 먼저 열고 이름 기준 미확인 자료는 직접 펼칠 때까지 불러오지 않는다", () => {
  const { CustomerSheet } = load("components/CustomerSheet.tsx", {
    "react-dom": { createPortal: value => value },
    "@/lib/supabase/client": { supabase: null },
    "@/lib/data/authFetch": { authFetch: () => assert.fail("legacy auto-fetch") },
    "@/components/icons": { ChevronLeft: () => null, Phone: () => null },
    "./CustomerContinuity": { CustomerContinuity: ({ defaultOpen, customerName, phone, tradeId }) => {
      assert.deepEqual({ tradeId, customerName, phone }, identity);
      assert.equal(defaultOpen, true);
      return "확인된 대여";
    } },
  }, { document: { body: {} } });
  const html = renderToStaticMarkup(React.createElement(CustomerSheet, {
    ...identity, name: identity.customerName, onClose: () => {},
  }));
  assert.match(html, /확인된 대여.*본인 미확인/);
  assert.doesNotMatch(html, /프로필 찾는 중|최근 거래/);
});
