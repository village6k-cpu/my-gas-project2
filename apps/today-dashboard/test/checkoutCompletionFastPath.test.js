// 반출/반납완료 즉시 확정 UX 회귀 테스트.
// 계약: 클릭 경로는 어떤 네트워크도 기다리지 않고(낙관 표시+내구 outbox+flashSave) 즉시
// 반환하며, 서버 확정·응답 유실 재확인·거절 롤백은 전부 백그라운드 확정 엔진
// (replayCompletionMutationEntry_)이 담당한다. '저장 중' 카드 잠금을 서버 왕복 동안
// 유지하던 이전 방식은 "예전엔 즉시였는데 느려졌다" 민원의 원인이었다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

const appRoot = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(appRoot, file), "utf8");

function sourceFunction(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `${startMarker} 구현을 찾을 수 있어야 한다`);
  return source.slice(start, end);
}

// ── 클릭 경로 하니스: 즉시 반환 + outbox 기록 + 백그라운드 예약 ──
function toggleHarness() {
  const store = read("lib/data/store.ts");
  const source = sourceFunction(store, "export async function toggleSetup", "\nexport type ToggleReturnResult")
    .replace(
      /export async function toggleSetup\(tradeId: string\): Promise<ToggleSetupResult>/,
      "async function toggleSetup(tradeId)",
    );
  const trade = { tradeId: "T-1", setupDone: false, setupDoneAt: null };
  const context = {
    awaitPendingOnsiteAdds_: async () => {},
    packingPreparationTrade: t => t,
    packingCheckQueue: { flush: async () => {} },
    flushItemCheckWritesForTrade: async () => {},
    state: { trades: [trade], savingTrades: {}, toast: null },
    isSupabase: false,
    writeBackEnabled: true,
    writeBackDisabledReason: "",
    toastSeq: 0,
    activeTradeTransitions: new Set(),
    pendingRemoveEquipmentTrades: new Set(),
    Error,
    Date,
    console: { error() {} },
    outboxPuts: [],
    scheduled: [],
    flashSaves: [],
    set(patch) { Object.assign(context.state, patch); },
    mutateTrade(tradeId, fn) {
      context.state.trades = context.state.trades.map((row) => (row.tradeId === tradeId ? fn(row) : row));
    },
    putCompletionMutationOutbox(entry) { context.outboxPuts.push(entry); },
    scheduleCompletionMutationReplay_(kind, tradeId, delay) { context.scheduled.push([kind, tradeId, delay]); },
    flashSave(tradeId) { context.flashSaves.push(tradeId); },
    createLedgerMutationId(scope) { return scope + ":m" + (context.outboxPuts.length + 1); },
  };
  vm.runInNewContext(`${source}\nthis.toggleSetup = toggleSetup;`, context);
  return context;
}

test("반출완료 클릭은 서버를 기다리지 않고 즉시 확정 표시와 함께 반환한다", async () => {
  const harness = toggleHarness();
  const result = await harness.toggleSetup("T-1");
  assert.equal(result.ok, true);
  assert.equal(harness.state.trades[0].setupDone, true, "완료 상태가 즉시 표시된다");
  assert.equal(harness.outboxPuts.length, 1, "내구 outbox에 목표가 남는다");
  assert.equal(harness.outboxPuts[0].target, true);
  assert.deepEqual(harness.scheduled[0], ["setup", "T-1", 0], "백그라운드 확정이 즉시 예약된다");
  assert.deepEqual(harness.flashSaves, ["T-1"], "즉시 저장 피드백을 보여준다");
  assert.equal(harness.state.savingTrades["T-1"], undefined, "카드를 서버 왕복 동안 잠그지 않는다");
});

test("빠른 연속 클릭은 최신 의도(해제)가 outbox에 남고 모두 즉시 반환한다", async () => {
  const harness = toggleHarness();
  await harness.toggleSetup("T-1"); // on
  const second = await harness.toggleSetup("T-1"); // off (낙관 상태 기준 반전)
  assert.equal(second.ok, true);
  assert.equal(harness.outboxPuts.length, 2);
  assert.equal(harness.outboxPuts[1].target, false, "최신 사용자 의도가 이긴다");
  assert.equal(harness.scheduled.length, 2, "확정 엔진이 최신 목표로 다시 예약된다");
  assert.equal(harness.state.trades[0].setupDone, false);
});

test("클릭 경로 소스에는 네트워크 대기가 없다 (즉시 확정 계약)", () => {
  const store = read("lib/data/store.ts");
  const setup = sourceFunction(store, "export async function toggleSetup", "\nexport type ToggleReturnResult");
  const ret = sourceFunction(store, "export async function toggleReturn", "\n// ── 품목 체크 원장 쓰기 신뢰화");
  for (const body of [setup, ret]) {
    assert.doesNotMatch(body, /await gasMutation|beginTradeTransition/, "원장 완료 왕복과 카드 잠금은 백그라운드에서 처리해야 한다");
    assert.match(body, /putCompletionMutationOutbox/, "내구 outbox 기록 필수");
    assert.match(body, /scheduleCompletionMutationReplay_/, "백그라운드 확정 예약 필수");
  }
});

// ── 백그라운드 확정 엔진: 결과 분기 계약 (정적 단언) ──
test("확정 엔진: 성공은 ACK, 거절은 정본 수렴+알림, 일시 지연은 조용히 백오프", () => {
  const store = read("lib/data/store.ts");
  const replay = sourceFunction(store, "async function replayCompletionMutationEntry_", "\nfunction replayCompletionMutationOutboxes_");
  // 성공: 서버 확정값 반영 후 ACK + 짧은 저장 피드백
  assert.match(replay, /acknowledgeCompletionMutationOutbox\(latest\.kind, latest\.tradeId, latest\.mutationId\);\s*\n\s*flashSave\(latest\.tradeId\)/,
    "성공 시 ACK와 저장 피드백");
  // 명확한 거절: ACK + 거래 라벨 포함 알림 + 정본 재조회로 롤백 수렴
  assert.match(replay, /if \(!isRetryableLedgerError\(error\)\)[\s\S]{0,700}completionTradeLabel_[\s\S]{0,300}reconcileCompletionMutationCanonical_/,
    "거절은 크게 알리고 정본으로 수렴한다");
  // 응답 유실: Supabase만 저장되고 GAS 표식이 빠지는 분할 완료를 막기 위해 같은 명령 재시도
  assert.doesNotMatch(replay, /fetchSetupCompletion\(latest\.tradeId\)/, "Supabase 단독 완료를 ACK하면 안 된다");
  assert.match(replay, /updateCompletionMutationOutboxAttempts\(latest, attempts\)/, "GAS 확인까지 같은 명령을 재시도한다");
  // 재시도 가능: 낙관 유지 + attempts 기록 + 백오프. 반복 지연 토스트는 띄우지 않는다.
  assert.match(replay, /updateCompletionMutationOutboxAttempts\(latest, attempts\)/);
  assert.doesNotMatch(replay, /attempts === 1[\s\S]{0,200}저장 지연/, "일시 오류는 화면을 막지 않고 조용히 재시도한다");
  // 카드 잠금 없음
  assert.doesNotMatch(replay, /beginTradeTransition|beginTradeSave/, "확정 엔진도 카드를 잠그지 않는다");
});

test("스냅샷 게이트: 확정 대기 거래는 원격 스냅샷이 낙관 완료를 덮지 않는다", () => {
  const store = read("lib/data/store.ts");
  assert.match(store, /completionOutboxPending/, "확정 대기 게이트가 있어야 한다");
  assert.match(store, /hasTradeSyncPending[\s\S]{0,220}completionOutboxPending\.has\(tradeId\)/,
    "거래 단위 스냅샷 가드에 포함되어야 한다");
  // 메모리 미러: setItem 실패(프라이빗 모드/쿼터)에도 전송이 유실되지 않는다
  assert.match(store, /completionOutboxMemory/, "탭 메모리 미러가 있어야 한다");
  assert.match(store, /catch \{\s*\n\s*return Object\.fromEntries\(completionOutboxMemory\)/,
    "storage 실패 시에도 메모리 미러로 재생 가능해야 한다");
});

test("반출완료 상태는 전용 완료 경로만 쓰고 브라우저 전체 저장은 완료 필드를 제외한다", () => {
  const remote = read("lib/data/remote.ts");
  const supa = fs.readFileSync(path.resolve(appRoot, "../..", "supabaseSync.js"), "utf8");
  const persist = sourceFunction(remote, "export async function persistTrade", "\n/** 반납 체크의 빠른 경로");
  const structure = sourceFunction(remote, "function tradeStructureRow", "\nfunction scheduleStructureRow");
  const periodic = sourceFunction(supa, "function buildSupabaseTrades_", "\n/** payload 키 구성이 같은 행끼리");
  assert.match(persist, /upsert\(tradeRow, \{[\s\S]*ignoreDuplicates: true/,
    "신규 행은 완전한 최초 상태로 만들되 기존 행은 덮지 않아야 한다");
  assert.match(structure, /delete row\.setup_done/);
  assert.match(structure, /delete row\.setup_done_at/);
  assert.match(structure, /delete row\.return_done/);
  assert.doesNotMatch(periodic, /setup_done(?:_at)?:/, "주기 전체 동기화도 서버 권한 완료 필드를 덮어쓰면 안 된다");
});

// ── 확정 엔진 실행형 하니스: 거절 롤백·재시도 백오프를 실제로 구동한다 ──
function replayHarness({ gasImpl, retryable = false }) {
  const store = read("lib/data/store.ts");
  const source = sourceFunction(store, "async function replayCompletionMutationEntry_", "\nfunction replayCompletionMutationOutboxes_")
    .replace("async function replayCompletionMutationEntry_(entry: CompletionMutationOutboxEntry): Promise<void>", "async function replayEntry(entry)")
    .replace(/ as Trade\["contractStatus"\]/g, "");
  const trade = { tradeId: "T-1", customerName: "김테스트", setupDone: false, setupDoneAt: null, returnDone: false, returnDoneAt: null, contractStatus: "예약", equipments: [] };
  const entry = { kind: "setup", tradeId: "T-1", target: true, mutationId: "m1", optimisticDoneAt: "2026-07-30T10:00:00+09:00", createdAt: Date.now(), attempts: 0 };
  const outbox = { "setup|T-1": entry };
  const context = {
    Date, Math, String, Object, Promise, Error, JSON,
    console: { error() {} },
    state: { trades: [trade] },
    isSupabase: true,
    completionMutationReplayInFlight: new Set(),
    completionDeferralToastShown: new Set(),
    completionOutboxPending: new Set(["T-1"]),
    activeTradeTransitions: new Set(),
    COMPLETION_MUTATION_OUTBOX_TTL_MS: 25 * 60 * 1000,
    acks: [], reconciles: [], toasts: [], schedules: [], attemptsUpdates: [], flashes: [],
    completionMutationOutboxEntryKey: (kind, tid) => `${kind}|${tid}`,
    readCompletionMutationOutbox: () => ({ ...outbox }),
    hasTradePending: () => false,
    mutateTrade(tradeId, fn) { context.state.trades = context.state.trades.map((t) => (t.tradeId === tradeId ? fn(t) : t)); },
    flushItemCheckWritesForTrade: async () => {},
    flushQueuedItemQtyForTrade: async () => {},
    flushReturnCountsPersist: async () => trade,
    checkableItems: (currentTrade) => currentTrade.equipments,
    returnCompletionBlockers: () => [],
    gasMutation: gasImpl,
    requireCompletionMutationResult_(res, field) {
      if (!res || typeof res !== "object" || typeof res[field] !== "boolean") {
        const err = new Error("확정 응답 없음"); err.retryable = true; throw err;
      }
      return res;
    },
    isRetryableLedgerError: () => retryable,
    fetchSetupCompletion: async () => { const err = new Error("정본 조회 실패"); throw err; },
    acknowledgeCompletionMutationOutbox(kind, tid, mid) { context.acks.push([kind, tid, mid]); delete outbox[`${kind}|${tid}`]; },
    reconcileCompletionMutationCanonical_: async (tid) => {
      context.reconciles.push(tid);
      // 정본 재조회는 서버 상태(미완료)로 되돌린다
      context.mutateTrade(tid, (t) => ({ ...t, setupDone: false, setupDoneAt: null }));
    },
    showTransientError(text) { context.toasts.push(text); },
    scheduleCompletionMutationReplay_(kind, tid, delay) { context.schedules.push([kind, tid, delay]); },
    updateCompletionMutationOutboxAttempts(e, attempts) { context.attemptsUpdates.push(attempts); outbox["setup|T-1"] = { ...e, attempts }; },
    completionKindLabel_: (kind) => (kind === "setup" ? "반출완료" : "반납완료"),
    completionTradeLabel_: (tid) => `김테스트(${tid})`,
    flashSave(tid) { context.flashes.push(tid); },
  };
  vm.runInNewContext(`${source}\nthis.replayEntry = replayEntry;`, context);
  return { context, entry };
}

test("확정 엔진 실행: 명확한 거절은 ACK 후 정본 재조회로 낙관 표시를 되돌리고 크게 알린다", async () => {
  const { context, entry } = replayHarness({
    gasImpl: async () => { throw new Error("반납완료 차단: 미확인 품목"); },
    retryable: false,
  });
  await context.replayEntry(entry);
  assert.equal(context.acks.length, 1, "거절은 outbox를 ACK한다");
  assert.deepEqual(context.reconciles, ["T-1"], "정본 재조회로 수렴한다");
  assert.equal(context.state.trades[0].setupDone, false, "낙관 완료 표시가 서버 상태로 되돌아간다");
  assert.ok(context.toasts.some((t) => t.includes("김테스트") && t.includes("저장에 실패")), "거래 라벨과 함께 크게 알린다");
  assert.equal(context.schedules.length, 0, "거절은 재시도하지 않는다");
});

test("확정 엔진 실행: 재시도 가능 오류는 낙관 유지 + 백오프 재예약하며 토스트를 반복하지 않는다", async () => {
  const { context, entry } = replayHarness({
    gasImpl: async () => { const e = new Error("다른 변경 작업 처리 중"); e.retryable = true; throw e; },
    retryable: true,
  });
  await context.replayEntry(entry);
  assert.equal(context.acks.length, 0, "재시도 가능 오류는 ACK하지 않는다");
  assert.equal(context.state.trades[0].setupDone, true, "낙관 완료 표시를 유지한다");
  assert.deepEqual(context.attemptsUpdates, [1]);
  assert.equal(context.schedules.length, 1, "백오프 재예약");
  assert.equal(context.toasts.filter((t) => t.includes("저장 지연")).length, 0, "일시 오류는 조용히 재시도");
  // 두 번째 실패: attempts 2, 지연 토스트 없음
  const second = { ...entry, attempts: 1 };
  await context.replayEntry(second);
  assert.equal(context.toasts.filter((t) => t.includes("저장 지연")).length, 0, "반복 토스트 금지");
});

test("확정 엔진 실행: 성공은 서버 확정값 반영 + ACK + 저장 피드백", async () => {
  const { context, entry } = replayHarness({
    gasImpl: async () => ({ setupDone: true, setupDoneAt: "2026-07-30 10:00:05" }),
    retryable: false,
  });
  await context.replayEntry(entry);
  assert.equal(context.acks.length, 1);
  assert.equal(context.state.trades[0].setupDone, true);
  assert.equal(context.state.trades[0].setupDoneAt, "2026-07-30 10:00:05", "서버 확정 시각을 반영한다");
  assert.deepEqual(context.flashes, ["T-1"]);
  assert.equal(context.reconciles.length, 0);
});

test("반출완료는 GAS UrlFetch 한도와 분리된 서버 정본 경로를 쓰고 내부 오류를 숨긴다", () => {
  const store = read("lib/data/store.ts");
  const route = read("app/api/gas/route.ts");
  const writer = read("lib/data/writeback.ts");
  const gas = fs.readFileSync(path.resolve(appRoot, "../..", "checkAvailability.js"), "utf8");
  const sheetApi = fs.readFileSync(path.resolve(appRoot, "../..", "sheetAPI.js"), "utf8");
  const replay = sourceFunction(store, "async function replayCompletionMutationEntry_", "\nfunction replayCompletionMutationOutboxes_");
  const toggle = sourceFunction(gas, "function toggleSetupDone", "\nfunction normalizeDashboardReturnSetKey_");

  assert.doesNotMatch(replay, /baselineItems|baselineFingerprint|checkableItems\(setupTrade/, "기준선 payload를 만들지 않는다");
  assert.match(writer, /action === "toggleSetup"/, "대형 기준선도 URL 길이 제한 없이 항상 POST로 보내야 한다");
  assert.match(route, /persistCompletionAuthority_[\s\S]*getInventoryAuditServiceClient\(\)[\s\S]*apply_trade_completion/);
  assert.match(route, /p_revision: revision/, "완료 상태 저장은 GAS의 단조 revision을 DB CAS에 전달해야 한다");
  assert.doesNotMatch(route, /taken_qty|CheckoutBaselineItem|checkoutBaselineFingerprint_/);
  assert.match(route, /action === "toggleSetup" \|\| action === "toggleReturn"/);
  assert.match(route, /await fetch\(GAS_URL[\s\S]*await persistCompletionAuthority_/,
    "GAS가 canonical 상태를 정한 뒤 Supabase에 저장해야 오래된 요청이 정본을 되돌리지 않는다");
  assert.match(route, /완료 상태 저장이 지연되어 자동 재시도 중입니다/);
  assert.match(route, /action === "toggleSetup"[\s\S]*GAS confirmation pending[\s\S]*REMOTE_RETRY/,
    "Supabase 저장 뒤 GAS 응답이 끊겨도 내부 오류를 노출하지 않고 재시도해야 한다");
  assert.doesNotMatch(toggle, /dashboardCheckoutBaselineFingerprint_|supaCaptureCheckoutBaseline_|supaSetTradeSetupDone_/);
  assert.doesNotMatch(sheetApi, /case "toggleSetup"[\s\S]*baselineFingerprint/);
});

test("Vercel과 GAS의 반출 기준선 SHA-256 지문은 품목 순서와 무관하게 같다", () => {
  const gas = fs.readFileSync(path.resolve(appRoot, "../..", "checkAvailability.js"), "utf8");
  const start = gas.indexOf("function dashboardCheckoutBaselineFingerprint_");
  const end = gas.indexOf("\nfunction toggleSetupDone", start);
  assert.ok(start >= 0 && end > start);
  const context = {
    normalizeDashboardReturnSetKey_: (value) => String(value ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " "),
    Utilities: {
      DigestAlgorithm: { SHA_256: "sha256" },
      Charset: { UTF_8: "utf8" },
      computeDigest(_algorithm, value) {
        return Array.from(crypto.createHash("sha256").update(value, "utf8").digest());
      },
    },
  };
  vm.runInNewContext(`${gas.slice(start, end)}\nthis.fingerprint = dashboardCheckoutBaselineFingerprint_;`, context);
  const items = [
    // GAS 스케줄 검색 응답에는 isComponent가 없으므로 세트명/장비명 구조로 추론해야 한다.
    { scheduleId: "260723-006-10", name: "V마운트 배터리", qty: 2, setName: "소니 A7S3 풀세트" },
    { scheduleId: "260723-006-02", name: "소니 A7S3 바디(케이지)", qty: 1, setName: "소니 A7S3 풀세트" },
  ];
  const canonical = items.map((item) => ({
    scheduleId: item.scheduleId,
    name: item.name,
    qty: item.qty,
    setName: item.setName,
    isHeader: false,
    isComponent: true,
    onsite: false,
  })).sort((left, right) => left.scheduleId < right.scheduleId ? -1 : left.scheduleId > right.scheduleId ? 1 : 0);
  const expected = crypto.createHash("sha256")
    .update(`260723-006\n${JSON.stringify(canonical)}`, "utf8")
    .digest("hex");
  assert.equal(context.fingerprint("260723-006", items), expected);
});

test("준비 완료된 draft는 구성 확정 응답 후 반출 outbox로 이어진다", async()=>{
  const h=toggleHarness();h.state.trades[0].packing={phase:"draft",version:10};
  let release; const wait=new Promise(r=>release=r);
  h.transitionPacking=()=>({phase:"sealed",version:11});
  h.savePacking=async(id,version,cmd)=>{assert.equal(version,10);assert.equal(cmd.action,"seal");await wait;h.state.trades[0].packing={phase:"sealed",version:11};};
  const action=h.toggleSetup("T-1");assert.equal(h.outboxPuts.length,0);assert.equal(h.state.trades[0].setupDone,false);
  release();const result=await action;assert.equal(result.ok,true);assert.equal(h.outboxPuts.length,1);assert.equal(h.state.trades[0].setupDone,true);
});
test("미확인 구성품과 확정 저장 실패는 반출 완료를 기록하지 않고 이유를 반환한다",async()=>{
  for(const failure of ["unchecked","save"]){const h=toggleHarness();h.state.trades[0].packing={phase:"draft",version:2};
    h.transitionPacking=()=>{if(failure==="unchecked")throw new Error("각 구성품의 실제 종류·수량을 확인해주세요");return {};};
    h.savePacking=async()=>{throw new Error("구성품 저장 실패");};
    const result=await h.toggleSetup("T-1");assert.equal(result.ok,false);assert.match(result.error,/확인|실패/);assert.equal(h.outboxPuts.length,0);assert.equal(h.state.trades[0].setupDone,false);
  }
});

function actualPackingDomain() {
  const ts=require('typescript'), cache=new Map();
  function load(name){
    if(cache.has(name))return cache.get(name);
    const module={exports:{}};cache.set(name,module.exports);
    const source=read(`lib/domain/${name}.ts`);
    const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    vm.runInNewContext(code,{module,exports:module.exports,require:n=>load(n.replace('./','')),structuredClone,Date,Intl,Map,Set,Error});
    return module.exports;
  }
  return load('packing');
}
function readyWirelessFixture(domain) {
  // 문준호 사고의 구성·수량·상태를 재현한다. 고객 개인정보는 포함하지 않는다.
  const set='DJI SDR 트랜스미션';
  const t={tradeId:'T-1',contractStatus:'예약',setupDone:false,returnDone:false,equipments:[
    {scheduleId:'body',name:'소니 FX3 바디(케이지)',qty:1,checkoutState:'taken'},
    {scheduleId:'battery',name:'NP-FZ100',qty:6,checkoutState:'taken'},
    {scheduleId:'charger',name:'NP-FZ100 충전기',qty:2,checkoutState:'taken'},
    {scheduleId:'sdr',name:set,setName:set,isSetHeader:true,qty:1,checkoutState:'taken'},
    {scheduleId:'dummy',name:set+'용 970더미',setName:set,isComponent:true,qty:2,checkoutState:'pending'},
    {scheduleId:'video',name:set+'용 SDI or HDMI',setName:set,isComponent:true,qty:2,checkoutState:'pending'},
    {scheduleId:'arm',name:set+'용 숏암',setName:set,isComponent:true,qty:2,checkoutState:'pending'},
  ]};
  t.packing=domain.transitionPacking(t,{action:'start'},'2026-10-30T00:00:00Z');
  const hdmi=domain.PACKING_PARTS.find(p=>p.name===set+'용 HDMI');
  t.packing=domain.transitionPacking(t,{action:'save',note:'',entries:t.packing.entries.map(e=>e.id==='dummy'?{...e,name:'970배터리',custom:true,partId:'custom:dummy',qty:6}:e.id==='video'?{...e,partId:hdmi.id}:e)},'2026-10-30T00:01:00Z');
  t.packing=domain.transitionPacking(t,{action:'save',note:'',entries:t.packing.entries.map(e=>({...e,checked:true}))},'2026-10-30T00:02:00Z');
  t.packing.version=10;
  return t;
}
test('실제 사고 구성: 체크 완료 draft를 한 번의 클릭으로 확정하며 직접 입력 수량을 보존한다',async()=>{
  const domain=actualPackingDomain(),h=toggleHarness(),t=readyWirelessFixture(domain);
  h.state.trades=[t];h.packingPreparationTrade=domain.packingPreparationTrade;h.transitionPacking=domain.transitionPacking;
  const entries=JSON.stringify(t.packing.entries),actions=[];
  h.savePacking=async(id,version,command)=>{
    assert.equal(id,'T-1');assert.equal(version,10);actions.push(command.action);
    h.state.trades[0]={...h.state.trades[0],packing:domain.transitionPacking(h.state.trades[0],command,'2026-10-31T00:00:00Z')};
  };
  const result=await h.toggleSetup('T-1');
  assert.equal(result.ok,true);assert.deepEqual(actions,['seal']);
  assert.equal(h.state.trades[0].packing.phase,'sealed');assert.equal(h.state.trades[0].packing.version,11);
  assert.equal(JSON.stringify(h.state.trades[0].packing.entries),entries);
  assert.equal(h.outboxPuts.length,1);assert.equal(h.outboxPuts[0].target,true);
});
test('실제 사고 구성: 체크가 하나라도 빠지면 구성 확정과 반출 완료를 모두 거절한다',async()=>{
  const domain=actualPackingDomain(),h=toggleHarness(),t=readyWirelessFixture(domain);
  t.packing.entries.find(e=>e.id==='arm').checked=false;
  h.state.trades=[t];h.packingPreparationTrade=domain.packingPreparationTrade;h.transitionPacking=domain.transitionPacking;
  h.savePacking=async(id, version, command)=>domain.transitionPacking(h.state.trades[0],command,new Date().toISOString());
  const result=await h.toggleSetup('T-1');assert.equal(result.ok,false);assert.match(result.error,/실제 종류·수량/);assert.equal(h.outboxPuts.length,0);
});
test('완료 거절 이유는 카드 오류로 표시하며 처리 중 잠금은 반드시 해제한다',async()=>{
  const source=sourceFunction(read('components/ScheduleCard.tsx'),'async function handleDoneToggle()','\n  // 완료되면 상세 자동 접힘');
  const calls=[];const ctx={memoBlocked:false,identityBlocked:false,isCheckout:true,completing:false,trade:{tradeId:'T-1'},toggleSetup:async()=>({ok:false,error:'구성품 수량 확인 필요'}),
    setCompleting:value=>calls.push(['busy',value]),setCompletionError:value=>calls.push(['error',value]),setOpen:value=>calls.push(['open',value]),Error};
  vm.runInNewContext(source+'\nthis.run=handleDoneToggle;',ctx);await ctx.run();
  assert(calls.some(([kind,value])=>kind==='error'&&value==='구성품 수량 확인 필요'));
  assert.deepEqual(calls.at(-1),['busy',false]);
});
