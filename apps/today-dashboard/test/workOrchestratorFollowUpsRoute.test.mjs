import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const routePath = path.join(appRoot, "app/api/follow-ups/route.ts");
const AUTH_USER_ID = "550e8400-e29b-41d4-a716-446655440000";
const authCacheHooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context);
    return result.url.endsWith(".ts") || result.url.includes(".ts?")
      ? { ...result, format: "module-typescript" }
      : result;
  },
});
const realAuthCache = await import("../lib/server/authCache.ts");

test.after(() => authCacheHooks.deregister());

function loadRoute({
  authed = true,
  enabled = "1",
  omitEnabled = false,
  serviceKey = "service-role-key",
  anonKey = "anon-key",
  authModule = {
    getAuthedUser: async () => (authed ? { id: AUTH_USER_ID } : null),
    isAuthedRequest: async () => authed,
  },
  fetchImpl = async () => response([]),
} = {}) {
  const source = readFileSync(routePath, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: routePath,
  }).outputText;
  const module = { exports: {} };
  const responseJson = (body, init = {}) => ({
    status: init.status || 200,
    body,
    async json() { return body; },
  });
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: "https://unit.test",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  };
  if (!omitEnabled) env.WORK_ORCHESTRATOR_V2_DASHBOARD_ENABLED = enabled;
  const context = {
    module,
    exports: module.exports,
    process: { env },
    require(specifier) {
      if (specifier === "next/server") return { NextResponse: { json: responseJson } };
      if (specifier === "@/lib/server/authCache") return authModule;
      if (specifier === "@/lib/followups/logic") return {
        dedupeFollowUpItems: (items) => items,
        duplicateFollowUpIdsForItem: () => [],
        duplicateFollowUpIdsForItems: () => [],
        shouldHideLowValueActiveItem: () => false,
        summarize: (items) => ({ total: items.length, open: items.length, urgent: 0, high: 0, byType: [] }),
      };
      if (specifier === "@/lib/server/serviceAccess") return { serviceAccess: async () => ({manager:true}) };
      throw new Error(`unexpected import: ${specifier}`);
    },
    fetch: fetchImpl,
    AbortSignal: { timeout: () => undefined },
    URL,
    encodeURIComponent,
    Array,
    Map,
    Set,
    String,
    Number,
    Math,
    JSON,
    Date,
    Error,
    Promise,
    Buffer,
  };
  vm.runInNewContext(compiled, context, { filename: routePath });
  return module.exports;
}

function response(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return JSON.stringify(data); },
  };
}

function getRequest(status = "active") {
  return { nextUrl: new URL(`https://dashboard.test/api/follow-ups?status=${status}`) };
}

function getV2Request(query = "view=now") {
  return { nextUrl: new URL(`https://dashboard.test/api/follow-ups?${query}`) };
}

async function readBody(result) {
  return JSON.parse(JSON.stringify(await result.json()));
}

test("v2 GET rejects an unauthenticated request before config or database access", async () => {
  let fetchCalls = 0;
  const { GET } = loadRoute({ authed: false, fetchImpl: async () => { fetchCalls += 1; throw new Error("must not fetch"); } });

  const result = await GET(getV2Request());

  assert.equal(result.status, 401);
  assert.deepEqual(await readBody(result), { error: "인증 필요" });
  assert.equal(fetchCalls, 0);
});

test("v2 GET uses the real fail-closed authCache user guard when anon auth configuration is missing", async (t) => {
  const priorUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const priorAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://auth-misconfigured.unit.test";
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  t.after(() => {
    if (priorUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = priorUrl;
    if (priorAnon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = priorAnon;
  });

  let fetchCalls = 0;
  const { GET } = loadRoute({
    anonKey: "",
    authModule: realAuthCache,
    fetchImpl: async () => { fetchCalls += 1; throw new Error("must not fetch"); },
  });
  const result = await GET({
    ...getV2Request(),
    headers: new Headers({ authorization: "Bearer unverified-token" }),
  });

  assert.equal(await realAuthCache.getAuthedUser({ headers: new Headers({ authorization: "Bearer unverified-token" }) }), null);
  assert.equal(await realAuthCache.isAuthedRequest({ headers: new Headers({ authorization: "Bearer unverified-token" }) }), true);
  assert.equal(result.status, 401);
  assert.deepEqual(await readBody(result), { error: "인증 필요" });
  assert.equal(fetchCalls, 0);
});

test("v2 GET requires the server service-role key and never falls back to anon", async () => {
  let fetchCalls = 0;
  const { GET } = loadRoute({ serviceKey: "", fetchImpl: async () => { fetchCalls += 1; throw new Error("must not fetch"); } });

  const result = await GET(getV2Request());

  assert.equal(result.status, 503);
  assert.deepEqual(await readBody(result), { error: "후속조치 정보를 불러오지 못했습니다" });
  assert.equal(fetchCalls, 0);
});

test("v2 GET reads grouped inquiry cases and never returns raw work evidence", async () => {
  const after = {
    p0Rank: 0, overdueRank: 1, priorityRank: 1,
    openedAt: "2026-09-05T08:00:00.000Z", id: "11111111-1111-4111-8111-111111111111",
  };
  const nextCursor = {
    p0Rank: 1, overdueRank: 1, priorityRank: 0,
    openedAt: "2026-09-05T08:00:00.000Z", id: "11111111-1111-4111-8111-111111111111",
  };
  const requests = [];
  const { GET } = loadRoute({ fetchImpl: async (url, init) => {
    requests.push({ url, init });
    return response({
      summary: {
        now: 12, snoozed: 4, completed: 38, p0: 2,
        byCategory: { schedule: 9, quote: 3, settlement: 7, customer: 4, operations: 5 },
      },
      cases: [{
        id: "11111111-1111-4111-8111-111111111111", state: "now", priority: "urgent",
        title: "김OO 문의", ownerBrief: "직원이 문의를 확인해 처리할 일 2개로 정리했습니다.",
        requestSummary: "고객이 FX3 예약 가능 여부를 문의했습니다.",
        problemSummary: "예약 가능 여부를 아직 확인하지 못했습니다.",
        nextActionSummary: "일정과 재고를 확인해 고객에게 안내하세요.",
        receivedAt: "2026-09-05T08:00:00.000Z", updatedAt: "2026-09-05T08:30:00.000Z",
        categories: ["schedule", "settlement"], completedStepCount: 0, totalStepCount: 2,
        steps: [{
          id: "11111111-1111-4111-8111-111111111111", version: 7,
          category: "schedule", workTypeLabel: "스케줄 확인", priority: "urgent", state: "open",
          taskLabel: "김OO 촬영 일정 확인", dueAt: null, snoozedUntil: null,
          updatedAt: "2026-09-05T08:30:00.000Z",
        }, {
          id: "22222222-2222-4222-8222-222222222222", version: 2,
          category: "settlement", workTypeLabel: "계약·서류 처리", priority: "normal", state: "open",
          taskLabel: "계약서 확인", dueAt: null, snoozedUntil: null,
          updatedAt: "2026-09-05T08:20:00.000Z",
        }],
      }],
      nextCursor,
      omittedCount: 11,
    });
  } });

  const encodedAfter = Buffer.from(JSON.stringify(after), "utf8").toString("base64url");
  const result = await GET({ nextUrl: new URL(`https://dashboard.test/api/follow-ups?view=now&category=schedule&limit=1&after=${encodedAfter}`) });
  const body = await readBody(result);

  assert.equal(result.status, 200);
  assert.equal(body.source, "work_items_v2_cases");
  assert.equal(body.cases[0].steps.length, 2);
  assert.deepEqual(Object.keys(body.cases[0]).sort(), [
    "categories", "completedStepCount", "id", "nextActionSummary", "ownerBrief", "priority", "problemSummary", "receivedAt", "requestSummary", "state",
    "steps", "title", "totalStepCount", "updatedAt",
  ].sort());
  assert.equal(body.nextCursor, Buffer.from(JSON.stringify(nextCursor), "utf8").toString("base64url"));
  assert.equal(body.omittedCount, 11);
  assert.equal(JSON.stringify(body).includes("do-not-expose"), false);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://unit.test/rest/v1/rpc/list_heybilli_owner_cases_v2");
  assert.equal(requests[0].init.method, "POST");
  assert.deepEqual(JSON.parse(requests[0].init.body), {
    p_now: JSON.parse(requests[0].init.body).p_now,
    p_view: "now", p_category: "schedule", p_limit: 1, p_after: after,
  });
  assert.match(JSON.parse(requests[0].init.body).p_now, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(requests[0].init.headers.apikey, "service-role-key");
  assert.equal(requests[0].init.headers.authorization, "Bearer service-role-key");
});

test("v2 GET preserves cases when the worker receipt clock is ahead of the database write clock", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const receivedAt = "2026-09-07T13:15:46.101Z";
  const updatedAt = "2026-09-07T13:15:45.565Z";
  const inbox = {
    summary: { now: 1, snoozed: 0, completed: 0, p0: 0,
      byCategory: { schedule: 1, quote: 0, settlement: 0, customer: 0, operations: 0 } },
    cases: [{
      id, state: "now", priority: "normal", title: "고객 문의", ownerBrief: "일정을 확인하세요.",
      requestSummary: "촬영 일정 확인 요청", problemSummary: "일정 확인 필요",
      nextActionSummary: "일정을 확인하세요.", receivedAt, updatedAt,
      categories: ["schedule"], completedStepCount: 0, totalStepCount: 1,
      steps: [{ id, version: 1, category: "schedule", workTypeLabel: "스케줄 확인",
        priority: "normal", state: "open", taskLabel: "일정 확인",
        dueAt: null, snoozedUntil: null, updatedAt }],
    }],
    nextCursor: null, omittedCount: 0,
  };
  const { GET } = loadRoute({ fetchImpl: async () => response(inbox) });
  const result = await GET(getV2Request());
  assert.equal(result.status, 200);
  assert.deepEqual((await readBody(result)).cases, inbox.cases);
  for (const field of ["receivedAt", "updatedAt"]) {
    const malformed = structuredClone(inbox);
    malformed.cases[0][field] = "invalid-date";
    const route = loadRoute({ fetchImpl: async () => response(malformed) });
    assert.equal((await route.GET(getV2Request())).status, 503);
  }
});

test('v2 inbox preserves a full next action as ownerBrief instead of failing the whole page at 160 characters', async () => {
  const id='11111111-1111-4111-8111-111111111111';
  for(const length of [162,500,501]) {
    const text='가'.repeat(length),updatedAt='2026-09-05T08:30:00.000Z';
    const data={summary:{now:1,snoozed:0,completed:0,p0:0,byCategory:{schedule:1,quote:0,settlement:0,customer:0,operations:0}},
      cases:[{id,state:'now',priority:'normal',title:'예약 일정 확인',ownerBrief:text,requestSummary:'장비 대여 요청',problemSummary:'일정 확인 필요',nextActionSummary:text,
        receivedAt:updatedAt,updatedAt,categories:['schedule'],completedStepCount:0,totalStepCount:1,
        steps:[{id,version:1,category:'schedule',workTypeLabel:'스케줄 확인',priority:'normal',state:'open',taskLabel:'일정 확인',dueAt:null,snoozedUntil:null,updatedAt}]}],nextCursor:null,omittedCount:0};
    const {GET}=loadRoute({fetchImpl:async()=>response(data)});
    const result=await GET(getV2Request());
    assert.equal(result.status,length>500?503:200);
    if(length<=500)assert.equal((await readBody(result)).cases[0].ownerBrief,text);
  }
});

test("v2 GET fails closed when a successful upstream response is not an array", async () => {
  for (const malformed of [{ error: "upstream detail" }, null, "not-an-array"]) {
    const { GET } = loadRoute({ fetchImpl: async () => response(malformed) });
    const result = await GET(getV2Request());

    assert.equal(result.status, 503);
    assert.deepEqual(await readBody(result), { error: "후속조치 정보를 불러오지 못했습니다" });
  }
});

test("legacy GET remains unchanged when the v2 dashboard flag is off", async () => {
  const requests = [];
  const { GET } = loadRoute({ enabled: "0", serviceKey: "", fetchImpl: async (url, init) => {
    requests.push({ url, init });
    return response([{ id: "legacy-1", status: "open", type: "reply_needed", title: "기존 후속조치" }]);
  } });

  const result = await GET(getRequest());
  const body = await readBody(result);

  assert.equal(result.status, 200);
  assert.equal(Object.hasOwn(body, "source"), false);
  assert.deepEqual(body.items, [{ id: "legacy-1", status: "open", type: "reply_needed", title: "기존 후속조치" }]);
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /\/ai_follow_up_items\?select=/);
  assert.match(requests[0].url, /status=not\.in\.\(done,dismissed\)/);
  assert.equal(requests[0].init.headers.apikey, "anon-key");
});

test("the deployed owner inbox defaults to v2 when the dashboard flag is absent", async () => {
  const requests = [];
  const { GET } = loadRoute({
    omitEnabled: true,
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return response({
        summary: {
          now: 1, snoozed: 0, completed: 0, p0: 0,
          byCategory: { schedule: 1, quote: 0, settlement: 0, customer: 0, operations: 0 },
        },
        cases: [{
          id: "11111111-1111-4111-8111-111111111111", state: "now", priority: "normal",
          title: "고객 문의", ownerBrief: "직원이 문의를 확인해 처리할 일 1개로 정리했습니다.",
          requestSummary: "고객이 일정 확인을 요청했습니다.", problemSummary: "일정이 미확인 상태입니다.", nextActionSummary: "일정을 확인하세요.",
          receivedAt: "2026-09-05T08:00:00.000Z", updatedAt: "2026-09-05T08:30:00.000Z",
          categories: ["schedule"], completedStepCount: 0, totalStepCount: 1,
          steps: [{
            id: "11111111-1111-4111-8111-111111111111", version: 7,
            category: "schedule", workTypeLabel: "스케줄 확인", priority: "normal", state: "open",
            taskLabel: "촬영 일정 확인", dueAt: null, snoozedUntil: null,
            updatedAt: "2026-09-05T08:30:00.000Z",
          }],
        }],
        nextCursor: null,
        omittedCount: 0,
      });
    },
  });

  const result = await GET(getV2Request());
  const body = await readBody(result);

  assert.equal(result.status, 200);
  assert.equal(body.source, "work_items_v2_cases");
  assert.equal(body.cases.length, 1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://unit.test/rest/v1/rpc/list_heybilli_owner_cases_v2");
  assert.equal(requests[0].init.headers.apikey, "service-role-key");
});

test("v2 PATCH records the exact versioned action with a server-owned Heybilli actor", async () => {
  const requests = [];
  const { PATCH } = loadRoute({ fetchImpl: async (url, init) => {
    requests.push({ url, init });
    return response({ applied: true, row: {
      id: "11111111-1111-4111-8111-111111111111", version: 8,
      title: "김OO 촬영 일정 확인", summary: "직원이 확인한 안전한 요약",
      work_type: "schedule_check", priority: "urgent", state: "open",
      due_at: null, snoozed_until: null, first_opened_at: "2026-09-05T08:00:00.000Z",
      updated_at: "2026-09-05T09:00:00.000Z",
      payload: { requires_human_action: true, recommended_action: "후보 일정 하나를 선택", secret: "do-not-expose" },
      pending_action: {
        type: "progress", action: { type: "progress" }, status: "pending",
        requested_at: "2026-09-05T09:00:00.000Z", requested_by: `heybilli:${AUTH_USER_ID}`, expected_version: 7,
      },
    } });
  } });

  const result = await PATCH({ async json() {
    return { id: "11111111-1111-4111-8111-111111111111", expectedVersion: 7, action: { type: "progress" } };
  } });
  const body = await readBody(result);

  assert.equal(result.status, 200);
  assert.equal(body.item.version, 8);
  assert.equal(JSON.stringify(body).includes("do-not-expose"), false);
  assert.equal(requests[0].url, "https://unit.test/rest/v1/rpc/request_work_item_action_v2");
  assert.deepEqual(JSON.parse(requests[0].init.body), {
    p_id: "11111111-1111-4111-8111-111111111111", p_expected_version: 7,
    p_action: { type: "progress" }, p_requested_by: `heybilli:${AUTH_USER_ID}`,
  });
});

test("v2 PATCH returns conflict for stale work and rejects extra browser-owned actor input", async () => {
  const requests = [];
  const { PATCH } = loadRoute({ fetchImpl: async (url, init) => {
    requests.push({ url, init });
    return response({ applied: false, row: null });
  } });
  const stale = await PATCH({ async json() {
    return { id: "11111111-1111-4111-8111-111111111111", expectedVersion: 7, action: { type: "progress" } };
  } });
  assert.equal(stale.status, 409);
  assert.deepEqual(await readBody(stale), { error: "다른 곳에서 이미 변경되었습니다" });

  const extra = await PATCH({ async json() {
    return {
      id: "11111111-1111-4111-8111-111111111111", expectedVersion: 7,
      action: { type: "progress" }, requestedBy: "UFORGED",
    };
  } });
  assert.equal(extra.status, 400);
  assert.deepEqual(await readBody(extra), { error: "invalid work action" });
  assert.equal(requests.length, 1);
});

test("v2 PATCH completes the exact active work item immediately with the authenticated Heybilli actor", async () => {
  const requests = [];
  const completedAt = "2026-09-06T08:00:05.000Z";
  const { PATCH } = loadRoute({ fetchImpl: async (url, init) => {
    requests.push({ url, init });
    return response({ applied: true, row: {
      id: "11111111-1111-4111-8111-111111111111",
      version: 9,
      state: "resolved",
      resolution_kind: "owner_completed",
      resolved_at: completedAt,
      resolved_by: `heybilli:${AUTH_USER_ID}`,
      pending_action: {},
      updated_at: completedAt,
      payload: { raw_customer_message: "must-not-leak" },
    } });
  } });

  const result = await PATCH({ async json() {
    return { id: "11111111-1111-4111-8111-111111111111", expectedVersion: 8, action: { type: "complete" } };
  } });
  const body = await readBody(result);

  assert.equal(result.status, 200);
  assert.deepEqual(body, { ok: true, item: {
    id: "11111111-1111-4111-8111-111111111111",
    version: 9,
    state: "resolved",
    resolvedAt: completedAt,
    updatedAt: completedAt,
  } });
  assert.equal(JSON.stringify(body).includes("must-not-leak"), false);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://unit.test/rest/v1/rpc/complete_heybilli_work_item_v2");
  assert.deepEqual(JSON.parse(requests[0].init.body), {
    p_id: "11111111-1111-4111-8111-111111111111",
    p_expected_version: 8,
    p_completed_by: `heybilli:${AUTH_USER_ID}`,
  });
});

test("v2 PATCH completion returns conflict for a stale version and rejects forged completion fields", async () => {
  const requests = [];
  const { PATCH } = loadRoute({ fetchImpl: async (url, init) => {
    requests.push({ url, init });
    return response({ applied: false, row: null });
  } });

  const stale = await PATCH({ async json() {
    return { id: "11111111-1111-4111-8111-111111111111", expectedVersion: 8, action: { type: "complete" } };
  } });
  assert.equal(stale.status, 409);
  assert.deepEqual(await readBody(stale), { error: "다른 곳에서 이미 변경되었습니다" });

  const forged = await PATCH({ async json() {
    return {
      id: "11111111-1111-4111-8111-111111111111",
      expectedVersion: 8,
      action: { type: "complete", completedBy: "heybilli:forged" },
    };
  } });
  assert.equal(forged.status, 400);
  assert.equal(requests.length, 1);
});
