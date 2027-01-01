import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const mock =
  "data:text/javascript," +
  encodeURIComponent(
    "export const isAuthedRequest = async req => req.staff, getVillageGasInternalKey = () => 'fixture';",
  );
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/server") return next("next/server.js", context);
    if (specifier.startsWith("@/lib/server/")) return { shortCircuit: true, url: mock };
    return next(specifier, context);
  },
});
const { GET } = await import("../app/api/operations/route.ts");
hooks.deregister();

test("예약·재고 조회는 인증 후 중복을 합치고 정상 응답만 재사용한다", async (t) => {
  const calls = [];
  let payload = { success: true, summary: { unconfirmed: 0 } };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, ...init });
    return Response.json(payload);
  });
  const read = (extra = "", staff = true) =>
    GET({
      staff,
      nextUrl: new URL("https://example.test/api/operations?date=2026-12-30" + extra),
    });
  assert.equal((await read("", false)).status, 401);
  assert.equal(calls.length, 0);
  const results = await Promise.all([read(), read()]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "POST");
  assert.ok(!String(calls[0].url).includes("fixture"));
  assert.deepEqual(JSON.parse(calls[0].body), {
    key: "fixture",
    action: "operations",
    date: "2026-12-30",
    nocache: false,
  });
  for (const res of results) {
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await res.json(), payload);
  }
  assert.equal((await read("", false)).status, 401);
  assert.equal((await read()).headers.get("x-cache"), "HIT");
  assert.equal(calls.length, 1);
  payload = { success: false, error: "private upstream details" };
  const failure = await read("&nocache=1");
  assert.equal(failure.status, 502);
  assert.doesNotMatch(await failure.text(), /private upstream details/);
  payload = { success: true };
  assert.equal((await read("&nocache=1")).status, 502);
  assert.equal((await (await read()).json()).summary.unconfirmed, 0);
  payload = { success: true, summary: { unconfirmed: 2 } };
  assert.equal((await read("&nocache=1")).status, 200);
  assert.deepEqual(await (await read()).json(), payload);
  assert.equal(calls.length, 4);
});

test("운영판은 매출 개선과 소개 할인을 일정 위에 유지하고 도구 바로가기만 제외한다", async () => {
  const { readFileSync } = await import("node:fs");
  const view = readFileSync(new URL("../components/OperationsView.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(view, /ToolsHub|도구 & 성장|href="\/(autopilot|profit|radar|dojang)"/);
  const main = view.slice(view.indexOf("<main"), view.indexOf("</main>"));
  assert.match(main, /<GrowthPanel active=\{active\} \/>[\s\S]*<ReferralPanel \/>[\s\S]*<SchedulePreview/);
  assert.ok(main.indexOf("<ReferralPanel") < main.indexOf("{data && ("));
  assert.match(view, /data\?\.date === koreaDay\(\)/);
  assert.match(view, /canReview === true/);
  assert.match(view, /href="\/follow-ups\?section=repeats"/);
});
