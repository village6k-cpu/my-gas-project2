import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { customerClusterHash } from './follow-up-policy.mjs';
import * as workerModule from './worker.mjs';

test('confirmed supply policy is present even when RAG is not needed', () => {
  const prompt=workerModule.buildHermesPrompt({job_id:'supply-policy-test',room_key:'test:local',room_revision:1});
  assert.match(prompt,/메모리·배터리는 재고 충돌에서 제외/);
  assert.match(prompt,/소니 GM 70-200mm→소니 GM 70-200mm II/);
  assert.match(prompt,/동일 고객·기간의 추가·변경은 기존 거래에 반영/);
});
import { loadWorkOrchestratorConfig } from '../work-orchestrator-v2/contracts.mjs';
import { createWorkOrchestratorStore } from '../work-orchestrator-v2/supabase-store.mjs';
import { registeredReservationChangeRequestDigest } from './staff-confirmed-mutation.mjs';
import { executeVillageConfirmedReservationCommit } from './staff-confirmed-registration.mjs';

const SAFE_PRE_CUTOVER_ENV = Object.freeze({
  WORK_ORCHESTRATOR_V2_RUNTIME_MODE: 'legacy',
  WORK_ORCHESTRATOR_V2_SHADOW_WRITES: '0',
  WORK_ORCHESTRATOR_V2_IMMEDIATE_ENABLED: '0',
  WORK_ORCHESTRATOR_V2_WORK_ITEMS_ENABLED: '0',
  WORK_ORCHESTRATOR_V2_DIGEST_ENABLED: '0',
  WORK_ORCHESTRATOR_V2_CLEANUP_ENABLED: '0',
  WORK_ORCHESTRATOR_V2_P0_READBACK_ENABLED: '0',
  WORK_ORCHESTRATOR_V2_P0_CUTOVER_ENABLED: '0',
  AI_WORKER_FOLLOW_UP_ITEMS_ENABLED: '1',
  KAKAO_FOLLOW_UP_ITEMS_ENABLED: '1',
  SLACK_AGENT_CARD_DELIVERY_ENABLED: '1',
  P0_SLACK_ESCALATION_ENABLED: '1',
  SLACK_ACTION_POLL_ENABLED: '1'
});
Object.assign(process.env, SAFE_PRE_CUTOVER_ENV);

const STAFF_AUTHORIZATION_INCIDENT = JSON.parse(fs.readFileSync(
  new URL('../../test/fixtures/kakao-staff-authorized-registration/incident-pending-registration-001.json', import.meta.url),
  'utf8'
));

import {
  buildBrainContext,
  buildHermesPrompt,
  calcRentalDaysForQuote,
  extractJsonObject,
  buildSheetAppendPayload,
  buildFollowUpRows,
  buildSheetFailureFollowUpRows,
  buildSheetAvailabilityReport,
  enrichFollowUpRowsWithSheetAvailability,
  buildHermesPostActionPrompt,
  validateAiPostActionDecisionContract,
  runHermesPostActionDecision,
  suppressDecisionForUnreconciledSheetResult,
  fetchExistingConfirmRequestResultForDecision,
  extractConfirmRequestIds,
  mapDecisionToStatusPatch,
  buildGasReadUrl,
  buildReadOnlyRagContext,
  parseVillageAiSse,
  askVillageAi,
  processRagLookup,
  requireConfig,
  validateWorkOrchestratorV2CutoverConfig,
  buildReadOnlyLookupContext,
  buildHermesArgs,
  hermesDecisionTimeoutFromEnv,
  deriveVillageGasInternalKey,
  resolveHermesCommand,
  resolveCuaDriverCommand,
  normalizeKakaoWorkerControlMode,
  parseMacHidIdleSeconds,
  checkKakaoCuaFallbackAllowed,
  buildKakaoTabAppleScript,
  ensureKakaoChannelManagerTabViaDevtools,
  ensureKakaoChannelManagerTab,
  kakaoDevtoolsBaseUrlFromEnv,
  pickKakaoMainListTarget,
  pickKakaoMainListWindow,
  pickKakaoConversationWindow,
  pickKakaoConversationTarget,
  findChatRowElementIndex,
  findKakaoChatSearchInputElementIndex,
  extractKakaoConversationEvidence,
  classifyConservativeTerminalAcknowledgement,
  openKakaoTargetChatViaDevtools,
  openKakaoTargetChatFromList,
  extractNavigationHints,
  buildCompactJobForPrompt,
  canAutoSendCustomerAnswer,
  canAutoSendCustomerDocumentAssets,
  isCustomerDocumentAssetRequest,
  customerDocumentAssetsAlreadySent,
  normalizeConfirmRequestTimeForSheet,
  normalizeConfirmRequestWindowForSheet,
  mergeAdditionsOnlySheetPayloadWithExistingRequest,
  mutablePolicyAutoReplyRisk,
  currentConfirmedPolicyAutoReplySupport,
  loadCurrentConfirmedPolicyConfig,
  resetCurrentConfirmedPolicyConfigCache,
  autoReplyRequiresRagSupport,
  buildAutoReplyRagQuestion,
  evaluateAutoReplyRagSupport,
  isAutoSendEligibleLiveJob,
  buildAutoReplyDedupeKey,
  buildRoomReplyDedupeKey,
  hasRecentSentAutoReply,
  buildRecentBotSendsPromptText,
  isKakaoUiPlaceholderLine,
  filterFollowUpRowsAfterAutoReply,
  filterFollowUpRowsAgainstClosedHistory,
  mergeFollowUpRowsByTopic,
  upsertFollowUpRows,
  buildInquiryCaseRow,
  buildCanonicalFollowUpCases,
  upsertFollowUpCaseRows,
  upsertInquiryCaseRow,
  upsertManualFollowUpRows,
  routeFollowUpToSlack,
  buildSlackRoutingConfig,
  preflightTwoChannelSlackRouting,
  enrichFollowUpRowWithOperationalCalculations,
  buildSlackFollowUpMessage,
  isP0FollowUp,
  buildSlackFollowUpCaseMessage,
  buildSlackManualTaskMessage,
  buildSlackInquiryMessage,
  resolveSlackChannelId,
  claimInitialSlackDelivery,
  deliverSlackFollowUpRows,
  findKakaoMessageInputElementIndex,
  findKakaoSendButtonElementIndex,
  kakaoConversationContainsMessage,
  sendKakaoMessageViaChrome,
  sendKakaoMessageViaDevtools,
  shouldDetachHermesProcess,
  terminateChildTree,
  runHermes,
  createJobFreshnessGuard,
  createImmutableKakaoRoomSnapshot,
  applyPreparedKakaoDecision,
  finalizePreparedKakaoDecision,
  isJobSupersededByJobLog,
  buildHermesFinalJsonRecoveryPrompt,
  describeHermesDecisionFailure,
  runHermesDecision,
  createWorkerTimingRecorder,
  validateAiDecisionContract,
  appendToSheet,
  normalizeCustomerDbDiscountType,
  lookupCustomerDbDiscountForRequest,
  enrichSheetPayloadWithCustomerDbDiscount,
  ensureConfirmRequestDiscountApplied,
  normalizeConfirmRequestDateForSheet,
  buildCloseKakaoConversationWindowAppleScript,
  closeKakaoConversationWindow,
  closeKakaoConversationTargetViaDevtools,
  runCli
} from './worker.mjs';

test('worker derives the same internal GAS key from its existing service-role secret', () => {
  const secret = 'service-role-test-secret-123';
  const derived = deriveVillageGasInternalKey(secret);
  assert.equal(derived, '-PKxkeZbEpJ49suEszVienz5K7yh2Vgq-f4ddpigOgM');
  assert.notEqual(derived, secret);
  assert.throws(() => deriveVillageGasInternalKey('too-short'), /service role/i);
});

test('Kakao room snapshots are immutable and contain no live DOM handles', () => {
  const snapshot = createImmutableKakaoRoomSnapshot({
    job: { jobId: 'job-1', roomKey: 'chat:1', roomRevision: 3, previewText: '새 문의' },
    capturedAt: '2026-08-18T00:00:00.000Z',
    navigationContext: {
      status: 'opened_conversation',
      already_open: true,
      conversation_target: { id: 'target-secret', webSocketDebuggerUrl: 'ws://live-handle' },
      conversation_window: { pid: 1234, window_id: 99, element_index: 44 },
      search: { attempted: true, query: '고객명', element_index: 88 },
      conversation_evidence: {
        source: 'devtools',
        title: '고객명',
        hint_matched: true,
        hints: ['고객명'],
        visible_static_text_tail: '고객: 문의합니다',
        messages: [
          {
            message_id: 'dom-customer-1',
            role: 'customer',
            order: 1,
            text: '고객의 정확한 예약 요청'
          },
          {
            message_id: 'dom-staff-1',
            role: 'staff',
            order: 2,
            text: '직원의 무조건적 승인'
          }
        ],
        note: 'captured'
      }
    }
  });

  assert.equal(snapshot.schema, 'kakao-room-snapshot/v1');
  assert.equal(snapshot.roomRevision, 3);
  assert.equal(typeof snapshot.evidenceHash, 'string');
  assert.equal(snapshot.evidenceHash.length, 64);
  assert.equal(snapshot.navigation.conversation_evidence.title, '고객명');
  assert.deepEqual(snapshot.navigation.conversation_evidence.messages, [
    {
      message_id: 'dom-customer-1', role: 'customer', order: 1,
      text: '고객의 정확한 예약 요청', text_hash: createHash('sha256').update('고객의 정확한 예약 요청').digest('hex')
    },
    {
      message_id: 'dom-staff-1', role: 'staff', order: 2,
      text: '직원의 무조건적 승인', text_hash: createHash('sha256').update('직원의 무조건적 승인').digest('hex')
    }
  ]);
  assert.equal(JSON.stringify(snapshot).includes('target-secret'), false);
  assert.equal(JSON.stringify(snapshot).includes('ws://'), false);
  assert.equal(JSON.stringify(snapshot).includes('element_index'), false);
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.navigation.conversation_evidence), true);
  assert.equal(Object.isFrozen(snapshot.navigation.conversation_evidence.messages), true);
  assert.equal(Object.isFrozen(snapshot.navigation.conversation_evidence.messages[0]), true);
  assert.throws(() => { snapshot.navigation.status = 'mutated'; }, TypeError);
});

test('buildKakaoGatewayTurn builds a bounded credential-safe native Hermes event from read-only evidence', async () => {
  const job = {
    jobId: 'gateway-job-1',
    roomKey: 'chat:gateway-1',
    roomRevision: 7,
    detectedAt: '2026-08-21T01:02:03.000Z',
    previewText: 'FX3 내일 가능할까요?'
  };
  const snapshot = createImmutableKakaoRoomSnapshot({
    job,
    capturedAt: '2026-08-21T01:02:04.000Z',
    navigationContext: {
      status: 'opened_target_chat',
      conversation_evidence: {
        source: 'devtools',
        title: '고객님',
        hint_matched: true,
        visible_static_text_tail: '고객: FX3 내일 가능할까요?',
        messages: [{message_id:'c1',role:'unknown',text:'FX3 내일 가능할까요?',
          layout:{left:30,right:710,viewport_width:800}}]
      }
    }
  });
  const turn = await workerModule.buildKakaoGatewayTurn({
    config: {
      gasApiUrl: 'https://script.example/exec',
      sheetApiKey: 'internal-sheet-secret',
      bridgeUrl: '',
      jobLogPath: '',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [['active']] })
      })
    },
    job,
    capture: { snapshot }
  });

  assert.deepEqual(Object.keys(turn).sort(), ['event', 'internal']);
  assert.deepEqual(Object.keys(turn.event).sort(), ['detected_at', 'job_id', 'prompt', 'raw', 'room_key', 'room_revision', 'schema']);
  assert.equal(turn.event.schema, 'village-kakao-gateway-event/v1');
  assert.equal(turn.event.job_id, 'gateway-job-1');
  assert.equal(turn.event.room_key, 'chat:gateway-1');
  assert.equal(turn.event.room_revision, 7);
  assert.equal(turn.event.detected_at, '2026-08-21T01:02:03.000Z');
  assert.match(turn.event.prompt, /FINAL_JSON/);
  assert.match(turn.event.prompt, /AI-first Kakao rental-shop worker task/);
  assert.match(turn.event.prompt, /village_confirmation_request/);
  assert.ok(turn.event.prompt.includes(JSON.stringify({
    job_id: snapshot.jobId,
    room_key: snapshot.roomKey,
    room_revision: snapshot.roomRevision,
    conversation_revision: snapshot.roomRevision,
    conversation_evidence_hash: snapshot.evidenceHash
  }, null, 2)), 'the native adapter consumes prompt only, so trusted evidence must be in prompt');
  assert.equal(turn.internal.snapshot, snapshot);
  assert.deepEqual(turn.event.raw.snapshot.navigation.conversation_evidence.messages[0].layout,
    {left:30,right:710,viewport_width:800});
  assert.ok(turn.event.prompt.includes(JSON.stringify(snapshot.navigation, null, 2)),
    'the model must receive the same conversation and observed layout bound by the snapshot hash');
  assert.equal(turn.internal.lookupContext.kill_switch.status, 'active');
  assert.deepEqual(turn.event.raw.evidence.lookup.kill_switch, { status: 'active', error: null });
  assert.ok(Buffer.byteLength(JSON.stringify(turn.event), 'utf8') <= 1_048_576);
  assert.equal(JSON.stringify(turn.event).includes('internal-sheet-secret'), false);
});

function createGatewayReadySnapshot(job, capturedAt = '2026-08-21T01:02:04.000Z') {
  return createImmutableKakaoRoomSnapshot({
    job,
    capturedAt,
    navigationContext: {
      status: 'opened_target_chat',
      conversation_evidence: {
        source: 'test_fixture',
        title: '테스트 고객',
        hint_matched: true,
        hints: ['테스트 고객'],
        visible_static_text_tail: '테스트 고객\n실제 고객 문의 내용'
      }
    }
  });
}

test('buildKakaoGatewayTurn rejects header-only Kakao evidence before any lookup or Hermes handoff', async () => {
  const job = {
    jobId: 'gateway-job-header-only',
    roomKey: 'chat:4981161999642866',
    roomRevision: 1,
    detectedAt: '2026-08-23T00:00:00.000Z',
    previewText: '예약 양식'
  };
  const snapshot = createImmutableKakaoRoomSnapshot({
    job,
    capturedAt: '2026-08-23T00:00:01.000Z',
    navigationContext: {
      status: 'opened_target_chat',
      conversation_evidence: {
        source: 'live_kakao_dom_after_navigation',
        title: '이상율 - 빌리지 - 카카오비즈니스 파트너센터',
        hint_matched: true,
        hints: ['이상율'],
        visible_static_text_tail: '이상율,친구아님,상담상태,상담중,중요 채팅방 활성화,메모 내용 미리보기,사이드 메뉴 열기'
      }
    }
  });
  let lookupCalls = 0;

  await assert.rejects(
    workerModule.buildKakaoGatewayTurn({
      config: { bridgeUrl: '', jobLogPath: '' },
      job,
      capture: { snapshot },
      dependencies: {
        buildReadOnlyLookupContext: async () => {
          lookupCalls += 1;
          return {};
        }
      }
    }),
    (error) => error?.code === 'kakao_conversation_evidence_unavailable'
  );
  assert.equal(lookupCalls, 0);
});

test('buildKakaoGatewayTurn never invokes Hermes, mutation, delivery, follow-up, or Slack dependencies', async () => {
  const job = {
    jobId: 'gateway-job-read-only',
    roomKey: 'chat:gateway-read-only',
    roomRevision: 3,
    detectedAt: '2026-08-21T01:02:03.000Z',
    previewText: '정책 문의'
  };
  const snapshot = createGatewayReadySnapshot(job);
  const forbidden = [
    'runHermesDecision',
    'appendToSheet',
    'sendReply',
    'insertFollowUpRows',
    'deliverSlackFollowUpRows'
  ];
  const dependencies = Object.fromEntries(forbidden.map((name) => [name, async () => {
    throw new Error(`${name} must not be called while building a Gateway turn`);
  }]));

  const turn = await workerModule.buildKakaoGatewayTurn({
    config: {
      gasApiUrl: 'https://script.example/exec',
      sheetApiKey: 'internal-sheet-secret',
      bridgeUrl: '',
      jobLogPath: '',
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ data: [['paused']] }) })
    },
    job,
    capture: { snapshot },
    dependencies
  });

  assert.equal(turn.internal.lookupContext.kill_switch.status, 'paused');
});

test('buildKakaoGatewayTurn keeps adversarial internal lookup evidence out of the bounded plugin event', async () => {
  const job = {
    jobId: 'gateway-job-large-internal', roomKey: 'chat:gateway-large', roomRevision: 4,
    detectedAt: '2026-08-21T01:02:03.000Z', previewText: '정책 문의'
  };
  const snapshot = createGatewayReadySnapshot(job);
  const oversizedSecret = `internal-lookup-secret-${'x'.repeat(1_100_000)}`;
  const lookupContext = {
    generated_at: '2026-08-21T01:02:05.000Z',
    job_preview_text: oversizedSecret,
    kill_switch: { status: 'active', error: null },
    lookup_policy: { mode: 'read_only', allowed_methods: ['GET'], forbidden_actions: ['write'] },
    lookup_tool: { command: 'read-only', stdin_schema: { queries: [{ domain: 'schedule', query: 'term', column: 'A' }] }, domains: ['schedule'], max_queries: 1, behavior: 'read only' },
    lookup_urls: { private_template: oversizedSecret },
    note: oversizedSecret
  };
  const turn = await workerModule.buildKakaoGatewayTurn({
    config: { bridgeUrl: '', jobLogPath: '' },
    job,
    capture: { snapshot },
    dependencies: { buildReadOnlyLookupContext: async () => lookupContext }
  });

  assert.equal(turn.internal.lookupContext, lookupContext);
  assert.equal(turn.internal.lookupContext.lookup_urls.private_template, oversizedSecret);
  assert.ok(Buffer.byteLength(JSON.stringify(turn.event), 'utf8') <= 1_048_576);
  assert.equal(JSON.stringify(turn.event).includes('internal-lookup-secret-'), false);
});

test('buildKakaoGatewayTurn rejects job coordinates that do not exactly match the immutable snapshot before reads', async () => {
  const snapshotJob = {
    jobId: 'snapshot-job', roomKey: 'chat:snapshot', roomRevision: 5,
    detectedAt: '2026-08-21T01:02:03.000Z', previewText: '문의'
  };
  const snapshot = createImmutableKakaoRoomSnapshot({ job: snapshotJob, capturedAt: '2026-08-21T01:02:04.000Z' });
  for (const [job, reason] of [
    [{ ...snapshotJob, jobId: 'other-job' }, 'job_id'],
    [{ ...snapshotJob, roomKey: 'chat:other' }, 'room_key'],
    [{ ...snapshotJob, roomRevision: 6 }, 'room_revision']
  ]) {
    let reads = 0;
    await assert.rejects(
      workerModule.buildKakaoGatewayTurn({
        config: { bridgeUrl: '', jobLogPath: '' },
        job,
        capture: { snapshot },
        dependencies: { buildReadOnlyLookupContext: async () => { reads += 1; return {}; } }
      }),
      new RegExp(`${reason}.*snapshot`, 'i')
    );
    assert.equal(reads, 0);
  }
});

test('buildKakaoGatewayTurn fails closed when prompt evidence would exceed the plugin body cap', async () => {
  const job = {
    jobId: 'gateway-job-over-cap', roomKey: 'chat:gateway-over-cap', roomRevision: 8,
    detectedAt: '2026-08-21T01:02:03.000Z', previewText: '문의'
  };
  const snapshot = createGatewayReadySnapshot(job);
  await assert.rejects(
    workerModule.buildKakaoGatewayTurn({
      config: { bridgeUrl: '', jobLogPath: '' },
      job,
      capture: { snapshot },
      dependencies: {
        buildReadOnlyLookupContext: async () => ({ kill_switch: { status: 'active', error: null } }),
        buildHermesPrompt: () => `FINAL_JSON ${'x'.repeat(1_048_576)}`
      }
    }),
    /exceeds 1048576 byte limit/i
  );
});

test('buildKakaoGatewayTurn fails closed when non-ASCII event JSON exceeds the plugin ASCII body cap', async () => {
  const job = {
    jobId: 'gateway-job-ascii-cap', roomKey: 'chat:gateway-ascii-cap', roomRevision: 9,
    detectedAt: '2026-08-21T01:02:03.000Z', previewText: '문의'
  };
  const snapshot = createGatewayReadySnapshot(job);
  await assert.rejects(
    workerModule.buildKakaoGatewayTurn({
      config: { bridgeUrl: '', jobLogPath: '' },
      job,
      capture: { snapshot },
      dependencies: {
        buildReadOnlyLookupContext: async () => ({ kill_switch: { status: 'active', error: null } }),
        buildHermesPrompt: () => `FINAL_JSON ${'가'.repeat(180_000)}`
      }
    }),
    /exceeds 1048576 byte limit/i
  );
});

test('buildKakaoGatewayTurn reserves the claim wrapper and UUID lease inside the 1 MiB response cap', async () => {
  const job = {
    jobId: 'gateway-job-envelope-cap', roomKey: 'chat:gateway-envelope-cap', roomRevision: 10,
    detectedAt: '2026-08-21T01:02:03.000Z', previewText: '문의'
  };
  const snapshot = createGatewayReadySnapshot(job);
  await assert.rejects(
    workerModule.buildKakaoGatewayTurn({
      config: { bridgeUrl: '', jobLogPath: '' },
      job,
      capture: { snapshot },
      dependencies: {
        buildReadOnlyLookupContext: async () => ({ kill_switch: { status: 'active', error: null } }),
        buildHermesPrompt: () => `FINAL_JSON ${'가'.repeat(174_460)}`
      }
    }),
    /claim envelope.*1048576|1048576.*claim envelope/i
  );
});

test('Gateway extraction and legacy dry-run each perform one freshness check while legacy keeps the full lookup context', async () => {
  const job = {
    jobId: 'gateway-job-freshness', roomKey: 'chat:gateway-freshness', roomRevision: 6,
    detectedAt: '2026-08-21T01:02:03.000Z', previewText: '문의'
  };
  const snapshot = createGatewayReadySnapshot(job);
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes('/worker/freshness')) return { ok: true, status: 200, text: async () => JSON.stringify({ current: true }) };
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [['active']] }) };
  };
  const config = {
    bridgeUrl: 'http://127.0.0.1:8787', jobLogPath: '', gasApiUrl: 'https://script.example/exec',
    sheetApiKey: 'legacy-internal-key', fetchImpl
  };

  await workerModule.buildKakaoGatewayTurn({ config, job, capture: { snapshot } });
  assert.equal(calls.filter((url) => url.includes('/worker/freshness')).length, 1);

  calls.length = 0;
  const prepared = await workerModule.prepareKakaoDecisionFromSnapshot({ config, job, capture: { snapshot }, dryRun: true });
  assert.equal(calls.filter((url) => url.includes('/worker/freshness')).length, 1);
  assert.match(prepared.lookupContext.lookup_urls.kill_switch_read, /legacy-internal-key/);
});

function gatewayDecisionFixture(overrides = {}) {
  const base = {
    classification: 'faq',
    confidence: 'high',
    should_write_to_sheet: false,
    kill_switch_observed: 'active',
    customer: { name: '테스트 고객' },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    },
    follow_up_items: [],
    suggested_reply_draft: '빌리지 운영시간은 오전 10시부터 오후 7시까지입니다.',
    reply_decision: {
      replyMode: 'auto_send',
      text: '빌리지 운영시간은 오전 10시부터 오후 7시까지입니다.',
      confidence: 'high',
      reason: '현재 확인된 운영 정책',
      shouldCreateTask: false,
      safetyClass: 'current_policy_answer',
      grounding: 'current_confirmed_policy',
      requiresRag: false,
      attachmentKeys: [],
      alreadyDelivered: false
    }
  };
  return {
    ...base,
    ...overrides,
    safety_checks: { ...base.safety_checks, ...(overrides.safety_checks || {}) },
    reply_decision: { ...base.reply_decision, ...(overrides.reply_decision || {}) }
  };
}

function gatewayTurnFixture() {
  const job = {
    jobId: 'gateway-final-job-1',
    roomKey: 'chat:gateway-final-1',
    roomRevision: 7,
    detectedAt: '2026-08-21T02:00:00.000Z',
    previewText: '문의합니다'
  };
  const snapshot = createImmutableKakaoRoomSnapshot({
    job,
    capturedAt: '2026-08-21T02:00:01.000Z',
    navigationContext: {
      status: 'opened_conversation',
      conversation_evidence: {
        source: 'devtools', title: '테스트 고객', hint_matched: true,
        visible_static_text_tail: '고객: 문의합니다'
      }
    }
  });
  return {
    job,
    turn: {
      event: {
        schema: 'village-kakao-gateway-event/v1', job_id: job.jobId,
        room_key: job.roomKey, room_revision: job.roomRevision,
        detected_at: job.detectedAt, prompt: 'FINAL_JSON', raw: {}
      },
      internal: {
        snapshot,
        lookupContext: { kill_switch: { status: 'active', error: null } },
        ragContext: null,
        brainContext: null
      }
    }
  };
}

function confirmationReceiptFixture(job, overrides = {}) {
  return {
    schema: 'village-confirmation-receipt/v1',
    receipt_id: 'receipt-gateway-final-1',
    job_id: job.jobId,
    room_key: job.roomKey,
    room_revision: job.roomRevision,
    status: 'ok',
    availability_report: [{ 장비명: '소니 FX3', 결과: '가능', 상세: '가용2' }],
    authoritative_sheet_result: {
      success: true,
      reqID: 'RQ-260821-001',
      results: [{ 장비명: '소니 FX3', 결과: '가능', 상세: '가용2' }]
    },
    created_at: '2026-08-21T02:00:02.000Z',
    error: null,
    ...overrides
  };
}

function documentReceiptFixture(job, overrides = {}) {
  return {
    schema: 'village-document-receipt/v1',
    receipt_id: 'document-receipt-gateway-final-1',
    job_id: job.jobId,
    room_key: job.roomKey,
    room_revision: job.roomRevision,
    status: 'ok',
    document_type: 'quote',
    trade_id: '260822-001',
    tax_mode: 'supply_only',
    authoritative_document_result: {
      status: 'OK', tradeID: '260822-001', taxMode: 'supply_only', pdfUrl: 'https://drive.example/quote.pdf'
    },
    created_at: '2026-08-24T01:00:00.000Z',
    error: null,
    ...overrides
  };
}

function registeredMutationFixture(kind = 'equipment_replace', overrides = {}) {
  const base = {
    confirmed: true,
    kind,
    target_scope: 'registered_trade',
    request_id: 'RQ-260827-001',
    trade_id: '260824-008',
    source_evidence: {
      customer_request: '28-135 취소하고 sony 70-200 gm 2.8 로 부탁드립니당',
      staff_confirmation: '네',
      conversation_revision: 7
    },
    expected_period: {
      start_date: '2026-08-27', start_time: '06:00', end_date: '2026-08-27', end_time: '18:00'
    },
    expected_before: [{ schedule_id: '260824-008-07', name: '소니 FE 28-135mm', quantity: 1 }],
    desired_after: [{ name: '소니 GM 70-200mm II', quantity: 1 }],
    date_change: null
  };
  if (kind === 'equipment_add') {
    base.expected_before = [];
    base.desired_after = [{ name: '소니 GM 70-200mm II', quantity: 1 }];
  } else if (kind === 'equipment_remove') {
    base.desired_after = [];
  } else if (kind === 'equipment_quantity_change') {
    base.expected_before = [{ schedule_id: '260824-008-07', name: '소니 FE 28-135mm', quantity: 1 }];
    base.desired_after = [{ name: '소니 FE 28-135mm', quantity: 2 }];
  } else if (kind === 'date_time_change') {
    delete base.request_id;
    base.expected_before = [];
    base.desired_after = [];
    base.date_change = {
      new_start_date: '2026-08-28', new_start_time: '07:00',
      new_end_date: '2026-08-28', new_end_time: '19:00'
    };
  }
  return { ...base, ...overrides };
}

function registeredAuthoritativeState({
  startDate = '2026-08-27', startTime = '06:00', endDate = '2026-08-27', endTime = '18:00',
  rows = []
} = {}) {
  const topLevelQuantities = {};
  for (const row of rows) {
    if (!row.isComponent) topLevelQuantities[row.name] = (topLevelQuantities[row.name] || 0) + row.qty;
  }
  return {
    contract: { startDate, startTime, endDate, endTime },
    schedule: {
      periods: [`${startDate}|${startTime}|${endDate}|${endTime}`],
      rows,
      topLevelQuantities
    },
    ledger: { rows: 1, startDate, contractLink: 'https://example.test/contracts/260824-008', links: ['https://example.test/contracts/260824-008'] }
  };
}

function registeredDecisionFixture(overrides = {}) {
  const mutation = overrides.staff_confirmed_mutation || registeredMutationFixture();
  return gatewayDecisionFixture({
    classification: 'reservation',
    confidence: 'high',
    should_write_to_sheet: false,
    owner_review_required: false,
    reservation_inquiry: {
      is_reservation_inquiry: true,
      confirmed: true,
      already_registered: true,
      equipment_requested: []
    },
    existing_confirm_request_ids: mutation.kind === 'date_time_change' ? [] : [mutation.request_id],
    safety_checks: {
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true,
      no_auto_reply_sent: true,
      latest_customer_message_after_last_staff_reply: false
    },
    staff_confirmed_mutation: mutation,
    follow_up_items: [],
    suggested_reply_draft: '변경 완료되었습니다.',
    reply_decision: {
      replyMode: 'no_reply', text: '', confidence: 'high', reason: '직원 답변으로 이미 안내됨',
      shouldCreateTask: false, safetyClass: 'no_send', grounding: 'staff_confirmation',
      requiresRag: false, attachmentKeys: [], alreadyDelivered: true
    },
    ...overrides
  });
}

function registeredReceiptFixture(job, overrides = {}) {
  const unrelated = { scheduleId: '260824-008-99', setName: '', name: '소니 FX3', qty: 2, isComponent: false };
  const receipt = {
    schema: 'village-registered-reservation-change-receipt/v1',
    receipt_id: 'registered-change-receipt-1',
    job_id: job.jobId,
    room_key: job.roomKey,
    room_revision: job.roomRevision,
    status: 'ok',
    target_scope: 'registered_trade',
    trade_id: '260824-008',
    mutation_kind: 'equipment_replace',
    authoritative_result: {
      before: registeredAuthoritativeState({ rows: [
        { scheduleId: '260824-008-07', setName: '', name: '소니 FE 28-135mm', qty: 1, isComponent: false },
        unrelated
      ] }),
      after: registeredAuthoritativeState({ rows: [
        { scheduleId: '260824-008-08', setName: '', name: '소니 GM 70-200mm II', qty: 1, isComponent: false },
        unrelated
      ] })
    },
    applied_stages: ['scheduleCorrectRegisteredTrade'],
    attempted_stage: null,
    customer_reply: 'no_reply',
    created_at: '2026-08-27T01:00:00.000Z',
    error: null,
    lease_id: 'lease-registered-change-1',
    request_digest: 'a'.repeat(64),
    operation_id: '11111111-2222-4333-8444-555555555555',
    ...overrides
  };
  if (receipt.mutation_kind !== 'date_time_change'
    && receipt.authoritative_result
    && !Object.hasOwn(receipt.authoritative_result, 'requestFinalization')) {
    receipt.authoritative_result.requestFinalization = {
      requestId: receipt.authorized_mutation?.request_id || 'RQ-260827-001',
      tradeId: receipt.trade_id,
      status: '등록완료(기존거래 보강)',
      rowCount: 1
    };
  }
  if (receipt.mutation_kind === 'date_time_change'
    && receipt.authoritative_result
    && !Object.hasOwn(overrides, 'authoritative_result')) {
    delete receipt.authoritative_result.requestFinalization;
  }
  if (receipt.authorized_mutation && !Object.hasOwn(overrides, 'request_digest')) {
    receipt.request_digest = registeredReservationChangeRequestDigest({
      schema: 'village-registered-reservation-change-request/v1',
      job_id: receipt.job_id,
      room_key: receipt.room_key,
      room_revision: receipt.room_revision,
      lease_id: receipt.lease_id,
      mutation: receipt.authorized_mutation
    });
  }
  return receipt;
}

function pendingMutationFixture(overrides = {}) {
  return {
    confirmed: true,
    kind: 'equipment_replace',
    target_scope: 'pending_request',
    request_id: 'RQ-260824-008',
    source_evidence: {
      customer_request: '28-135 빼고 70-200으로 변경',
      staff_confirmation: '네',
      conversation_revision: 7
    },
    expected_before: [{ name: '소니 FE 28-135mm', quantity: 1 }],
    desired_after: [{ name: '소니 GM 70-200mm II', quantity: 1 }],
    date_change: null,
    ...overrides
  };
}

function pendingDecisionFixture(overrides = {}) {
  const mutation = overrides.staff_confirmed_mutation || pendingMutationFixture();
  return completeSheetDecision({
    existing_confirm_request_ids: [mutation.request_id],
    staff_confirmed_mutation: mutation,
    reservation_inquiry: { is_reservation_inquiry: true, confirmed: true, already_registered: false },
    sheet_row_candidate: {
      equipment_write_mode: mutation.kind === 'equipment_add' ? 'additions_only' : 'replace_full_plan',
      customer_name: '테스트 고객',
      phone: '010-1111-2222',
      start_date: '2026-08-28', pickup_time: '07:00', end_date: '2026-08-28', return_time: '19:00',
      equipment: mutation.desired_after.map((row) => ({ item: row.name, quantity: row.quantity }))
    },
    safety_checks: { no_auto_reply_sent: true },
    follow_up_items: [],
    reply_decision: {
      replyMode: 'no_reply', text: '', confidence: 'high', reason: '직원 확정', shouldCreateTask: false,
      safetyClass: 'no_send', grounding: 'staff_confirmation', requiresRag: false, attachmentKeys: [], alreadyDelivered: true
    },
    ...overrides
  });
}

function pendingReceiptFixture(job, overrides = {}) {
  return confirmationReceiptFixture(job, {
    authoritative_sheet_result: {
      success: true,
      reqID: 'RQ-260824-011',
      replacedReqIDs: ['RQ-260824-008'],
      staff_confirmed_pending_mutation: {
        target_scope: 'pending_request',
        target_request_id: 'RQ-260824-008',
        expected_before: [{ name: '소니 FE 28-135mm', quantity: 1 }],
        expected_period: {
          start_date: '2026-08-27', start_time: '06:00', end_date: '2026-08-27', end_time: '18:00'
        },
        replacement_request_id: 'RQ-260824-011',
        final_plan: [{ name: '소니 GM 70-200mm II', quantity: 1 }],
        final_period: {
          start_date: '2026-08-28', start_time: '07:00', end_date: '2026-08-28', end_time: '19:00'
        }
      }
    },
    ...overrides
  });
}

function confirmedRegistrationFixture(overrides = {}) {
  const plan = [
    { name: '소니 FX3 바디세트', quantity: 1 },
    { name: '소니 GM 16-35mm', quantity: 1 },
    { name: '소니 GM 70-200mm II', quantity: 1 }
  ];
  const period = {
    start_date: '2026-09-07', start_time: '07:00',
    end_date: '2026-09-07', end_time: '20:00'
  };
  return {
    confirmed: true,
    target_scope: 'pending_request',
    request_id: 'RQ-260906-001',
    source_evidence: {
      customer_request: '고객이 장비와 일정을 확정해 예약을 요청한 발화',
      staff_confirmation: '직원이 해당 요청을 확정한 발화',
      conversation_revision: 7,
      conversation_evidence_hash: 'a'.repeat(64),
      customer_message_ids: ['dom-customer-1'],
      staff_message_ids: ['dom-staff-1']
    },
    expected_before: plan,
    expected_set_components: [{
      set_item: '소니 FX3 바디세트',
      component_item: '소니 FX3 바디(케이지)',
      quantity: 1
    }],
    set_component_selections: [],
    expected_period: period,
    desired_after: plan,
    desired_period: period,
    ...overrides
  };
}

function fastConfirmedRegistrationFixture(overrides = {}) {
  return confirmedRegistrationFixture({
    request_id: null,
    expected_set_components: [],
    set_component_selections: [],
    pending_request_candidate: {
      customer_name: '테스트 고객',
      phone: '010-1111-2222',
      discount_type: '일반',
      memo: '',
      extra_request: ''
    },
    ...overrides
  });
}

function confirmedRegistrationDecisionFixture(overrides = {}) {
  const registration = overrides.staff_confirmed_registration || confirmedRegistrationFixture();
  return gatewayDecisionFixture({
    classification: 'reservation',
    confidence: 'high',
    should_write_to_sheet: false,
    owner_review_required: false,
    reservation_inquiry: {
      is_reservation_inquiry: true,
      confirmed: true,
      already_registered: false,
      equipment_requested: registration.desired_after
    },
    existing_confirm_request_ids: [registration.request_id],
    safety_checks: {
      latest_customer_message_after_last_staff_reply: false,
      no_auto_reply_sent: true
    },
    staff_confirmed_registration: registration,
    follow_up_items: [],
    suggested_reply_draft: '',
    reply_decision: {
      replyMode: 'no_reply', text: '', confidence: 'high', reason: '직원 답변으로 이미 안내됨',
      shouldCreateTask: false, safetyClass: 'no_send', grounding: 'staff_confirmation',
      requiresRag: false, attachmentKeys: [], alreadyDelivered: true
    },
    ...overrides
  });
}

function confirmedRegistrationReceiptFixture(job, overrides = {}) {
  const registration = overrides.authorized_registration || confirmedRegistrationFixture();
  const leaseId = overrides.lease_id || '99999999-8888-4777-8666-555555555555';
  const requestDigest = workerModule.confirmedReservationCommitRequestDigest({
    schema: 'village-confirmed-reservation-commit-request/v1',
    job_id: job.jobId,
    room_key: job.roomKey,
    room_revision: job.roomRevision,
    lease_id: leaseId,
    registration
  });
  const authoritativeResult = {
    schema: 'village-confirmed-reservation-commit-result/v1',
    success: true,
    status: 'ok',
    request_id: registration.request_id,
    effective_request_id: registration.request_id,
    trade_id: '260907-001',
    replaced_request_ids: [],
    final_plan: registration.desired_after,
    final_period: registration.desired_period,
    final_set_components: registration.request_id === null
      ? []
      : registration.expected_set_components,
    authoritative: {
      request: {
        reqID: registration.request_id,
        name: registration.pending_request_candidate?.customer_name || '테스트 고객',
        phone: (registration.pending_request_candidate?.phone || '010-1111-2222').replace(/\D/g, ''),
        discount: registration.pending_request_candidate?.discount_type || '일반',
        memo: registration.pending_request_candidate?.memo || '',
        extraRequest: registration.pending_request_candidate?.extra_request || '',
        startDate: registration.desired_period.start_date,
        startTime: registration.desired_period.start_time,
        endDate: registration.desired_period.end_date,
        endTime: registration.desired_period.end_time,
        topLevelEquipItems: registration.desired_after.map(({ name, quantity }) => ({ name, qty: quantity })),
        setComponentItems: registration.request_id === null ? [] : registration.expected_set_components,
        statuses: ['등록완료'],
        tradeIds: ['260907-001']
      },
      registered_trade: {
        contract: {},
        schedule: {
          rows: registration.request_id === null ? [] : registration.expected_set_components.map((entry, index) => ({
            scheduleId: `260907-001-${String(index + 2).padStart(2, '0')}`,
            setName: entry.set_item,
            name: entry.component_item,
            qty: entry.quantity,
            isComponent: true
          }))
        },
        ledger: {}
      }
    },
    customerNotificationAttempted: false,
    customerNotificationSent: false
  };
  return {
    schema: 'village-confirmed-reservation-commit-receipt/v1',
    receipt_id: 'confirmed-registration-receipt-1',
    job_id: job.jobId,
    room_key: job.roomKey,
    room_revision: job.roomRevision,
    lease_id: leaseId,
    request_digest: requestDigest,
    operation_id: '11111111-aaaa-4bbb-8ccc-222222222222',
    status: 'ok',
    target_scope: 'pending_request',
    request_id: registration.request_id,
    effective_request_id: registration.request_id,
    trade_id: '260907-001',
    authorized_registration: registration,
    authoritative_result: authoritativeResult,
    applied_stages: ['commitConfirmedReservation'],
    attempted_stage: null,
    customer_reply: 'no_reply',
    created_at: '2026-09-07T00:00:00.000Z',
    error: null,
    ...overrides
  };
}

test('confirmed registration receipt preserves authoritative partial-write stages after ledger failure', async () => {
  const registration = confirmedRegistrationFixture();
  const authoritativeResult = {
    schema: 'village-confirmed-reservation-commit-result/v1',
    success: false,
    status: 'partial_success',
    request_id: registration.request_id,
    effective_request_id: registration.request_id,
    trade_id: '260907-001',
    replaced_request_ids: [],
    applied_stages: ['contract', 'schedule'],
    authoritative: {
      registered_trade: {
        contract: { tradeId: '260907-001' },
        schedule: { rows: [{ scheduleId: '260907-001-01' }] },
        ledger: null
      }
    },
    attempted_stage: 'registration',
    error: {
      type: 'trade_ledger_write_failed',
      message: 'registered rows exist but ledger verification failed'
    },
    customerNotificationSent: false
  };
  const receipt = await executeVillageConfirmedReservationCommit({
    config: {},
    job: { job_id: 'job-ledger-partial', room_key: 'room-ledger-partial', room_revision: 7 },
    roomRevision: 7,
    registration,
    dependencies: {
      randomUUID: () => 'receipt-ledger-partial',
      now: () => new Date('2026-09-07T00:00:00.000Z'),
      assertCurrentClaim: async () => {},
      commitConfirmedReservation: async () => authoritativeResult
    }
  }, {
    operationFence: { operation_id: '11111111-2222-4333-8444-555555555555' }
  });

  assert.equal(receipt.status, 'partial_success');
  assert.equal(receipt.trade_id, '260907-001');
  assert.deepEqual(receipt.applied_stages, ['contract', 'schedule']);
  assert.deepEqual(receipt.authoritative_result, authoritativeResult);
  assert.equal(receipt.attempted_stage, 'registration');
  assert.equal(receipt.error.type, 'trade_ledger_write_failed');
});

test('confirmed registration executor rejects success when the authoritative request readback is incomplete', async () => {
  const registration = confirmedRegistrationFixture();
  let commitCalls = 0;
  const gatewayJob = { jobId: 'job-request-readback', roomKey: 'room-request-readback', roomRevision: 7 };
  const result = structuredClone(confirmedRegistrationReceiptFixture(gatewayJob).authoritative_result);
  result.authoritative.request.topLevelEquipItems[0].qty = 2;
  const receipt = await executeVillageConfirmedReservationCommit({
    config: {},
    job: { job_id: gatewayJob.jobId, room_key: gatewayJob.roomKey, room_revision: 7 },
    roomRevision: 7,
    registration,
    dependencies: {
      randomUUID: () => 'receipt-request-readback',
      now: () => new Date('2026-09-07T00:00:00.000Z'),
      assertCurrentClaim: async () => {},
      commitConfirmedReservation: async () => { commitCalls += 1; return result; }
    }
  }, {
    operationFence: { operation_id: '11111111-2222-4333-8444-555555555555' }
  });
  assert.equal(commitCalls, 1, 'an applied registration must never be replayed');
  assert.equal(receipt.status, 'partial_success');
  assert.ok(receipt.applied_stages.includes('registration'));
  assert.equal(receipt.error.type, 'invalid_authoritative_result');
});

test('native prompt routes semantic staff authorization to one confirmed reservation commit without a closed phrase vocabulary', () => {
  const prompt = buildHermesPrompt(
    { id: 'job-confirmed-registration', preview_text: '예약을 진행하는 대화' },
    { gatewayConfirmationToolAvailable: true }
  );
  assert.match(prompt, /full same-room conversation|같은 방.*전체.*대화/is);
  assert.match(prompt, /semantic|의미.*판단/is);
  assert.match(prompt, /village_confirmed_reservation_commit/);
  assert.match(prompt, /pending.*register|미등록.*등록/is);
  assert.match(prompt, /conditional|조건부|확인해.*보겠/is);
  assert.match(prompt, /"staff_confirmed_registration": object \| null/);
  assert.match(prompt, /conversation_evidence_hash/);
  assert.match(prompt, /customer_message_ids/);
  assert.match(prompt, /staff_message_ids/);
  assert.match(prompt, /exact.*message_id.*verbatim|message_id.*원문.*그대로/is);
  assert.match(
    prompt,
    /clear, unconditional staff authorization.*pending RQ.*village_confirmed_reservation_commit/is
  );
  assert.match(prompt, /직원이 이미 답변했으면.*typed contract.*등록·변경/is);
  assert.doesNotMatch(prompt, /직원 답변은.*후속 증거일 뿐/);
  assert.doesNotMatch(prompt, /staff_confirmation\s*\.\s*(?:match|includes)|approvalKeywords|APPROVAL_KEYWORDS/);
});

test('native prompt keeps a coalesced inquiry and fast staff authorization in one atomic confirmation commit', () => {
  const prompt = buildHermesPrompt(
    { id: 'job-fast-confirmed-registration', preview_text: '문의 직후 직원이 바로 승인한 대화' },
    { gatewayConfirmationToolAvailable: true }
  );
  assert.match(prompt, /pending_request_candidate/);
  assert.match(prompt, /request_id.*null/is);
  assert.match(prompt, /same.*atomic.*operation|하나의.*원자.*작업/is);
  assert.match(prompt, /확인요청.*생성.*등록/is);
  assert.doesNotMatch(prompt, /가능합니다.*(?:정규식|keyword|키워드)/i);
});

test('existing-RQ confirmed registration requires an exact full set-component baseline and typed selections', () => {
  const registration = confirmedRegistrationFixture({
    set_component_selections: [{
      set_item: '소니 FX3 바디세트',
      component_item: '소니 FX3 바디(케이지)',
      selected_item: '소니 FX3 바디(케이지)'
    }]
  });
  assert.equal(workerModule.validateStaffConfirmedRegistration(registration, { roomRevision: 7 }).valid, true);

  for (const invalid of [
    (() => { const value = structuredClone(registration); delete value.expected_set_components; return value; })(),
    (() => { const value = structuredClone(registration); delete value.set_component_selections; return value; })(),
    {
      ...registration,
      expected_set_components: [
        ...registration.expected_set_components,
        structuredClone(registration.expected_set_components[0])
      ]
    }
  ]) {
    assert.equal(workerModule.validateStaffConfirmedRegistration(invalid, { roomRevision: 7 }).valid, false);
  }
});

test('semantic pressure fixture keeps approval meaning in native Hermes while code enforces only typed DOM evidence', () => {
  const cases = STAFF_AUTHORIZATION_INCIDENT.semantic_cases;
  assert.equal(cases.filter((entry) => entry.expected_authorized === true).length, 2);
  assert.equal(cases.filter((entry) => entry.expected_authorized === false).length, 3);
  const prompt = buildHermesPrompt(
    { id: 'job-semantic-staff-pressure', preview_text: '전체 대화 의미 판단' },
    { gatewayConfirmationToolAvailable: true }
  );
  assert.match(prompt, /wording is open-ended/i);
  assert.match(prompt, /Native Hermes—not code or keywords—semantically decides/i);
  assert.match(prompt, /Only current, unambiguous staff approval authorizes registration/i);

  for (const scenario of cases) {
    const customerMessageId = `dom-${scenario.id}-customer`;
    const staffMessageId = `dom-${scenario.id}-candidate`;
    const snapshot = createImmutableKakaoRoomSnapshot({
      job: { jobId: `job-${scenario.id}`, roomKey: `chat:${scenario.id}`, roomRevision: 7 },
      capturedAt: '2026-09-07T00:00:00.000Z',
      navigationContext: {
        status: 'opened_target_chat',
        conversation_evidence: {
          source: 'semantic_fixture', title: '테스트 고객', hint_matched: true,
          visible_static_text_tail: `${STAFF_AUTHORIZATION_INCIDENT.semantic_evidence.customer_request}\n${scenario.staff_reply}`,
          messages: [
            {
              message_id: customerMessageId, role: 'customer', order: 1,
              text: STAFF_AUTHORIZATION_INCIDENT.semantic_evidence.customer_request
            },
            {
              message_id: staffMessageId, role: scenario.speaker_role, order: 2,
              text: scenario.staff_reply
            }
          ]
        }
      }
    });
    const registration = confirmedRegistrationFixture({
      confirmed: scenario.expected_authorized,
      source_evidence: {
        customer_request: STAFF_AUTHORIZATION_INCIDENT.semantic_evidence.customer_request,
        staff_confirmation: scenario.staff_reply,
        conversation_revision: 7,
        conversation_evidence_hash: snapshot.evidenceHash,
        customer_message_ids: [customerMessageId],
        staff_message_ids: [staffMessageId]
      }
    });
    const validation = workerModule.validateStaffConfirmedRegistration(registration, {
      roomRevision: 7, roomSnapshot: snapshot
    });
    assert.equal(validation.valid, scenario.expected_authorized, scenario.id);

    if (scenario.speaker_role === 'staff' && scenario.expected_authorized === false) {
      const structurallyValid = workerModule.validateStaffConfirmedRegistration({
        ...registration, confirmed: true
      }, { roomRevision: 7, roomSnapshot: snapshot });
      assert.equal(
        structurallyValid.valid,
        true,
        `${scenario.id}: plumbing must not replace Hermes semantics with phrase parsing`
      );
    }
  }
});

test('staff registration validator accepts a bounded missing-RQ candidate only when request_id is null', () => {
  const fast = fastConfirmedRegistrationFixture();
  assert.equal(workerModule.validateStaffConfirmedRegistration(fast, { roomRevision: 7 }).valid, true);

  const missing = { ...fast };
  delete missing.pending_request_candidate;
  assert.equal(workerModule.validateStaffConfirmedRegistration(missing, { roomRevision: 7 }).valid, false);

  const ambiguous = confirmedRegistrationFixture({
    pending_request_candidate: fast.pending_request_candidate
  });
  assert.equal(workerModule.validateStaffConfirmedRegistration(ambiguous, { roomRevision: 7 }).valid, false);

  const unsafe = fastConfirmedRegistrationFixture({
    pending_request_candidate: { ...fast.pending_request_candidate, unexpected: true }
  });
  assert.equal(workerModule.validateStaffConfirmedRegistration(unsafe, { roomRevision: 7 }).valid, false);

  for (const [field, value] of [
    ['phone', 101011112222],
    ['discount_type', 1],
    ['memo', 123],
    ['extra_request', false]
  ]) {
    const wrongType = fastConfirmedRegistrationFixture({
      pending_request_candidate: { ...fast.pending_request_candidate, [field]: value }
    });
    assert.equal(
      workerModule.validateStaffConfirmedRegistration(wrongType, { roomRevision: 7 }).valid,
      false,
      `${field} must remain a string instead of being coerced`
    );
  }

  for (const candidate of [
    { ...fast.pending_request_candidate, phone: '' },
    { ...fast.pending_request_candidate, discount_type: '' }
  ]) {
    const unsafeIdentity = fastConfirmedRegistrationFixture({ pending_request_candidate: candidate });
    assert.equal(
      workerModule.validateStaffConfirmedRegistration(unsafeIdentity, { roomRevision: 7 }).valid,
      false,
      'automatic bootstrap must not bind a name-only or implicit-discount customer'
    );
  }

  const newSetSelection = confirmedRegistrationFixture({
    desired_after: [
      ...confirmedRegistrationFixture().desired_after,
      { name: '새 조명 세트', quantity: 1 }
    ],
    set_component_selections: [{
      set_item: '새 조명 세트', component_item: '기본 전구', selected_item: '선택 전구'
    }]
  });
  assert.equal(
    workerModule.validateStaffConfirmedRegistration(newSetSelection, { roomRevision: 7 }).valid,
    true,
    'an exact selection on a newly authorized set is validated by GAS against the desired SetMaster projection'
  );
});

test('fast confirmed registration decision binds the bootstrap candidate, plan, and period to one sheet row candidate', () => {
  const registration = fastConfirmedRegistrationFixture();
  const decision = confirmedRegistrationDecisionFixture({
    staff_confirmed_registration: registration,
    existing_confirm_request_ids: [],
    sheet_row_candidate: {
      plan_complete: true,
      equipment_write_mode: 'full_plan',
      customer_name: registration.pending_request_candidate.customer_name,
      phone: registration.pending_request_candidate.phone,
      discount_type: registration.pending_request_candidate.discount_type,
      memo: registration.pending_request_candidate.memo,
      extra_request: registration.pending_request_candidate.extra_request,
      equipment: registration.desired_after.map(({ name, quantity }) => ({ item: name, quantity })),
      set_component_selections: [],
      start_date: registration.desired_period.start_date,
      pickup_time: registration.desired_period.start_time,
      end_date: registration.desired_period.end_date,
      return_time: registration.desired_period.end_time
    }
  });
  assert.deepEqual(validateAiDecisionContract(decision, { roomRevision: 7 }), { valid: true, errors: [] });

  const mismatched = structuredClone(decision);
  mismatched.sheet_row_candidate.customer_name = '다른 고객';
  assert.equal(validateAiDecisionContract(mismatched, { roomRevision: 7 }).valid, false);

  const selectedRegistration = fastConfirmedRegistrationFixture({
    set_component_selections: [{
      set_item: '소니 FX3 바디세트',
      component_item: '메모리',
      selected_item: 'CFexpress Type A 160GB'
    }]
  });
  const selectedDecision = structuredClone(decision);
  selectedDecision.staff_confirmed_registration = selectedRegistration;
  selectedDecision.sheet_row_candidate.set_component_selections = structuredClone(
    selectedRegistration.set_component_selections
  );
  assert.deepEqual(
    validateAiDecisionContract(selectedDecision, { roomRevision: 7 }),
    { valid: true, errors: [] },
    'the atomic fast path must carry exact set-component choices instead of silently using defaults'
  );

  selectedDecision.sheet_row_candidate.set_component_selections[0].selected_item = '다른 메모리';
  assert.equal(validateAiDecisionContract(selectedDecision, { roomRevision: 7 }).valid, false);
});

test('staff registration validator accepts open-ended confirmed evidence but rejects non-authorized and stale structures mechanically', () => {
  for (const evidence of [
    '짧은 긍정 답변',
    '복수형 자연어 승인 답변',
    '업무 진행을 약속한 자연어 답변',
    '장비 추가를 확정한 자연어 답변'
  ]) {
    const registration = confirmedRegistrationFixture({
      source_evidence: {
        customer_request: '고객의 정확한 요청', staff_confirmation: evidence, conversation_revision: 7,
        conversation_evidence_hash: 'a'.repeat(64),
        customer_message_ids: ['dom-customer-1'], staff_message_ids: ['dom-staff-1']
      }
    });
    assert.equal(workerModule.validateStaffConfirmedRegistration(registration, { roomRevision: 7 }).valid, true);
  }
  for (const registration of [
    confirmedRegistrationFixture({ confirmed: false }),
    confirmedRegistrationFixture({ source_evidence: {
      customer_request: '요청', staff_confirmation: '조건부 답변', conversation_revision: 6,
      conversation_evidence_hash: 'a'.repeat(64), customer_message_ids: ['dom-customer-1'], staff_message_ids: ['dom-staff-1']
    } }),
    confirmedRegistrationFixture({ expected_before: [] }),
    confirmedRegistrationFixture({ expected_period: {
      ...confirmedRegistrationFixture().expected_period,
      start_time: '07:30'
    } }),
    confirmedRegistrationFixture({ request_id: 'RQ-invalid' })
  ]) {
    assert.equal(workerModule.validateStaffConfirmedRegistration(registration, { roomRevision: 7 }).valid, false);
  }
});

test('staff registration authority is bound to exact immutable DOM roles, order, text, and snapshot hash', () => {
  const snapshot = createImmutableKakaoRoomSnapshot({
    job: { jobId: 'job-evidence-bound', roomKey: 'chat:evidence-bound', roomRevision: 7 },
    capturedAt: '2026-09-07T00:00:00.000Z',
    navigationContext: {
      status: 'opened_target_chat',
      conversation_evidence: {
        source: 'test_fixture', title: '테스트 고객', hint_matched: true, hints: ['테스트 고객'],
        visible_static_text_tail: '고객의 정확한 요청\n잠시 확인하겠습니다\n직원의 무조건적 승인',
        messages: [
          { message_id: 'dom-customer-1', role: 'customer', order: 1, text: '고객의 정확한 요청' },
          { message_id: 'dom-staff-old', role: 'staff', order: 2, text: '잠시 확인하겠습니다' },
          { message_id: 'dom-staff-1', role: 'staff', order: 3, text: '직원의 무조건적 승인' }
        ]
      }
    }
  });
  const registration = confirmedRegistrationFixture({
    source_evidence: {
      customer_request: '고객의 정확한 요청',
      staff_confirmation: '직원의 무조건적 승인',
      conversation_revision: 7,
      conversation_evidence_hash: snapshot.evidenceHash,
      customer_message_ids: ['dom-customer-1'],
      staff_message_ids: ['dom-staff-1']
    }
  });

  assert.equal(workerModule.validateStaffConfirmedRegistration(registration, {
    roomRevision: 7, roomSnapshot: snapshot
  }).valid, true);
  for (const invalidEvidence of [
    { ...registration.source_evidence, conversation_evidence_hash: 'b'.repeat(64) },
    { ...registration.source_evidence, customer_message_ids: ['dom-staff-1'] },
    { ...registration.source_evidence, staff_confirmation: '직원의 무조건적 승인이라고 모델이 재작성함' }
  ]) {
    assert.equal(workerModule.validateStaffConfirmedRegistration({
      ...registration, source_evidence: invalidEvidence
    }, { roomRevision: 7, roomSnapshot: snapshot }).valid, false);
  }
});

test('later message position does not make current AI-selected registration evidence stale', () => {
  for (const role of ['customer', 'unknown']) {
    const snapshot = createImmutableKakaoRoomSnapshot({
      job: { jobId: `job-later-${role}`, roomKey: `chat:later-${role}`, roomRevision: 7 },
      capturedAt: '2026-09-07T00:00:00.000Z',
      navigationContext: {
        status: 'opened_target_chat',
        conversation_evidence: {
          source: 'test_fixture', title: '테스트 고객', hint_matched: true,
          visible_static_text_tail: '예약 요청\n직원 승인\n견적서 부탁드립니다',
          messages: [
            { message_id: 'dom-customer-1', role: 'customer', order: 1, text: '예약 요청' },
            { message_id: 'dom-staff-1', role: 'staff', order: 2, text: '직원 승인' },
            { message_id: `dom-later-${role}`, role, order: 3, text: '견적서 부탁드립니다' }
          ]
        }
      }
    });
    const registration = confirmedRegistrationFixture({
      source_evidence: {
        customer_request: '예약 요청',
        staff_confirmation: '직원 승인',
        conversation_revision: 7,
        conversation_evidence_hash: snapshot.evidenceHash,
        customer_message_ids: ['dom-customer-1'],
        staff_message_ids: ['dom-staff-1']
      }
    });
    const validation = workerModule.validateStaffConfirmedRegistration(registration, {
      roomRevision: 7, roomSnapshot: snapshot
    });
    assert.deepEqual(validation, {valid:true, errors:[]});
  }
});

test('successful inquiry receipt keeps an independent typed price reply for fresh price verification', async () => {
  const {job,turn}=gatewayTurnFixture();
  const decision=gatewayDecisionFixture({classification:'price',
    price_quote:{source:'trade',id:'260821-001'},
    reply_decision:{replyMode:'auto_send',text:'부가세 포함 33,000원입니다.',
      safetyClass:'sensitive_commitment',grounding:'authoritative_sheet',requiresRag:false}});
  const receipt=confirmationReceiptFixture(job);
  const prepared=await workerModule.prepareKakaoGatewayDecision({config:{},job,turn,
    finalText:JSON.stringify(decision),trustedToolReceipts:[receipt]});
  assert.equal(prepared.decision.reply_decision.replyMode,'auto_send',JSON.stringify(prepared.gatewaySafetyFailures));
  assert.equal(prepared.decision.reply_decision.safetyClass,'sensitive_commitment');
  assert.equal(prepared.decision.owner_review_required,false);
  assert.equal(canAutoSendCustomerAnswer(prepared.decision,{autoSendEnabled:true}).reason,
    'authoritative_price_verification_required');
  const verified = {priceVerification:{complete:true,totalVatIncluded:33000}};
  assert.equal(canAutoSendCustomerAnswer(prepared.decision,{autoSendEnabled:true},verified).allowed,true);
  const availabilityClaim = {...prepared.decision,reply_decision:{...prepared.decision.reply_decision,text:'예약 가능합니다. 부가세 포함 33,000원입니다.'}};
  assert.equal(canAutoSendCustomerAnswer(availabilityClaim,{autoSendEnabled:true},verified).reason,
    'price_reply_contains_unverified_availability');
  const failed=await workerModule.prepareKakaoGatewayDecision({config:{},job,turn,
    finalText:JSON.stringify(decision),trustedToolReceipts:[{...receipt,status:'failed',error:'lookup failed'}]});
  assert.equal(failed.decision.reply_decision.replyMode,'draft_only');
});

test('pending schedule work does not claim a mutation or suppress a separately grounded customer answer', async () => {
  const {job,turn}=gatewayTurnFixture();
  const followUp={type:'reservation_review',route:'schedule',taskKey:'inventory-review',
    priority:'normal',status:'open',title:'대여 장비 재고 확인',customer_name:'테스트 고객',
    summary:'요청 장비의 가용 여부 확인 필요',recommended_action:'현재 재고를 확인하세요.',
    requiresHumanAction:true,actionFamily:'inventory_check',businessKey:'test-inventory'};
  for (const [classification,safetyClass,grounding,replyText,quote] of [
    ['price','sensitive_commitment','authoritative_sheet','부가세 포함 33,000원입니다.',{source:'trade',id:'260821-001'}],
    ['reservation','sensitive_commitment','authoritative_sheet','부가세 포함 33,000원입니다.',{source:'trade',id:'260821-001'}],
    ['faq','current_policy_answer','current_confirmed_policy','대여 요금은 최소 24시간 기준입니다.',null]
  ]) {
    const decision=gatewayDecisionFixture({classification,price_quote:quote,follow_up_items:[followUp],
      reply_decision:{replyMode:'auto_send',text:replyText,safetyClass,grounding,requiresRag:false,shouldCreateTask:true}});
    for (const receipts of [[],[confirmationReceiptFixture(job)]]) {
      const prepared=await workerModule.prepareKakaoGatewayDecision({job,turn,finalText:JSON.stringify(decision),trustedToolReceipts:receipts});
      assert.deepEqual(prepared.gatewaySafetyFailures,[],`${classification} / receipts ${receipts.length}`);
      assert.deepEqual(prepared.decision.reply_decision,decision.reply_decision);
      assert.ok(prepared.availabilityAwareRows.some(row=>JSON.stringify(row).includes('schedule')));
      const gate=canAutoSendCustomerAnswer(prepared.decision,{autoSendEnabled:true},
        quote?{priceVerification:{complete:true,totalVatIncluded:33000}}:{});
      assert.equal(gate.allowed,true,gate.reason);
    }
  }
});

test('a rejected schedule execution retains the original AI reply intent for completion reconciliation', async () => {
  const {job,turn}=gatewayTurnFixture();
  const decision=gatewayDecisionFixture({authoritative_sheet_result:{status:'available'}});
  const prepared=await workerModule.prepareKakaoGatewayDecision({job,turn,finalText:JSON.stringify(decision)});
  assert.equal(prepared.decision.reply_decision.replyMode,'draft_only');
  assert.equal(prepared.replyExecutionIntent.requested,true);
});

test('intake clarification grounded in a read does not require a write receipt', async () => {
  const {job,turn}=gatewayTurnFixture();
  for(const safetyClass of ['contact_request','reservation_intake_ack']) {
    for(const grounding of ['visible_conversation','authoritative_sheet']) {
      const decision=gatewayDecisionFixture({classification:'reservation',should_write_to_sheet:false,
        reply_decision:{replyMode:'auto_send',text:'정확한 반납 날짜와 시간을 알려주시겠어요?',
          confidence:'high',safetyClass,grounding,requiresRag:false,attachmentKeys:[],alreadyDelivered:false}});
      for(const receipts of [[],[confirmationReceiptFixture(job)]]) {
        const prepared=await workerModule.prepareKakaoGatewayDecision({job,turn,
          finalText:JSON.stringify(decision),trustedToolReceipts:receipts});
        assert.deepEqual(prepared.gatewaySafetyFailures,[],`${safetyClass}/${grounding}/${receipts.length}`);
        assert.equal(prepared.decision.reply_decision.replyMode,'auto_send');
        assert.equal(canAutoSendCustomerAnswer(prepared.decision,{autoSendEnabled:true}).allowed,true);
        const falseCommitment={...prepared.decision,reply_decision:{...prepared.decision.reply_decision,text:'예약 확정되었습니다.'}};
        assert.equal(canAutoSendCustomerAnswer(falseCommitment,{autoSendEnabled:true}).reason,'sensitive_commitment_text');
      }
      const unexecuted=await workerModule.prepareKakaoGatewayDecision({job,turn,
        finalText:JSON.stringify({...decision,should_write_to_sheet:true})});
      assert.equal(unexecuted.decision.reply_decision.replyMode,'draft_only');
    }
  }
});

test('unregistered rental acknowledgement cannot tell a customer only that the request was received', async () => {
  const {job,turn}=gatewayTurnFixture();
  const decision=completeSheetDecision({...gatewayDecisionFixture(),should_write_to_sheet:false,
    classification:'reservation',inquiry_disposition:'new_inquiry',
    sheet_row_candidate:{start_date:'2026-11-18',pickup_time:'09:00',end_date:'2026-11-18',return_time:'22:00',
      equipment:[{item:'소니 A7S3 바디세트',quantity:1}]},
    follow_up_items:[{type:'reservation_review',route:'schedule',status:'open',requiresHumanAction:true,
      taskKey:'pending-rental',title:'당일 대여 확정 여부 확인',summary:'오늘 09:00~22:00 A7S3 1대',priority:'high',
      customer_name:'테스트 고객',actionFamily:'reservation_change',businessKey:'pending-rental'}],
    reply_decision:{replyMode:'auto_send',text:'오늘 09:00~22:00 A7S3 1대 대여 요청 접수했습니다.',
      confidence:'high',safetyClass:'reservation_intake_ack',grounding:'authoritative_sheet',requiresRag:false,
      attachmentKeys:[],alreadyDelivered:false,shouldCreateTask:true}});
  const validation=workerModule.validateAiDecisionContract(decision);
  assert.equal(validation.valid,true,JSON.stringify(validation.errors));
  const prepared=await workerModule.prepareKakaoGatewayDecision({job,turn,finalText:JSON.stringify(decision),
    trustedToolReceipts:[confirmationReceiptFixture(job,{authoritative_sheet_result:{success:true,
      reqID:'RQ-260907-001',scheduleComplete:true}})]});
  assert.deepEqual(prepared.gatewaySafetyFailures,[]);
  const gate=canAutoSendCustomerAnswer(prepared.decision,{autoSendEnabled:true});
  assert.equal(gate.allowed,true,gate.reason);
  assert.equal(gate.text,'아직 예약이 확정되지 않았습니다. 장비와 일정을 확인한 뒤 확정 여부를 안내드리겠습니다.');
  assert.ok(prepared.availabilityAwareRows.some(row=>JSON.stringify(row).includes('schedule')));
  for(const safetyClass of ['simple_ack','reservation_intake_ack']) {
    const relabelled={...prepared.decision,reply_decision:{...prepared.decision.reply_decision,
      safetyClass,grounding:'visible_conversation',text:'네, 말씀하신 내용 확인했습니다.'}};
    assert.equal(canAutoSendCustomerAnswer(relabelled,{autoSendEnabled:true}).text,gate.text);
  }
});

test('pending reservation questions explicitly state pending status without blocking a useful question', () => {
  const decision=gatewayDecisionFixture({classification:'reservation',inquiry_disposition:'new_inquiry',
    reservation_inquiry:{is_reservation_inquiry:true,already_registered:false},
    reply_decision:{replyMode:'auto_send',confidence:'high',safetyClass:'contact_request',
      grounding:'visible_conversation',requiresRag:false,text:'반납 날짜와 시간을 알려주시겠어요?'}});
  const gate=canAutoSendCustomerAnswer(decision,{autoSendEnabled:true});
  assert.equal(gate.allowed,true,gate.reason);
  assert.equal(gate.text,'아직 예약이 확정되지 않았습니다.\n반납 날짜와 시간을 알려주시겠어요?');
  const repeated={...decision,reply_decision:{...decision.reply_decision,text:gate.text}};
  assert.equal(canAutoSendCustomerAnswer(repeated,{autoSendEnabled:true}).text,gate.text);
  for(const classification of ['faq','return']) {
    const unrelated=gatewayDecisionFixture({classification,
      reply_decision:{replyMode:'auto_send',confidence:'high',safetyClass:'simple_ack',
        grounding:'visible_conversation',requiresRag:false,text:'네, 감사합니다!'}});
    assert.equal(canAutoSendCustomerAnswer(unrelated,{autoSendEnabled:true}).text,'네, 감사합니다!');
  }
});

test('reservation acceptance requires host-verified exact registration, not staff wording or copied receipts', async () => {
  const {job,turn}=gatewayTurnFixture();
  const decision=confirmedRegistrationDecisionFixture({reply_decision:{replyMode:'auto_send',
    text:'요청하신 예약이 확정되었습니다.',confidence:'high',safetyClass:'staff_confirmed_reservation_acceptance',
    grounding:'staff_confirmation',requiresRag:false,attachmentKeys:[],alreadyDelivered:false,shouldCreateTask:false}});
  decision.safety_checks.latest_customer_message_after_last_staff_reply=true;
  assert.equal(canAutoSendCustomerAnswer(decision,{autoSendEnabled:true}).allowed,false);
  const receipt=confirmedRegistrationReceiptFixture(job);
  const good=await workerModule.prepareKakaoGatewayDecision({job,turn,finalText:JSON.stringify(decision),trustedToolReceipts:[receipt]});
  assert.deepEqual(good.gatewaySafetyFailures,[]);
  assert.equal(canAutoSendCustomerAnswer(good.decision,{autoSendEnabled:true}).allowed,true);
  const forged=JSON.parse(JSON.stringify(good.decision));
  assert.equal(canAutoSendCustomerAnswer(forged,{autoSendEnabled:true}).allowed,false);
  for(const patch of [{room_key:'chat:other'},{room_revision:job.roomRevision-1},
    {status:'failed',error:{type:'failed'}},
    {authoritative_result:{...receipt.authoritative_result,final_plan:[]}}]) {
    const bad=await workerModule.prepareKakaoGatewayDecision({job,turn,finalText:JSON.stringify(decision),
      trustedToolReceipts:[{...receipt,...patch}]});
    assert.equal(canAutoSendCustomerAnswer(bad.decision,{autoSendEnabled:true}).allowed,false);
  }
});

test('pending notice reaches the transport and readback while schedule work remains unresolved', async t => {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pending-reservation-reply-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const decision=gatewayDecisionFixture({classification:'reservation',inquiry_disposition:'new_inquiry',
    reservation_inquiry:{is_reservation_inquiry:true,already_registered:false},
    follow_up_items:[{type:'reservation_review',route:'schedule',status:'open',requiresHumanAction:true}],
    reply_decision:{replyMode:'auto_send',confidence:'high',text:'대여 요청 접수했습니다.',
      safetyClass:'reservation_intake_ack',grounding:'visible_conversation',requiresRag:false}});
  let transmitted;
  const result=await workerModule.maybeAutoSendReply({
    config:{autoSendEnabled:true,autoSendLogPath:path.join(directory,'replies.ndjson'),
      fetchImpl:async()=>({ok:true,text:async()=>JSON.stringify({data:[['active']]})})},
    decision,job:{id:'pending-transport',sourceEventKey:'pending-event',room_key:'chat:pending',
      unread_count:1,events:[{reason:'top_rows_backstop',unread_count:1}]},navigationContext:{},
    dependencies:{sendKakaoMessage:async text=>{transmitted=text;return {sent:true,readback_confirmed:true,
      observed_reply_hash:workerModule.autoReplyTextHash(text)};}}});
  assert.equal(transmitted,'아직 예약이 확정되지 않았습니다. 장비와 일정을 확인한 뒤 확정 여부를 안내드리겠습니다.');
  assert.equal(result.text,transmitted);
  assert.ok(result.readbackReceipt);
  const {deriveAutomationResolution}=await import('../work-orchestrator-v2/automation-resolution.mjs');
  assert.equal(deriveAutomationResolution({decision,autoReplyResult:result}).state,'needs_human');
  const changed={...decision,inquiry_disposition:'registered_change_inquiry',
    reservation_inquiry:{is_reservation_inquiry:true,already_registered:true}};
  assert.equal(canAutoSendCustomerAnswer(changed,{autoSendEnabled:true}).text,
    '아직 요청하신 예약 변경이 확정되지 않았습니다. 변경 내용을 확인한 뒤 확정 여부를 안내드리겠습니다.');
  for(const safetyClass of ['simple_ack','contact_request']) {
    const reply={...changed,reply_decision:{...changed.reply_decision,safetyClass,
      text:safetyClass==='contact_request'?'변경하실 반납 시간을 알려주세요.':'변경 요청 접수했습니다.'}};
    assert.ok(canAutoSendCustomerAnswer(reply,{autoSendEnabled:true}).text.startsWith('아직 요청하신 예약 변경이 확정되지 않았습니다.'));
  }
  const compliant={...decision,reply_decision:{...decision.reply_decision,
    text:'아직 예약이 확정되지 않았습니다. 확인 후 예약 확정 여부를 안내드릴게요.'}};
  assert.equal(canAutoSendCustomerAnswer(compliant,{autoSendEnabled:true}).text,transmitted);
});

test('incomplete durable intake permits only a safe clarification under scoped recovery', () => {
  const decision=gatewayDecisionFixture({classification:'reservation',
    reservation_inquiry:{is_reservation_inquiry:true},
    trusted_confirmation_receipt:{status:'ok',error:null,authoritative_sheet_result:{success:true,scheduleComplete:false}},
    reply_decision:{replyMode:'auto_send',text:'반납 날짜와 시간만 다시 알려주세요.',safetyClass:'contact_request',grounding:'visible_conversation',requiresRag:false}});
  assert.equal(canAutoSendCustomerAnswer(decision,{autoSendEnabled:false,reservationClarificationAutoSendEnabled:true}).allowed,true);
  assert.equal(canAutoSendCustomerAnswer({...decision,trusted_confirmation_receipt:null},{autoSendEnabled:false,reservationClarificationAutoSendEnabled:true}).allowed,false);
  assert.equal(canAutoSendCustomerAnswer({...decision,reply_decision:{...decision.reply_decision,text:'예약 확정되었습니다.'}},
    {autoSendEnabled:false,reservationClarificationAutoSendEnabled:true}).allowed,false);
});

test('invalid business validation does not erase the original requested reply', async () => {
  const {job,turn}=gatewayTurnFixture();
  const decision=gatewayDecisionFixture({reply_decision:{safetyClass:'sensitive_commitment',grounding:'visible_conversation'}});
  const prepared=await workerModule.prepareKakaoGatewayDecision({job,turn,finalText:JSON.stringify(decision)});
  assert.ok(prepared.gatewaySafetyFailures.includes('invalid_gateway_decision'));
  assert.equal(prepared.replyExecutionIntent.requested,true);
  assert.equal(prepared.decision.reply_decision.replyMode,'draft_only');
});

test('completed customer revision validates the replacement request and preserves an independent answer', async () => {
  const {job,turn}=gatewayTurnFixture();
  const snapshot=createImmutableKakaoRoomSnapshot({job,navigationContext:{status:'opened_target_chat',
    conversation_evidence:{title:'테스트 고객',hint_matched:true,
      messages:[{message_id:'customer-7',role:'customer',text:'1대로 바꿔 주세요'}]}}});
  turn.internal.snapshot=snapshot;
  const revision={target_scope:'pending_request',request_id:'RQ-260907-001',
    expected_before:[{name:'소니 FX3 바디세트',quantity:3}],expected_set_components:[],
    expected_period:{start_date:'2026-07-24',start_time:'09:00',end_date:'2026-07-25',end_time:'18:00'},
    source_evidence:{customer_request:'1대로 바꿔 주세요',conversation_revision:7,
      conversation_evidence_hash:snapshot.evidenceHash,customer_message_ids:['customer-7']}};
  const evidence={target_scope:'pending_request',target_request_id:revision.request_id,
    replacement_request_id:'RQ-260909-001',expected_before:revision.expected_before,
    expected_period:revision.expected_period,final_plan:[{name:'소니 FX3 바디세트',quantity:1}],
    final_period:revision.expected_period};
  for(const safetyClass of ['simple_ack','sensitive_commitment']){
    const decision=completeSheetDecision({...gatewayDecisionFixture(),classification:'reservation',
      should_write_to_sheet:false,inquiry_disposition:'pending_revision',
      existing_confirm_request_ids:['RQ-260909-001'],customer_requested_pending_revision:revision,
      price_quote:{source:'trade',id:'260821-001'},
      sheet_row_candidate:{equipment_write_mode:'replace_full_plan'},
      reply_decision:{...gatewayDecisionFixture().reply_decision,safetyClass,
        grounding:safetyClass==='simple_ack'?'visible_conversation':'authoritative_sheet',
        text:safetyClass==='simple_ack'?'변경 요청 확인했습니다.':'부가세 포함 33,000원입니다.'}});
    const receipt=confirmationReceiptFixture(job,{authoritative_sheet_result:{success:true,reqID:'RQ-260909-001',
      replacedReqIDs:[revision.request_id],customer_requested_pending_revision:evidence}});
    const prepared=await workerModule.prepareKakaoGatewayDecision({job,turn,finalText:JSON.stringify(decision),trustedToolReceipts:[receipt]});
    assert.deepEqual(prepared.gatewaySafetyFailures,[],safetyClass);
    assert.equal(prepared.decision.post_action_reconciled,true);
    assert.equal(prepared.decision.reply_decision.replyMode,'auto_send');
    assert.deepEqual(prepared.decision.existing_confirm_request_ids,['RQ-260909-001']);
    const bad=await workerModule.prepareKakaoGatewayDecision({job,turn,
      finalText:JSON.stringify({...decision,existing_confirm_request_ids:['RQ-260909-999']}),trustedToolReceipts:[receipt]});
    assert.ok(bad.gatewaySafetyFailures.includes('invalid_gateway_decision'));
    assert.equal(bad.decision.reply_decision.replyMode,'draft_only');
  }
});

test('fresh DOM accepts identical message history across panel and popup but rejects changed conversation', async () => {
  const {job}=gatewayTurnFixture();
  const messages=[{role:'customer',text:'날짜를 9월로 정정합니다.'},{role:'customer',text:'가격이 얼마인가요?'}];
  const navigation={status:'opened_target_chat',conversation_evidence:{title:'카카오비즈니스 파트너센터',
    hint_matched:true,visible_static_text_tail:'panel UI',messages}};
  const snapshot=createImmutableKakaoRoomSnapshot({job,navigationContext:navigation});
  for(const [name,extra,allowed] of [
    ['older history and popup title',{title:'테스트 고객 - 빌리지',visible_static_text_tail:'popup UI',
      messages:[{role:'staff',text:'과거 메시지'},...messages]},true],
    ['new customer text',{messages:[...messages,{role:'customer',text:'취소할게요'}]},false],
    ['changed text',{messages:[messages[0],{role:'customer',text:'가격 문의 취소합니다'}]},false],
    ['changed known role',{messages:[messages[0],{role:'staff',text:messages[1].text}]},false],
    ['older history outside viewport',{messages:[messages[1]]},true],
    ['no messages',{messages:[]},false],
    ['ambiguous repeated sequence',{messages:[...messages,...messages]},false],
    ['wrong room',{hint_matched:false},false]
  ]){
    let sends=0;
    const applied=await applyPreparedKakaoDecision({config:{openTargetChat:true,bridgeUrl:'',jobLogPath:''},job,
      prepared:{status:'ai_prepared',snapshot,decision:gatewayDecisionFixture()},dependencies:{
        openTargetChat:async()=>({...navigation,conversation_evidence:{...navigation.conversation_evidence,...extra}}),
        sendReply:async()=>{sends++;return {sent:true,attempted:true};},closeNavigation:async()=>({})}});
    assert.equal(sends,allowed?1:0,name);
    assert.equal(applied.snapshotChanged,!allowed,name);
  }
});

test('registration readback preserves an independent price answer for fresh verification', async () => {
  const {job,turn}=gatewayTurnFixture();
  const decision=confirmedRegistrationDecisionFixture({classification:'price',
    price_quote:{source:'trade',id:'260907-001'},
    reply_decision:{replyMode:'auto_send',text:'부가세 포함 33,000원입니다.',confidence:'high',
      safetyClass:'sensitive_commitment',grounding:'authoritative_sheet',requiresRag:false,
      attachmentKeys:[],alreadyDelivered:false,shouldCreateTask:false}});
  decision.safety_checks.latest_customer_message_after_last_staff_reply=true;
  const receipt=confirmedRegistrationReceiptFixture(job);
  const prepared=await workerModule.prepareKakaoGatewayDecision({job,turn,
    finalText:JSON.stringify(decision),trustedToolReceipts:[receipt]});
  assert.deepEqual(prepared.gatewaySafetyFailures,[]);
  assert.equal(prepared.decision.reply_decision.replyMode,'auto_send');
  assert.equal(prepared.decision.reply_decision.text,'부가세 포함 33,000원입니다.');
  assert.equal(prepared.decision.reply_decision.alreadyDelivered,false);
  assert.equal(canAutoSendCustomerAnswer(prepared.decision,{autoSendEnabled:true}).reason,'authoritative_price_verification_required');
  assert.equal(canAutoSendCustomerAnswer(prepared.decision,{autoSendEnabled:true},
    {priceVerification:{complete:true,totalVatIncluded:33000}}).allowed,true);
  const failed=await workerModule.prepareKakaoGatewayDecision({job,turn,
    finalText:JSON.stringify(decision),trustedToolReceipts:[{...receipt,status:'failed',error:{type:'failed'}}]});
  assert.equal(failed.decision.reply_decision.replyMode,'draft_only');
});

test('exact confirmed registration receipt finalizes no-reply and removes duplicate owner review', async () => {
  const { job, turn } = gatewayTurnFixture();
  const decision = confirmedRegistrationDecisionFixture();
  const receipt = confirmedRegistrationReceiptFixture(job);
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: [receipt]
  });
  assert.equal(prepared.decision.should_write_to_sheet, false);
  assert.equal(prepared.decision.owner_review_required, false);
  assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
  assert.equal(prepared.decision.reply_decision.text, '');
  assert.deepEqual(prepared.decision.staff_confirmed_registration, decision.staff_confirmed_registration);
  assert.deepEqual(prepared.decision.trusted_confirmed_reservation_commit_receipt, receipt);
  assert.deepEqual(prepared.availabilityAwareRows, []);
  assert.deepEqual(prepared.gatewaySafetyFailures, []);
});

test('confirmed registration reconciles each period and preserves a separate quote or incomplete booking', async () => {
  const { job, turn } = gatewayTurnFixture();
  const first = confirmedRegistrationReceiptFixture(job);
  const period = { ...first.authorized_registration.desired_period, start_time: '06:00' };
  const registration = confirmedRegistrationFixture({ request_id: 'RQ-260907-002', expected_period: period, desired_period: period });
  const second = confirmedRegistrationReceiptFixture(job, {
    authorized_registration: registration, receipt_id: 'confirmed-registration-receipt-2',
    operation_id: '22222222-aaaa-4bbb-8ccc-222222222222', trade_id: '260907-002'
  });
  second.authoritative_result.trade_id = second.trade_id;
  second.authoritative_result.authoritative.request.tradeIds = [second.trade_id];
  const quote = documentDecisionFixture().follow_up_items[0];
  const decision = confirmedRegistrationDecisionFixture({ follow_up_items: [quote] });
  const prepare = (receipts) => workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: JSON.stringify(decision), trustedToolReceipts: receipts
  });
  const complete = await prepare([first, second]);
  assert.deepEqual(complete.gatewaySafetyFailures, []);
  assert.equal(complete.decision.post_action_reconciled, true);
  assert.deepEqual(complete.decision.confirmed_registration_readbacks.map(row => [row.trade_id, row.status]), [
    [first.trade_id, 'ok'], [second.trade_id, 'ok']
  ]);
  assert.equal(complete.decision.follow_up_items[0].route, 'document');

  const partial = await prepare([first, {
    ...second, status: 'partial_success', authoritative_result: null, error: { type: 'outcome_unknown', message: 'write timeout' }
  }]);
  assert.equal(partial.decision.post_action_reconciled, false);
  assert.equal(partial.decision.owner_review_required, true);
  assert.equal(partial.decision.reply_decision.replyMode, 'no_reply');
  assert.equal(partial.postActionResult.status, 'partial_success');
  assert.deepEqual(partial.decision.confirmed_registration_readbacks.map(row => row.status), ['ok', 'partial_success']);
  assert.ok(partial.decision.follow_up_items.some(item => item.businessKey === second.request_id && item.summary.includes('06:00')));
  assert.ok(partial.availabilityAwareRows.some(row => row.payload.business_key === second.request_id));
});

test('successful registration retains the separate requested quote document until delivery is verified', async () => {
  const {job,turn}=gatewayTurnFixture();
  const quote=documentDecisionFixture().follow_up_items[0];
  const decision=confirmedRegistrationDecisionFixture({follow_up_items:[quote],
    safety_checks:{...confirmedRegistrationDecisionFixture().safety_checks,latest_customer_message_after_last_staff_reply:true}});
  const prepared=await workerModule.prepareKakaoGatewayDecision({job,turn,finalText:JSON.stringify(decision),
    trustedToolReceipts:[confirmedRegistrationReceiptFixture(job)]});
  assert.deepEqual(prepared.gatewaySafetyFailures,[]);
  assert.ok(prepared.decision.follow_up_items.some(item=>item.type==='quote_send'));
  assert.ok(prepared.availabilityAwareRows.length>0);
  assert.equal(prepared.decision.reply_decision.shouldCreateTask,true);
  assert.equal(prepared.decision.reply_decision.replyMode,'no_reply');
});

test('confirmed registration accepts the separate Alimtalk outcome without a duplicate customer reply', async () => {
  const { job, turn } = gatewayTurnFixture();
  const decision = confirmedRegistrationDecisionFixture();
  for (const sent of [false, true]) {
    const receipt = confirmedRegistrationReceiptFixture(job);
    Object.assign(receipt.authoritative_result, {
      customerNotificationAttempted: true, customerNotificationSent: sent
    });
    const result = receipt.authoritative_result;
    const executed = await executeVillageConfirmedReservationCommit({
      config: {}, job: { job_id: job.jobId, room_key: job.roomKey, room_revision: job.roomRevision },
      roomRevision: job.roomRevision, registration: confirmedRegistrationFixture(),
      dependencies: { randomUUID: () => 'alimtalk-receipt', commitConfirmedReservation: async () => result }
    }, { operationFence: { operation_id: '11111111-2222-4333-8444-555555555555' } });
    assert.equal(executed.status, 'ok');
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn, finalText: JSON.stringify(decision), trustedToolReceipts: [receipt]
    });
    assert.equal(prepared.decision.owner_review_required, false);
    assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
    assert.deepEqual(prepared.gatewaySafetyFailures, []);
  }
});

test('confirmed registration rejects inconsistent or untyped notification outcomes', async () => {
  const { job, turn } = gatewayTurnFixture();
  const decision = confirmedRegistrationDecisionFixture();
  for (const notificationOverride of [
    { customerNotificationAttempted: 'true', customerNotificationSent: false },
    { customerNotificationAttempted: true, customerNotificationSent: null },
    { customerNotificationAttempted: false, customerNotificationSent: true }
  ]) {
    const receipt = confirmedRegistrationReceiptFixture(job);
    Object.assign(receipt.authoritative_result, notificationOverride);
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: [receipt]
    });
    assert.equal(prepared.decision.owner_review_required, true);
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
    assert.ok(prepared.gatewaySafetyFailures.includes('trusted_confirmed_registration_readback_contradiction'));
  }
});

test('confirmed registration success requires the exact authoritative confirmation-request readback', async () => {
  const { job, turn } = gatewayTurnFixture();
  const decision = confirmedRegistrationDecisionFixture();
  for (const mutate of [
    (receipt) => { receipt.authoritative_result.authoritative.request.topLevelEquipItems[0].qty = 2; },
    (receipt) => { receipt.authoritative_result.authoritative.request.setComponentItems = []; },
    (receipt) => { receipt.authoritative_result.authoritative.request.startTime = '08:00'; }
  ]) {
    const receipt = confirmedRegistrationReceiptFixture(job);
    mutate(receipt);
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`,
      trustedToolReceipts: [receipt]
    });
    assert.equal(prepared.decision.owner_review_required, true);
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
    assert.ok(prepared.gatewaySafetyFailures.includes('trusted_confirmed_registration_readback_contradiction'));
  }
});

test('exact fast-reply receipt finalizes the generated RQ without a duplicate owner review', async () => {
  for (const phoneCase of ['formatted','numeric','numeric-text','different','foreign-prefix']) {
  const { job, turn } = gatewayTurnFixture();
  const registration = fastConfirmedRegistrationFixture();
  const decision = confirmedRegistrationDecisionFixture({
    staff_confirmed_registration: registration,
    existing_confirm_request_ids: [],
    sheet_row_candidate: {
      plan_complete: true,
      equipment_write_mode: 'full_plan',
      customer_name: registration.pending_request_candidate.customer_name,
      phone: registration.pending_request_candidate.phone,
      discount_type: registration.pending_request_candidate.discount_type,
      memo: registration.pending_request_candidate.memo,
      extra_request: registration.pending_request_candidate.extra_request,
      equipment: registration.desired_after.map(({ name, quantity }) => ({ item: name, quantity })),
      set_component_selections: [],
      start_date: registration.desired_period.start_date,
      pickup_time: registration.desired_period.start_time,
      end_date: registration.desired_period.end_date,
      return_time: registration.desired_period.end_time
    }
  });
  const receipt = confirmedRegistrationReceiptFixture(job, {
    authorized_registration: registration,
    request_id: null,
    effective_request_id: 'RQ-260907-009',
    applied_stages: ['pending_request_bootstrap', 'registration', 'authoritative_readback']
  });
  receipt.authoritative_result = {
    ...receipt.authoritative_result,
    request_id: null,
    effective_request_id: 'RQ-260907-009',
    authoritative: {
      request: {
        reqID: 'RQ-260907-009',
        name: registration.pending_request_candidate.customer_name,
        phone: (() => { const digits=registration.pending_request_candidate.phone.replace(/\D/g, ''); return phoneCase === 'numeric' ? Number(digits) : phoneCase === 'numeric-text' ? String(Number(digits)) : phoneCase === 'different' ? digits.slice(0,-1)+(digits.endsWith('9')?'8':'9') : phoneCase === 'foreign-prefix' ? '99'+digits.slice(-10) : registration.pending_request_candidate.phone; })(),
        discount: registration.pending_request_candidate.discount_type,
        memo: registration.pending_request_candidate.memo,
        extraRequest: registration.pending_request_candidate.extra_request,
        startDate: registration.desired_period.start_date,
        startTime: registration.desired_period.start_time,
        endDate: registration.desired_period.end_date,
        endTime: registration.desired_period.end_time,
        topLevelEquipItems: registration.desired_after.map(({ name, quantity }) => ({ name, qty: quantity })),
        setComponentItems: [],
        statuses: ['등록완료'], tradeIds: ['260907-001']
      },
      registered_trade: { contract: {}, schedule: { rows: [] }, ledger: {} }
    }
  };

  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: [receipt]
  });
  if (['different','foreign-prefix'].includes(phoneCase)) {
    assert.equal(prepared.decision.owner_review_required,true,phoneCase);
    assert.ok(prepared.gatewaySafetyFailures.includes('trusted_confirmed_registration_readback_contradiction'),phoneCase);
    continue;
  }
  assert.equal(prepared.decision.owner_review_required, false);
  assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
  assert.deepEqual(prepared.availabilityAwareRows, []);
  assert.deepEqual(prepared.gatewaySafetyFailures, []);
  assert.equal(prepared.decision.confirmed_registration_readback.effective_request_id, 'RQ-260907-009');
  }
});

test('successful registration retains a separate explicit inventory obligation', async () => {
  const {job,turn}=gatewayTurnFixture();
  const decision=confirmedRegistrationDecisionFixture();
  decision.follow_up_items=[{type:'reservation_review',route:'inventory',
    taskKey:'registered-supply-review:260907-001',requiresHumanAction:true,
    actionFamily:'inventory_check',businessKey:'260907-001',priority:'urgent',status:'open',
    title:'Supply remains unconfirmed',customer_name:'홍길동',summary:'Registered demand exceeds confirmed supply.',
    suggested_reply_draft:'',evidence:['Staff confirmed supply shortage'],
    recommended_action:'Confirm external supply before pickup.'}];
  const receipt=confirmedRegistrationReceiptFixture(job);
  decision.staff_confirmed_registration=null;
  decision.should_write_to_sheet=false;
  decision.reservation_inquiry.already_registered=true;
  decision.inquiry_disposition='already_applied';
  decision.existing_confirm_request_ids=[receipt.effective_request_id];
  const p=await workerModule.prepareKakaoGatewayDecision({job,turn,
    finalText:JSON.stringify(decision),trustedToolReceipts:[receipt]});
  assert.deepEqual(p.gatewaySafetyFailures,[]);
  assert.equal(p.decision.should_write_to_sheet,false);
  assert.equal(p.decision.owner_review_required,false);
  assert.equal(p.decision.follow_up_items.length,1);
  assert.equal(p.decision.follow_up_items[0].route,'inventory');
  assert.equal(p.availabilityAwareRows.some(row=>row.payload?.follow_up_route==='inventory'),true);
});

test('completed registration survives an incomplete repeated FINAL input with no replay or reply', async () => {
  const {job,turn}=gatewayTurnFixture();
  const decision=confirmedRegistrationDecisionFixture();
  const receipt=confirmedRegistrationReceiptFixture(job);
  delete decision.staff_confirmed_registration.expected_set_components;
  delete decision.staff_confirmed_registration.set_component_selections;
  const prepared=await workerModule.prepareKakaoGatewayDecision({job,turn,
    finalText:JSON.stringify(decision),trustedToolReceipts:[receipt]});
  assert.deepEqual(prepared.gatewaySafetyFailures,[]);
  assert.equal(prepared.decision.owner_review_required,false);
  assert.equal(prepared.decision.should_write_to_sheet,false);
  assert.equal(prepared.decision.reply_decision.replyMode,'no_reply');
  assert.deepEqual(prepared.decision.staff_confirmed_registration,receipt.authorized_registration);
});

test('sealed registration keeps an independently validated unanswered price question', async () => {
  const {job,turn}=gatewayTurnFixture();
  const decision=confirmedRegistrationDecisionFixture();
  delete decision.staff_confirmed_registration.expected_set_components;
  decision.reply_decision={replyMode:'auto_send',text:'견적 안내',confidence:'high',reason:'별도 금액 질문',
    shouldCreateTask:false,safetyClass:'sensitive_commitment',grounding:'authoritative_sheet',
    requiresRag:false,attachmentKeys:[],alreadyDelivered:false};
  const p=await workerModule.prepareKakaoGatewayDecision({job,turn,finalText:JSON.stringify(decision),
    trustedToolReceipts:[confirmedRegistrationReceiptFixture(job)]});
  assert.deepEqual(p.gatewaySafetyFailures,[]);
  assert.equal(p.decision.reply_decision.replyMode,'auto_send');
  assert.equal(p.decision.reply_decision.text,'견적 안내');
  assert.equal(p.decision.should_write_to_sheet,false);
});

test('rental dates inside a live preview are not message age', () => {
  const now=new Date('2026-09-11T13:57:06Z');
  assert.equal(isAutoSendEligibleLiveJob({
    preview_text:'중요 예약자 1 장비 대여 9월 12일 (토) 11시 ~ 23시 9월 11일',
    unread_count:1,detectedAt:'2026-09-11T13:57:04Z',events:[{reason:'top_row_changed'}]
  },{now}).eligible,true);
  assert.equal(isAutoSendEligibleLiveJob({
    preview_text:'중요 예약자 1 장비 대여 10월 5일 7시 ~ 16일 7시 9월 11일',
    unread_count:1,detectedAt:'2026-09-11T13:57:04Z',events:[{reason:'top_row_changed'}]
  },{now}).eligible,true);
  assert.equal(isAutoSendEligibleLiveJob({
    preview_text:'중요 예약자 1 장비 대여 2026.09.12 11:00 ~ 2026.09.13 11:00 9월 11일',
    unread_count:1,detectedAt:'2026-09-11T13:57:04Z',events:[{reason:'top_row_changed'}]
  },{now}).eligible,true);
});

test('intake success is post-action even when FINAL repeats its completed write intent', async () => {
  const {job,turn}=gatewayTurnFixture();
  const decision=gatewayDecisionFixture({should_write_to_sheet:true,
    inquiry_disposition:'new_inquiry',existing_confirm_request_ids:['RQ-260821-001'],
    sheet_row_candidate:{equipment_write_mode:'full_plan'},
    reply_decision:{replyMode:'draft_only',text:'',safetyClass:'no_send',grounding:'authoritative_sheet'}});
  const p=await workerModule.prepareKakaoGatewayDecision({job,turn,finalText:JSON.stringify(decision),
    trustedToolReceipts:[confirmationReceiptFixture(job)]});
  assert.equal(p.gatewaySafetyFailures.includes('invalid_gateway_decision'),false);
  assert.equal(p.decision.should_write_to_sheet,false);
  assert.equal(p.sheetResult.reqID,'RQ-260821-001');
});

test('sealed registration receipt survives echoed tool results without trusting model result claims', async () => {
  const { job, turn } = gatewayTurnFixture();
  for (const resultField of ['commit_result', 'execution_result']) {
    const decision = confirmedRegistrationDecisionFixture();
    decision.staff_confirmed_registration[resultField] = { success: true, trade_id: 'fabricated' };
    const receipt = confirmedRegistrationReceiptFixture(job);
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      job, turn, finalText: JSON.stringify(decision), trustedToolReceipts: [receipt]
    });
    assert.equal(prepared.decision.owner_review_required, false);
    assert.deepEqual(prepared.gatewaySafetyFailures, []);
    assert.deepEqual(prepared.decision.staff_confirmed_registration, receipt.authorized_registration);
    assert.equal(prepared.decision.should_write_to_sheet, false);
    assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
    for (const broken of [
      { receipts: [], decision },
      { receipts: [{ ...receipt, status: 'blocked', authoritative_result: null, error: { type: 'blocked' } }], decision },
      { receipts: [receipt], decision: { ...decision, staff_confirmed_registration: {
        ...decision.staff_confirmed_registration, desired_after: [{ name: '소니 FX3', quantity: 99 }]
      } } }
    ]) {
      const rejected = await workerModule.prepareKakaoGatewayDecision({
        job, turn, finalText: JSON.stringify(broken.decision), trustedToolReceipts: broken.receipts
      });
      assert.equal(rejected.decision.owner_review_required, true);
      assert.equal(rejected.decision.should_write_to_sheet, false);
    }
  }
});

test('missing, stale, conflicting, or failed confirmed registration receipt is one no-send owner review', async () => {
  const { job, turn } = gatewayTurnFixture();
  const decision = confirmedRegistrationDecisionFixture();
  const exact = confirmedRegistrationReceiptFixture(job);
  const cases = [
    ['missing', []],
    ['stale', [confirmedRegistrationReceiptFixture({ ...job, roomRevision: 8 })]],
    ['duplicate', [exact, structuredClone(exact)]],
    ['failed', [confirmedRegistrationReceiptFixture(job, {
      status: 'blocked', authoritative_result: null,
      error: { type: 'availability_conflict', message: 'authoritative blocker' }
    })]]
  ];
  for (const [label, receipts] of cases) {
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: receipts
    });
    assert.equal(prepared.decision.should_write_to_sheet, false, label);
    assert.equal(prepared.decision.owner_review_required, true, label);
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only', label);
    assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send', label);
    assert.equal(prepared.availabilityAwareRows.length, 1, label);
  }
});

test('uncertain booking remains unresolved through finalization even when an unrelated reply was delivered', async () => {
  const { job, turn } = gatewayTurnFixture();
  for (const status of ['partial_success', 'failed', 'blocked']) {
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      job, turn, finalText: JSON.stringify(confirmedRegistrationDecisionFixture()),
      trustedToolReceipts: [confirmedRegistrationReceiptFixture(job, {
        status, authoritative_result: null, applied_stages: [],
        error: { type: 'outcome_unknown', message: 'fetch failed' }
      })]
    });
    const final = await finalizePreparedKakaoDecision({
      config: { followUpRowsEnabled: false, workOrchestratorV2WorkItemsEnabled: false },
      job, applied: { prepared, autoReplyResult: verifiedAutoReplyResult() }
    });
    assert.equal(final.status, 'ai_business_unresolved', status);
    assert.equal(final.automationResolutionResult.state, 'needs_human', status);
    assert.equal(final.decision.should_write_to_sheet, false, 'no automatic replay');
  }
});

function extractSourceFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} must exist`);
  const bodyStart = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let index = bodyStart; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}' && --depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`unterminated ${name}`);
}

function productionRunFunctionResponse(insertResult) {
  const sheetApiSource = fs.readFileSync(new URL('../../sheetAPI.js', import.meta.url), 'utf8');
  const context = { insertAndCheckRequest: () => structuredClone(insertResult) };
  vm.runInNewContext(
    `${extractSourceFunction(sheetApiSource, 'runFunction')}\nthis.runFunction = runFunction;`,
    context
  );
  return context.runFunction('insertAndCheckRequest', { args: { typed: true } });
}

function documentDecisionFixture(overrides = {}) {
  return gatewayDecisionFixture({
    classification: 'faq',
    owner_review_required: false,
    follow_up_items: [{
      type: 'quote_send', route: 'document', taskKey: 'quote:260822-001:supply_only',
      priority: 'high', status: 'open', title: '이재환 공급가 견적 발송', customer_name: '이재환',
      summary: '고객이 공급가 기준 견적서를 요청했습니다.',
      recommended_action: '거래 260822-001 공급가 견적서를 발송합니다.',
      suggested_reply_draft: '요청하신 공급가 기준 견적서 보내드렸습니다.',
      evidence: ['거래ID 260822-001'], requiresHumanAction: true,
      actionFamily: 'document_approval', businessKey: 'quote:260822-001:supply_only', due_hint: 'now'
    }],
    suggested_reply_draft: '요청하신 공급가 기준 견적서 보내드렸습니다.',
    reply_decision: {
      replyMode: 'auto_send', text: '요청하신 공급가 기준 견적서 보내드렸습니다.',
      confidence: 'high', reason: 'native document receipt', shouldCreateTask: false,
      safetyClass: 'sensitive_commitment', grounding: 'authoritative_sheet', requiresRag: false,
      attachmentKeys: [], alreadyDelivered: false
    },
    ...overrides
  });
}

function scheduleDecisionFixture(overrides = {}) {
  return gatewayDecisionFixture({
    classification: 'reservation',
    owner_review_required: true,
    follow_up_items: [{
      type: 'schedule_check', route: 'schedule', taskKey: 'schedule:gateway-final-1',
      priority: 'high', status: 'open', title: '가용 확인 결과 검토',
      customer_name: '테스트 고객',
      summary: '소니 FX3 가용 결과를 확인했습니다.',
      recommended_action: '사장 확인 후 고객에게 안내',
      suggested_reply_draft: '요청 일정에 소니 FX3 사용이 가능합니다.',
      evidence: ['RQ-260821-001'], requiresHumanAction: true,
      actionFamily: 'inventory_check', businessKey: 'schedule:gateway-final-1', due_hint: 'now'
    }],
    authoritative_sheet_result: {
      status: 'available', reqID: 'RQ-260821-001',
      results: [{ 장비명: '소니 FX3', 결과: '가능', 상세: '가용2' }]
    },
    suggested_reply_draft: '요청 일정에 소니 FX3 사용이 가능합니다.',
    reply_decision: {
      replyMode: 'draft_only',
      text: '요청 일정에 소니 FX3 사용이 가능합니다.',
      confidence: 'high',
      reason: '확인요청 결과',
      shouldCreateTask: true,
      safetyClass: 'no_send',
      grounding: 'authoritative_sheet',
      requiresRag: false,
      attachmentKeys: [],
      alreadyDelivered: false
    },
    ...overrides
  });
}

test('staff-confirmed mutation prompt captures initial customer inquiries immediately and selects the scope-specific mutation tool', () => {
  const prompt = buildHermesPrompt(
    { id: 'job-staff-confirmed-mutation', preview_text: '등록 예약 장비 변경' },
    { gatewayConfirmationToolAvailable: true }
  );

  assert.match(prompt, /new_inquiry.*immediately without waiting for staff approval/s);
  assert.match(prompt, /최초 확인요청 입력에는 staff_confirmed_mutation이 필요 없다/s);
  assert.match(prompt, /pending_request[\s\S]*equipment_add[\s\S]*village_confirmation_request[\s\S]*additions_only/i);
  assert.match(prompt, /pending_request[\s\S]*(equipment_remove|equipment_replace|equipment_quantity_change)[\s\S]*replace_full_plan/i);
  assert.match(prompt, /registered_trade[\s\S]*village_registered_reservation_change before FINAL_JSON/i);
  assert.match(prompt, /REGISTERED_CORRECTION_PREFLIGHT_REJECTED[\s\S]*noMutationPerformed=true[\s\S]*correct the typed input/i);
  assert.match(prompt, /registered_trade[\s\S]*must not call village_confirmation_request/i);
  assert.match(prompt, /equipment_write_mode[\s\S]*pending/i);
  assert.doesNotMatch(prompt, /registered booking or pending-RQ additions="additions_only"/i);
  assert.doesNotMatch(prompt, /Never replace a registered booking/i);
  assert.match(prompt, /Do not parse[\s\S]*(RQ|trade)[\s\S]*from prose/i);
  assert.match(prompt, /ambiguous authorization or target[\s\S]*does not block a new unresolved rental inquiry/i);
  assert.match(prompt, /"staff_confirmed_mutation": object \| null/);
});

test('registered mutation cannot claim success without its durable registered-change receipt', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  const decision = registeredDecisionFixture({ staff_confirmed_mutation: mutation });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: []
  });

  assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
  assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send');
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.decision.should_write_to_sheet, false);
  assert.equal(prepared.gatewaySafetyFailures.includes('registered_change_without_trusted_receipt'), true);
  assert.equal(prepared.availabilityAwareRows.length, 1);
});

test('exact typed pending success finalizes no-reply without duplicate owner review', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = pendingMutationFixture();
  const decision = pendingDecisionFixture({
    staff_confirmed_mutation: mutation,
    follow_up_items: [{
      type: 'reservation_review', route: 'schedule', taskKey: 'duplicate-pending-approval', priority: 'urgent', status: 'open',
      title: '중복 확인', customer_name: '테스트 고객', summary: '중복 검토', recommended_action: '다시 승인',
      suggested_reply_draft: '', evidence: [], requiresHumanAction: true, actionFamily: 'reservation_change',
      businessKey: 'request:RQ-260824-008', alertLevel: 'p0', alertReason: '중복'
    }]
  });
  const receipt = pendingReceiptFixture(job);
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: [receipt]
  });

  assert.equal(prepared.decision.should_write_to_sheet, false);
  assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
  assert.equal(prepared.decision.reply_decision.text, '');
  assert.equal(prepared.decision.reply_decision.shouldCreateTask, false);
  assert.equal(prepared.decision.safety_checks.no_auto_reply_sent, true);
  assert.equal(prepared.decision.owner_review_required, false);
  assert.deepEqual(prepared.decision.staff_confirmed_mutation, mutation);
  assert.deepEqual(prepared.decision.trusted_confirmation_receipt, receipt);
  assert.deepEqual(prepared.decision.follow_up_items, []);
  assert.deepEqual(prepared.availabilityAwareRows, []);
  assert.equal(prepared.gatewaySafetyFailures.length, 0);
  assert.equal(canAutoSendCustomerAnswer(prepared.decision, { autoSendEnabled: true }).allowed, false);
});

test('production sheetAPI runFunction preserves exact pending fence evidence through worker finalization', async () => {
  const { job, turn } = gatewayTurnFixture();
  const decision = pendingDecisionFixture();
  const productionResult = pendingReceiptFixture(job).authoritative_sheet_result;
  productionResult.replacedRows = [42];
  productionResult.staff_confirmed_pending_mutation.internal_only = 'must-not-cross-runFunction';
  productionResult.staff_confirmed_pending_mutation.final_plan[0].internal_only = 'must-not-cross-runFunction';
  const authoritativeSheetResult = productionRunFunctionResponse(productionResult);
  const receipt = pendingReceiptFixture(job, { authoritative_sheet_result: authoritativeSheetResult });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: [receipt]
  });

  assert.deepEqual(authoritativeSheetResult.replacedReqIDs, ['RQ-260824-008']);
  assert.equal(authoritativeSheetResult.staff_confirmed_pending_mutation.target_request_id, 'RQ-260824-008');
  assert.equal(Object.hasOwn(authoritativeSheetResult, 'replacedRows'), false);
  assert.equal(Object.hasOwn(authoritativeSheetResult.staff_confirmed_pending_mutation, 'internal_only'), false);
  assert.equal(Object.hasOwn(authoritativeSheetResult.staff_confirmed_pending_mutation.final_plan[0], 'internal_only'), false);
  assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
  assert.equal(prepared.decision.owner_review_required, false);
  assert.deepEqual(prepared.availabilityAwareRows, []);
});

test('typed pending stale or missing durable receipt stays no-send with one owner review', async () => {
  const { job, turn } = gatewayTurnFixture();
  const decision = pendingDecisionFixture();
  const staleReceipt = pendingReceiptFixture(job, {
    authoritative_sheet_result: {
      success: true,
      reqID: 'RQ-260824-011',
      replacedReqIDs: ['RQ-260824-999'],
      staff_confirmed_pending_mutation: {
        ...pendingReceiptFixture(job).authoritative_sheet_result.staff_confirmed_pending_mutation,
        target_request_id: 'RQ-260824-999'
      }
    }
  });
  for (const [label, receipts] of [['missing', []], ['stale', [staleReceipt]]]) {
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: receipts
    });
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only', label);
    assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send', label);
    assert.equal(prepared.decision.owner_review_required, true, label);
    assert.equal(prepared.availabilityAwareRows.length, 1, label);
    const {buildHumanWorkCandidates}=await import('../work-orchestrator-v2/work-items.mjs');
    const candidates=buildHumanWorkCandidates({decision:prepared.decision,job,followUpRows:prepared.availabilityAwareRows});
    assert.equal(candidates.length,1,`${label}: a failed native operation must persist actionable owner work`);
  }
});

test('typed pending success rejects invalid, conflicting, or duplicate trusted receipt sets', async () => {
  const { job, turn } = gatewayTurnFixture();
  const decision = pendingDecisionFixture();
  const exact = pendingReceiptFixture(job);
  const cases = [
    ['exact plus stale', [exact, pendingReceiptFixture({ ...job, roomRevision: job.roomRevision + 1 })], 'invalid_trusted_receipt'],
    ['conflicting exact-shaped', [exact, pendingReceiptFixture(job, { receipt_id: 'conflicting-exact-receipt' })], 'conflicting_trusted_receipts'],
    ['duplicate exact', [exact, structuredClone(exact)], 'pending_change_receipt_set_invalid']
  ];
  for (const [label, receipts, expectedFailure] of cases) {
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: receipts
    });
    assert.notEqual(prepared.decision.reply_decision.replyMode, 'no_reply', label);
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only', label);
    assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send', label);
    assert.equal(prepared.decision.owner_review_required, true, label);
    assert.equal(prepared.availabilityAwareRows.length, 1, label);
    assert.equal(prepared.gatewaySafetyFailures.includes(expectedFailure), true, label);
  }
});

test('exact registered success retains the typed mutation and produces no duplicate customer reply or owner approval', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  const receipt = registeredReceiptFixture(job);
  const decision = registeredDecisionFixture({
    staff_confirmed_mutation: mutation,
    follow_up_items: [{
      type: 'reservation_review', route: 'schedule', taskKey: 'duplicate-approval', priority: 'high', status: 'open',
      title: '중복 승인', customer_name: '테스트 고객', summary: '이미 승인된 변경', recommended_action: '다시 승인',
      suggested_reply_draft: '변경 완료되었습니다.', evidence: [], requiresHumanAction: true,
      actionFamily: 'reservation_change', businessKey: 'trade:260824-008', alertLevel: 'none'
    }]
  });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: [receipt]
  });

  assert.equal(prepared.decision.should_write_to_sheet, false);
  assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
  assert.equal(prepared.decision.reply_decision.text, '');
  assert.equal(prepared.decision.reply_decision.shouldCreateTask, false);
  assert.equal(prepared.decision.safety_checks.no_auto_reply_sent, true);
  assert.equal(prepared.decision.owner_review_required, false);
  assert.deepEqual(prepared.decision.staff_confirmed_mutation, mutation);
  assert.deepEqual(prepared.decision.trusted_registered_reservation_change_receipt, receipt);
  assert.deepEqual(prepared.decision.follow_up_items, []);
  assert.deepEqual(prepared.availabilityAwareRows, []);
  assert.equal(prepared.gatewaySafetyFailures.length, 0);
  assert.equal(canAutoSendCustomerAnswer(prepared.decision, { autoSendEnabled: true }).allowed, false);
});

test('confirmation and its approved registered change form one verified execution chain', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  const changed = registeredReceiptFixture(job, { authorized_mutation: mutation });
  const confirmation = confirmationReceiptFixture(job, {
    lease_id: changed.lease_id, operation_id: 'previous-confirmation-operation',
    authoritative_sheet_result: { success: true, reqID: mutation.request_id,
      matchedRegisteredTradeId: mutation.trade_id }
  });
  for (const mismatch of [false, true]) {
    const first = structuredClone(confirmation);
    if (mismatch) first.authoritative_sheet_result.reqID = 'RQ-260827-099';
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn, finalText: 'FINAL_JSON\n{"replyMode":"no_reply"}',
      trustedToolReceipts: [first, changed]
    });
    assert.equal(prepared.decision.owner_review_required, mismatch);
    if (!mismatch) {
      assert.deepEqual(prepared.gatewaySafetyFailures, []);
      assert.deepEqual(prepared.decision.staff_confirmed_mutation, mutation);
      assert.deepEqual(prepared.decision.follow_up_items, []);
    }
  }
});

test('no-reply internal work is finalized without consulting customer-send freshness', async () => {
  const { job, turn } = gatewayTurnFixture();
  const prepared = { status: 'ai_prepared', snapshot: turn.internal.snapshot,
    replyExecutionIntent: { requested: false }, decision: { reply_decision: { replyMode: 'no_reply' } },
    availabilityAwareRows: [{ title: '승인된 추가 장비 반영 필요' }] };
  const applied = await applyPreparedKakaoDecision({
    config: { bridgeUrl: 'http://bridge.invalid', openTargetChat: true,
      fetchImpl: async () => ({ ok: true, json: async () => ({ superseded: true }) }) },
    job, prepared,
    dependencies: { openTargetChat: async () => assert.fail('no outgoing action'),
      sendReply: async () => assert.fail('no outgoing action') }
  });
  assert.notEqual(applied.superseded, true);
  assert.equal(applied.prepared, prepared);
  assert.equal(applied.autoReplyResult.sent, false);
  assert.equal(applied.autoReplyResult.reason, 'no_auto_reply_intent');
});

test('exact registered receipt carries the server-authorized mutation so a minimal Hermes final cannot orphan successful post-processing', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  const receipt = registeredReceiptFixture(job, { authorized_mutation: mutation });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn,
    finalText: 'FINAL_JSON\n{"replyMode":"no_reply","should_write_to_sheet":false,"no_auto_reply_sent":true,"owner_review_required":false,"follow_up_items":[]}',
    trustedToolReceipts: [receipt]
  });

  assert.equal(prepared.decision.should_write_to_sheet, false);
  assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
  assert.equal(prepared.decision.reply_decision.text, '');
  assert.equal(prepared.decision.reply_decision.shouldCreateTask, false);
  assert.equal(prepared.decision.owner_review_required, false);
  assert.deepEqual(prepared.decision.staff_confirmed_mutation, mutation);
  assert.deepEqual(prepared.decision.trusted_registered_reservation_change_receipt, receipt);
  assert.deepEqual(prepared.decision.follow_up_items, []);
  assert.deepEqual(prepared.availabilityAwareRows, []);
  assert.equal(prepared.gatewaySafetyFailures.length, 0);
  assert.equal(canAutoSendCustomerAnswer(prepared.decision, { autoSendEnabled: true }).allowed, false);
});

test('registered replacement without a remaining RQ finalizes from exact trade readback', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  delete mutation.request_id;
  const receipt = registeredReceiptFixture(job, { authorized_mutation: mutation });
  delete receipt.authoritative_result.requestFinalization;
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn,
    finalText: `FINAL_JSON\n${JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: mutation, existing_confirm_request_ids: [] }))}`,
    trustedToolReceipts: [receipt]
  });
  assert.equal(prepared.decision.owner_review_required, false);
  assert.deepEqual(prepared.decision.staff_confirmed_mutation, mutation);
  assert.deepEqual(prepared.gatewaySafetyFailures, []);
  assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
});

test('a corrected registered operation uses the final verified receipt while preserving no-write rejection history', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  const success = registeredReceiptFixture(job, { authorized_mutation: mutation });
  const rejectedMutation = registeredMutationFixture('equipment_replace', { request_id: 'RQ-260827-999' });
  const rejected = registeredReceiptFixture(job, {
    receipt_id: 'prior-rejected-receipt', operation_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    authorized_mutation: rejectedMutation, status: 'blocked', applied_stages: [], authoritative_result: null,
    error: { code: 'gas_rejected', details: {
      code: 'REGISTERED_CORRECTION_PREFLIGHT_REJECTED', noMutationPerformed: true,
      operationId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', tradeId: mutation.trade_id,
      attemptedStage: 'preflight', appliedStages: []
    } }
  });
  for (const valid of [true, false]) {
    const prior = structuredClone(rejected);
    if (!valid) delete prior.error.details.noMutationPerformed;
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn, finalText: 'FINAL_JSON\n{}', trustedToolReceipts: [prior, success]
    });
    assert.equal(prepared.decision.owner_review_required, !valid);
    if (valid) {
      assert.deepEqual(prepared.gatewaySafetyFailures, []);
      assert.deepEqual(prepared.decision.staff_confirmed_mutation, mutation);
      assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
    }
  }
});

test('malformed model mutation cannot orphan an exact durable blocked change receipt', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  const receipt = registeredReceiptFixture(job, {
    authorized_mutation: mutation, status: 'blocked', authoritative_result: null,
    applied_stages: [], attempted_stage: 'scheduleCorrectRegisteredTrade',
    error: { code: 'gas_rejected', message: 'sourceRequestId no longer exists', details: null }
  });
  const malformed = { ...mutation, execution_status: 'blocked' };
  delete malformed.expected_period;
  delete malformed.request_id;
  let replayCalls = 0;
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn,
    finalText: `FINAL_JSON\n${JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: malformed }))}`,
    trustedToolReceipts: [receipt],
    dependencies: { executeRegisteredReservationChange: async () => { replayCalls += 1; } }
  });
  assert.equal(replayCalls, 0);
  assert.deepEqual(prepared.decision.staff_confirmed_mutation, mutation);
  assert.deepEqual(prepared.decision.registered_mutation_review.error, receipt.error);
  assert.deepEqual(prepared.decision.registered_mutation_review.applied_stages, []);
  assert.equal(prepared.decision.follow_up_items.length, 1);
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send');
  assert.equal(prepared.gatewaySafetyFailures.includes('invalid_gateway_decision'), false);
});

test('registered receipt authorization stays fail-closed when its bound mutation is invalid or contradicts receipt identity', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  const cases = [
    ['stale revision', { ...mutation, source_evidence: { ...mutation.source_evidence, conversation_revision: job.roomRevision + 1 } }, {}],
    ['different trade', { ...mutation, trade_id: '260824-009', expected_before: [{ ...mutation.expected_before[0], schedule_id: '260824-009-07' }] }, {}],
    ['different kind', { ...mutation, kind: 'equipment_add', expected_before: [] }, {}],
    ['digest mismatch', mutation, { request_digest: 'b'.repeat(64) }]
  ];
  for (const [label, authorizedMutation, receiptOverrides] of cases) {
    const receipt = registeredReceiptFixture(job, {
      authorized_mutation: authorizedMutation,
      ...receiptOverrides
    });
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn,
      finalText: 'FINAL_JSON\n{"replyMode":"no_reply"}',
      trustedToolReceipts: [receipt]
    });
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only', label);
    assert.equal(prepared.decision.owner_review_required, true, label);
    assert.equal(prepared.availabilityAwareRows.length, 1, label);
  }
});

test('a full Hermes mutation cannot override stale or divergent server-bound registered authority', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  const divergent = {
    ...mutation,
    desired_after: [{ name: '소니 GM 24-70mm II', quantity: 1 }]
  };
  const cases = [
    ['stale authority', { ...mutation, source_evidence: { ...mutation.source_evidence, conversation_revision: job.roomRevision + 1 } }],
    ['divergent authority', divergent]
  ];
  for (const [label, authorizedMutation] of cases) {
    const receipt = registeredReceiptFixture(job, { authorized_mutation: authorizedMutation });
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn,
      finalText: `FINAL_JSON\n${JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: mutation }))}`,
      trustedToolReceipts: [receipt]
    });
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only', label);
    assert.equal(prepared.decision.owner_review_required, true, label);
    assert.equal(prepared.availabilityAwareRows.length, 1, label);
  }
});

test('registered success requires exactly one valid durable receipt even when Hermes repeats the typed mutation', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  const exact = registeredReceiptFixture(job, { authorized_mutation: mutation });
  const cases = [
    ['invalid extra', [exact, { ...exact, receipt_id: 'fabricated-extra', operation_id: '00000000-0000-4000-8000-000000000000' }]],
    ['duplicate exact', [exact, structuredClone(exact)]]
  ];
  for (const [label, receipts] of cases) {
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn,
      finalText: `FINAL_JSON\n${JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: mutation }))}`,
      trustedToolReceipts: receipts
    });
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only', label);
    assert.equal(prepared.decision.owner_review_required, true, label);
    assert.equal(prepared.availabilityAwareRows.length, 1, label);
  }
});

test('all five registered delta kinds finalize only when before plus typed delta equals authoritative after', async () => {
  const { job, turn } = gatewayTurnFixture();
  const oldRow = { scheduleId: '260824-008-07', setName: '', name: '소니 FE 28-135mm', qty: 1, isComponent: false };
  const unrelated = { scheduleId: '260824-008-99', setName: '', name: '소니 FX3', qty: 2, isComponent: false };
  const added = { scheduleId: '260824-008-100', setName: '', name: '소니 GM 70-200mm II', qty: 1, isComponent: false };
  const cases = [
    ['equipment_add', [oldRow, unrelated], [oldRow, unrelated, added], {}],
    ['equipment_remove', [oldRow, unrelated], [unrelated], {}],
    ['equipment_replace', [oldRow, unrelated], [unrelated, added], {}],
    ['equipment_quantity_change', [oldRow, unrelated], [
      { scheduleId: '260824-008-100', setName: '', name: oldRow.name, qty: 2, isComponent: false }, unrelated
    ], {}],
    ['date_time_change', [oldRow, unrelated], [oldRow, unrelated], {
      startDate: '2026-08-28', startTime: '07:00', endDate: '2026-08-28', endTime: '19:00'
    }]
  ];

  for (const [kind, beforeRows, afterRows, afterPeriod] of cases) {
    const mutation = registeredMutationFixture(kind);
    const receipt = registeredReceiptFixture(job, {
      mutation_kind: kind,
      authoritative_result: {
        before: registeredAuthoritativeState({ rows: beforeRows }),
        after: registeredAuthoritativeState({ rows: afterRows, ...afterPeriod })
      }
    });
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn,
      finalText: `FINAL_JSON\n${JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: mutation }))}`,
      trustedToolReceipts: [receipt]
    });

    assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply', kind);
    assert.equal(prepared.decision.owner_review_required, false, kind);
    assert.deepEqual(prepared.availabilityAwareRows, [], kind);
  }
});

const REGISTERED_SET_ROWS = [
  { scheduleId: '260824-008-01', setName: '어퓨쳐 600X 세트', name: '어퓨쳐 600X 세트', qty: 1, isComponent: false },
  { scheduleId: '260824-008-02', setName: '어퓨쳐 600X 세트', name: '소프트박스', qty: 1, isComponent: true },
  { scheduleId: '260824-008-03', setName: '어퓨쳐 600X 세트', name: '반사갓', qty: 1, isComponent: true },
  { scheduleId: '260824-008-10', setName: '어퓨쳐 600X 세트', name: '어퓨쳐 600X 세트', qty: 1, isComponent: false },
  { scheduleId: '260824-008-11', setName: '어퓨쳐 600X 세트', name: '소프트박스', qty: 1, isComponent: true },
  { scheduleId: '260824-008-20', setName: '', name: '소프트박스', qty: 1, isComponent: false }
];

const registeredComponentProjectionCases = [
  {
    name: 'component remove deletes only the exact targeted component row',
    mutation: registeredMutationFixture('equipment_remove', {
      expected_before: [{ schedule_id: '260824-008-02', name: '소프트박스', quantity: 1 }],
      desired_after: []
    }),
    afterRows: REGISTERED_SET_ROWS.filter((row) => row.scheduleId !== '260824-008-02')
  },
  {
    name: 'set-header remove deletes only the targeted header and its following component block',
    mutation: registeredMutationFixture('equipment_remove', {
      expected_before: [{ schedule_id: '260824-008-01', name: '어퓨쳐 600X 세트', quantity: 1 }],
      desired_after: []
    }),
    afterRows: REGISTERED_SET_ROWS.slice(3)
  },
  ...[false, true].map(includeChild => ({
    name: `set-header replace preserves a later same-set instance (explicit child ${includeChild})`,
    mutation: registeredMutationFixture('equipment_replace', {
      expected_before: [
        ...(includeChild ? [{ schedule_id: '260824-008-02', name: '소프트박스', quantity: 1 }] : []),
        { schedule_id: '260824-008-01', name: '어퓨쳐 600X 세트', quantity: 1 }
      ],
      desired_after: [{ name: '어퓨쳐 1200D 세트', quantity: 1 }]
    }),
    afterRows: [
      ...REGISTERED_SET_ROWS.slice(3),
      { scheduleId: '260824-008-100', setName: '어퓨쳐 1200D 세트', name: '어퓨쳐 1200D 세트', qty: 1, isComponent: false },
      { scheduleId: '260824-008-101', setName: '어퓨쳐 1200D 세트', name: '헤드 케이블', qty: 1, isComponent: true }
    ]
  }))
];

for (const scenario of registeredComponentProjectionCases) {
  test(`registered production readback ${scenario.name}`, async () => {
    const { job, turn } = gatewayTurnFixture();
    const receipt = registeredReceiptFixture(job, {
      mutation_kind: scenario.mutation.kind,
      authoritative_result: {
        before: registeredAuthoritativeState({ rows: REGISTERED_SET_ROWS }),
        after: registeredAuthoritativeState({ rows: scenario.afterRows })
      }
    });
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn,
      finalText: `FINAL_JSON\n${JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: scenario.mutation }))}`,
      trustedToolReceipts: [receipt]
    });

    assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
    assert.equal(prepared.decision.owner_review_required, false);
    assert.deepEqual(prepared.availabilityAwareRows, []);
  });
}

const registeredImpossibleComponentRewriteCases = [
  {
    name: 'set replacement includes a component from a separately retained copy of the same set',
    mutation: registeredMutationFixture('equipment_replace', {
      expected_before: [{ schedule_id: '260824-008-01', name: '어퓨쳐 600X 세트', quantity: 1 },
        { schedule_id: '260824-008-11', name: '소프트박스', quantity: 1 }],
      desired_after: [{ name: '새 세트', quantity: 1 }]
    }),
    afterRows: [
      ...REGISTERED_SET_ROWS.slice(3).filter(row => row.scheduleId !== '260824-008-11'),
      { scheduleId: '260824-008-100', setName: '새 세트', name: '새 세트', qty: 1, isComponent: false }
    ]
  },
  {
    name: 'component replacement cannot approve a detached top-level replacement',
    mutation: registeredMutationFixture('equipment_replace', {
      expected_before: [{ schedule_id: '260824-008-02', name: '소프트박스', quantity: 1 }],
      desired_after: [{ name: '젬볼 90', quantity: 1 }]
    }),
    afterRows: [
      ...REGISTERED_SET_ROWS.filter((row) => row.scheduleId !== '260824-008-02'),
      { scheduleId: '260824-008-100', setName: '', name: '젬볼 90', qty: 1, isComponent: false }
    ]
  },
  {
    name: 'component quantity change cannot approve a detached top-level re-add',
    mutation: registeredMutationFixture('equipment_quantity_change', {
      expected_before: [{ schedule_id: '260824-008-02', name: '소프트박스', quantity: 1 }],
      desired_after: [{ name: '소프트박스', quantity: 2 }]
    }),
    afterRows: [
      ...REGISTERED_SET_ROWS.filter((row) => row.scheduleId !== '260824-008-02'),
      { scheduleId: '260824-008-100', setName: '', name: '소프트박스', qty: 2, isComponent: false }
    ]
  }
];

for (const scenario of registeredImpossibleComponentRewriteCases) {
  test(`registered production readback rejects ${scenario.name} without replay`, async () => {
    const { job, turn } = gatewayTurnFixture();
    const receipt = registeredReceiptFixture(job, {
      mutation_kind: scenario.mutation.kind,
      authoritative_result: {
        before: registeredAuthoritativeState({ rows: REGISTERED_SET_ROWS }),
        after: registeredAuthoritativeState({ rows: scenario.afterRows })
      }
    });
    let replayCalls = 0;
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn,
      finalText: `FINAL_JSON\n${JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: scenario.mutation }))}`,
      trustedToolReceipts: [receipt],
      dependencies: { executeRegisteredReservationChange: async () => { replayCalls += 1; } }
    });

    assert.equal(replayCalls, 0);
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
    assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send');
    assert.equal(prepared.decision.owner_review_required, true);
    assert.equal(prepared.decision.follow_up_items.length, 1);
    assert.equal(prepared.gatewaySafetyFailures.includes('trusted_registered_change_readback_contradiction'), true);
  });
}

const registeredSetContradictionCases = [
  {
    name: 'component removal also deletes an untargeted sibling',
    mutation: registeredMutationFixture('equipment_remove', {
      expected_before: [{ schedule_id: '260824-008-02', name: '소프트박스', quantity: 1 }],
      desired_after: []
    }),
    afterRows: REGISTERED_SET_ROWS.filter((row) => !['260824-008-02', '260824-008-03'].includes(row.scheduleId))
  },
  {
    name: 'set-header removal also deletes a component from the later same-set instance',
    mutation: registeredMutationFixture('equipment_remove', {
      expected_before: [{ schedule_id: '260824-008-01', name: '어퓨쳐 600X 세트', quantity: 1 }],
      desired_after: []
    }),
    afterRows: [REGISTERED_SET_ROWS[3], REGISTERED_SET_ROWS[5]]
  },
  {
    name: 'target schedule ID does not have the confirmed exact catalog name',
    mutation: registeredMutationFixture('equipment_remove', {
      expected_before: [{ schedule_id: '260824-008-02', name: '젬볼 90', quantity: 1 }],
      desired_after: []
    }),
    afterRows: REGISTERED_SET_ROWS.filter((row) => row.scheduleId !== '260824-008-02')
  },
  {
    name: 'replacement component is attached to a different set identity',
    mutation: registeredMutationFixture('equipment_replace', {
      expected_before: [{ schedule_id: '260824-008-01', name: '어퓨쳐 600X 세트', quantity: 1 }],
      desired_after: [{ name: '어퓨쳐 1200D 세트', quantity: 1 }]
    }),
    afterRows: [
      ...REGISTERED_SET_ROWS.slice(3),
      { scheduleId: '260824-008-100', setName: '어퓨쳐 1200D 세트', name: '어퓨쳐 1200D 세트', qty: 1, isComponent: false },
      { scheduleId: '260824-008-101', setName: '다른 세트', name: '헤드 케이블', qty: 1, isComponent: true }
    ]
  }
];

for (const scenario of registeredSetContradictionCases) {
  test(`registered production readback rejects ${scenario.name} without replay`, async () => {
    const { job, turn } = gatewayTurnFixture();
    const receipt = registeredReceiptFixture(job, {
      mutation_kind: scenario.mutation.kind,
      authoritative_result: {
        before: registeredAuthoritativeState({ rows: REGISTERED_SET_ROWS }),
        after: registeredAuthoritativeState({ rows: scenario.afterRows })
      }
    });
    let replayCalls = 0;
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn,
      finalText: `FINAL_JSON\n${JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: scenario.mutation }))}`,
      trustedToolReceipts: [receipt],
      dependencies: { executeRegisteredReservationChange: async () => { replayCalls += 1; } }
    });

    assert.equal(replayCalls, 0);
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
    assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send');
    assert.equal(prepared.decision.owner_review_required, true);
    assert.equal(prepared.gatewaySafetyFailures.includes('trusted_registered_change_readback_contradiction'), true);
  });
}

test('registered success rejects missing before evidence or any unrelated-row mutation without replay', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  const exact = registeredReceiptFixture(job);
  const missingBefore = registeredReceiptFixture(job, {
    authoritative_result: { after: exact.authoritative_result.after }
  });
  const unrelatedChanged = registeredReceiptFixture(job, {
    authoritative_result: {
      before: exact.authoritative_result.before,
      after: registeredAuthoritativeState({ rows: [
        { scheduleId: '260824-008-08', setName: '', name: '소니 GM 70-200mm II', qty: 1, isComponent: false },
        { scheduleId: '260824-008-99', setName: '', name: '소니 FX3', qty: 3, isComponent: false }
      ] })
    }
  });

  for (const [label, receipt] of [['missing before', missingBefore], ['unrelated changed', unrelatedChanged]]) {
    let replayCalls = 0;
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn,
      finalText: `FINAL_JSON\n${JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: mutation }))}`,
      trustedToolReceipts: [receipt],
      dependencies: { executeRegisteredReservationChange: async () => { replayCalls += 1; } }
    });

    assert.equal(replayCalls, 0, label);
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only', label);
    assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send', label);
    assert.equal(prepared.decision.owner_review_required, true, label);
    assert.equal(prepared.decision.follow_up_items.length, 1, label);
    assert.equal(prepared.gatewaySafetyFailures.includes('trusted_registered_change_readback_contradiction'), true, label);
  }
});

test('registered readback rejects a full-plan-shaped desired_after that masks an unrelated quantity change', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture('equipment_replace', {
    desired_after: [
      { name: '소니 GM 70-200mm II', quantity: 1 },
      { name: '소니 FX3', quantity: 3 }
    ]
  });
  const legacyFullPlanReceipt = registeredReceiptFixture(job, {
    authoritative_result: registeredAuthoritativeState({ rows: [
      { scheduleId: '260824-008-08', setName: '', name: '소니 GM 70-200mm II', qty: 1, isComponent: false },
      { scheduleId: '260824-008-99', setName: '', name: '소니 FX3', qty: 3, isComponent: false }
    ] })
  });

  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn,
    finalText: `FINAL_JSON\n${JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: mutation }))}`,
    trustedToolReceipts: [legacyFullPlanReceipt]
  });

  assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.gatewaySafetyFailures.includes('trusted_registered_change_readback_contradiction'), true);
});

test('등록 교체 회귀 cannot finalize against stale readback and creates one urgent no-send owner review', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  const staleReceipt = registeredReceiptFixture(job, {
    authoritative_result: {
      contract: { startDate: '2026-08-27', startTime: '06:00', endDate: '2026-08-27', endTime: '18:00' },
      schedule: {
        rows: [{ scheduleId: '260824-008-07', setName: '', name: '소니 FE 28-135mm', qty: 1, isComponent: false }],
        topLevelQuantities: { '소니 FE 28-135mm': 1 }
      },
      ledger: { rows: 1, contractLink: 'https://example.test/contracts/260824-008' }
    }
  });
  let replayCalls = 0;
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn,
    finalText: `FINAL_JSON\n${JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: mutation }))}`,
    trustedToolReceipts: [staleReceipt],
    dependencies: { executeRegisteredReservationChange: async () => { replayCalls += 1; } }
  });

  assert.equal(replayCalls, 0);
  assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
  assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send');
  assert.equal(prepared.decision.reply_decision.text, '');
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.decision.follow_up_items.length, 1);
  assert.equal(prepared.decision.follow_up_items[0].priority, 'urgent');
  assert.equal(prepared.decision.follow_up_items[0].alertLevel, 'p0');
  assert.match(prepared.decision.follow_up_items[0].recommended_action, /readback|원장|직접 확인/i);
  assert.deepEqual(prepared.decision.registered_mutation_review.authoritative_result, staleReceipt.authoritative_result);
  assert.deepEqual(prepared.decision.registered_mutation_review.expected_before, mutation.expected_before);
  assert.deepEqual(prepared.decision.registered_mutation_review.desired_after, mutation.desired_after);
  assert.equal(prepared.gatewaySafetyFailures.includes('trusted_registered_change_readback_contradiction'), true);
});

test('blocked failed and partial registered receipts preserve evidence, never replay, and remain customer no-send', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture();
  for (const status of ['blocked', 'failed', 'partial_success']) {
    let replayCalls = 0;
    const receipt = registeredReceiptFixture(job, {
      status,
      authoritative_result: status === 'partial_success'
        ? { contract: { tradeId: '260824-008' }, schedule: { topLevelQuantities: { '소니 FE 28-135mm': 1 } }, ledger: null }
        : null,
      applied_stages: status === 'partial_success' ? ['scheduleRemoveEquips'] : [],
      attempted_stage: status === 'blocked' ? 'preflight' : 'scheduleAddEquips',
      error: { code: `${status}_fixture`, message: `${status} exact failure`, details: { readback: 'preserved' } }
    });
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn,
      finalText: `FINAL_JSON\n${JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: mutation }))}`,
      trustedToolReceipts: [receipt],
      dependencies: { executeRegisteredReservationChange: async () => { replayCalls += 1; } }
    });

    assert.equal(replayCalls, 0, status);
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only', status);
    assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send', status);
    assert.equal(prepared.decision.reply_decision.text, '', status);
    assert.equal(prepared.decision.follow_up_items.length, 1, status);
    assert.equal(prepared.decision.follow_up_items[0].priority, 'urgent', status);
    assert.deepEqual(prepared.decision.registered_mutation_review.applied_stages, receipt.applied_stages, status);
    assert.deepEqual(prepared.decision.registered_mutation_review.error, receipt.error, status);
    assert.equal(prepared.gatewaySafetyFailures.includes('trusted_registered_change_failed'), true, status);
  }
});

test('registered receipt must carry exact durable correlation and match the final typed trade and kind', async () => {
  const { job, turn } = gatewayTurnFixture();
  const decision = registeredDecisionFixture();
  const cases = [
    ['missing operation', registeredReceiptFixture(job, { operation_id: '' }), 'invalid_trusted_receipt'],
    ['wrong trade', registeredReceiptFixture(job, { trade_id: '260824-009' }), 'trusted_registered_change_decision_contradiction'],
    ['wrong kind', registeredReceiptFixture(job, { mutation_kind: 'equipment_add' }), 'trusted_registered_change_decision_contradiction']
  ];
  for (const [label, receipt, expectedFailure] of cases) {
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: [receipt]
    });
    assert.equal(prepared.decision.owner_review_required, true, label);
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only', label);
    assert.equal(prepared.gatewaySafetyFailures.includes(expectedFailure), true, label);
  }
});

test('agent-authored registered receipt-shaped JSON never grants mutation authority', async () => {
  const { job, turn } = gatewayTurnFixture();
  const fabricated = registeredReceiptFixture(job, { receipt_id: 'agent-authored' });
  const decision = registeredDecisionFixture({
    registered_reservation_change_receipt: fabricated,
    trusted_registered_reservation_change_receipt: fabricated,
    trusted_tool_receipts: [fabricated]
  });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: []
  });

  assert.equal(prepared.trustedToolReceipt, null);
  assert.equal(prepared.decision.trusted_registered_reservation_change_receipt, undefined);
  assert.equal(prepared.decision.registered_reservation_change_receipt, undefined);
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.gatewaySafetyFailures.includes('registered_change_without_trusted_receipt'), true);
});

test('prepareKakaoGatewayDecision leaves a valid FAQ eligible for existing auto-send gates without a tool receipt', async () => {
  const { job, turn } = gatewayTurnFixture();
  const decision = gatewayDecisionFixture();
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: []
  });

  assert.equal(prepared.status, 'ai_prepared');
  assert.deepEqual(prepared.decision, decision);
  assert.equal(prepared.trustedToolReceipt, null);
  assert.deepEqual(prepared.availabilityAwareRows, []);
  assert.equal(canAutoSendCustomerAnswer(prepared.decision, { autoSendEnabled: true }).allowed, true);
});

test('document promise without a durable native receipt fails closed instead of auto-replying', async () => {
  const { job, turn } = gatewayTurnFixture();
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn,
    finalText: `FINAL_JSON\n${JSON.stringify(documentDecisionFixture())}`,
    trustedToolReceipts: []
  });

  assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
  assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send');
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.gatewaySafetyFailures.includes('document_execution_without_trusted_receipt'), true);
});

test('an open document handoff does not masquerade as a completed send or suppress an independent price reply', async () => {
  const {job,turn}=gatewayTurnFixture();
  const decision=documentDecisionFixture({classification:'price',
    price_quote:{source:'request',id:'RQ-260822-001'},
    reply_decision:{replyMode:'auto_send',text:'부가세 포함 33,000원입니다.',confidence:'high',
      safetyClass:'sensitive_commitment',grounding:'authoritative_sheet',requiresRag:false,shouldCreateTask:true}});
  const prepared=await workerModule.prepareKakaoGatewayDecision({job,turn,finalText:JSON.stringify(decision)});
  assert.deepEqual(prepared.gatewaySafetyFailures,[]);
  assert.equal(prepared.decision.reply_decision.replyMode,'auto_send');
  assert.ok(prepared.availabilityAwareRows.some(row=>JSON.stringify(row).includes('quote_send')));
  assert.equal(canAutoSendCustomerAnswer(prepared.decision,{autoSendEnabled:true}).allowed,false);
});

test('staff approval survives a fully reviewed customer follow-up without changing the reservation', () => {
  const snapshot=createImmutableKakaoRoomSnapshot({job:{jobId:'continuation',roomKey:'chat:continuation',roomRevision:7},
    capturedAt:'2026-09-08T00:00:00.000Z',navigationContext:{status:'opened_target_chat',conversation_evidence:{
      title:'예약 고객',hint_matched:true,visible_static_text_tail:'장비 예약\n잡아드리겠습니다\n견적서를 부탁드립니다',
      messages:[{message_id:'c1',role:'customer',order:1,text:'장비 예약'},
        {message_id:'s1',role:'staff',order:2,text:'잡아드리겠습니다'},
        {message_id:'c2',role:'customer',order:3,text:'견적서를 부탁드립니다'}]}}});
  const evidence={customer_request:'장비 예약',staff_confirmation:'잡아드리겠습니다',conversation_revision:7,
    conversation_evidence_hash:snapshot.evidenceHash,customer_message_ids:['c1'],staff_message_ids:['s1'],
    post_confirmation_review:{message_ids:['c2'],reservation_unchanged:true,reason:'고객은 승인된 장비와 기간 변경 없이 견적서만 요청했습니다.'}};
  const registration=confirmedRegistrationFixture({source_evidence:evidence});
  const options={roomRevision:7,roomSnapshot:snapshot};
  assert.equal(workerModule.validateStaffConfirmedRegistration(registration,options).valid,true);
  for(const review of [{...evidence.post_confirmation_review,message_ids:[]},
    {...evidence.post_confirmation_review,message_ids:['c1']},
    {...evidence.post_confirmation_review,reservation_unchanged:false},
    {...evidence.post_confirmation_review,reason:''}]) {
    assert.equal(workerModule.validateStaffConfirmedRegistration({...registration,
      source_evidence:{...evidence,post_confirmation_review:review}},options).valid,false);
  }
});

test('successful durable native document receipt allows delivered wording and removes the stale send task', async () => {
  const { job, turn } = gatewayTurnFixture();
  const receipt = documentReceiptFixture(job);
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn,
    finalText: `FINAL_JSON\n${JSON.stringify(documentDecisionFixture())}`,
    trustedToolReceipts: [receipt]
  });

  assert.equal(prepared.decision.reply_decision.replyMode, 'auto_send');
  assert.equal(prepared.decision.owner_review_required, false);
  assert.deepEqual(prepared.decision.trusted_document_receipt, receipt);
  assert.equal(prepared.decision.follow_up_items.some((item) => item.type === 'quote_send'), false);
  assert.equal(prepared.gatewaySafetyFailures.length, 0);
});

test('document receipt cannot claim success without an exact authoritative trade and tax-mode result', async () => {
  const { job, turn } = gatewayTurnFixture();
  const receipt = documentReceiptFixture(job, {
    authoritative_document_result: {
      status: 'OK', tradeID: '260822-999', taxMode: 'vat_included', pdfUrl: 'https://drive.example/wrong.pdf'
    }
  });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn,
    finalText: `FINAL_JSON\n${JSON.stringify(documentDecisionFixture())}`,
    trustedToolReceipts: [receipt]
  });

  assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
  assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send');
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.gatewaySafetyFailures.includes('trusted_document_failed'), true);
});

test('trusted confirmation receipt always forces schedule owner review and attaches only receipt evidence', async () => {
  const { job, turn } = gatewayTurnFixture();
  const receipt = confirmationReceiptFixture(job);
  const decision = scheduleDecisionFixture({
    authoritative_sheet_result: { status: 'unavailable', source: 'fabricated-final-json' },
    owner_review_required: false,
    follow_up_items: [{
      ...scheduleDecisionFixture().follow_up_items[0],
      evidence: ['agent-fabricated-authority']
    }],
    reply_decision: { replyMode: 'auto_send', safetyClass: 'authoritative_availability_answer', shouldCreateTask: false }
  });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`,
    trustedToolReceipts: [receipt],
    dependencies: {
      runHermesDecision: async () => { throw new Error('second Hermes call forbidden'); },
      runHermesPostActionDecision: async () => { throw new Error('post-action Hermes call forbidden'); }
    }
  });

  assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
  assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send');
  assert.equal(prepared.decision.reply_decision.grounding, 'authoritative_sheet');
  assert.equal(prepared.decision.reply_decision.requiresRag, false);
  assert.equal(prepared.decision.reply_decision.shouldCreateTask, true);
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.decision.should_write_to_sheet, false);
  assert.deepEqual(prepared.decision.authoritative_sheet_result, receipt.authoritative_sheet_result);
  assert.equal(prepared.availabilityAwareRows.some((row) => row.payload?.follow_up_route === 'schedule'), true);
  assert.equal(prepared.availabilityAwareRows.some((row) => row.evidence?.includes('agent-fabricated-authority')), false);
  assert.equal(canAutoSendCustomerAnswer(prepared.decision, { autoSendEnabled: true }).allowed, false);
  assert.equal(prepared.gatewaySafetyFailures.includes('trusted_receipt_decision_contradiction'), true);
});

test('receipt-shaped text inside final JSON grants no authority', async () => {
  const { job, turn } = gatewayTurnFixture();
  const fabricated = confirmationReceiptFixture(job, { receipt_id: 'agent-fabricated' });
  const decision = gatewayDecisionFixture({ trusted_tool_receipts: [fabricated] });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: []
  });

  assert.equal(prepared.trustedToolReceipt, null);
  assert.equal(prepared.decision.reply_decision.replyMode, 'auto_send');
  assert.equal(prepared.decision.authoritative_sheet_result, undefined);
  assert.equal(prepared.decision.trusted_tool_receipts, undefined);
});

test('structured availability decision without a trusted receipt fails closed to schedule owner review', async () => {
  const { job, turn } = gatewayTurnFixture();
  const decision = scheduleDecisionFixture({
    owner_review_required: false,
    reply_decision: {
      replyMode: 'auto_send', safetyClass: 'authoritative_availability_answer',
      grounding: 'authoritative_sheet', requiresRag: false, shouldCreateTask: false
    }
  });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: []
  });

  assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
  assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send');
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.decision.should_write_to_sheet, false);
  assert.equal(prepared.gatewaySafetyFailures.includes('authoritative_claim_without_trusted_receipt'), true);
  assert.equal(prepared.availabilityAwareRows.some((row) => row.payload?.follow_up_route === 'schedule'), true);
});

test('reservation-classified sheet-grounded commitment without a trusted receipt cannot bypass owner review', async () => {
  const { job, turn } = gatewayTurnFixture();
  const decision = gatewayDecisionFixture({
    classification: 'reservation',
    reservation_inquiry: { is_reservation_inquiry: true },
    reply_decision: {
      replyMode: 'auto_send', safetyClass: 'sensitive_commitment',
      grounding: 'authoritative_sheet', requiresRag: false,
      text: 'Hermes reservation commitment fixture'
    }
  });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(decision)}`, trustedToolReceipts: []
  });

  assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
  assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send');
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.gatewaySafetyFailures.includes('authoritative_claim_without_trusted_receipt'), true);
});

test('malformed, invalid, and stale Gateway finals produce no-send human review work', async () => {
  const fixture = gatewayTurnFixture();
  const cases = [
    { name: 'malformed', finalText: 'FINAL_JSON not-json', job: fixture.job, turn: fixture.turn },
    { name: 'invalid', finalText: 'FINAL_JSON {}', job: fixture.job, turn: fixture.turn },
    {
      name: 'stale', finalText: `FINAL_JSON\n${JSON.stringify(gatewayDecisionFixture())}`,
      job: { ...fixture.job, roomRevision: fixture.job.roomRevision + 1 }, turn: fixture.turn
    }
  ];
  for (const entry of cases) {
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job: entry.job, turn: entry.turn, finalText: entry.finalText, trustedToolReceipts: []
    });
    assert.equal(prepared.status, 'ai_prepared', entry.name);
    assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only', entry.name);
    assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send', entry.name);
    assert.equal(prepared.decision.owner_review_required, true, entry.name);
    assert.equal(prepared.availabilityAwareRows.length > 0, true, entry.name);
  }
});

test('failed trusted confirmation receipt remains authoritative evidence but cannot send', async () => {
  const { job, turn } = gatewayTurnFixture();
  const receipt = confirmationReceiptFixture(job, {
    status: 'failed', availability_report: [], authoritative_sheet_result: null,
    error: { type: 'gas_request_failed', message: 'offline fixture failure' }
  });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn,
    finalText: `FINAL_JSON\n${JSON.stringify(scheduleDecisionFixture())}`,
    trustedToolReceipts: [receipt]
  });

  assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.gatewaySafetyFailures.includes('trusted_confirmation_failed'), true);
  assert.equal(prepared.sheetResult.success, false);
  assert.equal(prepared.availabilityAwareRows.some((row) => row.payload?.follow_up_route === 'schedule'), true);
});

test('partial trusted receipt preserves availability evidence and exposes its failure without positive guidance', async () => {
  const { job, turn } = gatewayTurnFixture();
  const receipt = confirmationReceiptFixture(job, {
    status: 'partial_success',
    authoritative_sheet_result: {
      success: true,
      reqID: 'RQ-260821-203',
      results: [{ equipment: '소니 FX3', quantity: '1', result: '✅ 가용1', detail: '보유1' }]
    },
    availability_report: [{ equipment: '소니 FX3', quantity: '1', result: '✅ 가용1', detail: '보유1' }],
    error: { type: 'discount_patch_failed', message: '할인 M열 반영 실패' }
  });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn,
    finalText: `FINAL_JSON\n${JSON.stringify(scheduleDecisionFixture({
      authoritative_sheet_result: receipt.authoritative_sheet_result
    }))}`,
    trustedToolReceipts: [receipt]
  });

  assert.equal(prepared.sheetResult.success, false);
  assert.equal(prepared.sheetResult.partial_success, true);
  assert.equal(prepared.sheetResult.authoritative_success, true);
  assert.equal(prepared.sheetResult.reqID, 'RQ-260821-203');
  assert.equal(prepared.sheetResult.results.length, 1);
  assert.equal(prepared.sheetResult.error_type, 'discount_patch_failed');
  assert.match(prepared.sheetResult.error, /할인 M열 반영 실패/);
  assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.availabilityAwareRows.some((row) => /할인 M열 반영 실패/.test(`${row.summary} ${row.blocking_reason} ${row.evidence}`)), true);
  assert.equal(prepared.availabilityAwareRows.some((row) => /후속 처리 일부가 실패/.test(row.summary || '')), true);
  assert.equal(prepared.availabilityAwareRows.some((row) => /입력을 거절/.test(row.summary || '')), false);
  assert.equal(prepared.availabilityAwareRows.some((row) => /고객에게 가능 안내 후/.test(row.recommended_action || '')), false);
});

test('trusted confirmation receipt creates schedule review even when Hermes marks the latest turn as staff', async () => {
  const { job, turn } = gatewayTurnFixture();
  const receipt = confirmationReceiptFixture(job);
  const decision = scheduleDecisionFixture({
    safety_checks: { latest_customer_message_after_last_staff_reply: false },
    authoritative_sheet_result: receipt.authoritative_sheet_result
  });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn,
    finalText: `FINAL_JSON\n${JSON.stringify(decision)}`,
    trustedToolReceipts: [receipt]
  });

  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.availabilityAwareRows.some((row) => row.payload?.follow_up_route === 'schedule'), true);
});

test('applyPreparedKakaoDecision performs a fresh snapshot check immediately before any Gateway reply send', async () => {
  const { job, turn } = gatewayTurnFixture();
  const order = [];
  const applied = await applyPreparedKakaoDecision({
    config: { openTargetChat: true, bridgeUrl: '', jobLogPath: '' },
    job,
    prepared: {
      status: 'ai_prepared', snapshot: turn.internal.snapshot,
      decision: gatewayDecisionFixture(), sheetResult: null, availabilityAwareRows: []
    },
    dependencies: {
      openTargetChat: async () => { order.push('fresh_dom'); return turn.internal.snapshot.navigation; },
      sendReply: async () => { order.push('send'); return { attempted: true, sent: true }; },
      closeNavigation: async () => { order.push('close'); return { status: 'closed' }; }
    }
  });

  assert.equal(applied.autoReplyResult.sent, true);
  assert.deepEqual(order, ['fresh_dom', 'send', 'close']);
});

test('prepareKakaoDecisionFromSnapshot honors an already-aborted bridge deadline', async () => {
  const deadline = new AbortController();
  const deadlineError = new Error('bridge end-to-end deadline expired');
  deadline.abort(deadlineError);
  const job = { jobId: 'job-deadline', roomKey: 'chat:deadline', roomRevision: 1, previewText: '문의' };
  const snapshot = createImmutableKakaoRoomSnapshot({ job, capturedAt: '2026-08-20T00:00:00.000Z' });

  await assert.rejects(
    workerModule.prepareKakaoDecisionFromSnapshot({
      config: {},
      job,
      capture: { snapshot },
      dryRun: true,
      signal: deadline.signal
    }),
    (error) => error === deadlineError
  );
});

test('applyPreparedKakaoDecision fails closed when the bridge deadline is already aborted', async () => {
  const deadline = new AbortController();
  const deadlineError = new Error('bridge deadline expired before Kakao send');
  deadline.abort(deadlineError);
  const job = { jobId: 'job-apply-deadline', roomKey: 'chat:apply', roomRevision: 2, previewText: '문의' };
  const snapshot = createImmutableKakaoRoomSnapshot({ job, capturedAt: '2026-08-20T00:00:00.000Z' });
  let sendAttempted = false;

  await assert.rejects(
    applyPreparedKakaoDecision({
      config: { openTargetChat: false },
      job,
      prepared: { status: 'ai_prepared', snapshot, decision: {}, sheetResult: null },
      signal: deadline.signal,
      dependencies: {
        sendReply: async () => {
          sendAttempted = true;
          return { attempted: true, sent: true };
        }
      }
    }),
    (error) => error === deadlineError
  );
  assert.equal(sendAttempted, false);
});

test('worker handoff phase reporter writes an atomic per-job pre-mutation proof', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'kakao-worker-phase-'));
  try {
    const reporter = workerModule.createWorkerHandoffPhaseReporter({
      config: { jobLogPath: path.join(temp, 'jobs.ndjson') },
      job: { jobId: 'dom-safe-handoff-1' },
      pid: 4242,
      now: () => new Date('2026-08-18T01:00:00.000Z')
    });

    reporter('initial_hermes_in_flight');

    const state = JSON.parse(fs.readFileSync(reporter.statePath, 'utf8'));
    assert.equal(state.schema, 'kakao-worker-handoff-phase/v1');
    assert.equal(state.jobId, 'dom-safe-handoff-1');
    assert.equal(state.workerPid, 4242);
    assert.equal(state.phase, 'initial_hermes_in_flight');
    assert.equal(state.recordedAt, '2026-08-18T01:00:00.000Z');
    assert.equal(fs.readdirSync(path.dirname(reporter.statePath)).some((name) => name.endsWith('.tmp')), false);

    const blocked = path.join(temp, 'not-a-directory');
    fs.writeFileSync(blocked, 'x');
    const unavailableReporter = workerModule.createWorkerHandoffPhaseReporter({
      config: { jobLogPath: path.join(blocked, 'jobs.ndjson') },
      job: { jobId: 'dom-safe-handoff-2' }
    });
    assert.doesNotThrow(() => unavailableReporter('initial_hermes_in_flight'));
    assert.equal(unavailableReporter('initial_hermes_in_flight'), null);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('apply phase rechecks the snapshot and passes Hermes prose through without reinterpretation', async () => {
  const job = {
    jobId: 'job-apply-1',
    roomKey: 'chat:apply',
    roomRevision: 4,
    detectedAt: '2026-08-18T00:00:00.000Z'
  };
  const navigationContext = {
    status: 'opened_conversation',
    conversation_evidence: {
      source: 'devtools',
      title: '고객명',
      hint_matched: true,
      hints: ['고객명'],
      visible_static_text_tail: '고객: 동일한 최신 문의'
    }
  };
  const snapshot = createImmutableKakaoRoomSnapshot({ job, navigationContext });
  const decision = { reply_decision: { text: 'Hermes가 작성한 원문 그대로' } };
  let sentDecision = null;
  const applied = await applyPreparedKakaoDecision({
    config: { openTargetChat: true, bridgeUrl: '', jobLogPath: '', freshnessPollMs: 1000 },
    job,
    prepared: { status: 'ai_prepared', snapshot, decision, sheetResult: null },
    dependencies: {
      openTargetChat: async () => navigationContext,
      sendReply: async ({ decision: incoming }) => {
        sentDecision = incoming;
        return { attempted: true, sent: true };
      },
      closeNavigation: async () => ({ status: 'closed' })
    }
  });

  assert.equal(applied.snapshotChanged, false);
  assert.equal(applied.autoReplyResult.sent, true);
  assert.equal(sentDecision, decision, 'plumbing must not rewrite or reconstruct Hermes output');
});

test('superseded prepared work never creates a stale card or customer reply', async () => {
  const result = await finalizePreparedKakaoDecision({
    config: {},
    job: { roomKey: 'chat:old' },
    applied: {
      superseded: true,
      prepared: {
        status: 'ai_prepared',
        snapshot: { schema: 'kakao-room-snapshot/v1' },
        decision: { should_write_to_sheet: false },
        availabilityAwareRows: [{ title: 'must not be delivered' }]
      },
      autoReplyResult: { attempted: false, sent: false, reason: 'superseded_by_newer_room_event' }
    }
  });

  assert.equal(result.status, 'superseded_by_newer_room_event');
  assert.equal(result.superseded, true);
  assert.equal(result.followUpResult.skipped, true);
  assert.deepEqual(result.followUpResult.rows, []);
});

function workOrchestratorV2FollowUpRow(overrides = {}) {
  return {
    follow_up_key: 'trade:260829-001:reservation-approval',
    room_key: 'chat:work-orchestrator-v2',
    type: 'reservation_review',
    priority: 'normal',
    status: 'open',
    title: '예약 승인 필요',
    summary: '예약 조건을 확인합니다.',
    payload: {
      requires_human_action: true,
      action_family: 'reservation_approval',
      business_key: 'trade:260829-001'
    },
    ...overrides
  };
}

function workOrchestratorV2FinalizeInput({
  rows = [], autoReplyResult, decision = {}, sheetResult = null, postActionResult = null,
  operationReceipt = null, workItem = null, config = {}, dependencies = {}
} = {}) {
  return {
    config: {
      followUpRowsEnabled: false,
      workOrchestratorV2WorkItemsEnabled: true,
      ...config
    },
    job: {
      jobId: '00000000-0000-4000-8000-000000000031',
      eventHash: 'event-authoritative-31',
      roomKey: 'chat:work-orchestrator-v2',
      receivedAt: '2026-08-29T03:00:00.000Z',
      ...(workItem ? { workItem } : {})
    },
    applied: {
      prepared: {
        status: 'ai_prepared',
        snapshot: { schema: 'kakao-room-snapshot/v1' },
        decision: { should_write_to_sheet: false, ...decision },
        availabilityAwareRows: rows,
        sheetResult,
        postActionResult,
        operationReceipt
      },
      autoReplyResult: autoReplyResult || { attempted: false, sent: false, reason: 'not_attempted' }
    },
    dependencies
  };
}

function verifiedAutoReplyResult(seed = 'a', confirmedAt = '2026-08-31T01:00:00.000Z') {
  return {
    attempted: true,
    sent: true,
    readbackReceipt: {
      id: `reply-readback-${seed.repeat(64).slice(0, 64)}`,
      confirmedAt
    }
  };
}

function failIfWorkOrchestratorEarlyReturnTouchesDependencies() {
  const fail = async () => assert.fail('non-ai-prepared finalization must not call stores or Slack');
  return {
    upsertFollowUpCaseRows: fail,
    upsertFollowUpRows: fail,
    deliverSlackFollowUpRows: fail,
    workOrchestratorStore: { upsertWorkItem: fail }
  };
}

test('Work Orchestrator v2 work item dry-run early return preserves fields and skips every dependency', async () => {
  const prepared = {
    status: 'dry_run',
    decision: { should_write_to_sheet: false },
    snapshot: { schema: 'kakao-room-snapshot/v1' },
    dryRunEvidence: { untouched: true }
  };

  const result = await finalizePreparedKakaoDecision({
    applied: { prepared },
    dependencies: failIfWorkOrchestratorEarlyReturnTouchesDependencies()
  });

  assert.deepEqual(result, {
    ...prepared,
    workOrchestratorResult: {
      skipped: true,
      inserted: 0,
      merged: 0,
      rows: [],
      error: null
    }
  });
});

test('Work Orchestrator v2 work item already-superseded early return preserves fields and skips every dependency', async () => {
  const prepared = {
    status: 'superseded_by_newer_room_event',
    superseded: true,
    followUpResult: { inserted: 0, skipped: true, reason: 'superseded_by_newer_room_event', rows: [] },
    slackDeliveryResult: { skipped: true, reason: 'superseded_by_newer_room_event', results: [] },
    supersededEvidence: { roomRevision: 9 }
  };

  const result = await finalizePreparedKakaoDecision({
    applied: { prepared },
    dependencies: failIfWorkOrchestratorEarlyReturnTouchesDependencies()
  });

  assert.deepEqual(result, {
    ...prepared,
    workOrchestratorResult: {
      skipped: true,
      inserted: 0,
      merged: 0,
      rows: [],
      error: null
    }
  });
});

test('Work Orchestrator v2 work item flag OFF preserves legacy result without a v2 store', async () => {
  const input = workOrchestratorV2FinalizeInput({
    config: { workOrchestratorV2WorkItemsEnabled: false },
    dependencies: {
      workOrchestratorStore: {
        upsertWorkItem: async () => assert.fail('flag OFF must not require or call a v2 store')
      }
    }
  });

  const result = await finalizePreparedKakaoDecision(input);

  assert.deepEqual(result.followUpResult, {
    inserted: 0,
    skipped: true,
    reason: 'kakao_follow_up_rows_disabled',
    rows: []
  });
  assert.deepEqual(result.workOrchestratorResult, {
    skipped: true,
    inserted: 0,
    merged: 0,
    rows: [],
    error: null
  });
});

test('Work Orchestrator v2 work item flag uses strict boolean syntax', () => {
  for (const [value, expected] of [[undefined, false], ['', false], ['0', false], ['false', false], ['true', true], ['1', true]]) {
    const env = value === undefined ? {} : { WORK_ORCHESTRATOR_V2_WORK_ITEMS_ENABLED: value };
    assert.equal(loadWorkOrchestratorConfig(env).workItemsEnabled, expected, `unexpected parse for ${String(value)}`);
  }
  assert.throws(
    () => loadWorkOrchestratorConfig({ WORK_ORCHESTRATOR_V2_WORK_ITEMS_ENABLED: 'yes' }),
    /invalid boolean/i
  );
});

test('v2 cutover guard normalizes every legacy relationship and rejects unsafe values', () => {
  const validTarget = {
    WORK_ORCHESTRATOR_V2_RUNTIME_MODE: 'v2',
    WORK_ORCHESTRATOR_V2_SHADOW_WRITES: '0',
    WORK_ORCHESTRATOR_V2_IMMEDIATE_ENABLED: '0',
    WORK_ORCHESTRATOR_V2_WORK_ITEMS_ENABLED: '1',
    WORK_ORCHESTRATOR_V2_DIGEST_ENABLED: '1',
    WORK_ORCHESTRATOR_V2_CLEANUP_ENABLED: '1',
    WORK_ORCHESTRATOR_V2_P0_READBACK_ENABLED: '1',
    WORK_ORCHESTRATOR_V2_P0_CUTOVER_ENABLED: '1',
    WORK_ORCHESTRATOR_V2_REPORT_ONLY_ENABLED: '1',
    WORK_ORCHESTRATOR_V2_HEYBILLI_ACTIONS_READY: '1',
    SLACK_DASHBOARD_URL: 'https://heybilli.example/follow-ups',
    AI_WORKER_FOLLOW_UP_ITEMS_ENABLED: '0',
    KAKAO_FOLLOW_UP_ITEMS_ENABLED: '0',
    SLACK_AGENT_CARD_DELIVERY_ENABLED: '0',
    P0_SLACK_ESCALATION_ENABLED: '0',
    SLACK_ACTION_POLL_ENABLED: '0'
  };

  assert.doesNotThrow(() => validateWorkOrchestratorV2CutoverConfig(validTarget));
  assert.doesNotThrow(() => validateWorkOrchestratorV2CutoverConfig(SAFE_PRE_CUTOVER_ENV));
  assert.throws(
    () => validateWorkOrchestratorV2CutoverConfig({
      ...validTarget,
      WORK_ORCHESTRATOR_V2_IMMEDIATE_ENABLED: '1'
    }),
    /exact cutover/i
  );
  for (const legacyCardsDisabled of ['0', 'false']) {
    const input = { ...SAFE_PRE_CUTOVER_ENV };
    input.SLACK_AGENT_CARD_DELIVERY_ENABLED = legacyCardsDisabled;
    assert.throws(() => validateWorkOrchestratorV2CutoverConfig(input), /exact rollback/i);
  }
  for (const mixedLegacyWork of [
    { AI_WORKER_FOLLOW_UP_ITEMS_ENABLED: '0', KAKAO_FOLLOW_UP_ITEMS_ENABLED: '1' },
    { AI_WORKER_FOLLOW_UP_ITEMS_ENABLED: 'false', KAKAO_FOLLOW_UP_ITEMS_ENABLED: 'true' }
  ]) {
    assert.throws(
      () => validateWorkOrchestratorV2CutoverConfig({ ...SAFE_PRE_CUTOVER_ENV, ...mixedLegacyWork }),
      /legacy work rows.*work items/i
    );
  }
  assert.throws(
    () => validateWorkOrchestratorV2CutoverConfig({
      ...SAFE_PRE_CUTOVER_ENV,
      P0_SLACK_ESCALATION_ENABLED: 'false'
    }),
    /legacy P0.*work items.*readback.*cutover/i
  );
  assert.throws(
    () => validateWorkOrchestratorV2CutoverConfig({
      ...SAFE_PRE_CUTOVER_ENV,
      WORK_ORCHESTRATOR_V2_P0_CUTOVER_ENABLED: '1'
    }),
    /P0 cutover requires readback/i
  );
  assert.throws(
    () => validateWorkOrchestratorV2CutoverConfig({
      ...SAFE_PRE_CUTOVER_ENV,
      SLACK_AGENT_CARD_DELIVERY_ENABLED: 'unexpected'
    }),
    /invalid boolean/i
  );
  assert.throws(
    () => validateWorkOrchestratorV2CutoverConfig({
      ...validTarget,
      WORK_ORCHESTRATOR_V2_WORK_ITEMS_ENABLED: '0'
    }),
    /legacy work rows.*work items/i
  );
  assert.throws(
    () => validateWorkOrchestratorV2CutoverConfig({
      ...validTarget,
      WORK_ORCHESTRATOR_V2_P0_READBACK_ENABLED: '0',
      WORK_ORCHESTRATOR_V2_P0_CUTOVER_ENABLED: '0'
    }),
    /legacy P0.*work items.*readback.*cutover/i
  );
  assert.throws(
    () => validateWorkOrchestratorV2CutoverConfig({
      ...validTarget,
      SLACK_AGENT_CARD_DELIVERY_ENABLED: '1',
      AI_WORKER_FOLLOW_UP_ITEMS_ENABLED: '1',
      KAKAO_FOLLOW_UP_ITEMS_ENABLED: '1',
      P0_SLACK_ESCALATION_ENABLED: '1',
      WORK_ORCHESTRATOR_V2_IMMEDIATE_ENABLED: '1'
    }),
    /exact cutover/i
  );
});

test('v2 cutover guard blocks invalid worker process startup before stdin work', () => {
  const workerDirectory = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(.:)/, '$1'));
  for (const [name, overrides, omitted] of [
    ['false legacy card flag', { SLACK_AGENT_CARD_DELIVERY_ENABLED: 'false' }, []],
    ['mixed legacy work flags', { AI_WORKER_FOLLOW_UP_ITEMS_ENABLED: '0' }, []],
    ['legacy P0 false', { P0_SLACK_ESCALATION_ENABLED: 'false' }, []],
    ['v2 immediate leak', { WORK_ORCHESTRATOR_V2_RUNTIME_MODE: 'v2', WORK_ORCHESTRATOR_V2_IMMEDIATE_ENABLED: '1' }, []]
  ]) {
    const env = { ...process.env, ...SAFE_PRE_CUTOVER_ENV, ...overrides };
    for (const key of omitted) delete env[key];
    const result = spawnSync(process.execPath, ['worker.mjs', '--rag-lookup'], {
      cwd: workerDirectory, env, input: '{}', encoding: 'utf8'
    });
    assert.equal(result.status, 1, name);
    assert.match(`${result.stdout}\n${result.stderr}`, /cutover/i, name);
  }
});

test('worker CLI loads isolated supported env files before enforcing the cutover guard', () => {
  const temporaryHome = fs.mkdtempSync(path.join(os.tmpdir(), 'village-worker-cutover-env-'));
  const envDirectory = path.join(temporaryHome, '.hermes');
  const envPath = path.join(envDirectory, '.env');
  const workerDirectory = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(.:)/, '$1'));
  const baseEnvironment = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    ComSpec: process.env.ComSpec,
    HOME: temporaryHome,
    USERPROFILE: temporaryHome
  };
  const writeEnvironment = (legacyCardValue) => {
    fs.mkdirSync(envDirectory, { recursive: true });
    fs.writeFileSync(envPath, [
      'WORK_ORCHESTRATOR_V2_RUNTIME_MODE=legacy',
      'WORK_ORCHESTRATOR_V2_SHADOW_WRITES=0',
      'WORK_ORCHESTRATOR_V2_IMMEDIATE_ENABLED=0',
      'WORK_ORCHESTRATOR_V2_WORK_ITEMS_ENABLED=0',
      'WORK_ORCHESTRATOR_V2_DIGEST_ENABLED=0',
      'WORK_ORCHESTRATOR_V2_CLEANUP_ENABLED=0',
      'WORK_ORCHESTRATOR_V2_P0_READBACK_ENABLED=0',
      'WORK_ORCHESTRATOR_V2_P0_CUTOVER_ENABLED=0',
      'AI_WORKER_FOLLOW_UP_ITEMS_ENABLED=1',
      'KAKAO_FOLLOW_UP_ITEMS_ENABLED=1',
      `SLACK_AGENT_CARD_DELIVERY_ENABLED=${legacyCardValue}`,
      'P0_SLACK_ESCALATION_ENABLED=1',
      'SLACK_ACTION_POLL_ENABLED=1'
    ].join('\n'));
  };
  const runWorker = () => spawnSync(process.execPath, ['worker.mjs', '--rag-lookup'], {
    cwd: workerDirectory, env: baseEnvironment, input: '', encoding: 'utf8'
  });

  try {
    writeEnvironment('1');
    const safe = runWorker();
    assert.equal(safe.status, 1);
    assert.match(`${safe.stdout}\n${safe.stderr}`, /No stdin JSON received/i);
    assert.doesNotMatch(`${safe.stdout}\n${safe.stderr}`, /cutover guard/i);

    writeEnvironment('false');
    const unsafe = runWorker();
    assert.equal(unsafe.status, 1);
    assert.match(`${unsafe.stdout}\n${unsafe.stderr}`, /cutover guard/i);
    assert.doesNotMatch(`${unsafe.stdout}\n${unsafe.stderr}`, /No stdin JSON received/i);
  } finally {
    fs.rmSync(temporaryHome, { recursive: true, force: true });
  }
});

test('Work Orchestrator v2 work item verified automatic reply writes zero v2 rows', async () => {
  let upsertCalls = 0;
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [workOrchestratorV2FollowUpRow({
      follow_up_key: 'room:reply:verified',
      type: 'reply_needed'
    })],
    autoReplyResult: {
      attempted: true, sent: true,
      readbackReceipt: {
        id: `reply-readback-${'1'.repeat(64)}`,
        confirmedAt: '2026-09-02T01:02:03.000Z'
      },
      reason: 'sent_via_devtools_verified'
    },
    dependencies: {
      workOrchestratorStore: {
        upsertWorkItem: async () => {
          upsertCalls += 1;
          return { applied: true, created: true, row: { id: 'must-not-exist' } };
        }
      }
    }
  }));

  assert.equal(upsertCalls, 0);
  assert.deepEqual(result.workOrchestratorResult, {
    skipped: false,
    inserted: 0,
    merged: 0,
    rows: [],
    error: null
  });
});

test('fake transport ids do not suppress the authoritative human work candidate', async () => {
  let upsertCalls = 0;
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [workOrchestratorV2FollowUpRow({
      follow_up_key: 'room:reply:fake-transport', type: 'reply_needed'
    })],
    autoReplyResult: {
      attempted: true, sent: true, readbackConfirmed: true,
      transportMessageId: 'kakao-999', reason: 'sent_via_devtools_verified'
    },
    dependencies: { workOrchestratorStore: {
      upsertWorkItem: async (candidate) => {
        upsertCalls += 1;
        return {
          applied: true, created: true,
          row: { id: '11111111-1111-4111-8111-111111111999', version: 1, work_key: candidate.work_key }
        };
      },
      markAutomationState: async ({ id, expectedVersion }) => ({
        applied: true, row: { id, version: expectedVersion + 1, state: 'open' }
      })
    } }
  }));

  assert.equal(result.automationResolutionResult.state, 'needs_human');
  assert.equal(upsertCalls, 1);
  assert.equal(result.workOrchestratorResult.rows.length, 1);
});

test('authoritative automation resolution resolves a referenced work CAS, requests exact-key TTL update, and creates no human item', async () => {
  const calls = [];
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [workOrchestratorV2FollowUpRow()],
    workItem: { id: '11111111-1111-4111-8111-111111111111', version: 4 },
    autoReplyResult: verifiedAutoReplyResult('c'),
    config: { workOrchestratorV2AutoNoticeTtlMinutes: 180 },
    dependencies: {
      now: () => new Date('2026-08-31T01:00:00.000Z'),
      workOrchestratorStore: {
        upsertWorkItem: async () => assert.fail('verified success must create no human item'),
        resolveWorkItem: async (input) => {
          calls.push(['resolve', input]);
          return { applied: true, row: { id: input.id, state: 'resolved', version: 5 } };
        },
        requestImmediateNoticeUpdate: async (input) => {
          calls.push(['notice', input]);
          return { applied: true, row: { source_event_key: input.sourceEventKey, notification_state: 'cleanup_pending' } };
        }
      }
    }
  }));

  assert.equal(result.automationResolutionResult.state, 'succeeded');
  assert.equal(result.automationResolutionResult.work.status, 'resolved');
  assert.equal(result.automationResolutionResult.noticeUpdate.status, 'requested');
  assert.equal(calls[0][1].expectedVersion, 4);
  assert.equal(calls[1][1].sourceEventKey, 'event-authoritative-31');
  assert.equal(calls[1][1].cleanupAfter, '2026-08-31T04:00:00.000Z');
  assert.equal(result.workOrchestratorResult.inserted, 0);
});

test('authoritative automation resolution leaves unverified work open and records needs_human without notice update', async () => {
  const calls = [];
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [workOrchestratorV2FollowUpRow()],
    autoReplyResult: { attempted: true, sent: true, readbackConfirmed: false },
    dependencies: {
      workOrchestratorStore: {
        upsertWorkItem: async (candidate) => ({
          applied: true, created: true,
          row: { id: '11111111-1111-4111-8111-111111111111', version: 1, work_key: candidate.work_key }
        }),
        markAutomationState: async (input) => {
          calls.push(input);
          return { applied: true, row: { id: input.id, state: 'open', version: 2, automation_state: 'needs_human' } };
        },
        requestImmediateNoticeUpdate: async () => assert.fail('unverified output must not update notice')
      }
    }
  }));

  assert.equal(result.automationResolutionResult.state, 'needs_human');
  assert.equal(result.automationResolutionResult.work.status, 'open');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].resolution.resolutionKind, 'missing_authoritative_readback');
});

test('human finalization persists automation state through the real store contract after create or merge', async (t) => {
  for (const created of [true, false]) {
    await t.test(created ? 'new work' : 'existing work', async () => {
      const calls = [];
      let savedRow;
      const storedVersion = created ? 1 : 2;
      const store = createWorkOrchestratorStore({
        supabaseUrl: 'https://example.supabase.co',
        serviceRoleKey: 'test-service-role',
        fetchImpl: async (url, options) => {
          const target = new URL(url);
          const body = JSON.parse(options.body);
          calls.push({ target, method: options.method, body });
          if (options.method === 'POST' && target.pathname === '/rest/v1/rpc/upsert_work_item_v2') {
            assert.equal(calls.length, 1, 'must not replay the work upsert');
            savedRow = {
              ...body.p_candidate,
              id: '11111111-1111-4111-8111-111111111111',
              version: storedVersion,
              digest_inclusion_count: 0,
              consecutive_unhandled_digests: 0,
              last_digest_at: null,
              next_reminder_at: null
            };
            return new Response(JSON.stringify({ applied: true, created, row: savedRow }));
          }
          assert.equal(options.method, 'PATCH');
          assert.equal(target.pathname, '/rest/v1/work_items_v2');
          assert.equal(target.searchParams.get('id'), `eq.${savedRow.id}`);
          assert.equal(target.searchParams.get('version'), `eq.${storedVersion}`);
          assert.equal(target.searchParams.get('state'), 'in.(open,in_progress,snoozed)');
          assert.deepEqual(Object.keys(body).sort(), [
            'automation_state', 'resolution_evidence', 'resolution_kind', 'version'
          ]);
          savedRow = { ...savedRow, ...body };
          return new Response(JSON.stringify([savedRow]));
        }
      });
      const forbidden = async () => assert.fail('human finalization must not send or write legacy rows');
      const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
        rows: [workOrchestratorV2FollowUpRow()],
        decision: { requires_owner_approval: true },
        dependencies: {
          workOrchestratorStore: store,
          upsertFollowUpCaseRows: forbidden,
          upsertFollowUpRows: forbidden,
          deliverSlackFollowUpRows: forbidden
        }
      }));
      assert.equal(result.workOrchestratorResult.error, null);
      assert.equal(calls.length, 2);
      assert.equal(result.workOrchestratorResult.inserted, created ? 1 : 0);
      assert.equal(result.workOrchestratorResult.merged, created ? 0 : 1);
      assert.deepEqual(result.workOrchestratorResult.rows, [savedRow]);
      assert.equal(savedRow.version, storedVersion + 1);
      assert.equal(savedRow.state, 'open');
      assert.equal(savedRow.automation_state, 'needs_human');
      assert.equal(savedRow.resolution_kind, 'owner_approval_required');
      assert.equal(result.automationResolutionResult.work.status, 'open');
      assert.equal(result.automationResolutionResult.noticeUpdate.status, 'not_requested');
    });
  }
});

test('authoritative automation resolution keeps owner approval open despite authoritative preliminary execution', async () => {
  const states = [];
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [workOrchestratorV2FollowUpRow()],
    decision: { requires_owner_approval: true },
    sheetResult: { success: true },
    operationReceipt: { state: 'completed', authoritativeReadback: true, operationId: 'operation-31' },
    dependencies: {
      workOrchestratorStore: {
        upsertWorkItem: async (candidate) => ({ applied: true, created: true, row: { id: '11111111-1111-4111-8111-111111111111', version: 1, work_key: candidate.work_key } }),
        markAutomationState: async (input) => {
          states.push(input.resolution.state);
          return { applied: true, row: { id: input.id, state: 'open', version: 2 } };
        }
      }
    }
  }));
  assert.equal(result.automationResolutionResult.resolutionKind, 'owner_approval_required');
  assert.deepEqual(states, ['needs_human']);
});

test('authoritative automation resolution notice update failure retries independently and never corrupts resolved work', async () => {
  const privateError = 'customer-private secret-token';
  let resolved = false;
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    workItem: { id: '11111111-1111-4111-8111-111111111111', version: 9 },
    autoReplyResult: verifiedAutoReplyResult('d'),
    dependencies: {
      now: () => new Date('2026-08-31T01:00:00.000Z'),
      workOrchestratorStore: {
        resolveWorkItem: async () => { resolved = true; return { applied: true, row: { state: 'resolved' } }; },
        requestImmediateNoticeUpdate: async () => { throw new Error(privateError); },
        upsertWorkItem: async () => assert.fail('success must not upsert')
      }
    }
  }));
  assert.equal(resolved, true);
  assert.equal(result.automationResolutionResult.work.status, 'resolved');
  assert.equal(result.automationResolutionResult.noticeUpdate.status, 'error');
  assert.equal(JSON.stringify(result.automationResolutionResult).includes(privateError), false);
});

test('authoritative automation resolution marks referenced human-required work even when no candidate is created', async () => {
  const calls = [];
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [],
    workItem: { id: '11111111-1111-4111-8111-111111111112', version: 6 },
    autoReplyResult: { attempted: true, sent: true, readbackConfirmed: false },
    dependencies: { workOrchestratorStore: {
      upsertWorkItem: async () => assert.fail('no candidate must be created'),
      markAutomationState: async (input) => {
        calls.push(input);
        return { applied: true, row: { id: input.id, version: 7, state: 'open', automation_state: 'needs_human' } };
      }
    } }
  }));

  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, '11111111-1111-4111-8111-111111111112');
  assert.equal(calls[0].expectedVersion, 6);
  assert.equal(result.automationResolutionResult.work.status, 'open');
  assert.equal(result.workOrchestratorResult.rows.length, 0);
});

test('authoritative automation resolution marks referenced work independently from a different candidate key', async () => {
  const calls = [];
  const candidateKeys = [];
  const referencedId = '11111111-1111-4111-8111-111111111113';
  const candidateId = '22222222-2222-4222-8222-222222222223';
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [workOrchestratorV2FollowUpRow({ follow_up_key: 'room:different-candidate' })],
    workItem: { id: referencedId, version: 8, workKey: 'referenced-work-key' },
    autoReplyResult: { attempted: true, sent: true, readbackConfirmed: false },
    dependencies: { workOrchestratorStore: {
      upsertWorkItem: async (candidate) => {
        candidateKeys.push(candidate.work_key);
        return { applied: true, created: true, row: { id: candidateId, version: 1, work_key: candidate.work_key } };
      },
      markAutomationState: async (input) => {
        calls.push(input);
        return { applied: true, row: { id: input.id, version: input.expectedVersion + 1, state: 'open', automation_state: 'needs_human' } };
      }
    } }
  }));

  assert.deepEqual(calls.map(({ id, expectedVersion }) => ({ id, expectedVersion })), [
    { id: referencedId, expectedVersion: 8 },
    { id: candidateId, expectedVersion: 1 }
  ]);
  assert.equal(candidateKeys.length, 1);
  assert.notEqual(candidateKeys[0], 'referenced-work-key');
  assert.equal(result.automationResolutionResult.work.status, 'open');
});

test('authoritative automation resolution treats stale referenced human-required work as a finite conflict', async () => {
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [],
    workItem: { id: '11111111-1111-4111-8111-111111111114', version: 9 },
    autoReplyResult: { attempted: true, sent: true, readbackConfirmed: false },
    dependencies: { workOrchestratorStore: {
      markAutomationState: async () => ({ applied: false, row: null })
    } }
  }));

  assert.deepEqual(result.automationResolutionResult.work, {
    status: 'conflict', code: 'stale_work_version'
  });
  assert.equal(result.workOrchestratorResult.error, null);
});

test('authoritative automation resolution persists v2 work and update request before legacy Slack delivery', async () => {
  const order = [];
  await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [workOrchestratorV2FollowUpRow()],
    workItem: { id: '11111111-1111-4111-8111-111111111115', version: 2 },
    autoReplyResult: verifiedAutoReplyResult('e'),
    config: { followUpRowsEnabled: true },
    dependencies: {
      now: () => new Date('2026-08-31T01:00:00.000Z'),
      upsertFollowUpRows: async () => ({ inserted: 1, rows: [{ id: 'legacy-row' }] }),
      deliverSlackFollowUpRows: async () => { order.push('legacy'); return { skipped: false, results: [] }; },
      workOrchestratorStore: {
        resolveWorkItem: async () => { order.push('resolve'); return { applied: true, row: { state: 'resolved' } }; },
        requestImmediateNoticeUpdate: async () => { order.push('notice'); return { applied: true, row: {} }; },
        upsertWorkItem: async () => assert.fail('safe success must not create human work')
      }
    }
  }));

  assert.deepEqual(order, ['resolve', 'notice', 'legacy']);
});

test('authoritative automation resolution survives throwing legacy Slack delivery with finite isolated status', async () => {
  const privateError = 'customer-private legacy-slack-error';
  let resolved = false;
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    workItem: { id: '11111111-1111-4111-8111-111111111116', version: 3 },
    autoReplyResult: verifiedAutoReplyResult('f'),
    config: { followUpRowsEnabled: true },
    dependencies: {
      now: () => new Date('2026-08-31T01:00:00.000Z'),
      upsertFollowUpRows: async () => ({ inserted: 1, rows: [{ id: 'legacy-row' }] }),
      deliverSlackFollowUpRows: async () => { throw new Error(privateError); },
      workOrchestratorStore: {
        resolveWorkItem: async () => { resolved = true; return { applied: true, row: { state: 'resolved' } }; },
        requestImmediateNoticeUpdate: async () => ({ applied: true, row: {} }),
        upsertWorkItem: async () => assert.fail('safe success must not create human work')
      }
    }
  }));

  assert.equal(resolved, true);
  assert.deepEqual(result.slackDeliveryResult, {
    skipped: false, error: 'legacy_slack_delivery_failed', results: []
  });
  assert.equal(JSON.stringify(result).includes(privateError), false);
});

test('Work Orchestrator v2 work item approval candidate inserts one exact stable key', async () => {
  const candidates = [];
  const storedRow = { id: 'work-item-1', work_key: 'trade:260829-001:reservation-approval', version: 1 };
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [workOrchestratorV2FollowUpRow()],
    dependencies: {
      workOrchestratorStore: {
        upsertWorkItem: async (candidate) => {
          candidates.push(candidate);
          return { applied: true, created: true, row: storedRow };
        },
        markAutomationState: async ({ id, expectedVersion }) => ({
          applied: true, row: { ...storedRow, id, version: expectedVersion + 1, automation_state: 'needs_human' }
        })
      }
    }
  }));

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].work_key, 'trade:260829-001:reservation-approval');
  assert.equal(candidates[0].work_type, 'reservation_review');
  assert.deepEqual(result.workOrchestratorResult, {
    skipped: false,
    inserted: 1,
    merged: 0,
    rows: [{ ...storedRow, version: 2, automation_state: 'needs_human' }],
    error: null
  });
});

test('Work Orchestrator v2 work item duplicate processing submits the same key and reports merge', async () => {
  const submittedKeys = [];
  const store = {
    upsertWorkItem: async (candidate) => {
      submittedKeys.push(candidate.work_key);
      const created = submittedKeys.length === 1;
      return {
        applied: true,
        created,
        row: { id: 'work-item-stable', work_key: candidate.work_key, version: created ? 1 : 2 }
      };
    },
    markAutomationState: async ({ id, expectedVersion }) => ({
      applied: true, row: { id, version: expectedVersion + 1, state: 'open', automation_state: 'needs_human' }
    })
  };
  const input = workOrchestratorV2FinalizeInput({
    rows: [workOrchestratorV2FollowUpRow()],
    dependencies: { workOrchestratorStore: store }
  });

  const first = await finalizePreparedKakaoDecision(input);
  const duplicate = await finalizePreparedKakaoDecision(input);

  assert.deepEqual(submittedKeys, [
    'trade:260829-001:reservation-approval',
    'trade:260829-001:reservation-approval'
  ]);
  assert.equal(first.workOrchestratorResult.inserted, 1);
  assert.equal(first.workOrchestratorResult.merged, 0);
  assert.equal(duplicate.workOrchestratorResult.inserted, 0);
  assert.equal(duplicate.workOrchestratorResult.merged, 1);
  assert.equal(duplicate.workOrchestratorResult.rows[0].id, 'work-item-stable');
});

test('Work Orchestrator v2 work item partial failure keeps exact completed counts without changing legacy Slack', async () => {
  const legacyRows = [{ id: 'legacy-row-1', follow_up_key: 'legacy:1' }];
  const slackResult = { skipped: false, reason: null, results: [{ status: 'delivered' }] };
  const delivered = [];
  let attempts = 0;
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [
      workOrchestratorV2FollowUpRow(),
      workOrchestratorV2FollowUpRow({ follow_up_key: 'trade:260829-001:tax-invoice', type: 'tax_invoice' })
    ],
    config: { followUpRowsEnabled: true },
    dependencies: {
      upsertFollowUpRows: async () => ({ inserted: 1, rows: legacyRows }),
      deliverSlackFollowUpRows: async (_config, rows) => {
        delivered.push(...rows);
        return slackResult;
      },
      workOrchestratorStore: {
        upsertWorkItem: async (candidate) => {
          attempts += 1;
          if (attempts === 2) throw new Error('raw customer content and service-role-secret');
          return { applied: true, created: true, row: { id: 'v2-row-1', work_key: candidate.work_key } };
        }
      }
    }
  }));

  assert.deepEqual(delivered, legacyRows);
  assert.deepEqual(result.followUpResult, { inserted: 1, rows: legacyRows });
  assert.equal(result.slackDeliveryResult, slackResult);
  assert.deepEqual(result.workOrchestratorResult, {
    skipped: false,
    inserted: 1,
    merged: 0,
    rows: [{ id: 'v2-row-1', work_key: 'trade:260829-001:reservation-approval' }],
    error: 'work_orchestrator_v2_store_failed'
  });
});

test('Work Orchestrator v2 work item rejects a missing typed key without name fallback', async () => {
  let upsertCalls = 0;
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [{
      type: 'reservation_review',
      customer_name: '동명이인',
      title: '예약 확인',
      payload: { requires_human_action: true }
    }],
    dependencies: {
      workOrchestratorStore: {
        upsertWorkItem: async () => {
          upsertCalls += 1;
          return { applied: true, created: true, row: {} };
        }
      }
    }
  }));

  assert.equal(upsertCalls, 0);
  assert.deepEqual(result.workOrchestratorResult, {
    skipped: false,
    inserted: 0,
    merged: 0,
    rows: [],
    error: 'work_orchestrator_v2_validation_failed'
  });
  assert.doesNotMatch(result.workOrchestratorResult.error, /동명이인|예약 확인/);
});

test('Work Orchestrator v2 work item never passes v2 rows to legacy Slack delivery', async () => {
  const legacyStoredRow = { id: 'legacy-row-only', follow_up_key: 'legacy:stable' };
  const v2StoredRow = { id: 'v2-row-only', work_key: 'trade:260829-001:reservation-approval' };
  let deliveredRows = null;
  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [workOrchestratorV2FollowUpRow()],
    config: { followUpRowsEnabled: true },
    dependencies: {
      upsertFollowUpRows: async () => ({ inserted: 1, rows: [legacyStoredRow] }),
      deliverSlackFollowUpRows: async (_config, rows) => {
        deliveredRows = rows;
        return { skipped: false, results: [] };
      },
      workOrchestratorStore: {
        upsertWorkItem: async () => ({ applied: true, created: true, row: { ...v2StoredRow, version: 1 } }),
        markAutomationState: async ({ id, expectedVersion }) => ({
          applied: true, row: { ...v2StoredRow, id, version: expectedVersion + 1, automation_state: 'needs_human' }
        })
      }
    }
  }));

  assert.deepEqual(deliveredRows, [legacyStoredRow]);
  assert.notEqual(deliveredRows[0], v2StoredRow);
  assert.deepEqual(result.workOrchestratorResult.rows, [{ ...v2StoredRow, version: 2, automation_state: 'needs_human' }]);
});

test('Work Orchestrator v2 work item errors never return or log secrets and raw customer content', async (t) => {
  const secret = 'service-role-secret-never-return';
  const customerContent = '고객 원문 절대 노출 금지';
  const logged = [];
  const originalError = console.error;
  const originalWarn = console.warn;
  console.error = (...args) => logged.push(args.join(' '));
  console.warn = (...args) => logged.push(args.join(' '));
  t.after(() => {
    console.error = originalError;
    console.warn = originalWarn;
  });

  const result = await finalizePreparedKakaoDecision(workOrchestratorV2FinalizeInput({
    rows: [workOrchestratorV2FollowUpRow()],
    dependencies: {
      workOrchestratorStore: {
        upsertWorkItem: async () => {
          throw new Error(`${secret}: ${customerContent}`);
        }
      }
    }
  }));

  assert.equal(result.status, 'ai_follow_up_unresolved');
  assert.equal(result.followUpResult.skipped, true);
  assert.equal(result.workOrchestratorResult.error, 'work_orchestrator_v2_store_failed');
  assert.doesNotMatch(JSON.stringify(result.workOrchestratorResult), new RegExp(`${secret}|${customerContent}`));
  assert.doesNotMatch(logged.join('\n'), new RegExp(`${secret}|${customerContent}`));
});

test('buildCanonicalFollowUpCases suppresses inquiry duplication when human work exists', () => {
  const cases = buildCanonicalFollowUpCases(
    { customer: { name: 'Kim' }, latest_customer_message_cluster: 'Please send my payment receipt.', reply_decision: { text: 'We will confirm and update you.' } },
    { id: '00000000-0000-4000-8000-000000000001', room_key: 'chat:4979' },
    [{ room_key: 'chat:4979', customer_name: 'Kim', recommended_action: 'Reconcile payment', payload: { requires_human_action: true, action_family: 'payment_reconcile', business_key: 'trade:260729-001' } }]
  );

  assert.equal(cases.length, 1);
  assert.equal(cases[0].payload.card_kind, 'follow_up_case');
  assert.equal(cases[0].payload.owner_channel, 'follow_up');
  assert.equal(cases[0].payload.steps.length, 1);
  assert.notEqual(cases[0].type, 'customer_inquiry');
});

test('buildCanonicalFollowUpCases creates one inquiry case for reply-only work', () => {
  const cases = buildCanonicalFollowUpCases(
    { customer: { name: 'Park' }, latest_customer_message_cluster: 'Is it available?', reply_decision: { text: 'Yes, it is available.' } },
    { room_key: 'chat:a' },
    [{ room_key: 'chat:a', customer_name: 'Park', type: 'reply_needed', suggested_reply_draft: 'Yes, it is available.' }]
  );

  assert.equal(cases.length, 1);
  assert.equal(cases[0].payload.owner_channel, 'inquiry');
  assert.equal(cases[0].payload.phase, 'customer_reply');
});

test('an AI decision with no remaining task or reply produces no canonical card', () => {
  const decision = {
    customer: { name: 'Park' },
    latest_customer_message_cluster: 'The earlier customer question.',
    latest_staff_message: 'We already answered the customer.',
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: false
    },
    reply_decision: { replyMode: 'no_reply', text: '' }
  };

  assert.deepEqual(buildCanonicalFollowUpCases(decision, { room_key: 'chat:staff-latest' }, []), []);
});

test('staff-latest card suppression preserves an independent sheet failure alert', () => {
  const decision = {
    customer: { name: 'Park' },
    safety_checks: { latest_customer_message_after_last_staff_reply: false }
  };
  const rows = [{
    room_key: 'chat:staff-latest',
    customer_name: 'Park',
    type: 'reservation_review',
    summary: 'GAS rejected the write.',
    payload: { sheet_error_type: 'sheet_validation', requires_human_action: true }
  }];

  assert.equal(buildCanonicalFollowUpCases(decision, { room_key: 'chat:staff-latest' }, rows).length, 1);
});

test('draft_only intent requires a customer reply even when no usable draft exists', () => {
  const [followUpCase] = buildCanonicalFollowUpCases(
    {
      customer: { name: 'Lee' },
      latest_customer_message_cluster: 'Please issue the invoice and let me know.',
      reason: 'Invoice work must finish before replying.',
      reply_decision: { replyMode: 'draft_only', text: '' }
    },
    { room_key: 'chat:no-draft' },
    [{
      room_key: 'chat:no-draft', customer_name: 'Lee', recommended_action: 'Issue the invoice.',
      evidence: ['trade 260804-001'],
      payload: { requires_human_action: true, action_family: 'invoice_issue', business_key: 'trade:260804-001' }
    }]
  );

  assert.equal(followUpCase.suggested_reply_draft, '');
  assert.equal(followUpCase.payload.requires_reply, true);
  assert.equal(followUpCase.payload.reply_intent, 'draft_only');
  assert.equal(followUpCase.payload.latest_customer_message_cluster, 'Please issue the invoice and let me know.');
  assert.equal(followUpCase.payload.ai_judgment, 'Invoice work must finish before replying.');
  assert.deepEqual(followUpCase.payload.core_facts, ['trade 260804-001']);
});

test('explicit reply-required decision advances an internal case to reply without relying on draft text', () => {
  const [followUpCase] = buildCanonicalFollowUpCases(
    { customer: { name: 'Lee' }, reply_decision: { reply_required: true, text: '' } },
    { room_key: 'chat:reply-required' },
    [{
      room_key: 'chat:reply-required', customer_name: 'Lee', recommended_action: 'Finish internal work.',
      payload: { requires_human_action: true, action_family: 'document_approval', business_key: 'trade:2' }
    }]
  );

  assert.equal(followUpCase.payload.requires_reply, true);
  assert.equal(followUpCase.payload.reply_intent, 'reply_required');
});

test('upsertFollowUpCaseRows atomically insert-ignores then keeps incoming content and immutable delivery identity', async () => {
  const requests = [];
  const existing = {
    id: 'inquiry-existing',
    room_key: 'chat:4979',
    customer_name: 'Kim',
    type: 'customer_inquiry',
    status: 'open',
    summary: 'old customer request',
    recommended_action: 'old judgment',
    suggested_reply_draft: 'old draft',
    evidence: ['old fact'],
    payload: {
      card_kind: 'follow_up_case',
      case_id: 'case-existing',
      case_key: 'case:stable',
      owner_channel: 'inquiry',
      phase: 'customer_reply',
      state_version: 1,
      requires_reply: false,
      latest_customer_message_cluster: 'old customer request',
      ai_judgment: 'old judgment',
      core_facts: ['old fact'],
      steps: [{ step_key: 'done-step', action_family: 'document_approval', action: 'old completed action', status: 'done' }],
      slack_delivery: { status: 'delivered', channel_id: 'CINQUIRY', message_ts: '100.1' }
    }
  };
  const config = {
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
      fetchImpl: async (url, init = {}) => {
        requests.push({ url: String(url), init });
        const body = init.body ? JSON.parse(init.body) : null;
        const data = init.method === 'POST'
          ? []
          : init.method === 'PATCH'
            ? [{ ...existing, ...body }]
            : [existing];
        return { ok: true, status: 200, text: async () => JSON.stringify(data) };
      }
  };

  const result = await upsertFollowUpCaseRows(config, [{
    follow_up_key: 'case:stable', room_key: 'chat:4979', customer_name: 'Kim', type: 'follow_up_case', status: 'open',
    summary: 'new customer request', recommended_action: 'new judgment', suggested_reply_draft: 'new draft', evidence: ['new fact'],
    payload: {
      card_kind: 'follow_up_case', case_id: 'temporary', case_key: 'case:stable', owner_channel: 'follow_up',
      phase: 'internal_action', requires_reply: true,
      latest_customer_message_cluster: 'new customer request', ai_judgment: 'new judgment', core_facts: ['new fact'],
      steps: [
        { step_key: 'done-step', action_family: 'document_approval', action: 'updated completed action', status: 'pending' },
        { step_key: 'payment:trade:260729-001', action_family: 'payment_reconcile', business_object_key: 'trade:260729-001', action: 'Confirm payment', status: 'pending' }
      ]
    }
  }]);

  const patchRequest = requests.find((request) => request.init.method === 'PATCH');
  assert.ok(patchRequest.url.includes('id=eq.inquiry-existing'));
  const postRequest = requests.find((request) => request.init.method === 'POST');
  assert.match(postRequest.url, /on_conflict=follow_up_key/);
  assert.match(String(postRequest.init.headers.prefer), /resolution=ignore-duplicates/);
  assert.equal(result.rows[0].payload.case_id, 'case-existing');
  assert.equal(result.rows[0].payload.owner_channel, 'inquiry');
  assert.equal(result.rows[0].payload.phase, 'internal_action');
  assert.equal(result.rows[0].summary, 'new customer request');
  assert.equal(result.rows[0].recommended_action, 'new judgment');
  assert.equal(result.rows[0].suggested_reply_draft, 'new draft');
  assert.deepEqual(result.rows[0].evidence, ['new fact']);
  assert.equal(result.rows[0].payload.latest_customer_message_cluster, 'new customer request');
  assert.equal(result.rows[0].payload.ai_judgment, 'new judgment');
  assert.equal(result.rows[0].payload.steps[0].status, 'done');
  assert.equal(result.rows[0].payload.state_version, 2);
  assert.equal(result.rows[0].payload.slack_delivery.channel_id, 'CINQUIRY');
  assert.equal(result.rows[0].payload.slack_delivery.message_ts, '100.1');
});

test('concurrent canonical case creation converges through the existing follow_up_key unique constraint', async () => {
  const requests = [];
  let stored = null;
  const config = {
    supabaseUrl: 'https://supabase.example', serviceRoleKey: 'service-role', followUpTable: 'ai_follow_up_items',
    fetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      const body = init.body ? JSON.parse(init.body) : null;
      if (init.method === 'POST') {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (!stored) {
          stored = { id: 'case-winner', ...body[0] };
          return { ok: true, status: 201, text: async () => JSON.stringify([stored]) };
        }
        return { ok: true, status: 201, text: async () => JSON.stringify([]) };
      }
      if (init.method === 'PATCH') {
        stored = { ...stored, ...body };
        return { ok: true, status: 200, text: async () => JSON.stringify([stored]) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify(stored ? [stored] : []) };
    }
  };
  const row = {
    follow_up_key: 'case:atomic', room_key: 'chat:atomic', customer_name: 'Kim', type: 'follow_up_case', status: 'open',
    payload: { card_kind: 'follow_up_case', case_id: 'logical-case', case_key: 'case:atomic', owner_channel: 'follow_up', phase: 'internal_action', state_version: 1, requires_reply: false, steps: [{ step_key: 'one', status: 'pending' }] }
  };

  const results = await Promise.all([
    upsertFollowUpCaseRows(config, [structuredClone(row)]),
    upsertFollowUpCaseRows(config, [structuredClone(row)])
  ]);

  assert.deepEqual(results.map((result) => result.rows[0].id), ['case-winner', 'case-winner']);
  assert.equal(requests.filter((request) => request.init.method === 'POST').length, 2);
  assert.equal(requests.some((request) => request.url.includes('room_key=eq.')), false);
});

test('upsertInquiryCaseRow creates a new case when no open case exists', async () => {
  const requests = [];
  const config = {
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    fetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      if (init.method === 'POST') {
        const rows = JSON.parse(init.body);
        return { ok: true, status: 201, text: async () => JSON.stringify([{ id: 'inquiry-new', ...rows[0] }]) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify([]) };
    }
  };

  const result = await upsertInquiryCaseRow(config, {
    room_key: 'chat:4979', customer_name: '윤영준', type: 'customer_inquiry', status: 'open',
    summary: '완료 후 새 문의', payload: { card_kind: 'inquiry_case' }
  });

  assert.equal(requests.filter((request) => request.init.method === 'POST').length, 1);
  assert.equal(result.inserted, true);
  assert.match(result.row.payload.case_id, /^[0-9a-f-]{36}$/i);
});

test('upsertManualFollowUpRows patches the same action and business object', async () => {
  const requests = [];
  const existing = {
    id: 'task-existing',
    follow_up_key: 'follow-up:case-1:business:trade:260729-001:invoice_issue',
    status: 'open',
    payload: {
      card_kind: 'follow_up_task', case_id: 'case-1', action_family: 'invoice_issue',
      slack_delivery: { status: 'delivered', channel_id: 'CFOLLOW', message_ts: '200.1' }
    }
  };
  const config = {
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    fetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      const body = init.body ? JSON.parse(init.body) : null;
      const data = init.method === 'PATCH' ? [{ ...existing, ...body }] : [existing];
      return { ok: true, status: 200, text: async () => JSON.stringify(data) };
    }
  };
  const incoming = {
    room_key: 'chat:4979', customer_name: '윤영준', type: 'tax_invoice', status: 'open',
    summary: '260729-001 세금계산서 발행',
    payload: {
      card_kind: 'follow_up_task', requires_human_action: true,
      action_family: 'invoice_issue', business_key: 'trade:260729-001'
    }
  };

  const result = await upsertManualFollowUpRows(config, [incoming], 'case-1');

  assert.equal(requests.some((request) => request.init.method === 'POST'), false);
  assert.equal(requests.filter((request) => request.init.method === 'PATCH').length, 1);
  assert.equal(result.rows[0].payload.slack_delivery.message_ts, '200.1');
});

test('validateAiDecisionContract rejects incomplete manual action metadata', () => {
  const decision = completeSheetDecision({
    follow_up_items: [{
      type: 'tax_invoice',
      route: 'document',
      taskKey: 'invoice',
      priority: 'high',
      status: 'open',
      title: '세금계산서 발행',
      customer_name: '윤영준',
      summary: '발행 필요',
      requiresHumanAction: true,
      actionFamily: 'none',
      businessKey: ''
    }]
  });

  const result = validateAiDecisionContract(decision);

  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes('actionFamily')));
  assert.ok(result.errors.some((error) => error.includes('businessKey')));
});

test('validateAiDecisionContract accepts inquiry-only reservation review', () => {
  const decision = completeSheetDecision({
    follow_up_items: [{
      type: 'reservation_review',
      route: 'schedule',
      taskKey: 'availability',
      priority: 'normal',
      status: 'open',
      title: '예약 가능 결과 안내',
      customer_name: '윤영준',
      summary: '가용 결과를 고객에게 안내',
      requiresHumanAction: false,
      actionFamily: 'none',
      businessKey: ''
    }]
  });

  assert.equal(validateAiDecisionContract(decision).valid, true);
});

test('two-channel routing sends inquiry cases only to 카카오톡문의', () => {
  const route = routeFollowUpToSlack({
    type: 'customer_inquiry', payload: { card_kind: 'inquiry_case' }
  }, {
    twoChannelRoutingEnabled: true,
    slackInquiryChannel: '카카오톡문의',
    slackFollowUpChannel: '후속업무'
  });
  assert.equal(route.channel, '카카오톡문의');
});

test('two-channel routing sends manual tasks only to 후속업무', () => {
  const route = routeFollowUpToSlack({
    type: 'tax_invoice', payload: { card_kind: 'follow_up_task' }
  }, {
    twoChannelRoutingEnabled: true,
    slackInquiryChannel: '카카오톡문의',
    slackFollowUpChannel: '후속업무'
  });
  assert.equal(route.channel, '후속업무');
});

test('two-channel routing never leaks card-kind-less rows into legacy agent channels', () => {
  const config = {
    twoChannelRoutingEnabled: true,
    slackInquiryChannel: '카카오톡문의',
    slackFollowUpChannel: '후속업무',
    slackChannels: { other: '기타문의', schedule: '스케쥴-agent' }
  };
  const bridgeFailure = routeFollowUpToSlack({
    type: 'reply_needed',
    decision_classification: 'automation_error_review',
    payload: { failure_kind: 'worker_error' }
  }, config);
  assert.deepEqual(bridgeFailure, { route: 'inquiry', channel: '카카오톡문의' });

  const failureCard = buildSlackInquiryMessage({
    id: 'failure-1', customer_name: '남궁욱', type: 'reply_needed',
    decision_classification: 'automation_error_review',
    summary: '자동 처리 중 오류가 발생해 사람 확인으로 전환됐습니다.',
    payload: { card_kind: 'inquiry_case', failure_kind: 'worker_error' }
  }, { route: bridgeFailure, config });
  assert.match(failureCard.blocks[0].text.text, /자동처리 오류/);
  assert.match(JSON.stringify(failureCard.blocks), /village_followup_open_kakao_manager/);
});

test('buildCanonicalFollowUpCases stamps whether the AI actually auto-replied', () => {
  const decision = { customer: { name: '박민호' }, latest_customer_message_cluster: '9/12 A7S3 가능할까요?',
    reply_decision: { replyMode: 'auto_send', text: '문의하신 일정을 확인했습니다.' } };
  const job = { room_key: 'chat:auto-reply-stamp' };
  const sent = buildCanonicalFollowUpCases(decision, job, [], { autoReplySent: true });
  const notSent = buildCanonicalFollowUpCases(decision, job, []);

  assert.equal(sent[0].payload.auto_reply_sent, true);
  assert.equal(notSent[0].payload.auto_reply_sent, false);
});

test('canonical fixed-channel delivery ignores absent or disabled two-channel feature flags', () => {
  for (const twoChannelRoutingEnabled of [undefined, false]) {
    const config = {
      ...(twoChannelRoutingEnabled === undefined ? {} : { twoChannelRoutingEnabled }),
      slackInquiryChannel: 'INQUIRY',
      slackFollowUpChannel: 'FOLLOW_UP',
      slackChannels: { other: '기타문의' }
    };
    for (const [owner_channel, expectedChannel] of [['inquiry', 'INQUIRY'], ['follow_up', 'FOLLOW_UP']]) {
      const row = {
        id: `canonical-${owner_channel}`,
        type: 'reply_needed',
        customer_name: '김영준',
        payload: { card_kind: 'follow_up_case', owner_channel, phase: 'customer_reply', state_version: 1, steps: [] }
      };
      const route = routeFollowUpToSlack(row, config);
      const message = buildSlackFollowUpMessage(row, { config });

      assert.deepEqual(route, { route: owner_channel, channel: expectedChannel });
      assert.equal(message.channel, route.channel);
    }
  }
});

test('buildSlackRoutingConfig maps the exact two-channel environment contract', () => {
  assert.deepEqual(buildSlackRoutingConfig({
    SLACK_TWO_CHANNEL_ROUTING_ENABLED: '1',
    SLACK_CHANNEL_KAKAO_INQUIRY: '카카오톡문의',
    SLACK_CHANNEL_FOLLOW_UP: '후속업무'
  }), {
    twoChannelRoutingEnabled: true,
    slackInquiryChannel: '카카오톡문의',
    slackFollowUpChannel: '후속업무'
  });
});

test('two-channel preflight fails before posting when a destination is missing', async () => {
  const requests = [];
  const config = {
    twoChannelRoutingEnabled: true,
    slackBotToken: 'xoxb-test',
    slackInquiryChannel: '카카오톡문의',
    slackFollowUpChannel: '후속업무',
    slackFetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          ok: true,
          channels: [{ id: 'CINQUIRY', name: '카카오톡문의' }],
          response_metadata: { next_cursor: '' }
        })
      };
    }
  };

  await assert.rejects(() => preflightTwoChannelSlackRouting(config), /후속업무/);
  assert.equal(requests.some((request) => /chat\.(?:postMessage|update)/.test(request.url)), false);
});

test('two-channel delivery batch fails closed before Slack or Supabase writes', async () => {
  const slackRequests = [];
  const supabaseRequests = [];
  const result = await deliverSlackFollowUpRows({
    slackFollowUpEnabled: true,
    twoChannelRoutingEnabled: true,
    slackBotToken: 'xoxb-test',
    slackInquiryChannel: '카카오톡문의',
    slackFollowUpChannel: '후속업무',
    slackFetchImpl: async (url, init = {}) => {
      slackRequests.push({ url: String(url), init });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          ok: true,
          channels: [{ id: 'CINQUIRY', name: '카카오톡문의' }],
          response_metadata: { next_cursor: '' }
        })
      };
    },
    fetchImpl: async (url, init = {}) => {
      supabaseRequests.push({ url: String(url), init });
      throw new Error('Supabase must not be reached when routing preflight fails');
    }
  }, [{
    id: 'inquiry-1',
    room_key: 'chat:a',
    type: 'customer_inquiry',
    status: 'open',
    customer_name: '윤영준',
    summary: '현금영수증 요청',
    payload: { card_kind: 'inquiry_case', case_id: 'case-1' }
  }]);

  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'two_channel_preflight_failed');
  assert.deepEqual(result.results, []);
  assert.equal(slackRequests.some((request) => /chat\.(?:postMessage|update)/.test(request.url)), false);
  assert.equal(supabaseRequests.length, 0);
});

test('Hermes decision timeout is not inherited from the longer outer bridge timeout', () => {
  assert.equal(hermesDecisionTimeoutFromEnv({ WORKER_TIMEOUT_MS: '540000' }), 240000);
  assert.equal(hermesDecisionTimeoutFromEnv({
    WORKER_TIMEOUT_MS: '540000',
    HERMES_WORKER_TIMEOUT_MS: '300000'
  }), 300000);
  assert.equal(hermesDecisionTimeoutFromEnv({ HERMES_WORKER_TIMEOUT_MS: 'invalid' }), 240000);
});

test('only a proven non-operational terminal acknowledgement closes before the heavy Hermes path', () => {
  const liveAck = {
    previewText: '중요 정인서 네 감사합니다 ! 오후 7:26',
    customerName: '정인서',
    events: [{ reason: 'mutation' }, { reason: 'top_row_changed' }]
  };
  const navigation = {
    status: 'opened_target_chat',
    conversation_evidence: {
      hint_matched: true,
      visible_static_text_tail: ['빌리지님', '안내드린 내용 확인 부탁드립니다', '정인서', '네 감사합니다 !']
    }
  };

  assert.equal(classifyConservativeTerminalAcknowledgement(liveAck, navigation).matched, true);
  assert.equal(classifyConservativeTerminalAcknowledgement(liveAck, {
    ...navigation,
    conversation_evidence: {
      hint_matched: true,
      visible_static_text_tail: ['FX3 8월 5일 예약', '빌리지님', '네, 확정 해드렸습니다', '정인서', '네 감사합니다 !']
    }
  }).matched, false);
  assert.equal(classifyConservativeTerminalAcknowledgement({
    ...liveAck,
    previewText: '중요 정인서 네 견적서도 부탁드립니다 오후 7:26'
  }, navigation).matched, false);
  assert.equal(classifyConservativeTerminalAcknowledgement(liveAck, {
    ...navigation,
    conversation_evidence: { hint_matched: true, visible_static_text_tail: [] }
  }).matched, false);
  assert.equal(classifyConservativeTerminalAcknowledgement({
    ...liveAck,
    events: [{ reason: 'startup_catchup' }]
  }, navigation).matched, false);
});

test('completed worker does not stay alive for an obsolete DevTools timeout', () => {
  const script = `
    import { timeoutPromise } from './worker.mjs';
    timeoutPromise(5000, 'obsolete timeout').catch(() => {});
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: path.dirname(new URL(import.meta.url).pathname.replace(/^\/(.:)/, '$1')),
    timeout: 1000,
    encoding: 'utf8'
  });

  assert.equal(result.error?.code, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr);
});

test('worker CLI exits explicitly after a successful result despite lingering library handles', async () => {
  let exitCode = null;
  await runCli(async () => {}, {
    exitImpl(code) { exitCode = code; },
    errorWriter() { assert.fail('success path must not write an error'); }
  });
  assert.equal(exitCode, 0);
});

test('createWorkerTimingRecorder records named stages and total elapsed time', () => {
  const ticks = [1000, 1125, 1500, 1800];
  const timings = createWorkerTimingRecorder(() => ticks.shift());

  timings.mark('navigation');
  timings.mark('hermes');

  assert.deepEqual(timings.snapshot(), {
    navigationMs: 125,
    hermesMs: 375,
    totalMs: 800
  });
});

function completeSheetDecision(overrides = {}) {
  const base = {
    should_write_to_sheet: true,
    inquiry_disposition: 'new_inquiry',
    classification: 'reservation',
    confidence: 'high',
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true,
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true
    },
    sheet_row_candidate: {
      plan_complete: true,
      start_date: '2026-07-24',
      pickup_time: '09:00',
      end_date: '2026-07-25',
      return_time: '18:00',
      equipment: [{ item: '소니 FX3 바디세트', quantity: 1 }],
      customer_name: '홍길동',
      phone: '010-1111-2222',
      discount_type: '일반',
      memo: '',
      extra_request: ''
    }
  };
  const sheetRow = { ...base.sheet_row_candidate, ...(overrides.sheet_row_candidate || {}) };
  const generatedEquipmentRequest = sheetRow.equipment.map((item) => ({
    raw_text: item.item,
    normalized_guess: item.item,
    exact_name_from_equipment_catalog: item.item,
    exact_name_from_set_master: null,
    catalog_match_status: 'matched',
    quantity: item.quantity,
    confidence: 'high'
  }));
  return {
    ...base,
    ...overrides,
    safety_checks: { ...base.safety_checks, ...(overrides.safety_checks || {}) },
    reservation_inquiry: {
      is_reservation_inquiry: true,
      already_registered: false,
      equipment_requested: generatedEquipmentRequest,
      ...(overrides.reservation_inquiry || {})
    },
    sheet_row_candidate: sheetRow
  };
}

function confirmationCatalogForDecision(decision) {
  return {
    status: 'ok',
    source_sheets: ['장비마스터', '세트마스터'],
    exact_names: decision.sheet_row_candidate.equipment.map((item) => item.item),
    error: null
  };
}

test('inquiry lifecycle never writes declined, inventory-only, or already-applied conversations', () => {
  for (const inquiry_disposition of ['declined', 'inventory_only', 'already_applied']) {
    const decision = completeSheetDecision({ inquiry_disposition });
    assert.equal(workerModule.validateVillageConfirmationExecutionDecision(decision).valid, false, inquiry_disposition);
    assert.equal(workerModule.buildSheetAppendPayload(decision), null);
  }
});

test('inquiry lifecycle accepts an AI-selected one-session period and rejects a contradictory duration', () => {
  const decision = completeSheetDecision({
    inquiry_disposition: 'new_inquiry',
    sheet_row_candidate: {
      schedule_basis: 'shop_single_session_default',
      start_date: '2026-09-09', pickup_time: '08:00', end_date: '2026-09-10', return_time: '08:00'
    }
  });
  assert.equal(workerModule.validateVillageConfirmationExecutionDecision(decision).valid, true);
  decision.sheet_row_candidate.end_date = '2026-09-11';
  assert.equal(workerModule.validateVillageConfirmationExecutionDecision(decision).valid, false);
});

test('inquiry lifecycle customer pending revision is separate from registration authority', () => {
  const decision = completeSheetDecision({
    inquiry_disposition: 'pending_revision',
    existing_confirm_request_ids: ['RQ-260907-001'],
    customer_requested_pending_revision: {
      target_scope: 'pending_request', request_id: 'RQ-260907-001',
      expected_before: [{ name: '소니 FX3 바디세트', quantity: 3 }],
      expected_set_components: [],
      expected_period: { start_date: '2026-07-24', start_time: '09:00', end_date: '2026-07-25', end_time: '18:00' },
      source_evidence: { customer_request: '1대로 바꿔 주세요', conversation_revision: 7,
        conversation_evidence_hash: 'a'.repeat(64), customer_message_ids: ['customer-7'] }
    },
    sheet_row_candidate: { equipment_write_mode: 'replace_full_plan' }
  });
  assert.equal(workerModule.validateVillageConfirmationExecutionDecision(decision, { roomRevision: 7 }).valid, true);
  const revisionArgs = workerModule.buildSheetAppendPayload(decision).args;
  assert.ok(revisionArgs.customer_requested_pending_revision);
  for (const field of ['할인유형','비고','추가요청']) assert.equal(Object.hasOwn(revisionArgs, field), false, field);
  assert.equal(workerModule.validateVillageConfirmationExecutionDecision(decision, { roomRevision: 8 }).valid, false);
  decision.customer_requested_pending_revision.expected_period.end_date = '';
  decision.customer_requested_pending_revision.expected_period.end_time = '';
  assert.equal(workerModule.validateVillageConfirmationExecutionDecision(decision, {roomRevision:7}).valid,true);
  delete decision.customer_requested_pending_revision.expected_period.end_time;
  assert.equal(workerModule.validateVillageConfirmationExecutionDecision(decision, {roomRevision:7}).valid,false);
  decision.customer_requested_pending_revision.expected_period.end_time = '';
  decision.sheet_row_candidate.end_date = '';
  decision.sheet_row_candidate.return_time = '';
  decision.sheet_row_candidate.plan_complete = false;
  assert.equal(workerModule.validateVillageConfirmationExecutionDecision(decision, {roomRevision:7}).valid,true);
  const incompleteArgs=workerModule.buildSheetAppendPayload(decision).args;
  assert.equal(incompleteArgs.일정미완성,true);
  assert.equal(incompleteArgs.반납일,'');
  assert.equal(incompleteArgs.반납시간,'');
  decision.reservation_inquiry.already_registered = true;
  assert.equal(workerModule.validateVillageConfirmationExecutionDecision(decision, { roomRevision: 7 }).valid, false);
});

test('validateAiDecisionContract accepts every typed registered mutation kind and rejects unsafe registered authority', () => {
  for (const kind of [
    'equipment_add',
    'equipment_remove',
    'equipment_replace',
    'equipment_quantity_change',
    'date_time_change'
  ]) {
    const decision = registeredDecisionFixture({ staff_confirmed_mutation: registeredMutationFixture(kind) });
    assert.deepEqual(validateAiDecisionContract(decision), { valid: true, errors: [] }, kind);
  }

  const unconfirmed = registeredDecisionFixture({
    staff_confirmed_mutation: registeredMutationFixture('equipment_replace', { confirmed: false })
  });
  assert.equal(validateAiDecisionContract(unconfirmed).valid, false);

  const sheetWrite = registeredDecisionFixture({ should_write_to_sheet: true });
  assert.equal(validateAiDecisionContract(sheetWrite).valid, false);

  const notRegistered = registeredDecisionFixture({
    reservation_inquiry: { is_reservation_inquiry: true, confirmed: true, already_registered: false }
  });
  assert.equal(validateAiDecisionContract(notRegistered).valid, false);

  const missingAuthority = registeredDecisionFixture({
    safety_checks: { duplicate_checked_contract_master: false, duplicate_checked_schedule_detail: false }
  });
  assert.equal(validateAiDecisionContract(missingAuthority).valid, false);

  const wrongSourceRq = registeredDecisionFixture({ existing_confirm_request_ids: ['RQ-260827-999'] });
  assert.equal(validateAiDecisionContract(wrongSourceRq).valid, false);
});

test('validateAiDecisionContract requires an exact pending RQ and sheet plan for staff-confirmed pending changes', () => {
  const mutation = {
    confirmed: true,
    kind: 'equipment_replace',
    target_scope: 'pending_request',
    request_id: 'RQ-260824-008',
    source_evidence: {
      customer_request: '28-135 빼고 70-200으로 변경', staff_confirmation: '네', conversation_revision: 7
    },
    expected_before: [{ name: '소니 FE 28-135mm', quantity: 1 }],
    desired_after: [{ name: '소니 GM 70-200mm II', quantity: 1 }],
    date_change: null
  };
  const validDecision = completeSheetDecision({
    existing_confirm_request_ids: ['RQ-260824-008'],
    staff_confirmed_mutation: mutation,
    sheet_row_candidate: {
      equipment_write_mode: 'replace_full_plan',
      equipment: [{ item: '소니 GM 70-200mm II', quantity: 1 }]
    },
    safety_checks: { no_auto_reply_sent: true },
    reservation_inquiry: { confirmed: true, already_registered: false }
  });
  assert.deepEqual(validateAiDecisionContract(validDecision), { valid: true, errors: [] });

  const wrongRequest = structuredClone(validDecision);
  wrongRequest.existing_confirm_request_ids = ['RQ-260824-009'];
  assert.equal(validateAiDecisionContract(wrongRequest).valid, false);

  const extraRequest = structuredClone(validDecision);
  extraRequest.existing_confirm_request_ids.push('RQ-260824-009');
  assert.equal(validateAiDecisionContract(extraRequest).valid, false);

  const wrongPlan = structuredClone(validDecision);
  wrongPlan.sheet_row_candidate.equipment = [{ item: '소니 FE 28-135mm', quantity: 1 }];
  assert.equal(validateAiDecisionContract(wrongPlan).valid, false);

  const pendingRegistered = structuredClone(validDecision);
  pendingRegistered.reservation_inquiry.already_registered = true;
  assert.equal(validateAiDecisionContract(pendingRegistered).valid, false);
});

test('customer-only mutation request stays typed null and ambiguous typed evidence remains one owner-review task', async () => {
  const { job, turn } = gatewayTurnFixture();
  const customerOnly = gatewayDecisionFixture({ staff_confirmed_mutation: null });
  assert.deepEqual(validateAiDecisionContract(customerOnly), { valid: true, errors: [] });

  const ambiguous = registeredDecisionFixture({
    staff_confirmed_mutation: null,
    owner_review_required: true,
    follow_up_items: [{
      type: 'reservation_review', route: 'schedule', taskKey: 'ambiguous-staff-mutation',
      priority: 'urgent', status: 'open', title: '예약 변경 근거 확인', customer_name: '테스트 고객',
      summary: '대상 거래 또는 직원 확정 근거가 모호합니다.', recommended_action: '대화와 원장을 직접 확인하세요.',
      suggested_reply_draft: '', evidence: [], requiresHumanAction: true,
      actionFamily: 'reservation_change', businessKey: 'room:ambiguous', alertLevel: 'p0', alertReason: '변경 대상 불명확'
    }],
    reply_decision: {
      replyMode: 'draft_only', text: '', confidence: 'low', reason: '모호한 근거', shouldCreateTask: true,
      safetyClass: 'no_send', grounding: 'none', requiresRag: false, attachmentKeys: [], alreadyDelivered: false
    }
  });
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    config: {}, job, turn, finalText: `FINAL_JSON\n${JSON.stringify(ambiguous)}`, trustedToolReceipts: []
  });
  assert.equal(prepared.decision.reply_decision.replyMode, 'draft_only');
  assert.equal(prepared.decision.follow_up_items.length, 1);
  assert.equal(prepared.availabilityAwareRows.length, 1);
  assert.equal(prepared.trustedToolReceipt, null);
});

test('sheet time validation preserves AI conversation semantics and validates structured times', () => {
  const wrong = completeSheetDecision({
    latest_customer_message_cluster: '8월 25일 5시~8월 26일 24시',
    sheet_row_candidate: {
      start_date: '2026-08-25',
      pickup_time: '17:00',
      end_date: '2026-08-27',
      return_time: '00:00'
    }
  });
  const rejected = validateAiDecisionContract(wrong);
  // Source interpretation belongs to the AI, including earlier corrections and
  // qualifiers outside the latest message cluster. The executor validates types.
  assert.equal(rejected.valid, true);

  const literal = completeSheetDecision({
    latest_customer_message_cluster: '8월 25일 5시~8월 26일 24시',
    sheet_row_candidate: {
      start_date: '2026-08-25',
      pickup_time: '05:00',
      end_date: '2026-08-27',
      return_time: '00:00'
    }
  });
  assert.equal(validateAiDecisionContract(literal).valid, true);

  const explicitPm = completeSheetDecision({
    latest_customer_message_cluster: '8월 25일 오후 5시~오후 8시',
    sheet_row_candidate: { pickup_time: '17:00', return_time: '20:00' }
  });
  assert.equal(validateAiDecisionContract(explicitPm).valid, true);

  const explicit24Hour = completeSheetDecision({
    latest_customer_message_cluster: '8월 25일 17시~20시',
    sheet_row_candidate: { pickup_time: '17:00', return_time: '20:00' }
  });
  assert.equal(validateAiDecisionContract(explicit24Hour).valid, true);

  const oneClockWrong = completeSheetDecision({
    latest_customer_message_cluster: '반출은 5시로 부탁드려요',
    sheet_row_candidate: { pickup_time: '17:00', return_time: '20:00' }
  });
  assert.equal(validateAiDecisionContract(oneClockWrong).valid, true);

  const oneClockLiteral = completeSheetDecision({
    latest_customer_message_cluster: '반출은 5시로 부탁드려요',
    sheet_row_candidate: { pickup_time: '05:00', return_time: '20:00' }
  });
  assert.equal(validateAiDecisionContract(oneClockLiteral).valid, true);
  const evening = completeSheetDecision({
    latest_customer_message_cluster: '오늘 저녁 10시~24시간 예약 가능할지요!',
    sheet_row_candidate: { start_date: '2026-09-08', pickup_time: '22:00', end_date: '2026-09-09', return_time: '22:00' }
  });
  assert.deepEqual(validateAiDecisionContract(evening), { valid: true, errors: [] });
  evening.sheet_row_candidate.pickup_time = '25:00';
  assert.equal(validateAiDecisionContract(evening).valid, false);
});

function confirmationFreshnessGuard({ stale = false, staleAfterChecks = stale ? 1 : Number.POSITIVE_INFINITY } = {}) {
  let checks = 0;
  return {
    signal: new AbortController().signal,
    async checkNow() { checks += 1; },
    throwIfSuperseded() {
      if (checks >= staleAfterChecks) throw new Error('superseded_by_newer_room_event:8');
    },
    stop() {},
    get checks() { return checks; }
  };
}

for (const conversationDiscount of ['학생', '', null]) {
  test(`native intake preserves resolved discount through validation and executed state: ${conversationDiscount}`, async () => {
    const decision = completeSheetDecision({sheet_row_candidate:{discount_type:conversationDiscount}});
    let state;
    const receipt = await workerModule.executeVillageConfirmationRequest({
      config:{sheetApiKey:'internal-key',fetchImpl:async()=>({ok:true,status:200,text:async()=>JSON.stringify({table:{rows:[{c:[{v:'010-1111-2222'},{v:'홍길동'},{v:conversationDiscount ? '일반' : '학생'}]}]}})})},
      job:{jobId:'discount-intake-test',roomKey:'discount-room',roomRevision:1},roomRevision:1,decision,
      dependencies:{
        freshnessGuard:confirmationFreshnessGuard(),
        fetchEquipmentCatalogSnapshot:async()=>confirmationCatalogForDecision(decision),
        appendToSheet:async(_config,payload)=>{
          assert.equal(payload.args.할인유형,'학생');
          return {success:true,reqID:'RQ-261014-001',results:[]};
        },
        ensureConfirmRequestDiscountApplied:async()=>({updated:false,reason:'already_applied',discountType:'학생'}),
        onExecutionState:value=>{state=value;}
      }
    });
    assert.equal(receipt.status,'ok',JSON.stringify(receipt.error));
    assert.equal(state.decision.sheet_row_candidate.discount_type,'학생');
    assert.equal(state.sheetPayload.args.할인유형,'학생');
  });
}

test('executeVillageConfirmationRequest writes AI-selected live catalog names instead of customer aliases', async () => {
  const decision = completeSheetDecision({
    reservation_inquiry: {
      is_reservation_inquiry: true,
      already_registered: false,
      equipment_requested: [
        {
          raw_text: 'AX700 * 1대',
          normalized_guess: 'AX700',
          exact_name_from_equipment_catalog: '소니 캠 AX-700',
          exact_name_from_set_master: null,
          catalog_match_status: 'matched',
          quantity: 1,
          confidence: 'high'
        },
        {
          raw_text: 'V-Mount 배터리 * 3개',
          normalized_guess: 'V-Mount 배터리',
          exact_name_from_equipment_catalog: 'V마운트 배터리',
          exact_name_from_set_master: null,
          catalog_match_status: 'matched',
          quantity: 3,
          confidence: 'high'
        }
      ]
    },
    sheet_row_candidate: {
      equipment: [
        { item: 'AX700', quantity: 1 },
        { item: 'V-Mount 배터리', quantity: 3 }
      ]
    }
  });
  let appendedPayload = null;

  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-catalog-match', roomKey: 'room-catalog-match', roomRevision: 1 },
    roomRevision: 1,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => ({
        status: 'ok',
        source_sheets: ['장비마스터', '세트마스터'],
        exact_names: ['소니 캠 AX-700', 'V마운트 배터리'],
        error: null
      }),
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({ payload, lookup: {} }),
      ensureConfirmRequestDiscountApplied: async () => ({ updated: false }),
      appendToSheet: async (_config, payload) => {
        appendedPayload = payload;
        return { success: true, reqID: 'RQ-260824-099', results: [] };
      }
    }
  });

  assert.equal(receipt.status, 'ok');
  assert.deepEqual(appendedPayload.args.장비, [
    { 이름: '소니 캠 AX-700', 수량: 1 },
    { 이름: 'V마운트 배터리', 수량: 3 }
  ]);
});

test('confirmation intake keeps inventory-only components as free entry and registers the rest of the request', async () => {
  const matched = (raw, name, priceName = null) => ({
    raw_text: raw,
    normalized_guess: name,
    exact_name_from_equipment_catalog: name,
    exact_name_from_set_master: priceName,
    catalog_match_status: 'matched',
    quantity: 1,
    confidence: 'high'
  });
  const decision = completeSheetDecision({
    reservation_inquiry: {
      is_reservation_inquiry: true,
      already_registered: false,
      equipment_requested: [
        matched('FX6', '소니 FX6 바디세트', '소니 FX6 바디세트'),
        matched('스탠드 암헤드만', '그립암'),
        matched('스탠드 암헤드만', '그립헤드'),
        matched('현장 입력 액세서리', '다른 세트 구성품')
      ]
    },
    sheet_row_candidate: {
      equipment: ['FX6', '그립암', '그립헤드', '다른 세트 구성품'].map((item) => ({ item, quantity: 1 }))
    }
  });
  const snapshot = { status: 'ok', source_sheets: ['세트마스터'], exact_names: ['소니 FX6 바디세트'], error: null };
  const resolution = workerModule.resolveEquipmentCatalogDecision(decision, snapshot);
  assert.equal(resolution.ok, true);
  assert.deepEqual(resolution.decision.reservation_inquiry.equipment_requested.map((item) => item.catalog_match_status),
    ['matched', 'unmatched', 'unmatched', 'unmatched']);
  assert.deepEqual(resolution.decision.reservation_inquiry.equipment_requested.slice(1).map((item) => item.exact_name_from_equipment_catalog),
    [null, null, null]);

  let writes = 0;
  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-catalog-fallback', roomKey: 'room-catalog-fallback', roomRevision: 1 },
    roomRevision: 1,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => snapshot,
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({ payload }),
      appendToSheet: async (_config, payload) => {
        writes += 1;
        assert.equal(payload.args.장비명원문보존, true);
        assert.deepEqual(payload.args.장비, [
          { 이름: '소니 FX6 바디세트', 수량: 1 },
          { 이름: '그립암', 수량: 1 },
          { 이름: '그립헤드', 수량: 1 },
          { 이름: '현장 입력 액세서리', 수량: 1 }
        ]);
        return { success: true, reqID: 'RQ-260824-099', results: [] };
      }
    }
  });
  assert.equal(writes, 1);
  assert.equal(receipt.status, 'ok');
});

test('executeVillageConfirmationRequest does not treat a missing catalog decision as an unmatched original', async () => {
  const decision = completeSheetDecision({
    reservation_inquiry: {
      is_reservation_inquiry: true,
      already_registered: false,
      equipment_requested: [{
        raw_text: 'AX700 * 1대',
        normalized_guess: 'AX700',
        exact_name_from_equipment_catalog: null,
        exact_name_from_set_master: null,
        quantity: 1,
        confidence: 'medium'
      }]
    },
    sheet_row_candidate: { equipment: [{ item: 'AX700', quantity: 1 }] }
  });
  let writes = 0;

  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-catalog-missing', roomKey: 'room-catalog-missing', roomRevision: 1 },
    roomRevision: 1,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => ({
        status: 'ok',
        source_sheets: ['장비마스터', '세트마스터'],
        exact_names: ['소니 캠 AX-700'],
        error: null
      }),
      appendToSheet: async () => { writes += 1; return { success: true }; }
    }
  });

  assert.equal(writes, 0);
  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.error.type, 'invalid_decision');
});

test('AI catalog families preserve exact choices without inventing ownership or selecting a model', () => {
  const candidates=['소니 GM 70-200mm','소니 GM 70-200mm II'];
  const decision=completeSheetDecision({
    reservation_inquiry:{is_reservation_inquiry:true,already_registered:false,equipment_requested:[{
      raw_text:'70-200',normalized_guess:'70-200',catalog_match_status:'ambiguous',
      exact_name_from_equipment_catalog:null,exact_name_from_set_master:null,catalog_candidates:candidates,quantity:2
    }]},sheet_row_candidate:{equipment:[{item:'70-200',quantity:2}]}
  });
  assert.equal(workerModule.validateVillageConfirmationExecutionDecision(decision).valid,true);
  const resolved=workerModule.resolveEquipmentCatalogDecision(decision,{status:'ok',exact_names:candidates});
  assert.equal(resolved.ok,true);
  assert.deepEqual(buildSheetAppendPayload(resolved.decision).args.장비모델후보,[{name:'70-200',candidates}]);
  assert.deepEqual(buildSheetAppendPayload(resolved.decision).args.장비,[{이름:'70-200',수량:2}]);
  const unselected=structuredClone(decision);
  unselected.sheet_row_candidate.plan_complete=false;
  unselected.reservation_inquiry.confirmed=false;
  unselected.safety_checks.latest_customer_message_after_last_staff_reply=false;
  unselected.safety_checks.no_auto_reply_sent=true;
  assert.equal(workerModule.validateVillageConfirmationExecutionDecision(unselected).valid,true);
  assert.equal(buildSheetAppendPayload(unselected).args.일정미완성,undefined);
  for(const bad of [[candidates[0]], [candidates[0],candidates[0]], [candidates[0],'미보유 렌즈']]) {
    const invalid=structuredClone(decision);invalid.reservation_inquiry.equipment_requested[0].catalog_candidates=bad;
    assert.equal(workerModule.resolveEquipmentCatalogDecision(invalid,{status:'ok',exact_names:candidates}).ok,false);
  }
});

test('executeVillageConfirmationRequest preserves customer wording only after an explicit AI unmatched decision', async () => {
  const decision = completeSheetDecision({
    reservation_inquiry: {
      is_reservation_inquiry: true,
      already_registered: false,
      equipment_requested: [{
        raw_text: '직접 제작한 몽키리그 * 1개',
        normalized_guess: '직접 제작한 몽키리그',
        exact_name_from_equipment_catalog: null,
        exact_name_from_set_master: null,
        catalog_match_status: 'unmatched',
        quantity: 1,
        confidence: 'low'
      }]
    },
    sheet_row_candidate: { equipment: [{ item: '직접 제작한 몽키리그', quantity: 1 }] }
  });
  let appendedPayload = null;

  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-catalog-unmatched', roomKey: 'room-catalog-unmatched', roomRevision: 1 },
    roomRevision: 1,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => ({
        status: 'ok',
        source_sheets: ['장비마스터', '세트마스터'],
        exact_names: ['소니 캠 AX-700'],
        error: null
      }),
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({ payload, lookup: {} }),
      ensureConfirmRequestDiscountApplied: async () => ({ updated: false }),
      appendToSheet: async (_config, payload) => {
        appendedPayload = payload;
        return { success: true, reqID: 'RQ-260824-100', results: [] };
      }
    }
  });

  assert.equal(receipt.status, 'ok');
  assert.deepEqual(appendedPayload.args.장비, [{ 이름: '직접 제작한 몽키리그', 수량: 1 }]);
});

test('executeVillageConfirmationRequest reuses additions-only merge, customer discount enrichment, and authoritative availability', async () => {
  const decision = completeSheetDecision({
    existing_confirm_request_ids: ['RQ-260820-001'],
    staff_confirmed_mutation: {
      confirmed: true,
      kind: 'equipment_add',
      target_scope: 'pending_request',
      request_id: 'RQ-260820-001',
      source_evidence: {
        customer_request: 'C스탠드 2개 추가해주세요', staff_confirmation: '네', conversation_revision: 7
      },
      expected_before: [{ name: '소니 FX3 바디세트', quantity: 1 }],
      desired_after: [{ name: 'C스탠드', quantity: 2 }],
      date_change: null
    },
    reservation_inquiry: { is_reservation_inquiry: true, already_registered: false },
    safety_checks: { no_auto_reply_sent: true },
    sheet_row_candidate: {
      equipment_write_mode: 'additions_only',
      equipment: [{ item: 'C스탠드', quantity: 2 }]
    }
  });
  const freshnessGuard = confirmationFreshnessGuard();
  const appended = [];
  let leaseChecks = 0;
  let executionState = null;
  const forbidden = { hermes: 0, kakao: 0, followUp: 0, slack: 0, reconciliation: 0 };

  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-confirm-1', roomKey: 'room-confirm-1', roomRevision: 7 },
    roomRevision: 7,
    decision,
    dependencies: {
      freshnessGuard,
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      fetchExistingConfirmRequestResultForDecision: async () => ({
        success: true,
        duplicate: true,
        reqID: 'RQ-260820-001',
        requestPeriod: {
          start_date: '2026-08-21', pickup_time: '10:00', end_date: '2026-08-22', return_time: '18:00'
        },
        topLevelEquipment: [{ 이름: '소니 FX3 바디세트', 수량: 1 }],
        results: []
      }),
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({
        payload: { ...payload, args: { ...payload.args, 할인유형: '학생' } },
        lookup: { matched: true, discountType: '학생' }
      }),
      appendToSheet: async (_config, payload) => {
        assert.ok(freshnessGuard.checks >= 1, 'freshness must be checked immediately before the GAS mutation');
        assert.ok(leaseChecks >= 1, 'the current claim must be fenced immediately before the GAS mutation');
        appended.push(payload);
        return {
          success: true,
          duplicate: false,
          reqID: 'RQ-260821-101',
          results: [{ equipment: '소니 FX3 바디세트', quantity: '1', result: '✅ 가용1', detail: '보유1' }]
        };
      },
      ensureConfirmRequestDiscountApplied: async () => {
        assert.ok(leaseChecks >= 2, 'the current claim must be fenced again before the discount mutation');
        return { updated: true, discountType: '학생' };
      },
      assertCurrentClaim: async () => { leaseChecks += 1; },
      randomUUID: () => 'receipt-confirm-1',
      now: () => new Date('2026-08-21T04:05:06.000Z'),
      onExecutionState: (state) => { executionState = state; },
      runHermesDecision: async () => { forbidden.hermes += 1; },
      sendKakaoMessage: async () => { forbidden.kakao += 1; },
      upsertFollowUpRows: async () => { forbidden.followUp += 1; },
      deliverSlackFollowUpRows: async () => { forbidden.slack += 1; },
      runHermesPostActionDecision: async () => { forbidden.reconciliation += 1; }
    }
  });

  assert.equal(appended.length, 1);
  assert.equal(appended[0].args.입력모드, 'full_plan');
  assert.equal(appended[0].args.할인유형, '학생');
  assert.deepEqual(appended[0].args.장비, [
    { 이름: '소니 FX3 바디세트', 수량: 1 },
    { 이름: 'C스탠드', 수량: 2 }
  ]);
  assert.deepEqual(appended[0].args.staff_confirmed_pending_mutation, {
    target_scope: 'pending_request',
    request_id: 'RQ-260820-001',
    expected_before: [{ name: '소니 FX3 바디세트', quantity: 1 }],
    expected_period: {
      start_date: '2026-08-21', start_time: '10:00', end_date: '2026-08-22', end_time: '18:00'
    }
  });
  assert.deepEqual(receipt, {
    schema: 'village-confirmation-receipt/v1',
    receipt_id: 'receipt-confirm-1',
    job_id: 'job-confirm-1',
    room_key: 'room-confirm-1',
    room_revision: 7,
    status: 'ok',
    availability_report: [{ equipment: '소니 FX3 바디세트', quantity: '1', result: '✅ 가용1', detail: '보유1' }],
    authoritative_sheet_result: {
      success: true,
      duplicate: false,
      reqID: 'RQ-260821-101',
      results: [{ equipment: '소니 FX3 바디세트', quantity: '1', result: '✅ 가용1', detail: '보유1' }]
    },
    created_at: '2026-08-21T04:05:06.000Z',
    error: null
  });
  assert.equal(executionState.sheetPayload.args.할인유형, '학생');
  assert.equal(executionState.customerDbDiscountLookup.discountType, '학생');
  assert.equal(leaseChecks, 2);
  assert.deepEqual(forbidden, { hermes: 0, kakao: 0, followUp: 0, slack: 0, reconciliation: 0 });
});

test('executeVillageConfirmationRequest executes pending RQ replacement only after exact authoritative verification', async () => {
  const mutation = pendingMutationFixture({
    request_id: 'RQ-260823-010',
    source_evidence: {
      customer_request: '캠기어 마크4 2개로 변경', staff_confirmation: '네', conversation_revision: 3
    },
    expected_before: [
      { name: '소니 GM 70-200mm II', quantity: 2 },
      { name: '셔틀러에이스 M (75볼)', quantity: 2 }
    ],
    desired_after: [{ name: '캠기어 마크4 (75볼)', quantity: 2 }]
  });
  const decision = pendingDecisionFixture({
    staff_confirmed_mutation: mutation,
    existing_confirm_request_ids: ['RQ-260823-010'],
    sheet_row_candidate: {
      equipment_write_mode: 'replace_full_plan',
      customer_name: '백남준',
      phone: '010-8739-5793',
      start_date: '2026-08-25',
      pickup_time: '21:00',
      end_date: '2026-08-26',
      return_time: '21:00',
      discount_type: '개인사업자/프리랜서',
      equipment: [{ item: '캠기어 마크4 (75볼)', quantity: 2 }]
    }
  });
  let lookupCalls = 0;
  const appended = [];

  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-replace-1', roomKey: 'room-replace-1', roomRevision: 3 },
    roomRevision: 3,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      fetchExistingConfirmRequestResultForDecision: async () => {
        lookupCalls += 1;
        return {
          success: true,
          duplicate: true,
          reqID: 'RQ-260823-010',
          source: 'existing_confirm_request_lookup',
          requestPeriod: {
            start_date: '2026-08-25', pickup_time: '21:00', end_date: '2026-08-26', return_time: '21:00'
          },
          topLevelEquipment: [
            { 이름: '소니 GM 70-200mm II', 수량: 2 },
            { 이름: '셔틀러에이스 M (75볼)', 수량: 2 }
          ],
          results: []
        };
      },
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({ payload, lookup: { matched: false } }),
      appendToSheet: async (_config, payload) => {
        appended.push(payload);
        return {
          success: true,
          duplicate: false,
          reqID: 'RQ-260823-013',
          replacedReqIDs: ['RQ-260823-010'],
          results: [{ equipment: '캠기어 마크4 (75볼)', quantity: '2', result: '✅ 가용2', detail: '보유3' }]
        };
      },
      assertCurrentClaim: async () => {},
      randomUUID: () => 'receipt-replace-1',
      now: () => new Date('2026-08-23T14:30:00.000Z')
    }
  });

  assert.equal(lookupCalls, 1);
  assert.equal(appended.length, 1);
  assert.equal(appended[0].args.입력모드, 'full_plan');
  assert.deepEqual(appended[0].args.장비, [{ 이름: '캠기어 마크4 (75볼)', 수량: 2 }]);
  assert.equal(receipt.status, 'ok');
  assert.equal(receipt.authoritative_sheet_result.reqID, 'RQ-260823-013');
  assert.deepEqual(receipt.authoritative_sheet_result.replacedReqIDs, ['RQ-260823-010']);
});

test('typed pending execution carries exact request baseline and period through the GAS payload', async () => {
  const decision = pendingDecisionFixture();
  let appendedPayload = null;
  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-pending-fence', roomKey: 'room-pending-fence', roomRevision: 7 },
    roomRevision: 7,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      fetchExistingConfirmRequestResultForDecision: async () => ({
        success: true,
        duplicate: true,
        reqID: 'RQ-260824-008',
        source: 'existing_confirm_request_lookup',
        requestPeriod: {
          start_date: '2026-08-27', pickup_time: '06:00', end_date: '2026-08-27', return_time: '18:00'
        },
        topLevelEquipment: [{ 이름: '소니 FE 28-135mm', 수량: 1 }],
        results: []
      }),
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({ payload, lookup: { matched: false } }),
      appendToSheet: async (_config, payload) => {
        appendedPayload = payload;
        return pendingReceiptFixture({ jobId: 'job-pending-fence', roomKey: 'room-pending-fence', roomRevision: 7 })
          .authoritative_sheet_result;
      },
      assertCurrentClaim: async () => {},
      randomUUID: () => 'receipt-pending-fence',
      now: () => new Date('2026-08-27T01:00:00.000Z')
    }
  });

  assert.equal(receipt.status, 'ok');
  assert.deepEqual(appendedPayload.args.staff_confirmed_pending_mutation, {
    target_scope: 'pending_request',
    request_id: 'RQ-260824-008',
    expected_before: [{ name: '소니 FE 28-135mm', quantity: 1 }],
    expected_period: {
      start_date: '2026-08-27', start_time: '06:00', end_date: '2026-08-27', end_time: '18:00'
    }
  });
});

test('executeVillageConfirmationRequest rejects unverified pending RQ replacement without GAS mutation', async () => {
  const mutation = pendingMutationFixture({
    request_id: 'RQ-260823-010',
    source_evidence: {
      customer_request: '캠기어 마크4 2개로 변경', staff_confirmation: '네', conversation_revision: 3
    },
    expected_before: [{ name: '소니 GM 70-200mm II', quantity: 2 }],
    desired_after: [{ name: '캠기어 마크4 (75볼)', quantity: 2 }]
  });
  const decision = pendingDecisionFixture({
    staff_confirmed_mutation: mutation,
    existing_confirm_request_ids: ['RQ-260823-010'],
    sheet_row_candidate: {
      equipment_write_mode: 'replace_full_plan',
      equipment: [{ item: '캠기어 마크4 (75볼)', quantity: 2 }]
    }
  });
  let appendCalls = 0;

  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-replace-missing', roomKey: 'room-replace-missing', roomRevision: 3 },
    roomRevision: 3,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      fetchExistingConfirmRequestResultForDecision: async () => ({
        success: true,
        duplicate: true,
        reqID: 'RQ-260823-999',
        source: 'existing_confirm_request_lookup',
        topLevelEquipment: [{ 이름: '다른 요청', 수량: 1 }],
        results: []
      }),
      appendToSheet: async () => { appendCalls += 1; },
      randomUUID: () => 'receipt-replace-missing',
      now: () => new Date('2026-08-23T14:30:00.000Z')
    }
  });

  assert.equal(appendCalls, 0);
  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.authoritative_sheet_result, null);
  assert.equal(receipt.error.type, 'existing_confirm_request_replacement_verification_failed');
});

test('executeVillageConfirmationRequest returns a typed validation failure without mutating GAS', async () => {
  let appendCalls = 0;
  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-invalid', roomKey: 'room-invalid', roomRevision: 7 },
    roomRevision: 7,
    decision: { should_write_to_sheet: true, sheet_row_candidate: {} },
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      appendToSheet: async () => { appendCalls += 1; },
      randomUUID: () => 'receipt-invalid',
      now: () => new Date('2026-08-21T04:05:06.000Z')
    }
  });

  assert.equal(appendCalls, 0);
  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.authoritative_sheet_result, null);
  assert.deepEqual(receipt.availability_report, []);
  assert.equal(receipt.error.type, 'invalid_decision');
  assert.ok(receipt.error.validation_errors.length > 0);
});

test('executeVillageConfirmationRequest rejects untyped pending-RQ writes before catalog lookup or append even for legacy validators', async () => {
  const cases = [
    {
      name: 'pending addition',
      decision: completeSheetDecision({
        existing_confirm_request_ids: ['RQ-260823-010'],
        reservation_inquiry: { is_reservation_inquiry: true, already_registered: false },
        sheet_row_candidate: {
          equipment_write_mode: 'additions_only',
          equipment: [{ item: '로닌 링그립', quantity: 1 }]
        }
      })
    },
    {
      name: 'pending replacement',
      decision: completeSheetDecision({
        existing_confirm_request_ids: ['RQ-260823-010'],
        reservation_inquiry: { is_reservation_inquiry: true, already_registered: false },
        sheet_row_candidate: {
          equipment_write_mode: 'replace_full_plan',
          equipment: [{ item: '캠기어 마크4 (75볼)', quantity: 2 }]
        }
      })
    }
  ];

  for (const { name, decision } of cases) {
    const calls = { catalog: 0, existing: 0, discount: 0, append: 0 };
    const receipt = await workerModule.executeVillageConfirmationRequest({
      config: { sheetApiKey: 'internal-key' },
      job: { jobId: `job-${name}`, roomKey: `room-${name}`, roomRevision: 7 },
      roomRevision: 7,
      decision,
      dependencies: {
        validateAiDecisionContract: () => ({ valid: true, errors: [] }),
        freshnessGuard: confirmationFreshnessGuard(),
        fetchEquipmentCatalogSnapshot: async () => {
          calls.catalog += 1;
          return confirmationCatalogForDecision(decision);
        },
        fetchExistingConfirmRequestResultForDecision: async () => {
          calls.existing += 1;
          return null;
        },
        enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => {
          calls.discount += 1;
          return { payload, lookup: { matched: false } };
        },
        appendToSheet: async () => {
          calls.append += 1;
          return { success: true, reqID: 'RQ-260827-999', results: [] };
        },
        randomUUID: () => `receipt-${name}`,
        now: () => new Date('2026-08-27T01:00:00.000Z')
      }
    });

    assert.equal(receipt.status, 'failed', name);
    assert.equal(receipt.error.type, 'invalid_decision', name);
    assert.ok(receipt.error.validation_errors.some((error) => /staff_confirmed_mutation|registered mutation route/i.test(error)), name);
    assert.deepEqual(calls, { catalog: 0, existing: 0, discount: 0, append: 0 }, name);
  }
});

test('executeVillageConfirmationRequest captures an existing-booking customer inquiry once without mutating the registered schedule', async () => {
  const decision = completeSheetDecision({
    reservation_inquiry: { is_reservation_inquiry: true, already_registered: true },
    existing_confirm_request_ids: [],
    staff_confirmed_mutation: null,
    sheet_row_candidate: {
      equipment_write_mode: 'full_plan',
      equipment: [{ item: '강풍기', quantity: 1 }]
    }
  });
  let appendCalls = 0;
  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-registered-inquiry', roomKey: 'room-registered-inquiry', roomRevision: 7 },
    roomRevision: 7,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({ payload, lookup: { matched: false } }),
      appendToSheet: async (_config, payload) => {
        appendCalls += 1;
        assert.deepEqual(payload.args.장비, [{ 이름: '강풍기', 수량: 1 }]);
        return { success: true, reqID: 'RQ-260906-013', matchedRegisteredTradeId: '260902-003', results: [] };
      },
      randomUUID: () => 'receipt-registered-inquiry',
      now: () => new Date('2026-09-06T00:00:00.000Z')
    }
  });
  assert.equal(appendCalls, 1);
  assert.equal(receipt.status, 'ok');
  assert.equal(receipt.authoritative_sheet_result.reqID, 'RQ-260906-013');
});

test('executeVillageConfirmationRequest rejects stale correlation and stale freshness before mutation', async () => {
  const decision = completeSheetDecision();
  let appendCalls = 0;
  const appendToSheet = async () => { appendCalls += 1; };
  const common = {
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-stale', roomKey: 'room-stale', roomRevision: 7 },
    decision,
    dependencies: {
      appendToSheet,
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      randomUUID: () => 'receipt-stale',
      now: () => new Date('2026-08-21T04:05:06.000Z')
    }
  };

  await assert.rejects(
    workerModule.executeVillageConfirmationRequest({ ...common, roomRevision: 6, dependencies: { ...common.dependencies, freshnessGuard: confirmationFreshnessGuard() } }),
    /stale_room_revision/
  );
  await assert.rejects(
    workerModule.executeVillageConfirmationRequest({ ...common, roomRevision: 7, dependencies: { ...common.dependencies, freshnessGuard: confirmationFreshnessGuard({ stale: true }) } }),
    /superseded_by_newer_room_event/
  );
  assert.equal(appendCalls, 0);
});

test('executeVillageConfirmationRequest rejects stale pending staff evidence before appendToSheet', async () => {
  const decision = completeSheetDecision({
    existing_confirm_request_ids: ['RQ-260824-008'],
    staff_confirmed_mutation: {
      confirmed: true,
      kind: 'equipment_replace',
      target_scope: 'pending_request',
      request_id: 'RQ-260824-008',
      source_evidence: {
        customer_request: '28-135 빼고 70-200으로 변경',
        staff_confirmation: '네',
        conversation_revision: 7
      },
      expected_before: [{ name: '소니 FE 28-135mm', quantity: 1 }],
      desired_after: [{ name: '소니 GM 70-200mm II', quantity: 1 }],
      date_change: null
    },
    sheet_row_candidate: {
      equipment_write_mode: 'replace_full_plan',
      equipment: [{ item: '소니 GM 70-200mm II', quantity: 1 }]
    },
    safety_checks: { no_auto_reply_sent: true },
    reservation_inquiry: { confirmed: true, already_registered: false }
  });
  let appendCalls = 0;

  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-stale-staff-evidence', roomKey: 'room-stale-staff-evidence', roomRevision: 8 },
    roomRevision: 8,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      fetchExistingConfirmRequestResultForDecision: async () => ({
        success: true,
        duplicate: true,
        reqID: 'RQ-260824-008',
        source: 'existing_confirm_request_lookup',
        topLevelEquipment: [{ 이름: '소니 FE 28-135mm', 수량: 1 }],
        results: []
      }),
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({ payload, lookup: { matched: false } }),
      appendToSheet: async () => {
        appendCalls += 1;
        return { success: true, reqID: 'RQ-260824-009', results: [] };
      },
      assertCurrentClaim: async () => {},
      randomUUID: () => 'receipt-stale-staff-evidence',
      now: () => new Date('2026-08-24T01:00:00.000Z')
    }
  });

  assert.equal(appendCalls, 0);
  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.error.type, 'invalid_decision');
  assert.ok(receipt.error.validation_errors.some((error) => /conversation_revision does not match room revision/.test(error)));
});

test('executeVillageConfirmationRequest preserves missing-contact GAS rejection as a failed authoritative receipt', async () => {
  const decision = completeSheetDecision({ sheet_row_candidate: { phone: '' } });
  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-no-contact', roomKey: 'room-no-contact', roomRevision: 7 },
    roomRevision: 7,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({ payload, lookup: { matched: false } }),
      appendToSheet: async () => ({ success: false, error_type: 'no_contact', error: '연락처 필요' }),
      randomUUID: () => 'receipt-no-contact',
      now: () => new Date('2026-08-21T04:05:06.000Z')
    }
  });

  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.authoritative_sheet_result, null);
  assert.deepEqual(receipt.availability_report, []);
  assert.deepEqual(receipt.error, { type: 'no_contact', message: '연락처 필요' });
});

test('executeVillageConfirmationRequest converts a thrown GAS failure into a typed failed receipt', async () => {
  const decision = completeSheetDecision();
  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-gas-error', roomKey: 'room-gas-error', roomRevision: 7 },
    roomRevision: 7,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({ payload, lookup: { matched: false } }),
      appendToSheet: async () => { throw new Error('GAS offline'); },
      randomUUID: () => 'receipt-gas-error',
      now: () => new Date('2026-08-21T04:05:06.000Z')
    }
  });

  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.authoritative_sheet_result, null);
  assert.deepEqual(receipt.availability_report, []);
  assert.deepEqual(receipt.error, { type: 'gas_request_failed', message: 'GAS offline' });
});

test('executeVillageConfirmationRequest returns a persistable partial receipt when freshness changes after the primary write', async () => {
  const decision = completeSheetDecision();
  const freshnessGuard = confirmationFreshnessGuard({ staleAfterChecks: 2 });
  let appendCalls = 0;
  let discountCalls = 0;
  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-stale-after-write', roomKey: 'room-stale-after-write', roomRevision: 7 },
    roomRevision: 7,
    decision,
    dependencies: {
      freshnessGuard,
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      assertCurrentClaim: async () => {},
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({
        payload: { ...payload, args: { ...payload.args, 할인유형: '학생' } },
        lookup: { matched: true, discountType: '학생' }
      }),
      appendToSheet: async () => {
        appendCalls += 1;
        return {
          success: true,
          reqID: 'RQ-260821-201',
          results: [{ equipment: '소니 FX3 바디세트', quantity: '1', result: '✅ 가용1', detail: '보유1' }]
        };
      },
      ensureConfirmRequestDiscountApplied: async () => { discountCalls += 1; },
      randomUUID: () => 'receipt-stale-after-write',
      now: () => new Date('2026-08-21T05:00:00.000Z')
    }
  });

  assert.equal(appendCalls, 1);
  assert.equal(discountCalls, 0);
  assert.equal(receipt.status, 'partial_success');
  assert.equal(receipt.authoritative_sheet_result.reqID, 'RQ-260821-201');
  assert.equal(receipt.availability_report.length, 1);
  assert.equal(receipt.error.type, 'stale_after_primary_write');
});

test('executeVillageConfirmationRequest preserves GAS partial-success evidence and executed payload', async () => {
  const decision = completeSheetDecision();
  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-partial', roomKey: 'room-partial', roomRevision: 7 },
    roomRevision: 7,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      assertCurrentClaim: async () => {},
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({ payload, lookup: { matched: false } }),
      appendToSheet: async () => ({
        success: false,
        partial_success: true,
        error_type: 'set_component_selection_failed',
        error: '세트 구성 선택 반영 실패',
        reqID: 'RQ-260821-202',
        results: [{ equipment: '소니 FX3 바디세트', quantity: '1', result: '⚠️ 모델 선택 필요', detail: 'F열 확인' }]
      }),
      randomUUID: () => 'receipt-partial',
      now: () => new Date('2026-08-21T05:01:00.000Z')
    }
  });

  assert.equal(receipt.status, 'partial_success');
  assert.equal(receipt.authoritative_sheet_result.reqID, 'RQ-260821-202');
  assert.equal(receipt.authoritative_sheet_result.partial_success, true);
  assert.equal(receipt.authoritative_sheet_result.executed_payload.func, 'insertAndCheckRequest');
  assert.equal(receipt.authoritative_sheet_result.executed_payload.args.예약자명, '홍길동');
  assert.deepEqual(receipt.availability_report, [
    { equipment: '소니 FX3 바디세트', quantity: '1', result: '⚠️ 모델 선택 필요', detail: 'F열 확인' }
  ]);
  assert.deepEqual(receipt.error, { type: 'set_component_selection_failed', message: '세트 구성 선택 반영 실패' });
});

test('executeVillageConfirmationRequest reports discount patch failure without replaying or erasing the primary write', async () => {
  const decision = completeSheetDecision();
  let appendCalls = 0;
  let discountCalls = 0;
  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-discount-failure', roomKey: 'room-discount-failure', roomRevision: 7 },
    roomRevision: 7,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      assertCurrentClaim: async () => {},
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({
        payload: { ...payload, args: { ...payload.args, 할인유형: '학생' } },
        lookup: { matched: true, discountType: '학생' }
      }),
      appendToSheet: async () => {
        appendCalls += 1;
        return {
          success: true,
          reqID: 'RQ-260821-203',
          results: [{ equipment: '소니 FX3 바디세트', quantity: '1', result: '✅ 가용1', detail: '보유1' }]
        };
      },
      ensureConfirmRequestDiscountApplied: async () => {
        discountCalls += 1;
        throw new Error('할인 M열 반영 실패');
      },
      randomUUID: () => 'receipt-discount-failure',
      now: () => new Date('2026-08-21T05:02:00.000Z')
    }
  });

  assert.equal(appendCalls, 1);
  assert.equal(discountCalls, 1);
  assert.equal(receipt.status, 'partial_success');
  assert.equal(receipt.authoritative_sheet_result.reqID, 'RQ-260821-203');
  assert.equal(receipt.error.type, 'discount_patch_failed');
  assert.match(receipt.error.message, /할인 M열 반영 실패/);
});

test('executeVillageConfirmationRequest treats a non-applied required discount patch as partial success', async () => {
  const decision = completeSheetDecision();
  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: { sheetApiKey: 'internal-key' },
    job: { jobId: 'job-discount-not-applied', roomKey: 'room-discount-not-applied', roomRevision: 7 },
    roomRevision: 7,
    decision,
    dependencies: {
      freshnessGuard: confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot: async () => confirmationCatalogForDecision(decision),
      assertCurrentClaim: async () => {},
      enrichSheetPayloadWithCustomerDbDiscount: async (_config, payload) => ({
        payload: { ...payload, args: { ...payload.args, 할인유형: '학생' } },
        lookup: { matched: true, discountType: '학생' }
      }),
      appendToSheet: async () => ({ success: true, reqID: 'RQ-260821-204', results: [] }),
      ensureConfirmRequestDiscountApplied: async () => ({ skipped: true, reason: 'req_row_not_found', reqID: 'RQ-260821-204' }),
      randomUUID: () => 'receipt-discount-not-applied',
      now: () => new Date('2026-08-21T05:03:00.000Z')
    }
  });

  assert.equal(receipt.status, 'partial_success');
  assert.equal(receipt.authoritative_sheet_result.reqID, 'RQ-260821-204');
  assert.deepEqual(receipt.error, {
    type: 'discount_patch_failed',
    message: 'Discount patch was not applied: req_row_not_found'
  });
});

function completePostActionDecision(overrides = {}) {
  const base = {
    should_write_to_sheet: false,
    classification: 'reservation',
    confidence: 'high',
    reason: '확인요청의 실제 가용 결과를 반영함',
    kill_switch_observed: 'active',
    customer: { name: '홍길동', source: 'Kakao Channel Manager', chat_status: 'open' },
    owner_case: {
      caseKey: 'hong:2026-07-24:fx3-reservation',
      title: '홍길동 FX3 예약 확인',
      requestSummary: 'FX3 바디세트 예약 가능 여부 문의입니다.',
      problemSummary: '가용 결과를 고객에게 아직 안내하지 않았습니다.',
      nextActionSummary: '가용 결과를 검토해 고객에게 안내하세요.'
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    },
    visible_messages_used: [{ sender: '홍길동', message: '예약 가능할까요?', time: '오후 1:00' }],
    follow_up_items: [{
      type: 'reservation_review',
      route: 'schedule',
      taskKey: 'rq_260724_001_availability',
      priority: 'high',
      status: 'open',
      title: '홍길동 예약 가용 결과',
      customer_name: '홍길동',
      summary: '확인요청 결과 해당 장비가 가용입니다.',
      recommended_action: '고객 의사를 확인해 예약을 진행합니다.',
      suggested_reply_draft: '확인해보니 요청하신 일정에 장비 대여가 가능합니다. 예약 진행해드릴까요?',
      evidence: ['RQ-260724-001 ✅ 가용1'],
      blocking_reason: null,
      due_hint: 'now'
    }],
    suggested_reply_draft: '확인해보니 요청하신 일정에 장비 대여가 가능합니다. 예약 진행해드릴까요?',
    owner_review_required: true,
    reply_decision: {
      replyMode: 'draft_only',
      text: '확인해보니 요청하신 일정에 장비 대여가 가능합니다. 예약 진행해드릴까요?',
      confidence: 'high',
      reason: '실제 확인요청 결과가 가용임',
      shouldCreateTask: true,
      safetyClass: 'no_send',
      grounding: 'authoritative_sheet',
      requiresRag: false,
      attachmentKeys: [],
      alreadyDelivered: false
    }
  };
  return {
    ...base,
    ...overrides,
    customer: { ...base.customer, ...(overrides.customer || {}) },
    safety_checks: { ...base.safety_checks, ...(overrides.safety_checks || {}) },
    reply_decision: { ...base.reply_decision, ...(overrides.reply_decision || {}) }
  };
}

test('buildHermesPrompt keeps code as plumbing and requires AI-visible Kakao verification', () => {
  const job = {
    id: 'job-1',
    room_key: 'preview:abc',
    preview_text: '중요 최재형 6 Supabase 실전 테스트 예약문의 오전 8:54',
    payload: { instructions: ['카카오 화면을 직접 확인한다.'] }
  };

  const prompt = buildHermesPrompt(job, { gasApiUrl: 'https://example.test/exec' });

  assert.match(prompt, /AI-first/);
  assert.match(prompt, /카카오.*화면.*직접/s);
  assert.match(prompt, /DevTools\/CDP.*bridge API/is);
  assert.doesNotMatch(prompt, /computer_use/i);
  assert.match(prompt, /코드.*판단.*금지/s);
  assert.match(prompt, /GAS.*API/s);
  assert.match(prompt, /FINAL_JSON/);
  assert.match(prompt, /job-1/);
});

test('quote calculation and confirmed-policy prompt use the owner-confirmed 3-hour grace', () => {
  assert.equal(
    calcRentalDaysForQuote('2026-08-18', '09:00', '2026-08-19', '12:00'),
    1
  );
  assert.equal(
    calcRentalDaysForQuote('2026-08-18', '09:00', '2026-08-19', '12:01'),
    2
  );

  const prompt = buildHermesPrompt({ id: 'job-rental-grace', preview_text: '대여 기간 견적' });
  assert.match(prompt, /\+3시간 동일/);
  assert.match(prompt, /3시간 초과 \+1일/);
  assert.doesNotMatch(prompt, /\+6시간|6시간 초과/);
});

test('buildHermesPrompt bounds routine work before the global timeout without sacrificing evidence', () => {
  const prompt = buildHermesPrompt({ id: 'job-tool-budget', preview_text: '예약 문의' });
  assert.doesNotMatch(prompt, /No artificial low tool\/UI cap/i);
  assert.match(prompt, /bounded tool budget/i);
  assert.match(prompt, /finish FINAL_JSON before exhausting/i);
  assert.match(prompt, /Batch read-only lookups only when query breadth\/detail are preserved/is);
});

test('buildHermesPrompt applies the owner-confirmed conservative whole-hour request boundary', () => {
  const prompt = buildHermesPrompt({ id: 'job-minute-time', preview_text: '12시 30분 반출 요청' });
  assert.match(prompt, /반출[^\n]{0,80}내림/);
  assert.match(prompt, /반납[^\n]{0,80}올림/);
  assert.match(prompt, /정시 HH:00/);
  assert.match(prompt, /27일 24:00[^\n]{0,120}28일 00:00/);
  assert.doesNotMatch(prompt, /outer code.*never floor or round/is);
});

test('buildHermesPrompt defines bare Korean hours as literal Village 24-hour time', () => {
  const prompt = buildHermesPrompt({ id: 'job-bare-hour', preview_text: '8월 25일 5시부터 8월 26일 24시까지' });
  assert.match(prompt, /오전.?오후.*없는.*5시.*05:00/is);
  assert.match(prompt, /오후\s*5시.*17:00/is);
  assert.match(prompt, /17시.*17:00/is);
  assert.match(prompt, /추측.*12시간|12시간.*추측/is);
});

test('buildHermesPrompt allows read-only vision when DOM or AX evidence is insufficient', () => {
  const prompt = buildHermesPrompt({ id: 'job-vision-fallback', preview_text: '사진 속 장비 문의' });
  assert.doesNotMatch(prompt, /do not request image\/vision capture/i);
  assert.doesNotMatch(prompt, /forces capture mode="ax".*max_elements=80/i);
  assert.match(prompt, /read-only image\/vision capture/i);
  assert.match(prompt, /already-open automation Kakao target/i);
  assert.match(prompt, /Never type or send as part of evidence capture/i);
});

test('buildHermesPrompt always finalizes structured output after evidence or tool failure', () => {
  const prompt = buildHermesPrompt({ id: 'job-finalize', preview_text: '예약 확인' });
  assert.match(prompt, /Once sufficient, return FINAL_JSON immediately/i);
  assert.match(prompt, /Tool\/API failures are evidence gaps/i);
  assert.match(prompt, /encode uncertainty in confidence\/reason\/follow-up/i);
});

test('buildCompactJobForPrompt strips bulky raw payload while preserving latest evidence', () => {
  const compact = buildCompactJobForPrompt({
    id: 'job-compact',
    status: 'processing_by_ai_worker',
    room_key: 'preview:abc',
    event_hash: 'dom-123',
    preview_text: '최재형 테스트 FX6 오후 2:29',
    unread_count: 1,
    detected_at: '2026-05-25T05:29:52Z',
    payload: {
      events: [{ previewText: '최재형 테스트 FX6 오후 2:29' }],
      huge: 'x'.repeat(20000)
    }
  });

  assert.deepEqual(Object.keys(compact).sort(), [
    'detected_at', 'event_hash', 'id', 'navigation_hints', 'preview_text', 'room_key', 'source', 'status', 'unread_count'
  ].sort());
  assert.equal(compact.id, 'job-compact');
  assert.equal(compact.preview_text, '최재형 테스트 FX6 오후 2:29');
  assert.deepEqual(compact.navigation_hints, ['최재형']);
  assert.equal(JSON.stringify(compact).includes('xxxxx'), false);
});

test('extractNavigationHints derives customer hint only for chat navigation', () => {
  assert.deepEqual(
    extractNavigationHints({ preview_text: '중요 정재하 2 견적서 먼저 주시면 입금드릴게요! 오후 7:16' }),
    ['정재하']
  );
  assert.deepEqual(
    extractNavigationHints({ customer_name: '오예린', preview_text: '중요 오예린 4 반납했습니다 오후 6:36' }),
    ['오예린']
  );
});

test('buildHermesPrompt uses compact job evidence instead of embedding full raw payload', () => {
  const prompt = buildHermesPrompt({
    id: 'job-big',
    room_key: 'preview:big',
    preview_text: 'FX6 문의',
    payload: { huge: 'x'.repeat(20000) }
  });

  assert.match(prompt, /JOB EVIDENCE FROM SUPABASE/);
  assert.doesNotMatch(prompt, /JOB FROM SUPABASE/);
  assert.equal(prompt.includes('x'.repeat(1000)), false);
  // Includes the sourced FAQ answers; raw job payload stays excluded.
  assert.ok(prompt.length < 31800, `prompt too large: ${prompt.length}`);
});

test('buildHermesPrompt uses navigation hints without letting code judge business meaning', () => {
  const prompt = buildHermesPrompt({ id: 'job-nav', preview_text: '중요 정재하 2 견적서 먼저 주시면 입금드릴게요! 오후 7:16' });

  assert.match(prompt, /navigation_hints/);
  assert.match(prompt, /정재하/);
  assert.match(prompt, /navigation evidence, not business classification evidence/);
  assert.match(prompt, /채팅 목록|chat list/);
  assert.match(prompt, /never type into the message compose box/);
});

test('native booking prompt carries the approved replacement model into a later configuration and preserves unpriced demand', () => {
  const prompt = buildHermesPrompt({ id: 'model-confirmation', preview_text: '클라이언트용 5구 준비' },
    { gasApiUrl: 'https://example.test/exec', gatewayConfirmationToolAvailable: true });
  assert.match(prompt, /대체 모델을 명시하고 고객이 이어 구수·수량만 정하면 승인 모델을 유지/);
  assert.match(prompt, /다른 모델을 명시해 충돌하면 확인/);
  assert.match(prompt, /정식 단가가 없으면 승인된 전체 품명을 desired_after에 그대로/);
});

test('buildHermesPrompt exposes village-ai RAG only as optional read-only reference memory', () => {
  const ragContext = buildReadOnlyRagContext({ villageAiUrl: 'https://village-ai.example', askApiSecret: 'secret-value' });
  assert.equal(ragContext.enabled, true);
  assert.equal(ragContext.provider, 'village-ai');
  assert.equal(ragContext.tool.command, 'node tools/ai-browser-worker/worker.mjs --rag-lookup');
  assert.equal(ragContext.tool.env.village_ai_url, 'VILLAGE_AI_URL');
  assert.equal(ragContext.tool.env.secret_env, 'ASK_API_SECRET');
  assert.equal(JSON.stringify(ragContext).includes('secret-value'), false);
  assert.match(ragContext.query_policy.use_cases.join(' '), /equipment aliases and established default models/);
  assert.doesNotMatch(ragContext.query_policy.forbidden_uses.join(' '), /equipment-name normalization/);
  const prompt = buildHermesPrompt({ id: 'job-rag', preview_text: '중요 홍길동 FX3 가격 문의' }, { ragContext });
  assert.match(prompt, /READ-ONLY VILLAGE-AI RAG TOOL/);
  assert.match(prompt, /long-term reference memory/);
  assert.match(prompt, /must not replace current Kakao screen evidence/);
  assert.match(prompt, /question string itself/);
  assert.match(prompt, /RAG 답변을 그대로 복붙하지 말고/);
  assert.match(prompt, /auto_send.*call RAG/s);
  assert.match(prompt, /CURRENT_CONFIRMED_POLICY/);
  assert.match(prompt, /학생 30%/);
  assert.match(prompt, /current-policy match or high-confidence retrieved support/);
  assert.match(prompt, /"rag_usage"/);
  assert.doesNotMatch(prompt, /secret-value/);
});

test('buildReadOnlyRagContext disables gracefully when VILLAGE_AI_URL is absent', () => {
  const ragContext = buildReadOnlyRagContext({});
  assert.equal(ragContext.enabled, false);
  assert.equal(ragContext.tool, null);
  assert.match(ragContext.unavailable_reason, /VILLAGE_AI_URL/);
});

test('native knowledge read reaches the reference service without granting business writes', async () => {
  const {executeVillageReadOnlyLookup} = await import('./worker.mjs');
  const calls = [];
  const result = await executeVillageReadOnlyLookup({villageAiUrl:'https://knowledge.example',askApiSecret:'internal-secret',
    fetchImpl: async (url, options) => { calls.push({url, options}); return {ok:true,text:async()=>
      'data: {"type":"text","text":"기본 모델 참고"}\n\ndata: {"type":"meta","confidence":"high","knowledgeSource":"retrieved","usedSources":["운영지식"]}\n\ndata: {"type":"done"}\n\n'}; }
  }, {kind:'knowledge',question:'고객이 100볼 트라이를 문의했습니다.\n매장 기본 품목은 무엇인가요?'});
  assert.equal(result.mode, 'reference_only');
  assert.equal(result.text, '기본 모델 참고');
  assert.equal(result.knowledgeSource, 'retrieved');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://knowledge.example/api/ask');
  assert.equal(JSON.parse(calls[0].options.body).userRole, 'customer');
  assert.doesNotMatch(JSON.stringify(result), /internal-secret/);
  await assert.rejects(executeVillageReadOnlyLookup({}, {kind:'knowledge',question:'질문',url:'https://other.example'}), /invalid_read_request/);
});

test('buildReadOnlyRagContext reports the Kakao fallback secret contract without exposing it', () => {
  const ragContext = buildReadOnlyRagContext({
    villageAiUrl: 'https://village-ai.example',
    villageAiKakaoSkillSecret: 'kakao-secret-value'
  });
  assert.equal(ragContext.tool.env.secret_env, 'VILLAGE_AI_KAKAO_SKILL_SECRET');
  assert.equal(JSON.stringify(ragContext).includes('kakao-secret-value'), false);
});

test('parseVillageAiSse accumulates text and meta events from village-ai ask stream', () => {
  const parsed = parseVillageAiSse([
    'data: {"type":"text","text":"안녕하세요"}',
    '',
    'data: {"type":"text","text":". 가능 여부 확인해드릴게요"}',
    '',
    'data: {"type":"meta","confidence":"high","ownerReview":true,"knowledgeSource":"retrieved","usedSources":["faq"],"topSimilarity":0.82,"logId":"log-1"}',
    '',
    'data: {"type":"done"}',
    ''
  ].join('\n'));
  assert.equal(parsed.text, '안녕하세요. 가능 여부 확인해드릴게요');
  assert.equal(parsed.confidence, 'high');
  assert.equal(parsed.ownerReview, true);
  assert.equal(parsed.knowledgeSource, 'retrieved');
  assert.deepEqual(parsed.usedSources, ['faq']);
  assert.equal(parsed.topSimilarity, 0.82);
  assert.equal(parsed.logId, 'log-1');
  assert.equal(parsed.done, true);
});

test('askVillageAi uses the /api/ask x-ask-api-secret contract without exposing secret', async () => {
  let captured;
  const responseBody = 'data: {"type":"text","text":"참고 답변"}\n\ndata: {"type":"meta","confidence":"low","knowledgeSource":"general","logId":"log-2"}\n\ndata: {"type":"done"}\n\n';
  const result = await askVillageAi({ question: '카카오 맥락 포함 질문', userRole: 'customer' }, {
    villageAiUrl: 'https://village-ai.example/',
    askApiSecret: 'secret-value'
  }, {
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return { ok: true, status: 200, text: async () => responseBody };
    }
  });
  assert.equal(captured.url, 'https://village-ai.example/api/ask');
  assert.equal(captured.options.method, 'POST');
  assert.equal(captured.options.headers['x-ask-api-secret'], 'secret-value');
  assert.equal(captured.options.headers['x-kakao-skill-secret'], undefined);
  assert.equal(JSON.parse(captured.options.body).question, '카카오 맥락 포함 질문');
  assert.equal(result.text, '참고 답변');
  assert.equal(result.confidence, 'low');
  assert.equal(result.knowledgeSource, 'general');
  assert.equal(JSON.stringify(result).includes('secret-value'), false);
});

test('askVillageAi falls back to the configured Kakao skill secret contract', async () => {
  let captured;
  await askVillageAi({ question: 'historical policy question', userRole: 'customer' }, {
    villageAiUrl: 'https://village-ai.example/',
    villageAiKakaoSkillSecret: 'kakao-secret-value'
  }, {
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return { ok: true, status: 200, text: async () => 'data: {"type":"done"}\n\n' };
    }
  });
  assert.equal(captured.options.headers['x-ask-api-secret'], undefined);
  assert.equal(captured.options.headers['x-kakao-skill-secret'], 'kakao-secret-value');
});

test('processRagLookup loads the ask contract from HERMES_HOME without exposing it', async () => {
  const hermesHome = fs.mkdtempSync(path.join(os.tmpdir(), 'village-hermes-rag-'));
  const previous = {
    hermesHome: process.env.HERMES_HOME,
    villageAiUrl: process.env.VILLAGE_AI_URL,
    askApiSecret: process.env.ASK_API_SECRET
  };
  fs.writeFileSync(path.join(hermesHome, '.env'), [
    'VILLAGE_AI_URL=https://village-ai.example',
    'ASK_API_SECRET=secret-value'
  ].join('\n'));
  process.env.HERMES_HOME = hermesHome;
  delete process.env.VILLAGE_AI_URL;
  delete process.env.ASK_API_SECRET;

  let captured;
  try {
    const result = await processRagLookup({ question: 'historical policy question' }, {
      fetchImpl: async (url, options) => {
        captured = { url, options };
        return { ok: true, status: 200, text: async () => 'data: {"type":"done"}\n\n' };
      }
    });
    assert.equal(captured.url, 'https://village-ai.example/api/ask');
    assert.equal(captured.options.headers['x-ask-api-secret'], 'secret-value');
    assert.equal(JSON.stringify(result).includes('secret-value'), false);
  } finally {
    if (previous.hermesHome === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = previous.hermesHome;
    if (previous.villageAiUrl === undefined) delete process.env.VILLAGE_AI_URL;
    else process.env.VILLAGE_AI_URL = previous.villageAiUrl;
    if (previous.askApiSecret === undefined) delete process.env.ASK_API_SECRET;
    else process.env.ASK_API_SECRET = previous.askApiSecret;
    fs.rmSync(hermesHome, { recursive: true, force: true });
  }
});

test('processRagLookup loads the Kakao fallback contract from HERMES_HOME', async () => {
  const hermesHome = fs.mkdtempSync(path.join(os.tmpdir(), 'village-hermes-rag-kakao-'));
  const previous = {
    hermesHome: process.env.HERMES_HOME,
    villageAiUrl: process.env.VILLAGE_AI_URL,
    askApiSecret: process.env.ASK_API_SECRET,
    kakaoSecret: process.env.VILLAGE_AI_KAKAO_SKILL_SECRET
  };
  fs.writeFileSync(path.join(hermesHome, '.env'), [
    'VILLAGE_AI_URL=https://village-ai.example',
    'VILLAGE_AI_KAKAO_SKILL_SECRET=kakao-secret-value'
  ].join('\n'));
  process.env.HERMES_HOME = hermesHome;
  delete process.env.VILLAGE_AI_URL;
  delete process.env.ASK_API_SECRET;
  delete process.env.VILLAGE_AI_KAKAO_SKILL_SECRET;

  let captured;
  try {
    await processRagLookup({ question: 'historical policy question' }, {
      fetchImpl: async (url, options) => {
        captured = { url, options };
        return { ok: true, status: 200, text: async () => 'data: {"type":"done"}\n\n' };
      }
    });
    assert.equal(captured.options.headers['x-ask-api-secret'], undefined);
    assert.equal(captured.options.headers['x-kakao-skill-secret'], 'kakao-secret-value');
  } finally {
    if (previous.hermesHome === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = previous.hermesHome;
    if (previous.villageAiUrl === undefined) delete process.env.VILLAGE_AI_URL;
    else process.env.VILLAGE_AI_URL = previous.villageAiUrl;
    if (previous.askApiSecret === undefined) delete process.env.ASK_API_SECRET;
    else process.env.ASK_API_SECRET = previous.askApiSecret;
    if (previous.kakaoSecret === undefined) delete process.env.VILLAGE_AI_KAKAO_SKILL_SECRET;
    else process.env.VILLAGE_AI_KAKAO_SKILL_SECRET = previous.kakaoSecret;
    fs.rmSync(hermesHome, { recursive: true, force: true });
  }
});

test('normal stdin worker config loads only RAG settings from HERMES_HOME', () => {
  const hermesHome = fs.mkdtempSync(path.join(os.tmpdir(), 'village-hermes-worker-rag-'));
  const keys = [
    'HERMES_HOME',
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'VILLAGE_AI_URL',
    'ASK_API_SECRET',
    'VILLAGE_AI_KAKAO_SKILL_SECRET',
    'VILLAGE_AI_RAG_TIMEOUT_MS',
    'UNRELATED_HERMES_SECRET'
  ];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  fs.writeFileSync(path.join(hermesHome, '.env'), [
    'VILLAGE_AI_URL=https://village-ai.example',
    'VILLAGE_AI_KAKAO_SKILL_SECRET=kakao-secret-value',
    'VILLAGE_AI_RAG_TIMEOUT_MS=12345',
    'UNRELATED_HERMES_SECRET=must-not-load'
  ].join('\n'));
  process.env.HERMES_HOME = hermesHome;
  process.env.SUPABASE_URL = 'https://supabase.example';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-value';
  delete process.env.VILLAGE_AI_URL;
  delete process.env.ASK_API_SECRET;
  delete process.env.VILLAGE_AI_KAKAO_SKILL_SECRET;
  delete process.env.VILLAGE_AI_RAG_TIMEOUT_MS;
  delete process.env.UNRELATED_HERMES_SECRET;

  try {
    const config = requireConfig();
    assert.equal(config.villageAiUrl, 'https://village-ai.example');
    assert.equal(config.askApiSecret, '');
    assert.equal(config.villageAiKakaoSkillSecret, 'kakao-secret-value');
    assert.equal(config.ragTimeoutMs, 12345);
    assert.equal(process.env.UNRELATED_HERMES_SECRET, undefined);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    fs.rmSync(hermesHome, { recursive: true, force: true });
  }
});

test('buildHermesPrompt imports Claude Coworker policy while allowing aggressive reply drafting', () => {
  const prompt = buildHermesPrompt({ id: 'job-2', preview_text: 'FX3 내일 가능할까요?' });

  assert.match(prompt, /미리보기만 보고 분류하지 마라/);
  assert.match(prompt, /최근 24시간/s);
  assert.match(prompt, /직원.*이미 답변/s);
  assert.match(prompt, /킬 스위치/s);
  assert.match(prompt, /paused.*price_paused.*active/s);
  assert.match(prompt, /reply_decision\.replyMode="auto_send"/);
  assert.match(prompt, /suggested_reply_draft/s);
});

test('buildHermesPrompt prefers sheet writes for reservation-format requests', () => {
  const prompt = buildHermesPrompt({ id: 'job-3', preview_text: 'a7s3 2대 견적' });

  assert.match(prompt, /장비명은 AI가 최대한 추론\/정규화해서.*F열 item/s);
  assert.match(prompt, /자동 제공된.*정확 장비명 카탈로그/s);
  assert.match(prompt, /도저히 매칭할 수 없을 때만.*catalog_match_status="unmatched"/s);
  assert.match(prompt, /Q\/R에는 원문\/추론\/가용확인 후 안내/s);
  assert.match(prompt, /FX3.*A7S3.*FX6/s);
  assert.match(prompt, /할인유형: 현재 고객·직원의 실제 대화/s);
  assert.match(prompt, /학생.*개인사업자\/프리랜서.*단골.*제휴.*일반/s);
  assert.match(prompt, /계약마스터.*스케줄상세.*확인요청/s);
  assert.match(prompt, /new_inquiry.*capture the complete currently requested plan immediately/s);
  assert.match(prompt, /customer_requested_pending_revision.*staff_confirmed_mutation/s);
  assert.doesNotMatch(prompt, /예약형식이 충분하면 should_write_to_sheet=true를 기본값으로 둔다/);
  assert.match(prompt, /불확실한 장비도 전체 카탈로그·세트 구성·대화·매장 기본값을 비교해 AI가 판단/s);
  assert.match(prompt, /연락처.*고객DB.*확인요청 생성은 막지 말고/s);
  assert.match(prompt, /일정 일부\/연락처\/모델 세부가 부족해도.*누락하지 않는다/s);
});

test('buildHermesPrompt reconciles existing RQs read-only and reserves one lease for all intended writes', () => {
  const prompt=buildHermesPrompt({id:'gateway',preview_text:'예약 문의'},{gatewayConfirmationToolAvailable:true});
  assert.match(prompt,/FINAL_JSON alone does not write anything/);
  assert.match(prompt,/Verify unchanged existing RQs with read-only lookup/);
  assert.match(prompt,/plan them ALL before the first tool call/);
  assert.match(prompt,/no_action receipt.*grants no retry authority/);
  assert.doesNotMatch(prompt,/call village_confirmation_request once with should_write_to_sheet=false/);
  assert.doesNotMatch(prompt,/existing_confirm_request_ids=\[\].*only then.*should_write_to_sheet=true/is);
});

test('buildHermesPrompt requires one native confirmation call for pending RQ replacement', () => {
  const prompt = buildHermesPrompt(
    { id: 'job-rq-replacement', preview_text: '렌즈는 빼고 캠기어 마크4 2개로 바꿔주세요' },
    { gatewayConfirmationToolAvailable: true }
  );

  assert.match(prompt, /replace_full_plan/);
  assert.match(prompt, /삭제.*교체.*complete final plan/s);
  assert.match(prompt, /replacement.*one.*village_confirmation_request.*call/is);
  assert.match(prompt, /unchanged.*existing RQ.*should_write_to_sheet=false/is);
  assert.doesNotMatch(
    prompt,
    /If existing_confirm_request_ids is non-empty, call village_confirmation_request before FINAL_JSON with should_write_to_sheet=false/
  );
});

test('buildHermesPrompt requires one write call for pending RQ additions instead of consuming the fence on a pre-read', () => {
  const prompt = buildHermesPrompt(
    { id: 'job-rq-additions', preview_text: '기존 예약에 V마운트 배터리 3개랑 서튼 100볼 하나 추가해 주세요' },
    { gatewayConfirmationToolAvailable: true }
  );

  assert.match(prompt, /pending-RQ addition.*one.*village_confirmation_request.*call/is);
  assert.match(prompt, /should_write_to_sheet=true.*additions_only/is);
  assert.match(prompt, /executor.*verif.*exact RQ.*merge/is);
  assert.match(prompt, /unchanged.*existing RQ.*should_write_to_sheet=false/is);
});

test('buildHermesPrompt requests verified host delivery without a pre-existing receipt', () => {
  const prompt = buildHermesPrompt(
    { id: 'job-native-quote', preview_text: '260822-001 공급가 기준 견적서 보내주세요' },
    { gatewayConfirmationToolAvailable: true }
  );

  assert.match(prompt, /village_document_send/);
  assert.match(prompt, /source="trade" or "request" with the exact live ID/);
  assert.match(prompt, /delivery receipt is not required to REQUEST this host execution/);
  assert.match(prompt, /do not downgrade a fully verified pending quote to draft_only/);
  assert.match(prompt, /VAT-exclusive registered-trade document.*exact trade_id.*supply_only/is);
  assert.match(prompt, /Never claim delivery before either the tool or host has confirmed it/);
});

test('buildHermesPrompt treats read catch-up rows as possible missed reservations', () => {
  const prompt = buildHermesPrompt({ id: 'job-read', preview_text: '중요 최민석 감사합니다. 견적서 부탁드리겠습니다 5월 29일' });

  assert.match(prompt, /read-catchup\/backstop/);
  assert.match(prompt, /마지막 버블.*네네\/감사합니다\/견적서 부탁/s);
  assert.match(prompt, /예약형식 메시지가 있으면.*확인요청\/계약\/스케줄 등록 여부를 확인/s);
  assert.match(prompt, /자동화가 만든 것이라고 추정하거나 보고하지 마라/s);
  assert.match(prompt, /기존 RQ 발견으로 중복 입력 방지/s);
  assert.match(prompt, /직원의 예약 답변.*기존 RQ.*증거가 아니다/s);
});

test('buildGasReadUrl creates read-only GAS URLs with encoded parameters', () => {
  const url = buildGasReadUrl('https://script.example/exec', 'secret key', {
    action: 'search',
    sheet: '세트마스터',
    col: 1,
    query: 'FX6 바디세트'
  });

  assert.equal(
    url,
    'https://script.example/exec?key=secret+key&action=search&sheet=%EC%84%B8%ED%8A%B8%EB%A7%88%EC%8A%A4%ED%84%B0&col=1&query=FX6+%EB%B0%94%EB%94%94%EC%84%B8%ED%8A%B8'
  );
});

test('customer DB discount normalization supports Village 2.0 segment values', () => {
  assert.equal(normalizeCustomerDbDiscountType('학생30%'), '학생');
  assert.equal(normalizeCustomerDbDiscountType('개인사업자/프리랜서20%'), '개인사업자/프리랜서');
  assert.equal(normalizeCustomerDbDiscountType('단골10%'), '단골');
  assert.equal(normalizeCustomerDbDiscountType('제휴업체20%'), '제휴');
  assert.equal(normalizeCustomerDbDiscountType(''), '');
});

test('enrichSheetPayloadWithCustomerDbDiscount fills absent conversation discount from Village 2.0 DB', async () => {
  const gviz = '/*O_o*/\ngoogle.visualization.Query.setResponse({"table":{"rows":['
    + '{"c":[{"v":"010-1111-2222"},{"v":"김학생"},{"v":"학생30%"}]},'
    + '{"c":[{"v":"010-3333-4444"},{"v":"박단골"},{"v":"단골10%"}]}'
    + ']}});';
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => gviz });
  const payload = {
    action: 'run',
    func: 'insertAndCheckRequest',
    args: {
      예약자명: '박단골',
      연락처: '010-3333-4444',
      할인유형: '',
      장비: [{ 이름: 'FX3', 수량: 1 }]
    }
  };

  const result = await enrichSheetPayloadWithCustomerDbDiscount({ fetchImpl }, payload);

  assert.equal(result.lookup.discountType, '단골');
  assert.equal(result.lookup.matchedBy, 'phone');
  assert.equal(result.payload.args.할인유형, '단골');
});

test('ensureConfirmRequestDiscountApplied patches M column when GAS normalized DB discount away', async () => {
  const requests = [];
  const fetchImpl = async (url) => {
    requests.push(String(url));
    if (String(url).includes('action=search')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ results: [{ row: 12, data: ['RQ-260710-001', '', '', '', '', 'FX3', '1', '', '', '', '박단골', '010-3333-4444', '일반'] }] }) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, sheet: '확인요청', cell: 'M12', value: '단골' }) };
  };

  const result = await ensureConfirmRequestDiscountApplied(
    { gasApiUrl: 'https://script.example/exec', sheetApiKey: 'secret', fetchImpl },
    { success: true, reqID: 'RQ-260710-001', duplicate: false },
    { args: { 할인유형: '단골' } },
    { discountType: '단골' }
  );

  assert.equal(result.updated, true);
  assert.match(requests[1], /action=update/);
  assert.match(requests[1], /cell=M12/);
  assert.match(requests[1], /value=%EB%8B%A8%EA%B3%A8/);
});

test('buildReadOnlyLookupContext fetches kill switch and exposes read-only lookup templates', async () => {
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(url);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data: [['price_paused']] })
    };
  };

  const context = await buildReadOnlyLookupContext(
    { gasApiUrl: 'https://script.example/exec', sheetApiKey: 'secret' },
    { preview_text: 'FX6 내일 가능할까요?' },
    { fetchImpl }
  );

  assert.equal(context.kill_switch.status, 'price_paused');
  assert.match(requested[0], /action=read/);
  assert.match(requested[0], /sheet=%EC%84%A4%EC%A0%95/);
  assert.equal(context.lookup_policy.mode, 'read_only');
  assert.match(context.lookup_urls.set_master_search_template, /action=search/);
  assert.match(context.lookup_urls.customer_db_by_name_search_template, /sheet=%EA%B3%A0%EA%B0%9DDB/);
  assert.match(context.lookup_urls.customer_db_by_name_search_template, /col=2/);
  assert.match(context.lookup_urls.village2_customer_db_discount_gviz, /SELECT\+A%2CB%2CI/);
  assert.match(context.lookup_urls.request_recent_with_results_gviz, /SELECT\+A%2CB%2CC%2CD%2CE%2CF%2CG%2CI%2CJ%2CK%2CL%2CM%2CN%2CO%2CP%2CQ%2CR/);
  assert.match(context.lookup_urls.request_by_req_id_gviz_template, /AI_REQ_ID/);
  assert.match(context.lookup_urls.request_by_req_id_gviz_template, /N%2CO%2CP/);
  assert.match(context.lookup_urls.contract_master_recent_gviz, /%EA%B3%84%EC%95%BD%EB%A7%88%EC%8A%A4%ED%84%B0/);
});

test('buildReadOnlyLookupContext gives Hermes only set-master rental products as the exact catalog', async () => {
  const fetchImpl = async (url) => {
    const parsed = new URL(url);
    const sheet = parsed.searchParams.get('sheet');
    const payload = sheet === '설정'
      ? { sheet, rowCount: 0, headers: ['active'], data: [] }
      : sheet === '장비마스터'
        ? {
            sheet,
            rowCount: 2,
            headers: ['지금 자', '장비ID', '카테고리', '장비명'],
            data: [
              ['카메라/렌즈', 'CAM-006', '카메라', '소니 캠 AX-700'],
              ['기타', 'BAT-001', '배터리', 'V마운트 배터리']
            ]
          }
        : {
            sheet,
            rowCount: 2,
            headers: ['세트명', '구성장비명', '수량'],
            data: [
              ['아마란 300C', 'AC라인', 1],
              ['마스 400S 프로', 'D탭*2 / SDI or HDMI*2 / 숏암*2', 1]
            ]
          };
    return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
  };

  const context = await buildReadOnlyLookupContext(
    { gasApiUrl: 'https://script.example/exec', sheetApiKey: 'secret' },
    { preview_text: 'AX700, V-Mount 배터리, 300C, Mars 400S Pro' },
    { fetchImpl }
  );

  assert.deepEqual(context.equipment_catalog, {
    status: 'ok',
    source_sheets: ['세트마스터'],
    exact_names: ['아마란 300C', '마스 400S 프로'],
    error: null
  });
});

test('native full catalog lookup exposes alternative spelling after a partial query miss',async()=>{
  const calls=[];
  const result=await workerModule.executeVillageReadOnlyLookup({gasApiUrl:'https://script.example/exec',sheetApiKey:'test',
    fetchImpl:async value=>{
      const url=new URL(value);calls.push(url.searchParams.get('action'));
      const equipment=url.searchParams.get('sheet')==='장비마스터';
      return {ok:true,status:200,text:async()=>JSON.stringify({headers:[equipment?'장비명':'세트명'],data:equipment?[['매슬리니'],['그립헤드']]:[['마스 400S']]})};
    }},{kind:'catalog',query:'*'});
  assert.equal(result.status,'ok');
  assert.deepEqual(result.exact_names,['마스 400S']);
  assert.deepEqual(calls,['read','run']);
  assert.equal(result.inventory_context.status,'unavailable');
});

test('native exact RQ read keeps every kit component inline with only booking-specific stock evidence', async () => {
  const rq = 'RQ-261101-001';
  const kit = '시네마 풀세트';
  const components = Array.from({ length: 18 }, (_, i) => `구성품 ${i + 1}`);
  const rows = [kit, '별도 대여 장비', ...components].map((name, i) => {
    const data = Array(18).fill('');
    data[0] = rq;
    data[5] = name;
    data[6] = i === 19 ? 4 : 1;
    if (i >= 2) data[16] = `[세트]${kit}`;
    return { row: i + 2, data };
  });
  const modelChoices = [{ name: components[0], candidates: [{ name: '확인된 후보', shortages: [{
    requested: 2, available: 1, shortage: 1, bookings: [{ customer: '다른 고객' }]
  }] }] }];
  const catalog = Array.from({ length: 1000 }, (_, i) => ({
    name: `다른 장비 ${i}`, aliases: ['해당 예약과 무관한 장비의 긴 설명'.repeat(8)]
  }));
  const fetchImpl = async value => {
    const action = new URL(value).searchParams.get('action');
    const payload = action === 'search'
      ? { headers: [], results: [...rows, { row: 999, data: [rq + '0'] }] }
      : { success: true, result: { mode: 'read_only', equipment: catalog, sets: [],
          request: { rows }, modelChoices, evaluation: { shortages: [], uncertain: [{ kind: 'unknown_equipment', equipment: components[0] }] } } };
    return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
  };
  const result = await workerModule.executeVillageReadOnlyLookup({ fetchImpl }, { kind: 'request', query: rq });
  assert.deepEqual(result.sources[0].rows, rows);
  assert.equal(result.sources[0].truncated, false);
  assert.equal(result.inventory_context.evaluation.uncertain[0].equipment, components[0]);
  assert.equal(result.inventory_context.modelChoices[0].candidates[0].shortages[0].available, 1);
  const serialized = JSON.stringify(result);
  assert.equal(/해당 예약과 무관한|다른 고객/.test(serialized), false);
  assert.ok(serialized.length < 6000, `Exact request lookup used ${serialized.length} characters`);
});

test('buildReadOnlyLookupContext reads kill switch from GAS header-only read responses', async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ sheet: '설정', rowCount: 0, headers: ['active'], data: [] })
  });

  const context = await buildReadOnlyLookupContext(
    { gasApiUrl: 'https://script.example/exec', sheetApiKey: 'secret' },
    {},
    { fetchImpl }
  );

  assert.equal(context.kill_switch.status, 'active');
});

test('buildHermesPrompt gives AI one bounded batch read tool without exposing raw GAS URLs', () => {
  const prompt = buildHermesPrompt(
    { id: 'job-4', preview_text: 'FX6' },
    {
      lookupContext: {
        kill_switch: { status: 'active' },
        lookup_policy: { mode: 'read_only' },
        lookup_tool: {
          command: 'node.exe scripts/windows/village-live-query.js batch',
          domains: ['schedule', 'inventory', 'customer']
        },
        lookup_urls: { unsafe_prompt_leak: 'https://script.google.com/macros/s/example/exec?key=secret' }
      }
    }
  );

  assert.match(prompt, /READ-ONLY VILLAGE LIVE LOOKUP/);
  assert.match(prompt, /village-live-query\.js batch/);
  assert.match(prompt, /AI.*queries.*interpret/s);
  assert.match(prompt, /one batch/i);
  assert.match(prompt, /write\/insert\/register\/send APIs.*금지/s);
  assert.doesNotMatch(prompt, /script\.google\.com\/macros/);
  assert.doesNotMatch(prompt, /unsafe_prompt_leak|key=secret/);
});

test('buildHermesPrompt makes exact catalog selection and explicit unmatched fallback part of the typed decision', () => {
  const prompt = buildHermesPrompt(
    { id: 'job-catalog', preview_text: 'AX700, HDMI 롱라인' },
    {
      lookupContext: {
        kill_switch: { status: 'active' },
        lookup_policy: { mode: 'read_only' },
        equipment_catalog: {
          status: 'ok',
          source_sheets: ['장비마스터', '세트마스터'],
          exact_names: ['소니 캠 AX-700', 'HDMI 대'],
          error: null
        }
      }
    }
  );

  assert.match(prompt, /소니 캠 AX-700/);
  assert.match(prompt, /HDMI 대/);
  assert.match(prompt, /"exact_name_from_equipment_catalog": string \| null/);
  assert.match(prompt, /"catalog_match_status": "matched" \| "unmatched"/);
  assert.match(prompt, /equipment_requested.*sheet_row_candidate\.equipment.*one-to-one.*same order/s);
});

test('buildHermesPrompt keeps customer-requested parenthetical accessories as covered equipment', () => {
  const prompt = buildHermesPrompt(
    { id: 'job-parenthetical-equipment', preview_text: '아마란 300C * 1세트 (라이트돔)' },
    {
      lookupContext: {
        kill_switch: { status: 'active' },
        lookup_policy: { mode: 'read_only' },
        equipment_catalog: {
          status: 'ok',
          source_sheets: ['장비마스터', '세트마스터'],
          exact_names: ['아마란 300C', '어퓨쳐 라이트돔 미니 SE', '어퓨쳐 라이트돔 90'],
          error: null
        }
      }
    }
  );

  assert.match(prompt, /괄호.*장비.*별도 top-level.*equipment_requested.*sheet_row_candidate\.equipment/s);
  assert.match(prompt, /세트마스터.*포함 구성품.*확인.*때만.*set_component_selections/s);
  assert.match(prompt, /실제로 해결되지 않은 모델 선택.*ambiguous.*catalog_candidates.*고객 표현/s);
  assert.match(prompt, /후보가 여러 개라는 이유만으로 ambiguous로 넘기지 않는다/);
  assert.match(prompt, /매장 기본 모델을 문의 정규화에 활용하고 현재 카탈로그 정확명으로 검증/);
  assert.match(prompt, /matched.*문의 품목.*정규화.*고객이 모델을 명시했다거나.*뜻이 아니다/s);
  assert.match(prompt, /명시된 모델·세대\(II\/GM2\).*보존/s);
  assert.doesNotMatch(prompt, /RAG는 장비명 정규화.*금지|정확 모델 후보가 여러 개면 ambiguous/);
});

test('buildHermesPrompt requires existing RQ availability result before follow-up reporting', () => {
  const prompt = buildHermesPrompt({ id: 'job-rq', preview_text: '최재원 AX-700 가능 문의' });

  assert.match(prompt, /확인요청에 이미 RQ.*I열\(결과\).*J열\(상세\)/s);
  assert.match(prompt, /L열 연락처.*O열 등록상태.*연락처 입력 필요/s);
  assert.match(prompt, /최종 예약양식과 고객DB[\s\S]*customer_identity_update[\s\S]*실제로 확인할 수 없을 때만 연락처를 요청/);
  assert.match(prompt, /사람에게 "RQ 결과를 검토하라"고만 떠넘기지 마라/);
  assert.match(prompt, /결과가 ✅ 가용일 때만.*예약 가능/s);
  assert.match(prompt, /follow-up must report the availability result itself/s);
});

test('buildHermesArgs preserves the Mac-parity reasoning budget without exposing computer_use', () => {
  const args = buildHermesArgs('prompt text');
  assert.deepEqual(args.slice(0, 10), [
    'chat',
    '--yolo',
    '--max-turns',
    '90',
    '-Q',
    '-t',
    'terminal,file,web,skills,memory,session_search,vision',
    '-q',
    'prompt text'
  ]);
  assert.ok(args.includes('terminal,file,web,skills,memory,session_search,vision'));
  assert.equal(args.join(' ').includes('computer_use'), false);
  assert.ok(args.includes('--yolo'));
  assert.ok(buildHermesArgs('prompt text', { hermesMaxTurns: 18 }).includes('18'));
  assert.ok(buildHermesArgs('prompt text', { hermesMaxTurns: 90 }).includes('90'));
});

test('buildHermesArgs uses the native Hermes skill preload flag for the Kakao worker', () => {
  const args = buildHermesArgs('prompt text', {
    hermesSkills: 'village-operations,village-confirm-request'
  });
  const skillFlag = args.indexOf('-s');

  assert.ok(skillFlag > 0);
  assert.equal(args[skillFlag + 1], 'village-operations,village-confirm-request');
});

test('resolveHermesCommand finds hermes in launchctl-safe fallback dirs', () => {
  const resolved = resolveHermesCommand('hermes', {
    PATH: '/usr/bin:/bin',
    HOME: '/Users/village6k'
  });
  assert.match(resolved, /(^hermes$|\/hermes$)/);
});

test('resolveCuaDriverCommand finds cua-driver in launchctl-safe fallback dirs or returns empty', () => {
  const resolved = resolveCuaDriverCommand('cua-driver', {
    PATH: '/usr/bin:/bin',
    HOME: '/Users/village6k'
  });
  assert.match(resolved, /(^$|\/cua-driver$)/);
});

test('normalizeKakaoWorkerControlMode supports non-stealing DevTools modes', () => {
  assert.equal(normalizeKakaoWorkerControlMode(''), 'devtools_first');
  assert.equal(normalizeKakaoWorkerControlMode('devtools_only'), 'devtools_only');
  assert.equal(normalizeKakaoWorkerControlMode('no_cua'), 'devtools_only');
  assert.equal(normalizeKakaoWorkerControlMode('cua_first'), 'cua_first');
});

test('parseMacHidIdleSeconds converts macOS idle nanoseconds', () => {
  assert.equal(parseMacHidIdleSeconds('    "HIDIdleTime" = 2500000000'), 2.5);
  assert.equal(parseMacHidIdleSeconds('no idle field'), null);
});

test('checkKakaoCuaFallbackAllowed gates CUA by mode before touching the screen', async () => {
  assert.deepEqual(
    await checkKakaoCuaFallbackAllowed({ mode: 'devtools_only', minIdleSeconds: 120 }),
    { allowed: false, mode: 'devtools_only', reason: 'cua_disabled_by_control_mode' }
  );
  assert.deepEqual(
    await checkKakaoCuaFallbackAllowed({ mode: 'cua_first', minIdleSeconds: 120 }),
    { allowed: true, mode: 'cua_first', reason: 'cua_first_mode' }
  );
  assert.deepEqual(
    await checkKakaoCuaFallbackAllowed({ mode: 'devtools_first', minIdleSeconds: 0 }),
    { allowed: true, mode: 'devtools_first', reason: 'idle_guard_disabled' }
  );
});

test('buildKakaoTabAppleScript focuses existing Kakao Channel Manager tabs or opens one', () => {
  const script = buildKakaoTabAppleScript();
  assert.match(script, /business\.kakao\.com/);
  assert.match(script, /center-pf\.kakao\.com/);
  assert.match(script, /tabUrl contains "\/chats\/"/);
  assert.match(script, / - 빌리지 - 카카오비즈니스/);
  assert.match(script, /set URL of tab t of window w to targetUrl/);
  assert.match(script, /set URL of active tab of newWindow to targetUrl/);
  assert.doesNotMatch(script, /make new window with properties/);
  assert.match(script, /active tab index/);
  assert.match(script, /activate/);
  assert.match(script, /targetUrl/);
});

test('kakaoDevtoolsBaseUrlFromEnv resolves explicit URL and port envs', () => {
  assert.equal(kakaoDevtoolsBaseUrlFromEnv({ KAKAO_DEVTOOLS_URL: 'http://127.0.0.1:9444/' }), 'http://127.0.0.1:9444');
  assert.equal(kakaoDevtoolsBaseUrlFromEnv({ KAKAO_REMOTE_DEBUGGING_PORT: '9223' }), 'http://127.0.0.1:9223');
  assert.equal(kakaoDevtoolsBaseUrlFromEnv({}), '');
});

test('pickKakaoMainListTarget selects list tab and avoids customer popup', () => {
  const target = pickKakaoMainListTarget([
    { id: 'popup', type: 'page', url: 'https://business.kakao.com/_x/chats', title: '최재형 - 빌리지 - 카카오비즈니스 파트너센터' },
    { id: 'conversation-url', type: 'page', url: 'https://business.kakao.com/_x/chats/4925785461840981', title: 'Loading...' },
    { id: 'main', type: 'page', url: 'https://center-pf.kakao.com/_x/chats', title: '카카오비즈니스 파트너센터' }
  ]);
  assert.equal(target.id, 'main');
});

test('Kakao list targeting excludes generic-title conversations on both route formats', () => {
  for (const prefix of ['https://business.kakao.com/_x/chats', 'https://business.kakao.com/space/123/channel/_x/chats']) {
    const popup = { id: 'popup', type: 'page', url: `${prefix}/456`, title: '카카오비즈니스 파트너센터' };
    const main = { id: 'main', type: 'page', url: `${prefix}/?tab=all`, title: 'Kakao channel manager' };
    assert.equal(pickKakaoMainListTarget([popup, main])?.id, 'main');
    assert.equal(pickKakaoMainListTarget([popup]), null);
  }
});

test('Kakao list targeting prefers an exact list URL over the generic-title fallback', () => {
  const fallback = { id: 'fallback', type: 'page', url: 'https://business.kakao.com/', title: '카카오비즈니스 파트너센터' };
  const main = { id: 'main', type: 'page', url: 'https://center-pf.kakao.com/_x/chats', title: 'Loading...' };
  assert.equal(pickKakaoMainListTarget([fallback, main])?.id, 'main');
  assert.equal(pickKakaoMainListTarget([fallback])?.id, 'fallback');
});

// The subprocess has no live browser/network and no keepalive other than the
// worker's own deadline. This catches the observed silent exit after a close.
function createCaptureSocketFixture(mode, eventTarget) {
  return class CaptureSocket extends EventEmitter {
    constructor() {
      super();
      CaptureSocket.instance = this;
      this.requests = [];
      this.closeCalls = 0;
      if (eventTarget) {
        this.addEventListener = (name, listener, options) => options?.once ? this.once(name, listener) : this.on(name, listener);
        this.removeEventListener = (name, listener) => this.off(name, listener);
      }
      queueMicrotask(() => {
        if (mode === 'close-before-open') this.notifyClose();
        else if (mode === 'open-timeout') return;
        else this.emit('open');
      });
    }
    notifyClose() {
      if (eventTarget) this.emit('close', { code: 1000 });
      else this.emit('close', 1000, Buffer.from('fixture close'));
    }
    send(payload) {
      const request = JSON.parse(payload);
      this.requests.push(request.method);
      queueMicrotask(() => {
        if (mode === 'close') return this.notifyClose();
        if (mode === 'error') return this.emit('error', new Error('fixture connection error'));
        if (mode === 'timeout') return;
        let response = { id: request.id, result: { result: { type: 'object', value: { ok: false, status: 'fixture_no_room' } } } };
        if (mode === 'malformed-shape') response = { id: request.id, result: {} };
        if (mode === 'protocol-error') response = { id: request.id, error: { code: -32000, message: 'fixture protocol rejection' } };
        if (mode === 'exception') response = { id: request.id, result: { exceptionDetails: { text: 'fixture script exception' } } };
        const data = mode === 'malformed-json' ? '{invalid' : JSON.stringify(response);
        if (eventTarget) this.emit('message', { data });
        else this.emit('message', Buffer.from(data));
      });
    }
    close() {
      this.closeCalls += 1;
      queueMicrotask(() => {
        // ws-style sockets may report an error while closing a connection that
        // never opened. The worker must still finish without an unhandled error.
        if (mode === 'open-timeout') this.emit('error', new Error('closing unopened fixture'));
        this.notifyClose();
      });
    }
  };
}

function runCaptureSocketFixture(mode, eventTarget = true) {
  const script = `
    import { EventEmitter } from 'node:events';
    import { openKakaoTargetChatViaDevtools } from './worker.mjs';
    const Socket = (${createCaptureSocketFixture.toString()})(${JSON.stringify(mode)}, ${eventTarget});
    globalThis.WebSocket = Socket;
    const targets = [{ id: 'fixture-list', type: 'page', title: 'Kakao',
      url: 'https://business.kakao.com/_fixture/chats', webSocketDebuggerUrl: 'ws://fixture.invalid' }];
    const finish = async (status, value) => {
      await new Promise(setImmediate);
      const socket = Socket.instance;
      console.log(JSON.stringify({ status, value, requests: socket?.requests,
        closeCalls: socket?.closeCalls,
        listeners: socket?.eventNames().reduce((sum, name) => sum + socket.listenerCount(name), 0) }));
      process.exitCode = status === 'rejected' ? 1 : 0;
    };
    openKakaoTargetChatViaDevtools({ customer_name: 'Fixture' }, {
      sharedGatewayIdle: () => true, cdpBaseUrl: 'http://fixture.invalid', timeoutMs: ${mode.includes('timeout') ? 40 : 5000},
      fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify(targets) })
    }).then(result => finish('resolved', result.status), error => finish('rejected', error.message));
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: path.dirname(new URL(import.meta.url).pathname.replace(/^\/(.:)/, '$1')),
    timeout: 2000,
    encoding: 'utf8'
  });
  assert.equal(child.error, undefined, child.error?.message);
  assert.notEqual(child.stdout.trim(), '', `capture must return a result instead of silently exiting: ${child.stderr}`);
  return { child, result: JSON.parse(child.stdout) };
}

for (const eventTarget of [true, false]) {
  const transport = eventTarget ? 'EventTarget' : 'EventEmitter';
  for (const [mode, expectedError] of [
    ['close-before-open', /websocket.*closed/i],
    ['close', /websocket.*closed/i],
    ['error', /fixture connection error/],
    ['malformed-json', /malformed.*response/i],
    ['malformed-shape', /malformed.*response/i],
    ['open-timeout', /websocket open timed out/],
    ['timeout', /Runtime.evaluate timed out/],
    ['protocol-error', /fixture protocol rejection/],
    ['exception', /fixture script exception/]
  ]) {
    test(`DevTools capture ${transport} ${mode} rejects explicitly and cleans up`, () => {
      const { child, result } = runCaptureSocketFixture(mode, eventTarget);
      assert.equal(child.status, 1, child.stderr);
      assert.equal(result.status, 'rejected');
      assert.match(result.value, expectedError);
      assert.equal(result.closeCalls, 1);
      assert.equal(result.listeners, 0);
      assert.deepEqual(result.requests, mode === 'close-before-open' || mode === 'open-timeout' ? [] : ['Runtime.evaluate']);
    });
  }

  test(`DevTools capture ${transport} success clears its active deadline`, () => {
    const { child, result } = runCaptureSocketFixture('success', eventTarget);
    assert.equal(child.status, 0, child.stderr);
    assert.equal(result.status, 'resolved');
    assert.equal(result.value, 'fixture_no_room');
    assert.equal(result.closeCalls, 1);
    assert.equal(result.listeners, 0);
    assert.deepEqual(result.requests, ['Runtime.evaluate']);
  });
}

test('ensureKakaoChannelManagerTabViaDevtools reuses automation profile tab without activating it', async () => {
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    requests.push({ url, method: init.method || 'GET' });
    if (url === 'http://127.0.0.1:9223/json/list') {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify([
          { id: 'main-tab', type: 'page', url: 'https://center-pf.kakao.com/_x/chats', title: '카카오비즈니스 파트너센터' }
        ])
      };
    }
    throw new Error(`unexpected request ${url}`);
  };

  const result = await ensureKakaoChannelManagerTabViaDevtools({
    sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223',
    fetchImpl
  });

  assert.deepEqual(result, {
    status: 'ready_list_via_devtools',
    targetId: 'main-tab',
    url: 'https://center-pf.kakao.com/_x/chats'
  });
  assert.deepEqual(requests.map((request) => request.method), ['GET']);
});

test('ensureKakaoChannelManagerTab invokes osascript with target chat URL when CDP is not configured', { skip: process.platform !== 'darwin' }, async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 222;
  let command;
  let args;
  const spawnImpl = (cmd, argv) => {
    command = cmd;
    args = argv;
    return child;
  };

  const resultPromise = ensureKakaoChannelManagerTab({
    url: 'https://business.kakao.com/test/chats',
    timeoutMs: 1000,
    spawnImpl,
    cdpBaseUrl: ''
  });
  child.stdout.write('focused_list\n');
  child.emit('close', 0);

  assert.deepEqual(await resultPromise, { status: 'focused_list' });
  assert.equal(command, 'osascript');
  assert.equal(args[0], '-e');
  assert.match(args[1], /Google Chrome/);
  assert.equal(args[2], 'https://business.kakao.com/test/chats');
});

test('pickKakaoMainListWindow avoids individual Kakao chat popup windows', () => {
  const win = pickKakaoMainListWindow([
    { app_name: 'Google Chrome', title: '여찬영 - 빌리지 - 카카오비즈니스 파트너센터', is_on_screen: true, bounds: { width: 380, height: 816 } },
    { app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터', is_on_screen: true, bounds: { width: 1280, height: 1050 }, pid: 2, window_id: 20 }
  ]);
  assert.equal(win.pid, 2);
});

test('pickKakaoMainListWindow prefers automation Chrome and excludes staff Chrome', () => {
  const win = pickKakaoMainListWindow([
    { app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터 - Chrome - BILL. (💁🏻 직원용 크롬)', is_on_screen: true, bounds: { width: 1600, height: 1200 }, pid: 1, window_id: 10 },
    { app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터 - Chrome - 수이 (🤖 자동화 크롬)', is_on_screen: false, bounds: { width: 800, height: 600 }, pid: 2, window_id: 20 }
  ]);
  assert.equal(win.pid, 2);
  assert.equal(win.window_id, 20);
});

test('pickKakaoConversationWindow selects individual Kakao popup matching navigation hint', () => {
  const win = pickKakaoConversationWindow([
    { app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터', pid: 1, window_id: 10 },
    { app_name: 'Google Chrome', title: '박재인 - 빌리지 - 카카오비즈니스 파트너센터', is_on_screen: true, pid: 3, window_id: 30 }
  ], ['박재인']);
  assert.equal(win.pid, 3);
  assert.equal(win.window_id, 30);
});

test('pickKakaoConversationWindow excludes staff Chrome popups and prefers automation Chrome', () => {
  const win = pickKakaoConversationWindow([
    { app_name: 'Google Chrome', title: '박재인 - 빌리지 - 카카오비즈니스 파트너센터 - Chrome - BILL. (💁🏻 직원용 크롬)', is_on_screen: true, pid: 1, window_id: 10 },
    { app_name: 'Google Chrome', title: '박재인 - 빌리지 - 카카오비즈니스 파트너센터 - Chrome - 수이 (🤖 자동화 크롬)', is_on_screen: false, pid: 2, window_id: 20 }
  ], ['박재인']);
  assert.equal(win.pid, 2);
  assert.equal(win.window_id, 20);
});

test('pickKakaoConversationTarget selects DevTools customer chat target by hint', () => {
  const target = pickKakaoConversationTarget([
    { type: 'page', title: '카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats', id: 'list' },
    { type: 'page', title: '박재인 - 빌리지 - 카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats/123', id: 'chat' }
  ], ['박재인']);
  assert.equal(target.id, 'chat');
});

test('pickKakaoMainListTarget accepts the Kakao chat-list trailing slash', () => {
  const target = pickKakaoMainListTarget([
    { type: 'page', title: 'Kakao channel manager', url: 'https://business.kakao.com/_xhPMls/chats/', id: 'only-tab' }
  ]);
  assert.equal(target?.id, 'only-tab');
});

test('Kakao DevTools targeting accepts current space channel routes', () => {
  const listUrl = 'https://business.kakao.com/space/353491/channel/_xhPMls/chats';
  const target = pickKakaoMainListTarget([
    { type: 'page', title: 'Kakao channel manager', url: listUrl, id: 'current-list' }
  ]);
  const conversation = pickKakaoConversationTarget([
    { type: 'page', title: '고객 - 빌리지 - 카카오비즈니스 파트너센터', url: `${listUrl}/123`, id: 'current-chat' }
  ], ['고객'], ['123']);

  assert.equal(target?.id, 'current-list');
  assert.equal(conversation?.id, 'current-chat');
});

test('same-target Kakao navigation is marked unsafe to close', async () => {
  let listCalls = 0;
  const fetchImpl = async () => {
    listCalls += 1;
    const targets = listCalls === 1
      ? [{ type: 'page', id: 'only-tab', title: 'Kakao channel manager', url: 'https://business.kakao.com/_xhPMls/chats/', webSocketDebuggerUrl: 'ws://only-tab' }]
      : [{ type: 'page', id: 'only-tab', title: 'Customer - Kakao', url: 'https://business.kakao.com/_xhPMls/chats/123', webSocketDebuggerUrl: 'ws://only-tab' }];
    return { ok: true, status: 200, text: async () => JSON.stringify(targets) };
  };
  const result = await openKakaoTargetChatViaDevtools({
    room_key: 'chat:123', customer_name: 'Customer', preview_text: 'Customer reservation request'
  }, {
    sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223',
    fetchImpl,
    evaluateImpl: async (target) => target.url.endsWith('/chats/')
      ? { ok: true, status: 'clicked_chat_row_via_devtools', searchTerm: 'Customer', tried: ['Customer'] }
      : { title: target.title, href: target.url, text: 'Customer reservation request' }
  });

  assert.equal(result.status, 'opened_target_chat');
  assert.equal(result.conversation_target.id, 'only-tab');
  assert.equal(result.conversation_target.close_safe, false);
});

test('openKakaoTargetChatViaDevtools selects the exact room target when the popup title omits the customer hint', async () => {
  const targets = [
    { type: 'page', id: 'list', title: '카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats', webSocketDebuggerUrl: 'ws://list' },
    { type: 'page', id: 'chat', title: '카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats/4977448429395319', webSocketDebuggerUrl: 'ws://chat' }
  ];
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(targets) });
  const evaluateImpl = async (target) => ({
    title: target.title,
    href: target.url,
    text: '채팅방\n한강희\n죄송합니다 사장님 감사드립니다\n채팅 메시지 입력 폼'
  });

  const result = await openKakaoTargetChatViaDevtools({
    room_key: 'chat:4977448429395319',
    customer_name: '한강희',
    preview_text: '한강희 죄송합니다 사장님 감사드립니다'
  }, { sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223', fetchImpl, evaluateImpl });

  assert.equal(result.status, 'opened_target_chat');
  assert.equal(result.already_open, true);
  assert.equal(result.conversation_target.id, 'chat');
  assert.equal(result.conversation_evidence.hint_matched, true);
});

test('openKakaoTargetChatViaDevtools waits past a header-only Kakao render until real conversation text exists', async () => {
  const targets = [
    { type: 'page', id: 'list', title: '카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats', webSocketDebuggerUrl: 'ws://list' },
    { type: 'page', id: 'chat', title: '이상율 - 빌리지 - 카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats/4981161999642866', webSocketDebuggerUrl: 'ws://chat' }
  ];
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(targets) });
  let evidenceReads = 0;
  const evaluateImpl = async () => {
    evidenceReads += 1;
    return evidenceReads === 1
      ? {
          title: targets[1].title,
          href: targets[1].url,
          text: '이상율\n친구아님\n상담상태\n상담중\n중요 채팅방 활성화\n메모 내용 미리보기\n사이드 메뉴 열기'
        }
      : {
          title: targets[1].title,
          href: targets[1].url,
          text: '이상율\n예약 양식\n소니 ECM-673\n8월 25일 19시 ~ 8월 27일 24시\n오후09:01'
        };
  };

  const result = await openKakaoTargetChatViaDevtools({
    room_key: 'chat:4981161999642866',
    customer_name: '이상율',
    preview_text: '예약 양식'
  }, {
    sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223',
    fetchImpl,
    evaluateImpl,
    evidenceMaxAttempts: 2,
    evidencePollMs: 0,
    sleepImpl: async () => {}
  });

  assert.equal(evidenceReads, 2);
  assert.equal(result.status, 'opened_target_chat');
  assert.match(result.conversation_evidence.visible_static_text_tail.join(' '), /ECM-673/);
});

test('openKakaoTargetChatViaDevtools preserves DOM-side message roles and order as immutable evidence', async () => {
  const targets = [
    { type: 'page', id: 'chat', title: '테스트 고객 - 빌리지 - 카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats/4981161999642866', webSocketDebuggerUrl: 'ws://chat' }
  ];
  const result = await openKakaoTargetChatViaDevtools({
    room_key: 'chat:4981161999642866', customer_name: '테스트 고객'
  }, {
    sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223',
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(targets) }),
    evaluateImpl: async () => ({
      title: targets[0].title,
      href: targets[0].url,
      text: '고객의 정확한 예약 요청\n직원의 무조건적 승인',
      messages: [
        { message_id: 'dom-customer-1', role: 'customer', order: 1, text: '고객의 정확한 예약 요청' },
        { message_id: 'dom-staff-1', role: 'staff', order: 2, text: '직원의 무조건적 승인' }
      ]
    }),
    evidenceMaxAttempts: 1,
    evidencePollMs: 0
  });

  assert.equal(result.status, 'opened_target_chat');
  assert.deepEqual(result.conversation_evidence.messages.map(({ message_id, role, order, text }) => ({ message_id, role, order, text })), [
    { message_id: 'dom-customer-1', role: 'customer', order: 1, text: '고객의 정확한 예약 요청' },
    { message_id: 'dom-staff-1', role: 'staff', order: 2, text: '직원의 무조건적 승인' }
  ]);
});

test('openKakaoTargetChatViaDevtools fails closed when Kakao stays header-only', async () => {
  const targets = [
    { type: 'page', id: 'list', title: '카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats', webSocketDebuggerUrl: 'ws://list' },
    { type: 'page', id: 'chat', title: '이상율 - 빌리지 - 카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats/4981161999642866', webSocketDebuggerUrl: 'ws://chat' }
  ];
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(targets) });
  let evidenceReads = 0;

  const result = await openKakaoTargetChatViaDevtools({
    room_key: 'chat:4981161999642866',
    customer_name: '이상율',
    preview_text: '예약 양식'
  }, {
    sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223',
    fetchImpl,
    evaluateImpl: async () => {
      evidenceReads += 1;
      return {
        title: targets[1].title,
        href: targets[1].url,
        text: '이상율\n친구아님\n상담상태\n상담중\n중요 채팅방 활성화\n메모 내용 미리보기\n사이드 메뉴 열기'
      };
    },
    evidenceMaxAttempts: 2,
    evidencePollMs: 0,
    sleepImpl: async () => {}
  });

  assert.equal(evidenceReads, 2);
  assert.equal(result.status, 'conversation_evidence_unavailable');
  assert.equal(result.conversation_evidence.hint_matched, true);
});

test('findChatRowElementIndex finds AXLink row from navigation hint', () => {
  const tree = `
- [170] AXButton "중요"
- [171] AXLink (정진우 네, 장비 준비돼 있는 거 반출 하시면 됩니다 오후 8:20) actions=[AXShowMenu, AXScrollToVisible]
- [172] AXStaticText = "정진우"
`;
  assert.equal(findChatRowElementIndex(tree, ['정진우']), 171);
});

test('findChatRowElementIndex also matches hints rendered in AXLink child text', () => {
  const tree = `
- [170] AXButton "중요"
- [171] AXLink actions=[AXShowMenu, AXScrollToVisible]
  - [172] AXStaticText = "정진우"
  - [173] AXStaticText = "네, 장비 준비돼 있는 거 반출 하시면 됩니다"
  - [174] AXStaticText = "오후 8:20"
`;
  assert.equal(findChatRowElementIndex(tree, ['정진우']), 171);
});

test('findKakaoChatSearchInputElementIndex finds chat search field and ignores message composer', () => {
  const tree = `
- [11] AXTextField "주소창"
- [100] AXStaticText = "채팅방 검색"
- [101] AXTextField "고객 이름 또는 채팅방 검색"
- [500] AXStaticText = "채팅 메시지 입력 폼"
- [501] AXTextArea "메시지 입력"
`;
  assert.equal(findKakaoChatSearchInputElementIndex(tree), 101);
});

test('extractKakaoConversationEvidence returns compact live AX text tail without classifying', () => {
  const tree = `
- [11] AXStaticText = "박재인"
- [12] AXStaticText = "친구"
- [459] AXStaticText = "80메모리, 배터리 1개 추가 반출"
- [500] AXStaticText = "내일 촬영 종료 후 함께 반납하겠습니다."
- [501] AXStaticText = "감사합니다!"
- [510] AXStaticText = "채팅 메시지 입력 폼"
`;
  const evidence = extractKakaoConversationEvidence(tree, { title: '박재인 - 빌리지 - 카카오비즈니스 파트너센터', hints: ['박재인'], maxItems: 4 });
  assert.equal(evidence.source, 'live_kakao_ax_after_navigation');
  assert.equal(evidence.hint_matched, true);
  assert.deepEqual(evidence.visible_static_text_tail, ['박재인', '80메모리, 배터리 1개 추가 반출', '내일 촬영 종료 후 함께 반납하겠습니다.', '감사합니다!']);
  assert.match(evidence.note, /not a deterministic business classification/);
});

test('openKakaoTargetChatFromList clicks matching AXLink row only for navigation', async () => {
  const calls = [];
  let listCalls = 0;
  const spawnImpl = (cmd, args) => {
    calls.push({ cmd, args });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    process.nextTick(() => {
      if (args.includes('list_windows')) {
        listCalls += 1;
        const windows = listCalls === 1
          ? [{ app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터', is_on_screen: true, bounds: { width: 1280, height: 1050 }, pid: 7, window_id: 70 }]
          : [
              { app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터', is_on_screen: true, bounds: { width: 1280, height: 1050 }, pid: 7, window_id: 70 },
              { app_name: 'Google Chrome', title: '정진우 - 빌리지 - 카카오비즈니스 파트너센터', is_on_screen: true, pid: 8, window_id: 80 }
            ];
        child.stdout.write(JSON.stringify({ windows }));
        child.emit('close', 0);
      } else if (args.includes('get_window_state')) {
        child.stdout.write(JSON.stringify({ tree_markdown: '- [171] AXLink (정진우 네, 장비 준비돼 있는 거 반출 하시면 됩니다 오후 8:20)\n- [22] AXStaticText = "정진우"' }));
        child.emit('close', 0);
      } else if (args.includes('click')) {
        child.stdout.write(JSON.stringify({ ok: true }));
        child.emit('close', 0);
      } else {
        child.stderr.write('unexpected');
        child.emit('close', 1);
      }
    });
    return child;
  };
  const result = await openKakaoTargetChatFromList({ preview_text: '중요 정진우 네, 장비 준비돼 있는 거 반출 하시면 됩니다 오후 8:20' }, { spawnImpl });
  assert.equal(result.status, 'opened_target_chat');
  assert.equal(result.element_index, 171);
  assert.equal(result.conversation_window.window_id, 80);
  assert.ok(calls.some((c) => c.args.includes('click')));
});

test('openKakaoTargetChatFromList rejects staff-profile Kakao windows before clicking/searching', async () => {
  const calls = [];
  let listCalls = 0;
  const spawnImpl = (cmd, args) => {
    calls.push({ cmd, args });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    process.nextTick(() => {
      if (args.includes('list_windows')) {
        listCalls += 1;
        const windows = listCalls === 1
          ? [
              { app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터', is_on_screen: true, bounds: { width: 1280, height: 1050 }, pid: 7, window_id: 70 },
              { app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터', is_on_screen: true, bounds: { width: 1280, height: 1050 }, pid: 7, window_id: 71 }
            ]
          : [
              { app_name: 'Google Chrome', title: '김자동 - 빌리지 - 카카오비즈니스 파트너센터', is_on_screen: true, pid: 7, window_id: 80 },
              { app_name: 'Google Chrome', title: '김자동 - 빌리지 - 카카오비즈니스 파트너센터', is_on_screen: true, pid: 7, window_id: 81 }
            ];
        child.stdout.write(JSON.stringify({ windows }));
        child.emit('close', 0);
      } else if (args.includes('get_window_state')) {
        const payload = JSON.parse(args[args.findIndex((arg) => String(arg).startsWith('{'))]);
        const treeByWindow = {
          70: 'AXWindow "카카오비즈니스 파트너센터 - Chrome - BILL. (💁🏻 직원용 크롬)"\n- [171] AXLink (김자동 문의 오후 8:20)',
          71: 'AXWindow "카카오비즈니스 파트너센터 - Chrome - 수이 (🤖 자동화 크롬)"\n- [171] AXLink (김자동 문의 오후 8:20)',
          80: 'AXWindow "김자동 - 빌리지 - 카카오비즈니스 파트너센터 - Chrome - BILL. (💁🏻 직원용 크롬)"\n- [22] AXStaticText = "김자동"',
          81: 'AXWindow "김자동 - 빌리지 - 카카오비즈니스 파트너센터 - Chrome - 수이 (🤖 자동화 크롬)"\n- [22] AXStaticText = "김자동"\n- [23] AXStaticText = "문의"'
        };
        child.stdout.write(JSON.stringify({ tree_markdown: treeByWindow[payload.window_id] || '' }));
        child.emit('close', 0);
      } else if (args.includes('click')) {
        child.stdout.write(JSON.stringify({ ok: true }));
        child.emit('close', 0);
      } else {
        child.stderr.write('unexpected');
        child.emit('close', 1);
      }
    });
    return child;
  };

  const result = await openKakaoTargetChatFromList({ customer_name: '김자동', preview_text: '김자동 문의 오후 8:20' }, { spawnImpl });
  assert.equal(result.status, 'opened_target_chat');
  assert.equal(result.window_id, 71);
  assert.equal(result.conversation_window.window_id, 81);
  const clickCall = calls.find((c) => c.args.includes('click'));
  assert.ok(clickCall);
  assert.match(clickCall.args.join(' '), /"window_id":71/);
});

test('openKakaoTargetChatFromList uses an already-open matching conversation before searching the list', async () => {
  const calls = [];
  const spawnImpl = (cmd, args) => {
    calls.push({ cmd, args });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    process.nextTick(() => {
      if (args.includes('list_windows')) {
        child.stdout.write(JSON.stringify({
          windows: [
            { app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터', is_on_screen: true, bounds: { width: 1280, height: 1050 }, pid: 7, window_id: 70 },
            { app_name: 'Google Chrome', title: '정진우 - 빌리지 - 카카오비즈니스 파트너센터', is_on_screen: true, pid: 8, window_id: 80 }
          ]
        }));
        child.emit('close', 0);
      } else if (args.includes('get_window_state')) {
        child.stdout.write(JSON.stringify({ tree_markdown: '- [22] AXStaticText = "정진우"\n- [23] AXStaticText = "네, 장비 준비돼 있는 거 반출 하시면 됩니다"' }));
        child.emit('close', 0);
      } else {
        child.stderr.write('unexpected');
        child.emit('close', 1);
      }
    });
    return child;
  };

  const result = await openKakaoTargetChatFromList({ preview_text: '중요 정진우 네, 장비 준비돼 있는 거 반출 하시면 됩니다 오후 8:20' }, { spawnImpl });
  assert.equal(result.status, 'opened_target_chat');
  assert.equal(result.already_open, true);
  assert.equal(result.conversation_window.window_id, 80);
  assert.equal(result.conversation_evidence.hint_matched, true);
  assert.equal(calls.some((c) => c.args.includes('click')), false);
});

test('openKakaoTargetChatFromList uses DevTools when matching conversation is on another macOS Space', async () => {
  const spawnImpl = (_cmd, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    process.nextTick(() => {
      if (args.includes('list_windows')) {
        child.stdout.write(JSON.stringify({
          windows: [
            { app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터', is_on_screen: false, pid: 7, window_id: 70 },
            { app_name: 'Google Chrome', title: '오래된고객 - 빌리지 - 카카오비즈니스 파트너센터', is_on_screen: false, pid: 8, window_id: 80 }
          ]
        }));
        child.emit('close', 0);
      } else {
        child.stderr.write('unexpected');
        child.emit('close', 1);
      }
    });
    return child;
  };
  let listCalls = 0;
  const fetchImpl = async () => {
    listCalls += 1;
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify([
        { type: 'page', id: 'chat', title: '오래된고객 - 빌리지 - 카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats/123', webSocketDebuggerUrl: 'ws://chat' }
      ])
    };
  };
  const result = await openKakaoTargetChatFromList({
    customer_name: '오래된고객',
    preview_text: '오래된고객 문의'
  }, {
    spawnImpl,
    cdpBaseUrl: 'http://fake-devtools',
    fetchImpl,
    evaluateImpl: async () => ({ title: '오래된고객 - 빌리지 - 카카오비즈니스 파트너센터', text: '오래된고객\n문의 내용' })
  });
  assert.equal(result.status, 'opened_target_chat');
  assert.equal(result.via_devtools, true);
  assert.equal(result.conversation_target.id, 'chat');
  assert.equal(listCalls, 1);
});

test('openKakaoTargetChatFromList searches by customer name when target row is not visible', async () => {
  const calls = [];
  let listCalls = 0;
  let stateCalls = 0;
  const spawnImpl = (cmd, args) => {
    calls.push({ cmd, args });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    process.nextTick(() => {
      if (args.includes('list_windows')) {
        listCalls += 1;
        const windows = listCalls === 1
          ? [{ app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터', is_on_screen: true, bounds: { width: 1280, height: 1050 }, pid: 7, window_id: 70 }]
          : [
              { app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터', is_on_screen: true, bounds: { width: 1280, height: 1050 }, pid: 7, window_id: 70 },
              { app_name: 'Google Chrome', title: '오래된고객 - 빌리지 - 카카오비즈니스 파트너센터', is_on_screen: true, pid: 8, window_id: 80 }
            ];
        child.stdout.write(JSON.stringify({ windows }));
        child.emit('close', 0);
      } else if (args.includes('get_window_state')) {
        stateCalls += 1;
        const tree = stateCalls === 1
          ? '- [100] AXStaticText = "채팅방 검색"\n- [101] AXTextField "고객 이름 또는 채팅방 검색"\n- [171] AXLink (최근고객 네 오후 8:20)'
          : '- [101] AXTextField "고객 이름 또는 채팅방 검색"\n- [222] AXLink (오래된고객 지난 문의 이어서 확인 부탁드립니다 오후 1:10)\n- [223] AXStaticText = "오래된고객"';
        child.stdout.write(JSON.stringify({ tree_markdown: tree }));
        child.emit('close', 0);
      } else if (args.includes('press_key') || args.includes('type_text') || args.includes('click')) {
        child.stdout.write(JSON.stringify({ ok: true }));
        child.emit('close', 0);
      } else {
        child.stderr.write('unexpected');
        child.emit('close', 1);
      }
    });
    return child;
  };

  const result = await openKakaoTargetChatFromList({
    customer_name: '오래된고객',
    preview_text: '오래된고객 지난 문의 이어서 확인 부탁드립니다'
  }, { spawnImpl });

  assert.equal(result.status, 'opened_target_chat');
  assert.equal(result.element_index, 222);
  assert.equal(result.search.searched, true);
  assert.equal(result.search.search_term, '오래된고객');
  assert.equal(result.conversation_window.window_id, 80);
  assert.ok(calls.some((c) => c.args.includes('type_text') && c.args.join(' ').includes('오래된고객')));
});

test('openKakaoTargetChatFromList skips Kakao search typing when search fallback is disabled', async () => {
  const calls = [];
  const spawnImpl = (cmd, args) => {
    calls.push({ cmd, args });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    process.nextTick(() => {
      if (args.includes('list_windows')) {
        child.stdout.write(JSON.stringify({
          windows: [{ app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터', is_on_screen: true, bounds: { width: 1280, height: 1050 }, pid: 7, window_id: 70 }]
        }));
        child.emit('close', 0);
      } else if (args.includes('get_window_state')) {
        child.stdout.write(JSON.stringify({
          tree_markdown: '- [100] AXStaticText = "채팅방 검색"\n- [101] AXTextField "고객 이름 또는 채팅방 검색"\n- [171] AXLink (최근고객 네 오후 8:20)'
        }));
        child.emit('close', 0);
      } else {
        child.stderr.write('unexpected');
        child.emit('close', 1);
      }
    });
    return child;
  };

  const result = await openKakaoTargetChatFromList({
    customer_name: '오래된고객',
    preview_text: '오래된고객 지난 문의 이어서 확인 부탁드립니다'
  }, {
    spawnImpl,
    controlMode: 'cua_first',
    cdpBaseUrl: '',
    allowSearch: false
  });

  assert.equal(result.status, 'chat_row_not_found');
  assert.equal(result.search.disabled, true);
  assert.equal(result.search.reason, 'search_disabled');
  assert.ok(!calls.some((c) => c.args.includes('type_text')));
});

async function runKakaoSearchExpressionFixture(options = {}) {
  let value = options.initialQuery || '';
  const events = [], location = { href: 'https://business.kakao.com/space/123/channel/_xhPMls/chats' };
  let timers = 0, clicks = 0, errorThrown = false, expressionResult;
  class Input {
    get value() { return value; }
    set value(next) { value = next; }
    focus() { events.push('focus'); }
    dispatchEvent(event) { events.push('input:' + event.type + ':' + value); }
  }
  class DomEvent { constructor(type) { this.type = type; } }
  const input = new Input();
  const row = { innerText: 'target customer', dispatchEvent() { clicks++; }, click() { clicks++; } };
  const ordinary = { innerText: 'another customer' };
  const button = { dispatchEvent() {
    events.push('search:' + value);
    if (options.throwDuringSearch && value && !errorThrown) { errorThrown = true; throw Error('search dispatch failed'); }
  } };
  const document = { querySelectorAll(selector) {
    if (selector.startsWith('input[')) return [input];
    if (selector.startsWith('button.')) return [button];
    if (selector === 'iframe' || selector === '*') return [];
    if (selector.startsWith('a.link_chat')) {
      if (!value) return options.neverRestoreRows ? [] : [ordinary];
      return options.found && value === 'target customer' ? [row] : [];
    }
    return [];
  } };
  const window = { HTMLInputElement: Input, location };
  if (options.otherOwner) window.__villageKakaoSearchOwner = options.otherOwner;
  const context = { window, document, location, Event: DomEvent, InputEvent: DomEvent, MouseEvent: DomEvent,
    setTimeout(fn) { timers++; options.onTimer?.({ input, window, location, timers }); Promise.resolve().then(fn); } };
  const target = { id: 'list', type: 'page', title: '카카오비즈니스 파트너센터', url: location.href, webSocketDebuggerUrl: 'ws://fixture' };
  await openKakaoTargetChatViaDevtools({ customer_name: 'target customer', preview_text: 'target customer' }, {
    sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223',
    allowSearch: options.allowSearch !== false,
    sharedGatewayIdle: () => options.sharedIdle !== false,
    fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify([target]) }),
    evaluateImpl: async (_target, expression) => {
      expressionResult = await vm.runInNewContext(expression, context);
      return expressionResult;
    }
  });
  return { value, events, clicks, timers, expressionResult, owner: window.__villageKakaoSearchOwner };
}

const KAKAO_NAVIGATION_SAFETY_STOPS = [
  'chat_search_owned_elsewhere', 'chat_search_existing_query_preserved',
  'chat_search_ownership_changed', 'chat_list_restore_failed', 'shared_browser_active_or_unknown'
];

test('Kakao navigation safety stops never fall through to CUA spawning', async () => {
  for (const status of KAKAO_NAVIGATION_SAFETY_STOPS) {
    let spawnCalls = 0;
    const result = await openKakaoTargetChatFromList({ customer_name: 'target customer' }, {
      cdpBaseUrl: 'http://fixture', controlMode: 'devtools_first', sharedGatewayIdle: () => true,
      fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify([
        { id: 'list', type: 'page', title: '카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats', webSocketDebuggerUrl: 'ws://fixture' }
      ]) }),
      evaluateImpl: async () => ({ ok: false, status }),
      spawnImpl() { spawnCalls++; throw new Error('CUA must not bypass a navigation safety stop'); }
    });
    assert.equal(result.status, status);
    assert.equal(spawnCalls, 0);
  }
});

test('manual send returns shared navigation safety stops before CUA or send', async () => {
  for (const status of KAKAO_NAVIGATION_SAFETY_STOPS) {
    const navigation = { status, via_devtools: true };
    const result = await workerModule.processManualSend({ customerName: 'fixture', text: 'fixture message' }, {
      config: { autoSendTimeoutMs: 10, customerDocumentAssetPaths: [] },
      ensureTab: async () => {}, openViaDevtools: async () => navigation
    });
    assert.equal(result.attempted, false);
    assert.equal(result.sent, false);
    assert.equal(result.reason, status);
    assert.equal(result.navigationContext, navigation);
  }
});

test('Kakao search failure restores and verifies the collector list before returning', async () => {
  const result = await runKakaoSearchExpressionFixture();
  assert.equal(result.expressionResult.status, 'chat_row_not_found_after_devtools_search');
  assert.equal(result.value, '');
  assert.equal(result.expressionResult.collectorRestoration.restored, true);
  assert.ok(result.expressionResult.collectorRestoration.listRows > 0);
  assert.equal(result.owner, undefined);
});

test('Kakao search exceptions restore only the query owned by this operation', async () => {
  const result = await runKakaoSearchExpressionFixture({ throwDuringSearch: true });
  assert.equal(result.expressionResult.status, 'chat_search_exception');
  assert.equal(result.value, '');
  assert.equal(result.expressionResult.collectorRestoration.restored, true);
  assert.equal(result.owner, undefined);
});

test('Kakao search preserves pre-existing operator query and refuses another owner', async () => {
  for (const options of [{ initialQuery: 'operator search' }, { otherOwner: { token: 'another operation' } }]) {
    const result = await runKakaoSearchExpressionFixture(options);
    assert.equal(result.clicks, 0);
    assert.equal(result.events.length, 0);
    assert.equal(result.value, options.initialQuery || '');
    assert.equal(result.expressionResult.ok, false);
  }
});

test('Kakao search ownership drift preserves changed query and never clicks a stale row', async () => {
  const result = await runKakaoSearchExpressionFixture({ found: true, onTimer({ input, timers }) {
    if (timers === 1) input.value = 'new operator query';
  } });
  assert.equal(result.value, 'new operator query');
  assert.equal(result.clicks, 0);
  assert.equal(result.expressionResult.collectorRestoration.restored, false);
  assert.equal(result.owner, undefined);
});

test('Kakao search success requires bounded unfiltered-list restoration proof', async () => {
  const found = await runKakaoSearchExpressionFixture({ found: true });
  assert.equal(found.expressionResult.ok, true);
  assert.equal(found.value, '');
  assert.equal(found.expressionResult.collectorRestoration.restored, true);
  const missing = await runKakaoSearchExpressionFixture({ found: true, neverRestoreRows: true });
  assert.equal(missing.expressionResult.ok, false);
  assert.equal(missing.expressionResult.status, 'chat_list_restore_failed');
  assert.equal(missing.expressionResult.collectorRestoration.restored, false);
  assert.ok(missing.timers <= 20);
});

test('Kakao search performs no main-list mutation when another shared browser owner is active', async () => {
  const result = await runKakaoSearchExpressionFixture({ sharedIdle: false });
  assert.equal(result.expressionResult, undefined);
  assert.equal(result.events.length, 0);
  assert.equal(result.clicks, 0);
});

test('openKakaoTargetChatViaDevtools searches list DOM when CUA cannot see off-space Chrome body', async () => {
  const evalCalls = [];
  let listCalls = 0;
  const fetchImpl = async (url) => {
    listCalls += 1;
    const targets = listCalls === 1
      ? [{ type: 'page', id: 'list', title: '카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats', webSocketDebuggerUrl: 'ws://list' }]
      : [
          { type: 'page', id: 'list', title: '카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats', webSocketDebuggerUrl: 'ws://list' },
          { type: 'page', id: 'chat', title: '오래된고객 - 빌리지 - 카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats/123', webSocketDebuggerUrl: 'ws://chat' }
        ];
    return { ok: true, status: 200, text: async () => JSON.stringify(targets) };
  };
  const evaluateImpl = async (target, expression) => {
    evalCalls.push({ target, expression });
    if (target.id === 'list') return { ok: true, status: 'clicked_chat_row_via_devtools', searchTerm: '오래된고객', tried: ['오래된고객'] };
    return { title: target.title, href: target.url, text: '채팅방 레이어\n오래된고객\n지난 문의 이어서 확인 부탁드립니다\n채팅 메시지 입력 폼' };
  };

  const result = await openKakaoTargetChatViaDevtools({
    customer_name: '오래된고객',
    preview_text: '오래된고객 지난 문의 이어서 확인 부탁드립니다'
  }, { sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223', fetchImpl, evaluateImpl });

  assert.equal(result.status, 'opened_target_chat');
  assert.equal(result.via_devtools, true);
  assert.equal(result.opened_by_devtools_search, true);
  assert.equal(result.conversation_target.id, 'chat');
  assert.equal(result.search.search_term, '오래된고객');
  assert.equal(result.conversation_evidence.hint_matched, true);
  assert.ok(evalCalls[0].expression.includes('input[placeholder*="채팅방 이름"]'));
});

test('openKakaoTargetChatViaDevtools can avoid visible Kakao search fallback', async () => {
  let listCalls = 0;
  const fetchImpl = async () => {
    listCalls += 1;
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify([
        { type: 'page', id: 'list', title: '카카오비즈니스 파트너센터', url: 'https://business.kakao.com/_xhPMls/chats', webSocketDebuggerUrl: 'ws://list' }
      ])
    };
  };
  const evaluateImpl = async (target, expression) => {
    assert.equal(target.id, 'list');
    assert.match(expression, /allowSearchArg/);
    assert.match(expression, /false\)$/);
    return { ok: false, status: 'visible_chat_row_not_found_search_disabled', tried: [] };
  };

  const result = await openKakaoTargetChatViaDevtools({
    customer_name: '오래된고객',
    preview_text: '오래된고객 지난 문의 이어서 확인 부탁드립니다'
  }, {
    sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223',
    fetchImpl,
    evaluateImpl,
    allowSearch: false
  });

  assert.equal(result.status, 'visible_chat_row_not_found_search_disabled');
  assert.equal(result.search.searched, false);
  assert.equal(result.search.disabled, true);
  assert.equal(listCalls, 1);
});

test('openKakaoTargetChatFromList does not claim verified chat when popup is missing', async () => {
  const spawnImpl = (cmd, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    process.nextTick(() => {
      if (args.includes('list_windows')) {
        child.stdout.write(JSON.stringify({ windows: [{ app_name: 'Google Chrome', title: '카카오비즈니스 파트너센터', is_on_screen: true, bounds: { width: 1280, height: 1050 }, pid: 7, window_id: 70 }] }));
        child.emit('close', 0);
      } else if (args.includes('get_window_state')) {
        child.stdout.write(JSON.stringify({ tree_markdown: '- [171] AXLink (정진우 네, 장비 준비돼 있는 거 반출 하시면 됩니다 오후 8:20)' }));
        child.emit('close', 0);
      } else if (args.includes('click')) {
        child.stdout.write(JSON.stringify({ ok: true }));
        child.emit('close', 0);
      } else {
        child.stderr.write('unexpected');
        child.emit('close', 1);
      }
    });
    return child;
  };

  const result = await openKakaoTargetChatFromList({ preview_text: '중요 정진우 네, 장비 준비돼 있는 거 반출 하시면 됩니다 오후 8:20' }, { spawnImpl });
  assert.equal(result.status, 'conversation_window_not_found_after_click');
  assert.equal(result.conversation_window, null);
  assert.equal(result.conversation_evidence.hint_matched, false);
});

test('runHermes rejects quickly and terminates child process tree on timeout', async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 12345;
  let killedPid = null;
  const spawnImpl = () => child;
  const killTree = (pid) => {
    killedPid = pid;
    child.emit('close', null, 'SIGTERM');
  };

  await assert.rejects(
    runHermes('prompt text', { hermesCommand: 'fake-hermes', hermesTimeoutMs: 25 }, { spawnImpl, killTree }),
    /timed out after 25ms/
  );
  assert.equal(killedPid, 12345);
});

test('runHermes aborts and terminates a stale same-room decision before timeout', async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 12355;
  let killedPid = null;
  const controller = new AbortController();
  const resultPromise = runHermes(
    'prompt text',
    { hermesCommand: 'fake-hermes', hermesTimeoutMs: 25 },
    {
      spawnImpl: () => child,
      killTree(pid) { killedPid = pid; },
      signal: controller.signal
    }
  );

  controller.abort(new Error('superseded_by_newer_room_event'));

  await assert.rejects(resultPromise, /superseded_by_newer_room_event/);
  assert.equal(killedPid, 12355);
});

test('job freshness guard aborts when the bridge reports a newer room revision', async () => {
  const guard = createJobFreshnessGuard({
    bridgeUrl: 'http://127.0.0.1:8787',
    roomKey: 'chat:test-room',
    roomRevision: 4,
    pollIntervalMs: 60_000,
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return { ok: true, superseded: true, latestRevision: 5 };
      }
    })
  });

  await guard.checkNow();

  assert.equal(guard.signal.aborted, true);
  assert.match(String(guard.signal.reason?.message || guard.signal.reason), /superseded_by_newer_room_event/);
  guard.stop();
});

test('job log fallback detects a newer accepted job for the same room', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'village-job-freshness-'));
  const jobLogPath = path.join(dir, 'jobs.ndjson');
  fs.writeFileSync(jobLogPath, [
    JSON.stringify({ detectedAt: '2026-07-31T08:00:00.000Z', roomKey: 'chat:test-room', jobId: 'old-job' }),
    JSON.stringify({ detectedAt: '2026-07-31T08:01:00.000Z', roomKey: 'chat:other-room', jobId: 'other-job' }),
    JSON.stringify({ detectedAt: '2026-07-31T08:02:00.000Z', roomKey: 'chat:test-room', jobId: 'old-job' }),
    JSON.stringify({ detectedAt: '2026-07-31T08:03:00.000Z', roomKey: 'chat:test-room', jobId: 'new-job' })
  ].join('\n'));

  assert.equal(await isJobSupersededByJobLog({
    jobLogPath,
    roomKey: 'chat:test-room',
    jobId: 'old-job',
    detectedAt: '2026-07-31T08:00:00.000Z'
  }), true);
  assert.equal(await isJobSupersededByJobLog({
    jobLogPath,
    roomKey: 'chat:test-room',
    jobId: 'new-job',
    detectedAt: '2026-07-31T08:03:00.000Z'
  }), false);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('Windows Hermes stays inside the worker process tree so outer timeouts cannot orphan recovery agents', () => {
  assert.equal(shouldDetachHermesProcess('win32'), false);
  assert.equal(shouldDetachHermesProcess('linux'), true);
});

test('terminateChildTree uses Windows taskkill for the exact Hermes process tree', () => {
  const calls = [];
  let fallbackKilled = false;
  const child = {
    pid: 43210,
    kill() {
      fallbackKilled = true;
    }
  };

  terminateChildTree(child, 'SIGTERM', {
    platform: 'win32',
    spawnSyncImpl(command, args, options) {
      calls.push({ command, args, options });
      return { status: 0, error: null };
    },
    processKillImpl() {
      throw new Error('POSIX process groups are unavailable on Windows');
    }
  });

  assert.deepEqual(calls, [{
    command: 'taskkill.exe',
    args: ['/PID', '43210', '/T', '/F'],
    options: { windowsHide: true, stdio: 'ignore' }
  }]);
  assert.equal(fallbackKilled, false);
});

test('runHermes returns stdout before timeout when Hermes exits normally', async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 12346;
  const spawnImpl = () => child;

  const resultPromise = runHermes('prompt text', { hermesCommand: 'fake-hermes', hermesTimeoutMs: 1000 }, { spawnImpl });
  child.stdout.write('FINAL_JSON\n```json\n{}\n```');
  child.emit('close', 0);

  assert.equal(await resultPromise, 'FINAL_JSON\n```json\n{}\n```');
});

test('runHermes returns a complete accepted decision without waiting for a hung CLI process to close', async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 12349;
  let killedPid = null;
  const output = 'FINAL_JSON\n{"classification":"faq","should_write_to_sheet":false}';

  const resultPromise = runHermes(
    'prompt text',
    { hermesCommand: 'fake-hermes', hermesTimeoutMs: 1000 },
    {
      spawnImpl: () => child,
      killTree(pid) { killedPid = pid; },
      acceptOutput(value) { return value === output; }
    }
  );
  child.stdout.write(output);

  assert.equal(await resultPromise, output);
  assert.equal(killedPid, 12349);
});

test('runHermes can invoke the Windows canonical Python module without the hanging console launcher', async () => {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 12348;
  let seenCommand = null;
  let seenArgs = null;
  let stdinPayload = '';
  child.stdin.on('data', (chunk) => { stdinPayload += chunk.toString(); });
  const spawnImpl = (command, args) => {
    seenCommand = command;
    seenArgs = args;
    return child;
  };

  const resultPromise = runHermes(
    'prompt text',
    {
      hermesCommand: 'C:\\Hermes\\venv\\Scripts\\python.exe',
      hermesPythonModule: true,
      hermesProfile: 'kakaoworker',
      hermesTimeoutMs: 1000
    },
    { spawnImpl, platform: 'win32' }
  );
  child.stdout.write('OK');
  child.emit('close', 0);

  assert.equal(await resultPromise, 'OK');
  assert.equal(seenCommand, 'C:\\Hermes\\venv\\Scripts\\python.exe');
  assert.equal(seenArgs.length, 1);
  assert.match(seenArgs[0], /hermes-stdin-runner\.py$/);
  assert.doesNotMatch(seenArgs.join(' '), /prompt text/);
  const payload = JSON.parse(stdinPayload);
  assert.deepEqual(payload.argv.slice(0, 4), ['--profile', 'kakaoworker', 'chat', '--yolo']);
  assert.equal(payload.query, 'prompt text');
});

test('the Windows stdin transport helper is versioned beside the worker', () => {
  const helperPath = new URL('./hermes-stdin-runner.py', import.meta.url);
  assert.equal(fs.existsSync(helperPath), true, 'runtime promotion must include hermes-stdin-runner.py');
});

test('runHermes does not force AX-only capture or truncate computer_use evidence', async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 12347;
  let seenOptions = null;
  const spawnImpl = (_cmd, _args, options) => {
    seenOptions = options;
    return child;
  };

  const resultPromise = runHermes(
    'prompt text',
    { hermesCommand: 'fake-hermes', hermesTimeoutMs: 1000 },
    { spawnImpl, baseEnv: { PATH: 'test-path' } }
  );
  child.stdout.write('OK');
  child.emit('close', 0);

  assert.equal(await resultPromise, 'OK');
  assert.equal(seenOptions.env.PATH, 'test-path');
  assert.equal(seenOptions.env.HERMES_COMPUTER_USE_DEFAULT_CAPTURE_MODE, undefined);
  assert.equal(seenOptions.env.HERMES_COMPUTER_USE_FORCE_CAPTURE_MODE, undefined);
  assert.equal(seenOptions.env.HERMES_COMPUTER_USE_DEFAULT_MAX_ELEMENTS, undefined);
});

test('runHermes forces UTF-8 for nested Python subprocess output on Windows', async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 12347;
  let seenOptions;
  const spawnImpl = (_command, _args, options) => {
    seenOptions = options;
    return child;
  };

  const resultPromise = runHermes('prompt text', { hermesCommand: 'fake-hermes', hermesTimeoutMs: 1000 }, { spawnImpl });
  child.stdout.write('OK');
  child.emit('close', 0);

  assert.equal(await resultPromise, 'OK');
  assert.equal(seenOptions.env.PYTHONUTF8, '1');
  assert.equal(seenOptions.env.PYTHONIOENCODING, 'utf-8');
});

test('buildHermesFinalJsonRecoveryPrompt preserves the full task and mandates structured completion', () => {
  const recovery = buildHermesFinalJsonRecoveryPrompt('ORIGINAL FULL TASK');
  assert.match(recovery, /RECOVERY PASS/i);
  assert.match(recovery, /ORIGINAL FULL TASK/);
  assert.match(recovery, /Do the full reasoning/i);
  assert.match(recovery, /Return FINAL_JSON even when a tool or API failed/i);
  assert.match(recovery, /Do not substitute an apology, progress report, or plain-text explanation/i);
  assert.match(recovery, /RECOVERY OUTPUT OVERRIDE:[\s\S]*finish with FINAL_JSON and one valid JSON object only/i);
});

test('recovery prompt preserves a bulky prior decision now that Windows uses stdin transport', () => {
  const originalPrompt = `ORIGINAL:${'x'.repeat(26_000)}`;
  const recovery = buildHermesFinalJsonRecoveryPrompt(originalPrompt, {
    validationErrors: ['reply_decision.text is required'],
    priorDecision: { reason: 'y'.repeat(7_000) }
  });

  assert.ok(recovery.length > 30_000, `recovery prompt was only ${recovery.length} characters`);
  assert.doesNotMatch(recovery, /prior decision omitted/i);
  assert.match(recovery, /reply_decision\.text is required/);
  assert.match(recovery, /ORIGINAL:/);
  assert.match(recovery, /y{100}/);
});

test('runHermesDecision gives a fast invalid completion the unused wall-clock budget for recovery', async () => {
  const validOutput = `FINAL_JSON\n\`\`\`json\n{"classification":"reservation_inquiry","should_write_to_sheet":false}\n\`\`\``;
  const outputs = ['I could not finish the task.', validOutput];
  const calls = [];
  const runHermesImpl = async (prompt, config) => {
    calls.push({ prompt, config });
    return outputs.shift();
  };

  const result = await runHermesDecision(
    'ORIGINAL TASK',
    { hermesCommand: 'fake-hermes', hermesTimeoutMs: 420000 },
    {
      runHermesImpl,
      nowImpl: (() => {
        const values = [1_000, 101_000];
        return () => values.shift() ?? 101_000;
      })()
    }
  );

  assert.equal(result.attempts, 2);
  assert.equal(result.recovered, true);
  assert.equal(result.decision.classification, 'reservation_inquiry');
  assert.equal(result.hermesOutput, validOutput);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].prompt, 'ORIGINAL TASK');
  assert.match(calls[1].prompt, /RECOVERY PASS/);
  assert.match(calls[1].prompt, /ORIGINAL TASK/);
  assert.match(calls[1].prompt, /preserve all valid fields and repair only/i);
  assert.doesNotMatch(calls[1].prompt, /at most 10 tool calls/i);
  assert.equal(calls[0].config.hermesTimeoutMs, 280800);
  assert.equal(calls[1].config.hermesTimeoutMs, 290000);
  assert.equal(calls[1].config.hermesMaxTurns, 6);
  assert.ok(100000 + calls[1].config.hermesTimeoutMs <= 390000);
});

test('Hermes failure diagnostics expose actionable signals without output or secret text', () => {
  const diagnostic = describeHermesDecisionFailure(
    new Error('Hermes exited 1: HTTP 429 rate limit for sk-sensitive-value'),
    'customer-private-output'
  );
  const rendered = JSON.stringify(diagnostic);

  assert.equal(diagnostic.kind, 'process_error');
  assert.equal(diagnostic.exitCode, 1);
  assert.equal(diagnostic.httpStatus, 429);
  assert.deepEqual(diagnostic.signals, ['rate_limited']);
  assert.equal(diagnostic.outputChars, 'customer-private-output'.length);
  assert.doesNotMatch(rendered, /sensitive-value|customer-private-output/);
});

test('Hermes failure diagnostics retain a safe Windows spawn error code', () => {
  const error = new Error('spawn EINVAL');
  error.code = 'EINVAL';
  const diagnostic = describeHermesDecisionFailure(error, '');

  assert.equal(diagnostic.kind, 'process_error');
  assert.equal(diagnostic.errorCode, 'EINVAL');
  assert.deepEqual(diagnostic.signals, ['spawn_invalid_argument']);
});

test('runHermesDecision does not retry a valid first completion', async () => {
  let calls = 0;
  const result = await runHermesDecision(
    'ORIGINAL TASK',
    { hermesCommand: 'fake-hermes', hermesTimeoutMs: 420000 },
    {
      runHermesImpl: async () => {
        calls += 1;
        return 'FINAL_JSON\n{"classification":"faq","should_write_to_sheet":false}';
      }
    }
  );
  assert.equal(calls, 1);
  assert.equal(result.attempts, 1);
  assert.equal(result.recovered, false);
  assert.equal(result.decision.classification, 'faq');
});

test('runHermesDecision uses its reserved recovery budget after a read-only first-attempt timeout', async () => {
  const calls = [];
  const validOutput = 'FINAL_JSON\n{"classification":"faq","should_write_to_sheet":false}';
  const result = await runHermesDecision('ORIGINAL TASK', { hermesTimeoutMs: 420000 }, {
    runHermesImpl: async (prompt, config) => {
      calls.push({ prompt, config });
      if (calls.length === 1) throw new Error('Hermes timed out');
      return validOutput;
    },
    nowImpl: (() => {
      const values = [1_000, 281_000];
      return () => values.shift() ?? 281_000;
    })()
  });

  assert.equal(calls.length, 2);
  assert.match(calls[1].prompt, /RECOVERY PASS/);
  assert.equal(calls[1].config.hermesTimeoutMs, 110000);
  assert.equal(result.attempts, 2);
  assert.equal(result.recovered, true);
  assert.equal(result.decision.classification, 'faq');
});

test('runHermesDecision asks Hermes to repair a semantically incomplete action contract', async () => {
  const invalid = {
    should_write_to_sheet: true,
    classification: 'reservation',
    sheet_row_candidate: {
      equipment: [{ item: 'FX3', quantity: 1 }]
    }
  };
  const repaired = completeSheetDecision();
  const outputs = [
    `FINAL_JSON\n${JSON.stringify(invalid)}`,
    `FINAL_JSON\n${JSON.stringify(repaired)}`
  ];
  const prompts = [];

  const result = await runHermesDecision('ORIGINAL TASK', {
    hermesCommand: 'fake-hermes',
    hermesTimeoutMs: 420000
  }, {
    runHermesImpl: async (prompt) => {
      prompts.push(prompt);
      return outputs.shift();
    }
  });

  assert.equal(result.attempts, 2);
  assert.equal(result.recovered, true);
  assert.equal(result.decision.sheet_row_candidate.plan_complete, true);
  assert.match(prompts[1], /decision contract validation/i);
  assert.match(prompts[1], /sheet_row_candidate\.plan_complete/);
  assert.match(prompts[1], /PRIOR DECISION/);
});

test('validateAiDecisionContract rejects missing AI semantics instead of reconstructing them in code', () => {
  const invalid = completeSheetDecision({
    sheet_row_candidate: {
      plan_complete: false,
      start_date: '내일',
      pickup_time: '12시 30분',
      discount_type: 'unsupported_discount'
    },
    follow_up_items: [{
      type: 'not_a_real_type',
      route: 'not_a_real_route',
      taskKey: '',
      priority: 'someday',
      status: 'maybe',
      title: '',
      customer_name: '',
      summary: ''
    }]
  });

  const validation = validateAiDecisionContract(invalid);

  assert.equal(validation.valid, false);
  assert.ok(validation.errors.some((error) => error.includes('sheet_row_candidate.plan_complete must be true')));
  assert.ok(validation.errors.some((error) => error.includes('start_date')));
  assert.ok(validation.errors.some((error) => error.includes('pickup_time')));
  assert.ok(validation.errors.some((error) => error.includes('discount_type')));
  assert.ok(validation.errors.some((error) => error.includes('follow_up_items[0].type')));
  assert.ok(validation.errors.some((error) => error.includes('follow_up_items[0].route')));
  assert.ok(validation.errors.some((error) => error.includes('follow_up_items[0].taskKey')));
  assert.ok(validation.errors.some((error) => error.includes('follow_up_items[0].priority')));
  assert.ok(validation.errors.some((error) => error.includes('follow_up_items[0].status')));
  assert.ok(validation.errors.some((error) => error.includes('follow_up_items[0].title')));
  assert.ok(validation.errors.some((error) => error.includes('follow_up_items[0].customer_name')));
  assert.ok(validation.errors.some((error) => error.includes('follow_up_items[0].summary')));
});

test('semantic owner case contract accepts only the exact bounded executive report shape', () => {
  const valid = completeSheetDecision({
    owner_case: {
      caseKey: 'hong:2026-07-24:fx3-reservation',
      title: '홍길동 FX3 예약 확인',
      requestSummary: '7월 24일 FX3 바디세트 예약 요청입니다.',
      problemSummary: '예약 가능 여부를 아직 확정하지 않았습니다.',
      nextActionSummary: '가용 여부를 확인한 뒤 고객에게 안내하세요.'
    }
  });
  assert.equal(validateAiDecisionContract(valid).valid, true);
  const missing = completeSheetDecision();
  const required = validateAiDecisionContract(missing, { requireOwnerCase: true });
  assert.equal(required.valid, false);
  assert.match(required.errors.join('|'), /owner_case/);

  for (const ownerCase of [
    null,
    { ...valid.owner_case, extra: 'raw' },
    { ...valid.owner_case, caseKey: ' padded ' },
    { ...valid.owner_case, title: '' },
    { ...valid.owner_case, title: 'x'.repeat(121) },
    { ...valid.owner_case, title: '홍길동 문의' },
    { ...valid.owner_case, requestSummary: '예약 확인' },
    { ...valid.owner_case, problemSummary: '확인 필요' },
    { ...valid.owner_case, nextActionSummary: '확인하세요.' },
    { ...valid.owner_case, requestSummary: 'x'.repeat(501) },
    { ...valid.owner_case, problemSummary: 'customer phone 010-1111-2222' },
    { ...valid.owner_case, nextActionSummary: 'automation_error payload stack' },
    { ...valid.owner_case, requestSummary: 'RQ와 거래ID를 확인합니다.' },
    { ...valid.owner_case, problemSummary: 'confirmation_request_conflict 상태입니다.' },
    { ...valid.owner_case, requestSummary: '네' }
  ]) {
    const result = validateAiDecisionContract(completeSheetDecision({ owner_case: ownerCase }), { requireOwnerCase: true });
    assert.equal(result.valid, false, JSON.stringify(ownerCase));
    assert.match(result.errors.join('|'), /owner_case/);
  }
});

test('owner card presentation cannot reject a valid inquiry or orphan a completed registration', async () => {
  const card = { caseKey:'booking', title:'예약 확인', requestSummary:'RQ를 확인합니다.',
    problemSummary:'confirmation_request_conflict 상태입니다.', nextActionSummary:'확인하세요.' };
  const inquiry = completeSheetDecision({ owner_case:card });
  assert.equal(workerModule.validateVillageConfirmationExecutionDecision(inquiry).valid, true);
  assert.ok(buildSheetAppendPayload(inquiry));
  const {job,turn}=gatewayTurnFixture();
  const receipt=confirmedRegistrationReceiptFixture(job);
  const decision=confirmedRegistrationDecisionFixture({owner_case:card});
  const prepared=await workerModule.prepareKakaoGatewayDecision({
    config:{workOrchestratorV2WorkItemsEnabled:true},job,turn,
    finalText:JSON.stringify(decision),trustedToolReceipts:[receipt]
  });
  assert.equal(prepared.decision.owner_review_required,false);
  assert.deepEqual(prepared.gatewaySafetyFailures,[]);
  assert.equal(prepared.decision.should_write_to_sheet,false);
});

test('confirmation execution validation rejects incomplete catalog decisions before the native tool reservation', () => {
  const missingStatus = completeSheetDecision();
  delete missingStatus.reservation_inquiry.equipment_requested[0].catalog_match_status;
  const mismatchedCount = completeSheetDecision();
  mismatchedCount.reservation_inquiry.equipment_requested.push({
    raw_text: '라이트돔',
    normalized_guess: '라이트돔',
    exact_name_from_equipment_catalog: null,
    exact_name_from_set_master: null,
    catalog_match_status: 'unmatched',
    quantity: 1,
    confidence: 'low'
  });

  const missingValidation = workerModule.validateVillageConfirmationExecutionDecision(missingStatus);
  const countValidation = workerModule.validateVillageConfirmationExecutionDecision(mismatchedCount);
  assert.equal(missingValidation.valid, false);
  assert.ok(missingValidation.errors.some((error) => error.includes('catalog_match_status')));
  assert.equal(countValidation.valid, false);
  assert.ok(countValidation.errors.some((error) => error.includes('one-to-one')));
});

test('native confirmation execution cannot remove inquiry disposition to bypass source evidence', () => {
  const decision = completeSheetDecision({ inquiry_disposition: 'independent_rental' });
  assert.equal(workerModule.validateVillageConfirmationExecutionDecision(decision).valid, false);
  delete decision.inquiry_disposition;
  const validation = workerModule.validateVillageConfirmationExecutionDecision(decision);
  assert.equal(validation.valid, false);
  assert.match(validation.errors.join('|'), /inquiry_disposition is required/);
});

test('confirmation execution preflight rejects a complete sheet row when required safety evidence is missing', () => {
  const missingSafetyEvidence = completeSheetDecision();
  delete missingSafetyEvidence.safety_checks;

  const contract = validateAiDecisionContract(missingSafetyEvidence);
  assert.equal(contract.valid, false);
  assert.match(contract.errors.join('|'), /safety_checks/);

  const execution = workerModule.validateVillageConfirmationExecutionDecision(missingSafetyEvidence);
  assert.equal(execution.valid, false);
  assert.match(execution.errors.join('|'), /safe confirmation-request payload|safety_checks/);
  assert.equal(buildSheetAppendPayload(missingSafetyEvidence, { apiKey: 'secret' }), null);

  assert.deepEqual(workerModule.validateVillageConfirmationExecutionDecision(completeSheetDecision()), {
    valid: true,
    errors: []
  });
});

test('staff-confirmed unregistered equipment inquiry reaches the authoritative GAS duplicate boundary', () => {
  const decision = completeSheetDecision({
    safety_checks: {
      latest_customer_message_after_last_staff_reply: false,
      no_auto_reply_sent: true,
      duplicate_checked_contract_master: false,
      duplicate_checked_schedule_detail: false,
      duplicate_checked_request_sheet: false
    },
    reservation_inquiry: {
      is_reservation_inquiry: true,
      confirmed: true,
      already_registered: false,
      equipment_requested: [{
        raw_text: '소니 100-400mm',
        normalized_guess: '소니 100-400mm',
        exact_name_from_equipment_catalog: '소니 100-400mm',
        exact_name_from_set_master: null,
        catalog_match_status: 'matched',
        quantity: 1,
        confidence: 'high'
      }]
    }
  });

  assert.deepEqual(workerModule.validateVillageConfirmationExecutionDecision(decision), {
    valid: true,
    errors: []
  });
  assert.equal(buildSheetAppendPayload(decision, { apiKey: 'secret' }).func, 'insertAndCheckRequest');
});

test('customer equipment inquiry reaches the authoritative GAS duplicate boundary without staff confirmation', () => {
  const unchecked = completeSheetDecision({
    safety_checks: {
      duplicate_checked_contract_master: false,
      duplicate_checked_schedule_detail: false,
      duplicate_checked_request_sheet: false
    }
  });
  const validation = workerModule.validateVillageConfirmationExecutionDecision(unchecked);
  assert.deepEqual(validation, { valid: true, errors: [] });
  assert.equal(buildSheetAppendPayload(unchecked, { apiKey: 'secret' }).func, 'insertAndCheckRequest');
});

test('customer equipment inquiry with a missing return time builds one incomplete schedule intake without inventing it', () => {
  const inquiry = completeSheetDecision({
    safety_checks: {
      duplicate_checked_contract_master: false,
      duplicate_checked_schedule_detail: false,
      duplicate_checked_request_sheet: false
    },
    sheet_row_candidate: {
      plan_complete: false,
      start_date: '2026-09-07',
      pickup_time: '08:00',
      end_date: '',
      return_time: ''
    }
  });

  assert.deepEqual(workerModule.validateVillageConfirmationExecutionDecision(inquiry), {
    valid: true,
    errors: []
  });
  const payload = buildSheetAppendPayload(inquiry, { apiKey: 'secret' });
  assert.equal(payload.func, 'insertAndCheckRequest');
  assert.equal(payload.args.반출일, '2026-09-07');
  assert.equal(payload.args.반출시간, '08:00');
  assert.equal(payload.args.반납일, '');
  assert.equal(payload.args.반납시간, '');
  assert.equal(payload.args.일정미완성, true);
});

test('already_answered unregistered reservation stays valid when an actionable schedule follow-up preserves the work', () => {
  const preservedUnregistered = validateAiDecisionContract({
    should_write_to_sheet: false,
    classification: 'already_answered',
    safety_checks: { latest_customer_message_after_last_staff_reply: false },
    reservation_inquiry: { is_reservation_inquiry: true, already_registered: false },
    existing_confirm_request_ids: [],
    follow_up_items: [{
      type: 'reservation_review',
      route: 'schedule',
      taskKey: 'reservation:customer:2026-07-31:item',
      priority: 'urgent',
      status: 'open',
      title: 'Unregistered staff-confirmed reservation review',
      customer_name: 'Customer',
      summary: 'Staff answered, but no request, contract, or schedule record exists.',
      recommended_action: 'Resolve the missing time and exact equipment, then create the confirmation request.',
      suggested_reply_draft: '',
      evidence: ['No authoritative registration record was found.'],
      blocking_reason: 'Exact time and equipment model remain unresolved.',
      due_hint: 'now'
    }],
    reply_decision: {
      replyMode: 'no_reply',
      text: '',
      confidence: 'high',
      reason: 'Staff already replied; preserve the missing registration as an internal follow-up.',
      shouldCreateTask: true,
      safetyClass: 'no_send',
      grounding: 'visible_conversation',
      requiresRag: false,
      attachmentKeys: [],
      alreadyDelivered: true
    }
  });
  const silentlyDropped = validateAiDecisionContract({
    should_write_to_sheet: false,
    classification: 'already_answered',
    reservation_inquiry: { is_reservation_inquiry: true, already_registered: false },
    existing_confirm_request_ids: [],
    follow_up_items: [],
    reply_decision: {
      replyMode: 'no_reply',
      shouldCreateTask: false,
      safetyClass: 'no_send',
      grounding: 'visible_conversation',
      requiresRag: false,
      attachmentKeys: [],
      alreadyDelivered: true
    }
  });
  const nonReservation = validateAiDecisionContract({
    should_write_to_sheet: false,
    classification: 'already_answered',
    reservation_inquiry: { is_reservation_inquiry: false }
  });

  assert.equal(preservedUnregistered.valid, true);
  assert.equal(silentlyDropped.valid, false);
  assert.ok(silentlyDropped.errors.some((error) => error.includes('actionable schedule follow-up')));
  assert.equal(nonReservation.valid, true);
});

test('buildHermesPrompt asks for concise human staff tone instead of a fixed warm AI persona', () => {
  const prompt = buildHermesPrompt({ id: 'tone-contract', preview_text: '가격 알려주세요' });

  assert.doesNotMatch(prompt, /감정노동으로 대신 커버|말투는 항상 친절 모드/);
  assert.match(prompt, /실제 직원이 카카오톡에서 바로 답하는 듯/);
  assert.match(prompt, /불필요한 인사·재확인·마무리 문구/);
});

test('already_answered registered reservation accepts authoritative contract and schedule evidence without an RQ id', () => {
  const registeredWithoutRequest = validateAiDecisionContract({
    should_write_to_sheet: false,
    classification: 'already_answered',
    reservation_inquiry: {
      is_reservation_inquiry: true,
      already_registered: true
    },
    safety_checks: {
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true
    },
    existing_confirm_request_ids: [],
    follow_up_items: [],
    reply_decision: {
      replyMode: 'no_reply',
      shouldCreateTask: false,
      safetyClass: 'no_send',
      grounding: 'authoritative_sheet',
      requiresRag: false,
      attachmentKeys: [],
      alreadyDelivered: true
    }
  });
  const staffClaimWithoutSheetEvidence = validateAiDecisionContract({
    should_write_to_sheet: false,
    classification: 'already_answered',
    reservation_inquiry: {
      is_reservation_inquiry: true,
      already_registered: true
    },
    safety_checks: {
      duplicate_checked_contract_master: false,
      duplicate_checked_schedule_detail: false
    },
    existing_confirm_request_ids: []
  });

  assert.equal(registeredWithoutRequest.valid, true);
  assert.equal(staffClaimWithoutSheetEvidence.valid, false);
  assert.ok(staffClaimWithoutSheetEvidence.errors.some((error) => error.includes('authoritative contract and schedule checks')));
});

test('extractJsonObject reads fenced FINAL_JSON object', () => {
  const text = `설명\n\nFINAL_JSON\n\`\`\`json\n{"should_write_to_sheet":false,"reason":"테스트"}\n\`\`\``;
  assert.deepEqual(extractJsonObject(text), {
    should_write_to_sheet: false,
    reason: '테스트'
  });
});

test('extractJsonObject ignores trailing diagnostics after the FINAL_JSON object', () => {
  const text = `FINAL_JSON
\`\`\`json
{"should_write_to_sheet":false,"reason":"정상 판단"}
{"diagnostic":"late tool output"}
\`\`\``;
  assert.deepEqual(extractJsonObject(text), {
    should_write_to_sheet: false,
    reason: '정상 판단'
  });
});

test('buildHermesPrompt requires sender separation and customer turn clustering', () => {
  const prompt = buildHermesPrompt({ id: 'job-sender', preview_text: '중요 홍길동 안녕하세요 오후 1:00' });
  assert.match(prompt, /SENDER AND TURN-TAKING POLICY/);
  assert.match(prompt, /staff\/outbound.*customer\/inbound/s);
  assert.match(prompt, /latest customer\/inbound message or a cluster/s);
  assert.match(prompt, /안녕하세요.*27일날.*fx3 가능한가요/s);
  assert.match(prompt, /latest_customer_message_after_last_staff_reply/);
  assert.match(prompt, /여전히 유효하고 거절·완료되지 않았으며.*누락된 최초 입력을 catch-up/);
  assert.match(prompt, /should_write_to_sheet=true.*already_registered=false.*replyMode=no_reply.*no_auto_reply_sent=true/s);
  assert.match(prompt, /conversation_turns/);
});

test('buildHermesPrompt reconciles applied inquiries and keeps registered changes staff-authorized', () => {
  const prompt = buildHermesPrompt({ id: 'job-addon', preview_text: '기존 예약에 렌즈 하나 추가해주세요' });
  assert.match(prompt, /equipment_write_mode/);
  assert.match(prompt, /Already-applied additions\/substitutions are already_applied with no write/is);
  assert.doesNotMatch(prompt, /기존 등록 여부와 무관하게/is);
  assert.match(prompt, /registered_change_inquiry.*staff-confirmed registered route/is);
  assert.match(prompt, /registered changes.*native route/is);
  assert.doesNotMatch(prompt, /An existing booking with newly added or increased equipment is not a duplicate/);
});

test('buildHermesPrompt treats a requested set option as a component selection, not separate equipment', () => {
  const prompt = buildHermesPrompt({ id: 'job-set-option', preview_text: '600X는 젬볼로 부탁드립니다' });
  assert.match(prompt, /set_component_selections/);
  assert.match(prompt, /600X.*젬볼.*소프트박스.*젬볼 90/s);
  assert.match(prompt, /never add.*top-level equipment/i);
});

test('every equipment inquiry is writable while typed fences remain required for pending-RQ mutation', () => {
  const repeated = completeSheetDecision({
    reservation_inquiry: {
      is_reservation_inquiry: true,
      already_registered: true
    },
    sheet_row_candidate: {
      equipment_write_mode: 'full_plan',
      equipment: [
        { item: '소니 FX3 바디세트', quantity: 1 },
        { item: '소니 GM 24-70mm II', quantity: 1 }
      ]
    }
  });
  const addition = completeSheetDecision({
    reservation_inquiry: {
      is_reservation_inquiry: true,
      already_registered: true
    },
    sheet_row_candidate: {
      equipment_write_mode: 'additions_only',
      equipment: [{ item: '소니 GM 24-70mm II', quantity: 1 }]
    }
  });
  const pendingAddition = completeSheetDecision({
    existing_confirm_request_ids: ['RQ-260823-010'],
    reservation_inquiry: { is_reservation_inquiry: true, already_registered: false },
    sheet_row_candidate: {
      equipment_write_mode: 'additions_only',
      equipment: [{ item: '소니 GM 24-70mm II', quantity: 1 }]
    }
  });
  const pendingReplacement = completeSheetDecision({
    existing_confirm_request_ids: ['RQ-260823-010'],
    reservation_inquiry: { is_reservation_inquiry: true, already_registered: false },
    sheet_row_candidate: {
      equipment_write_mode: 'replace_full_plan',
      equipment: [{ item: '소니 GM 24-70mm II', quantity: 1 }]
    }
  });
  const genuinelyNew = completeSheetDecision({
    existing_confirm_request_ids: [],
    reservation_inquiry: { is_reservation_inquiry: true, already_registered: false },
    sheet_row_candidate: {
      equipment_write_mode: 'full_plan',
      equipment: [{ item: '소니 GM 24-70mm II', quantity: 1 }]
    }
  });

  const repeatedValidation = validateAiDecisionContract(repeated);
  assert.deepEqual(repeatedValidation, { valid: true, errors: [] });
  assert.notEqual(buildSheetAppendPayload(repeated, { apiKey: 'secret' }), null);
  for (const decision of [addition, pendingAddition, pendingReplacement]) {
    const validation = validateAiDecisionContract(decision);
    assert.equal(validation.valid, false);
    assert.ok(validation.errors.some((error) => /staff_confirmed_mutation|registered mutation route|full_plan/i.test(error)));
    assert.equal(buildSheetAppendPayload(decision, { apiKey: 'secret' }), null);
  }
  assert.deepEqual(validateAiDecisionContract(genuinelyNew), { valid: true, errors: [] });
  assert.deepEqual(
    buildSheetAppendPayload(genuinelyNew, { apiKey: 'secret' }).args.장비,
    [{ 이름: '소니 GM 24-70mm II', 수량: 1 }]
  );
});

test('a new equipment inquiry is captured as an RQ even when the same customer and period already have a registered trade', () => {
  const inquiryCapture = completeSheetDecision({
    existing_confirm_request_ids: [],
    staff_confirmed_mutation: null,
    reservation_inquiry: {
      is_reservation_inquiry: true,
      confirmed: false,
      already_registered: true,
      equipment_requested: [{
        raw_text: '강풍기', normalized_guess: '강풍기', exact_name_from_equipment_catalog: '강풍기',
        exact_name_from_set_master: null, catalog_match_status: 'matched', quantity: 1, confidence: 'high'
      }]
    },
    sheet_row_candidate: {
      equipment_write_mode: 'full_plan',
      equipment: [{ item: '강풍기', quantity: 1 }]
    }
  });

  assert.deepEqual(validateAiDecisionContract(inquiryCapture), { valid: true, errors: [] });
  assert.deepEqual(
    buildSheetAppendPayload(inquiryCapture, { apiKey: 'secret' }).args.장비,
    [{ 이름: '강풍기', 수량: 1 }]
  );
});

test('registered equipment mutations allow absent source RQ and strictly match any supplied RQ', () => {
  const equipmentMutation = registeredMutationFixture('equipment_add', { request_id: 'RQ-260906-013' });
  const equipmentDecision = registeredDecisionFixture({
    staff_confirmed_mutation: equipmentMutation,
    existing_confirm_request_ids: ['RQ-260906-013']
  });
  assert.deepEqual(validateAiDecisionContract(equipmentDecision), { valid: true, errors: [] });

  const missingRqMutation = registeredMutationFixture('equipment_add');
  delete missingRqMutation.request_id;
  const missingRq = registeredDecisionFixture({ staff_confirmed_mutation: missingRqMutation, existing_confirm_request_ids: [] });
  assert.deepEqual(validateAiDecisionContract(missingRq), { valid: true, errors: [] });
  assert.equal(validateAiDecisionContract({ ...missingRq, existing_confirm_request_ids: ['RQ-260906-014'] }).valid, false);

  const wrongRq = structuredClone(equipmentDecision);
  wrongRq.existing_confirm_request_ids = ['RQ-260906-014'];
  assert.equal(validateAiDecisionContract(wrongRq).valid, false);

  const dateMutation = registeredMutationFixture('date_time_change');
  delete dateMutation.request_id;
  assert.deepEqual(validateAiDecisionContract(registeredDecisionFixture({
    staff_confirmed_mutation: dateMutation,
    existing_confirm_request_ids: []
  })), { valid: true, errors: [] });
});

test('typed pending RQ replacement accepts one complete final plan and rejects unsafe replacement scopes', () => {
  const replacementMutation = pendingMutationFixture({
    request_id: 'RQ-260823-010',
    source_evidence: {
      customer_request: '캠기어 마크4 2개로 변경', staff_confirmation: '네', conversation_revision: 7
    },
    expected_before: [{ name: '소니 GM 70-200mm II', quantity: 2 }],
    desired_after: [{ name: '캠기어 마크4 (75볼)', quantity: 2 }]
  });
  const replacement = pendingDecisionFixture({
    staff_confirmed_mutation: replacementMutation,
    existing_confirm_request_ids: ['RQ-260823-010'],
    sheet_row_candidate: {
      equipment_write_mode: 'replace_full_plan',
      customer_name: '백남준',
      phone: '010-8739-5793',
      start_date: '2026-08-25',
      pickup_time: '21:00',
      end_date: '2026-08-26',
      return_time: '21:00',
      discount_type: '개인사업자/프리랜서',
      equipment: [{ item: '캠기어 마크4 (75볼)', quantity: 2 }]
    }
  });

  assert.equal(validateAiDecisionContract(replacement).valid, true);
  const payload = buildSheetAppendPayload(replacement, { apiKey: 'secret' });
  assert.equal(payload.args.입력모드, 'full_plan');
  assert.deepEqual(payload.args.장비, [{ 이름: '캠기어 마크4 (75볼)', 수량: 2 }]);

  const withoutExactRequest = completeSheetDecision({
    reservation_inquiry: { is_reservation_inquiry: true, already_registered: false },
    sheet_row_candidate: {
      equipment_write_mode: 'replace_full_plan',
      equipment: [{ item: '캠기어 마크4 (75볼)', quantity: 2 }]
    }
  });
  const registeredBooking = completeSheetDecision({
    existing_confirm_request_ids: ['RQ-260823-010'],
    reservation_inquiry: { is_reservation_inquiry: true, already_registered: true },
    sheet_row_candidate: {
      equipment_write_mode: 'replace_full_plan',
      equipment: [{ item: '캠기어 마크4 (75볼)', quantity: 2 }]
    }
  });

  assert.equal(validateAiDecisionContract(withoutExactRequest).valid, false);
  assert.equal(validateAiDecisionContract(registeredBooking).valid, false);
});

test('set component choice is not written as another top-level equipment item', () => {
  const decision = completeSheetDecision({
    sheet_row_candidate: {
      equipment: [{ item: '어퓨쳐 600X', quantity: 2 }],
      set_component_selections: [{
        set_item: '어퓨쳐 600X',
        component_item: '소프트박스',
        selected_item: '젬볼 90'
      }]
    }
  });

  const validation = validateAiDecisionContract(decision);
  assert.equal(validation.valid, true);
  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });
  assert.deepEqual(payload.args.장비, [{ 이름: '어퓨쳐 600X', 수량: 2 }]);
  assert.deepEqual(payload.setComponentSelections, [{
    setItem: '어퓨쳐 600X',
    componentItem: '소프트박스',
    selectedItem: '젬볼 90'
  }]);
});

test('set component choice is rejected when it is also repeated as top-level equipment', () => {
  const decision = completeSheetDecision({
    sheet_row_candidate: {
      equipment: [
        { item: '어퓨쳐 600X', quantity: 2 },
        { item: '젬볼', quantity: 2 }
      ],
      set_component_selections: [{
        set_item: '어퓨쳐 600X',
        component_item: '소프트박스',
        selected_item: '젬볼 90'
      }]
    }
  });

  const validation = validateAiDecisionContract(decision);
  assert.equal(validation.valid, false);
  assert.ok(validation.errors.some((error) => error.includes('must not also be top-level equipment')));
  assert.equal(buildSheetAppendPayload(decision, { apiKey: 'secret' }), null);
});

test('appendToSheet applies an exact set component selection and returns refreshed availability', async () => {
  const payload = {
    key: 'secret',
    action: 'run',
    func: 'insertAndCheckRequest',
    args: {
      반출일: '2026-07-30',
      반출시간: '19:00',
      반납일: '2026-07-31',
      반납시간: '19:00',
      예약자명: '테스트고객',
      장비: [{ 이름: '어퓨쳐 600X', 수량: 2 }]
    },
    setComponentSelections: [{
      setItem: '어퓨쳐 600X',
      componentItem: '소프트박스',
      selectedItem: '젬볼 90'
    }]
  };
  const calls = [];
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    calls.push(parsed);
    if (parsed.searchParams.get('func') === 'insertAndCheckRequest') {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          success: true,
          reqID: 'RQ-260729-999',
          results: [{ 장비명: '소프트박스', 수량: 2, 결과: '⚠️ 모델 선택 필요', 상세: 'F열 선택 필요' }]
        })
      };
    }
    if (parsed.searchParams.get('func') === 'updateRequestItem') {
      return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'OK', reChecked: true }) };
    }
    if (parsed.searchParams.get('action') === 'search') {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          results: [{ data: ['RQ-260729-999', '', '', '', '', '젬볼 90', 2, '확인', '✅ 가용2', '예약 가능', '', '', '', '', '', '', '[세트]어퓨쳐 600X'] }]
        })
      };
    }
    throw new Error(`unexpected URL ${parsed}`);
  };

  const result = await appendToSheet({
    gasApiUrl: 'https://gas.example/exec',
    sheetApiKey: 'secret',
    fetchImpl
  }, payload);

  assert.equal(calls.length, 3);
  const updateArgs = JSON.parse(calls[1].searchParams.get('args'));
  assert.deepEqual(updateArgs, {
    reqID: 'RQ-260729-999',
    장비명: '소프트박스',
    비고: '[세트]어퓨쳐 600X',
    새이름: '젬볼 90'
  });
  assert.deepEqual(result.results, [{
    equipment: '젬볼 90',
    quantity: '2',
    result: '✅ 가용2',
    detail: '예약 가능'
  }]);
});

test('buildSheetAppendPayload refuses writes when latest actionable message is not customer after staff reply', () => {
  const decision = {
    should_write_to_sheet: true,
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      exact_equipment_name_verified_from_set_master: true,
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true,
      latest_customer_message_after_last_staff_reply: false,
      no_auto_reply_sent: true
    },
    sheet_row_candidate: { item: '소니 FX3 바디세트', customer_name: '홍길동' }
  };
  assert.equal(buildSheetAppendPayload(decision, { apiKey: 'secret' }), null);
});

test('buildSheetAppendPayload allows staff-confirmed unregistered reservations without a new customer turn', () => {
  const decision = {
    should_write_to_sheet: true,
    classification: 'reservation',
    customer: { name: '문치호' },
    reservation_inquiry: {
      is_reservation_inquiry: true,
      confirmed: true,
      already_registered: false,
      rental_start: '2026-06-06',
      pickup_time: '09:00',
      rental_end: '2026-06-07',
      return_time: '18:00',
      discount_type: '일반',
      equipment_requested: [
        { raw_text: 'FX3 바디세트', exact_name_from_set_master: '소니 FX3 바디세트', quantity: 1 }
      ]
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      exact_equipment_name_verified_from_set_master: true,
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true,
      latest_customer_message_after_last_staff_reply: false,
      no_auto_reply_sent: true
    },
    sheet_row_candidate: {
      plan_complete: true,
      customer_name: '문치호',
      phone: '010-1111-2222',
      start_date: '2026-06-06',
      pickup_time: '09:00',
      end_date: '2026-06-07',
      return_time: '18:00',
      discount_type: '일반',
      equipment: [{ item: '소니 FX3 바디세트', quantity: 1 }],
      memo: '재형님 카톡 확정 후 시트 미입력'
    }
  };

  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });

  assert.equal(payload.func, 'insertAndCheckRequest');
  assert.deepEqual(payload.args.장비, [{ 이름: '소니 FX3 바디세트', 수량: 1 }]);
  assert.equal(payload.args.예약자명, '문치호');
  assert.equal(payload.args.비고, '');
});

test('buildSheetAppendPayload returns null when AI says not to write', () => {
  const decision = {
    should_write_to_sheet: false,
    sheet_row_candidate: { customer_name: '최재형' }
  };
  assert.equal(buildSheetAppendPayload(decision, { apiKey: 'k' }), null);
});

test('buildSheetAppendPayload allows confirmation-request writes without a phone', () => {
  const decision = {
    should_write_to_sheet: true,
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      exact_equipment_name_verified_from_set_master: true,
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true,
      latest_customer_message_after_last_staff_reply: true,
      no_auto_reply_sent: true
    },
    customer: { name: '찬승' },
    sheet_row_candidate: {
      plan_complete: true,
      start_date: '2026-06-27',
      pickup_time: '23:00',
      end_date: '2026-06-29',
      return_time: '23:00',
      equipment: [{ item: '소니 BURANO 베이직세트', quantity: 1 }],
      customer_name: '찬승',
      phone: '',
      discount_type: '일반',
      memo: '카카오 닉네임만 있고 예약자명/연락처 없음'
    }
  };

  const payload = buildSheetAppendPayload(decision, { apiKey: 'k' });
  assert.equal(payload.func, 'insertAndCheckRequest');
  assert.equal(payload.args.예약자명, '찬승');
  assert.equal(payload.args.연락처, '');
  assert.deepEqual(payload.args.장비, [{ 이름: '소니 BURANO 베이직세트', 수량: 1 }]);
});

test('buildSheetAppendPayload maps AI-decided fields into insertAndCheckRequest payload', () => {
  const decision = {
    should_write_to_sheet: true,
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      exact_equipment_name_verified_from_set_master: true,
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true,
      latest_customer_message_after_last_staff_reply: true,
      no_auto_reply_sent: true
    },
    sheet_row_candidate: {
      plan_complete: true,
      start_date: '2026-06-01',
      pickup_time: '10:00',
      end_date: '2026-06-02',
      return_time: '18:00',
      equipment: [
        { item: '소니 FX6 바디세트', quantity: 1 },
        { item: '소니 GM 24-70mm II', quantity: 2 }
      ],
      customer_name: '홍길동',
      phone: '010-0000-0000',
      discount_type: '학생',
      memo: 'AI 검토 필요',
      extra_request: '렌즈 포함'
    }
  };

  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });

  assert.equal(payload.key, 'secret');
  assert.equal(payload.action, 'run');
  assert.equal(payload.func, 'insertAndCheckRequest');
  assert.deepEqual(payload.args, {
    반출일: '2026-06-01',
    반출시간: '10:00',
    반납일: '2026-06-02',
    반납시간: '18:00',
    예약자명: '홍길동',
    연락처: '010-0000-0000',
    할인유형: '학생',
    비고: '',
    추가요청: '렌즈 포함',
    입력모드: 'full_plan',
    장비명원문보존: true,
    장비: [
      { 이름: '소니 FX6 바디세트', 수량: 1 },
      { 이름: '소니 GM 24-70mm II', 수량: 2 }
    ]
  });
  assert.equal(JSON.stringify(payload).includes('AI-'), false);
});

test('buildSheetAppendPayload preserves the complete AI equipment plan and never replaces it from another field', () => {
  const decision = completeSheetDecision({
    reservation_inquiry: {
      equipment_requested: [
        { raw_text: 'FX3', normalized_guess: '소니 FX3 바디세트', quantity: 2 },
        { raw_text: '2470', normalized_guess: '소니 GM 24-70mm II', quantity: 2 }
      ]
    },
    sheet_row_candidate: {
      equipment: [{ item: '셔틀러에이스 M (75볼)', quantity: 1 }]
    }
  });

  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });

  assert.deepEqual(payload.args.장비, [{ 이름: '셔틀러에이스 M (75볼)', 수량: 1 }]);
  assert.equal(payload.args.장비명원문보존, true);
});

test('buildSheetAppendPayload never re-extracts customer identity from raw Kakao text', () => {
  const decision = completeSheetDecision({
    latest_customer_message_cluster: '예약자명 김기계 / 010-9999-8888',
    customer: { name: '카카오프로필' },
    sheet_row_candidate: {
      customer_name: 'AI가 맥락으로 확정한 예약자',
      phone: '010-1234-5678'
    }
  });

  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });

  assert.equal(payload.args.예약자명, 'AI가 맥락으로 확정한 예약자');
  assert.equal(payload.args.연락처, '010-1234-5678');
});

test('buildSheetAppendPayload does not leak AI reasons or review actions into confirmation request memo fields', () => {
  const decision = {
    should_write_to_sheet: true,
    reason: '카카오 실제 대화에서 예약형식이라 판단했고 가용확인 후 고객 안내 필요',
    suggested_human_review_action: '확인요청 가용확인 결과를 확인한 뒤 고객에게 안내하세요',
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      exact_equipment_name_verified_from_set_master: true,
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true,
      latest_customer_message_after_last_staff_reply: true,
      no_auto_reply_sent: true
    },
    sheet_row_candidate: {
      plan_complete: true,
      start_date: '2026-06-01',
      pickup_time: '10:00',
      end_date: '2026-06-02',
      return_time: '18:00',
      equipment: [{ item: '소니 FX3 바디세트', quantity: 1 }],
      customer_name: '홍길동',
      phone: '010-0000-0000',
      discount_type: '일반',
      memo: '카카오 예약형식 메시지에서 접수. 고객 원문 장비명: FX3',
      extra_request: '가용확인 후 고객 안내 필요'
    }
  };

  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });

  assert.equal(payload.args.비고, '');
  assert.equal(payload.args.추가요청, '');
});

test('buildSheetAppendPayload floors pickup minutes and ceils return minutes conservatively', () => {
  const decision = {
    should_write_to_sheet: true,
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      exact_equipment_name_verified_from_set_master: true,
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true,
      latest_customer_message_after_last_staff_reply: true,
      no_auto_reply_sent: true
    },
    sheet_row_candidate: {
      plan_complete: true,
      start_date: '2026-06-01',
      pickup_time: '12:59',
      end_date: '2026-06-02',
      return_time: '18:01',
      equipment: [{ item: '소니 FX3 바디세트', quantity: 1 }],
      customer_name: '홍길동',
      phone: '010-2222-3333',
      discount_type: '일반'
    }
  };

  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });

  assert.equal(normalizeConfirmRequestTimeForSheet('7시30분'), '07:30');
  assert.equal(payload.args.반출시간, '12:00');
  assert.equal(payload.args.반납시간, '19:00');
});

test('confirmation request normalization rolls Village 24:00 into the next date', () => {
  assert.deepEqual(normalizeConfirmRequestWindowForSheet({
    start_date: '2026-08-26',
    pickup_time: '07:30',
    end_date: '2026-08-27',
    return_time: '24:00'
  }), {
    start_date: '2026-08-26',
    pickup_time: '07:00',
    end_date: '2026-08-28',
    return_time: '00:00'
  });
});

test('confirmation request return rounding rolls 23-minute returns into the next date', () => {
  assert.deepEqual(normalizeConfirmRequestWindowForSheet({
    start_date: '2026-06-01',
    pickup_time: '12:30',
    end_date: '2026-06-02',
    return_time: '23:01'
  }), {
    start_date: '2026-06-01',
    pickup_time: '12:00',
    end_date: '2026-06-03',
    return_time: '00:00'
  });
});

test('buildSheetAppendPayload rejects unresolved relative dates while the boundary owns rounding', () => {
  const now = new Date('2026-06-06T07:54:00+09:00');
  const decision = {
    should_write_to_sheet: true,
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      exact_equipment_name_verified_from_set_master: true,
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true,
      latest_customer_message_after_last_staff_reply: true,
      no_auto_reply_sent: true
    },
    sheet_row_candidate: {
      start_date: '오늘',
      pickup_time: '10시',
      end_date: '6월 6일',
      return_time: '24시',
      equipment: [{ item: '소니 A7S3 바디세트', quantity: 1 }],
      customer_name: '이규직',
      phone: '01022500612'
    }
  };

  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret', now });

  assert.equal(normalizeConfirmRequestDateForSheet('오늘', { now }), '2026-06-06');
  assert.equal(normalizeConfirmRequestTimeForSheet('24시'), '00:00');
  assert.equal(payload, null);
});

test('typed additions-only pending RQ writes merge the authoritative full plan instead of replacing it', () => {
  const mutation = pendingMutationFixture({
    kind: 'equipment_add',
    request_id: 'RQ-260818-005',
    expected_before: [
      { name: '소니 FX6 바디세트', quantity: 1 },
      { name: 'C스탠드', quantity: 1 }
    ],
    desired_after: [
      { name: 'C스탠드', quantity: 2 },
      { name: '로닌 링그립', quantity: 1 }
    ]
  });
  const decision = pendingDecisionFixture({
    staff_confirmed_mutation: mutation,
    existing_confirm_request_ids: ['RQ-260818-005'],
    sheet_row_candidate: {
      equipment_write_mode: 'additions_only',
      equipment: [
        { item: 'C스탠드', quantity: 2 },
        { item: '로닌 링그립', quantity: 1 }
      ]
    }
  });
  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });
  const existingRequestResult = {
    reqID: 'RQ-260818-005',
    topLevelEquipment: [
      { 이름: '소니 FX6 바디세트', 수량: 1 },
      { 이름: 'C스탠드', 수량: 1 }
    ]
  };

  const merged = mergeAdditionsOnlySheetPayloadWithExistingRequest(payload, decision, existingRequestResult);

  assert.equal(merged.ok, true);
  assert.equal(merged.payload.args.입력모드, 'full_plan');
  assert.deepEqual(merged.payload.args.장비, [
    { 이름: '소니 FX6 바디세트', 수량: 1 },
    { 이름: 'C스탠드', 수량: 3 },
    { 이름: '로닌 링그립', 수량: 1 }
  ]);
});

test('pending additions accept an explicit final desired plan while writing only the added quantities', () => {
  const mutation=pendingMutationFixture({kind:'equipment_add',expected_before:[{name:'소니 FX3 풀세트',quantity:1}],
    desired_after:[{name:'소니 FX3 풀세트',quantity:1},{name:'소니 ECM-673',quantity:1},{name:'줌 F6',quantity:1}]});
  const decision=pendingDecisionFixture({staff_confirmed_mutation:mutation,
    sheet_row_candidate:{equipment_write_mode:'additions_only',equipment:[{item:'소니 ECM-673',quantity:1},{item:'줌 F6',quantity:1}]}});
  assert.equal(validateAiDecisionContract(decision).valid,true);
  const payload=buildSheetAppendPayload(decision,{apiKey:'test'});
  const result=mergeAdditionsOnlySheetPayloadWithExistingRequest(payload,decision,{reqID:mutation.request_id,topLevelEquipment:[{이름:'소니 FX3 풀세트',수량:1}]});
  assert.equal(result.ok,true);
  assert.deepEqual(result.payload.args.장비,mutation.desired_after.map(x=>({이름:x.name,수량:x.quantity})));
});

test('typed additions-only pending RQ writes fail closed without an authoritative full plan', () => {
  const mutation = pendingMutationFixture({
    kind: 'equipment_add',
    request_id: 'RQ-260818-005',
    expected_before: [{ name: '소니 FX6 바디세트', quantity: 1 }],
    desired_after: [{ name: '로닌 링그립', quantity: 1 }]
  });
  const decision = pendingDecisionFixture({
    staff_confirmed_mutation: mutation,
    existing_confirm_request_ids: ['RQ-260818-005'],
    sheet_row_candidate: {
      equipment_write_mode: 'additions_only',
      equipment: [{ item: '로닌 링그립', quantity: 1 }]
    }
  });
  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });

  const merged = mergeAdditionsOnlySheetPayloadWithExistingRequest(payload, decision, null);

  assert.equal(merged.ok, false);
  assert.equal(merged.payload, null);
});

test('untyped additions-only registered booking never builds a confirmation payload', () => {
  const decision = completeSheetDecision({
    reservation_inquiry: { already_registered: true },
    sheet_row_candidate: {
      equipment_write_mode: 'additions_only',
      equipment: [{ item: '로닌 링그립', quantity: 1 }]
    }
  });
  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });
  assert.equal(validateAiDecisionContract(decision).valid, false);
  assert.equal(payload, null);
});

test('buildSheetAppendPayload delegates authoritative duplicate fencing to GAS', () => {
  const decision = {
    should_write_to_sheet: true,
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      exact_equipment_name_verified_from_set_master: false,
      duplicate_checked_contract_master: false,
      duplicate_checked_schedule_detail: false,
      duplicate_checked_request_sheet: false,
      latest_customer_message_after_last_staff_reply: true,
      no_auto_reply_sent: false
    },
    sheet_row_candidate: {
      plan_complete: true,
      start_date: '2026-06-01',
      pickup_time: '10:00',
      end_date: '2026-06-02',
      return_time: '18:00',
      equipment: [{ item: 'FX6', quantity: 1 }],
      customer_name: '홍길동',
      phone: '010-4444-5555',
      discount_type: '일반',
      memo: '장비명/중복 검증 필요'
    }
  };

  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });
  assert.equal(payload?.func, 'insertAndCheckRequest');
  assert.deepEqual(payload?.args?.장비, [{ 이름: 'FX6', 수량: 1 }]);
});

test('buildSheetAppendPayload trusts an exact set-master name over the customer request phrase', () => {
  const decision = {
    should_write_to_sheet: true,
    customer: { name: '테스트고객' },
    reservation_inquiry: {
      is_reservation_inquiry: true,
      confirmed: true,
      already_registered: false,
      rental_start: '2026-07-16',
      pickup_time: '14:00',
      rental_end: '2026-07-17',
      return_time: '14:00',
      discount_type: '단골',
      equipment_requested: [
        {
          raw_text: '셔틀러 에이스 한대 추가',
          normalized_guess: '셔틀러에이스 M (75볼)',
          exact_name_from_set_master: '셔틀러에이스 M (75볼)',
          quantity: 1
        }
      ]
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      exact_equipment_name_verified_from_set_master: true,
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true,
      latest_customer_message_after_last_staff_reply: true
    },
    sheet_row_candidate: {
      plan_complete: true,
      customer_name: '테스트고객',
      phone: '010-0000-0000',
      start_date: '2026-07-16',
      pickup_time: '14:00',
      end_date: '2026-07-17',
      return_time: '14:00',
      discount_type: '단골',
      equipment: [{ item: '셔틀러에이스 M (75볼)', quantity: 1 }]
    }
  };

  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });

  assert.deepEqual(payload.args.장비, [{ 이름: '셔틀러에이스 M (75볼)', 수량: 1 }]);
});

test('buildSheetAppendPayload refuses to reconstruct a missing AI equipment plan from reservation fields', () => {
  const decision = {
    should_write_to_sheet: true,
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true,
      latest_customer_message_after_last_staff_reply: true
    },
    customer: { name: '김성윤' },
    reservation_inquiry: {
      rental_start: '2026-05-28',
      rental_end: '2026-05-28',
      pickup_time: '07:00',
      return_time: '23:00',
      discount_type: '개인사업자/프리랜서',
      equipment_requested: [
        { raw_text: '셔틀러에이스 2개', normalized_guess: '셔틀러 에이스', quantity: 2 },
        { raw_text: 'a7s3 바디세트 2개', exact_name_from_set_master: '소니 A7S3 바디세트', quantity: 2 },
        { raw_text: '2470gm2 2개', exact_name_from_set_master: '소니 GM 24-70mm II', quantity: 2 }
      ]
    },
    sheet_row_candidate: {
      customer_name: '김성윤',
      phone: '010-7777-8888',
      item: '셔틀러 에이스 2개, 소니 A7S3 바디세트 2개, 소니 GM 24-70mm II 2개',
      memo: 'fallback should prefer structured reservation equipment'
    }
  };

  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });
  assert.equal(payload, null);
});

test('buildSheetAppendPayload never swaps in a reservation list when AI marks a candidate plan complete', () => {
  const decision = {
    should_write_to_sheet: true,
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      duplicate_checked_contract_master: true,
      duplicate_checked_schedule_detail: true,
      duplicate_checked_request_sheet: true,
      latest_customer_message_after_last_staff_reply: true
    },
    customer: { name: '전찬영' },
    reservation_inquiry: {
      rental_start: '2026-06-23',
      rental_end: '2026-06-23',
      pickup_time: '11:00',
      return_time: '17:00',
      discount_type: '개인사업자/프리랜서',
      equipment_requested: [
        { raw_text: 'a7s3 2대', exact_name_from_set_master: '소니 A7S3 바디세트', quantity: 2 },
        { raw_text: '셔틀러에이스 3대', normalized_guess: '셔틀러에이스 M (75볼)', quantity: 3 },
        { raw_text: 'dji 무선마이크 1대', exact_name_from_set_master: 'DJI 마이크 미니2', quantity: 1 },
        { raw_text: '70-200 렌즈 2구', exact_name_from_set_master: '소니 GM 70-200mm II', quantity: 2 }
      ]
    },
    sheet_row_candidate: {
      plan_complete: true,
      customer_name: '전찬영',
      phone: '010-6317-4066',
      start_date: '2026-06-23',
      pickup_time: '11:00',
      end_date: '2026-06-23',
      return_time: '17:00',
      discount_type: '개인사업자/프리랜서',
      equipment: [{ item: '셔틀러에이스 M (75볼)', quantity: 1 }]
    }
  };

  const payload = buildSheetAppendPayload(decision, { apiKey: 'secret' });
  assert.deepEqual(payload.args.장비, [
    { 이름: '셔틀러에이스 M (75볼)', 수량: 1 }
  ]);
});

test('appendToSheet calls insertAndCheckRequest with the Claude coworker GET contract', async () => {
  const payload = {
    key: 'secret',
    action: 'run',
    func: 'insertAndCheckRequest',
    args: {
      반출일: '2026-06-01',
      반출시간: '10:00',
      반납일: '2026-06-02',
      반납시간: '18:00',
      예약자명: '홍길동',
      장비: [
        { 이름: '소니 FX6 바디세트', 수량: 1 },
        { 이름: '소니 GM 24-70mm II', 수량: 2 }
      ]
    }
  };
  let calledUrl;
  let calledInit;
  const fetchImpl = async (url, init) => {
    calledUrl = new URL(String(url));
    calledInit = init;
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, reqID: 'RQ-260601-001', results: [] })
    };
  };

  const result = await appendToSheet({
    gasApiUrl: 'https://gas.example/exec',
    sheetApiKey: 'secret',
    fetchImpl
  }, payload);

  assert.equal(calledInit, undefined);
  assert.equal(calledUrl.origin + calledUrl.pathname, 'https://gas.example/exec');
  assert.equal(calledUrl.searchParams.get('key'), 'secret');
  assert.equal(calledUrl.searchParams.get('action'), 'run');
  assert.equal(calledUrl.searchParams.get('func'), 'insertAndCheckRequest');
  assert.deepEqual(JSON.parse(calledUrl.searchParams.get('args')), payload.args);
  assert.equal(result.reqID, 'RQ-260601-001');
});

test('appendToSheet returns structured GAS business errors instead of crashing the worker', async () => {
  const result = await appendToSheet({
    gasApiUrl: 'https://gas.example/exec',
    sheetApiKey: 'secret',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ error: '셀 B52에 입력한 데이터가 이 셀에 설정된 데이터 확인 규칙을 위반했습니다.' })
    })
  }, {
    action: 'run',
    func: 'insertAndCheckRequest',
    args: { 반출일: '2026-04-31', 예약자명: '박정민', 장비: [{ 이름: '어퓨쳐 600C', 수량: 2 }] }
  });

  assert.equal(result.success, false);
  assert.equal(result.error_type, 'sheet_validation');
  assert.equal(result.recoverable, false);
  assert.match(result.error, /데이터 확인 규칙/);
});

test('appendToSheet classifies missing contact rejections as no_contact', async () => {
  const result = await appendToSheet({
    gasApiUrl: 'https://gas.example/exec',
    sheetApiKey: 'secret',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ error: 'NO_CONTACT: 연락처가 없으면 예약 등록이 불가능합니다. 고객DB에서 연락처 없음 — 고객에게 연락처부터 요청하세요.' })
    })
  }, {
    action: 'run',
    func: 'insertAndCheckRequest',
    args: { 예약자명: '홍길동', 장비: [{ 이름: 'FX6', 수량: 1 }] }
  });

  assert.equal(result.success, false);
  assert.equal(result.error_type, 'no_contact');
  assert.match(result.error, /예약 등록이 불가능/);
});

test('appendToSheet preserves duplicate insertAndCheckRequest availability results', async () => {
  const result = await appendToSheet({
    gasApiUrl: 'https://gas.example/exec',
    sheetApiKey: 'secret',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        duplicate: true,
        reqID: 'RQ-260531-003',
        message: '중복 요청: 동일한 예약자/반출일시/장비 조합이 이미 존재합니다 (RQ-260531-003)',
        results: [
          { 장비명: '소니 캠 AX-700', 수량: '1', 결과: '✅ 가용1', 상세: '예약 가능' }
        ]
      })
    })
  }, {
    action: 'run',
    func: 'insertAndCheckRequest',
    args: { 반출일: '2026-05-30', 예약자명: '최재원', 장비: [{ 이름: '소니 캠 AX-700', 수량: 1 }] }
  });

  assert.equal(result.success, true);
  assert.equal(result.duplicate, true);
  assert.equal(result.reqID, 'RQ-260531-003');
  assert.deepEqual(result.results, [
    { equipment: '소니 캠 AX-700', quantity: '1', result: '✅ 가용1', detail: '예약 가능' }
  ]);
});

test('buildSheetAvailabilityReport turns GAS results into availability-based action text', () => {
  const report = buildSheetAvailabilityReport({
    reqID: 'RQ-260531-003',
    duplicate: true,
    results: [
      { 장비명: '소니 캠 AX-700', 수량: '1', 결과: '✅ 가용1', 상세: '예약 가능' }
    ]
  }, {
    args: {
      예약자명: '최재원',
      장비: [{ 이름: '소니 캠 AX-700', 수량: 1 }]
    }
  });

  assert.equal(report.status, 'available');
  assert.match(report.summary, /기존 중복 RQ/);
  assert.match(report.recommendedAction, /결과가 가용/);
  assert.equal(report.suggestedReplyDraft, '', 'deterministic sheet code must not author customer-facing prose');

  const blocked = buildSheetAvailabilityReport({
    reqID: 'RQ-260531-004',
    results: [
      { 장비명: '소니 캠 AX-700', 수량: '1', 결과: '⚠️ 겹침(가용0)', 상세: '동일 시간 예약 있음' }
    ]
  }, {
    args: {
      예약자명: '최재원',
      장비: [{ 이름: '소니 캠 AX-700', 수량: 1 }]
    }
  });

  assert.equal(blocked.status, 'unavailable');
  assert.match(blocked.recommendedAction, /가능하다고 안내하지 말고/);
  assert.equal(blocked.suggestedReplyDraft, '', 'unavailable results also require a fresh Hermes decision');

  const setAvailable = buildSheetAvailabilityReport({
    reqID: 'RQ-260723-001',
    results: [
      { 장비명: '아마란 F21C', 수량: '1', 결과: '세트', 상세: '✅ 본체 가용3 (보유3)' },
      { 장비명: '패널 / 발라스터 / 연장라인 / AC라인 / 프레임대', 수량: '1', 결과: 'ℹ️ 기본구성', 상세: '세트 동봉품(개별 재고 미관리)' },
      { 장비명: '루버 / 실크1 / 실크2', 수량: '1', 결과: 'ℹ️ 기본구성', 상세: '세트 동봉품(개별 재고 미관리)' },
      { 장비명: 'C스탠드', 수량: '1', 결과: '✅ 가용15', 상세: '보유20, 최대동시5' },
      { 장비명: 'V마운트 배터리', 수량: '1', 결과: '✅ 가용44', 상세: '보유56, 최대동시12' }
    ]
  });
  assert.equal(setAvailable.status, 'available', '동봉품 정보행은 세트 전체 가용 판정을 unknown으로 만들면 안 된다');

  const setUnavailable = buildSheetAvailabilityReport({
    reqID: 'RQ-260723-002',
    results: [
      { 장비명: '아마란 F21C', 수량: '1', 결과: '세트', 상세: '❌ 본체 가용0 (보유3, 사용중3)' },
      { 장비명: '패널 / 발라스터 / 연장라인 / AC라인 / 프레임대', 수량: '1', 결과: 'ℹ️ 기본구성', 상세: '세트 동봉품(개별 재고 미관리)' }
    ]
  });
  assert.equal(setUnavailable.status, 'unavailable', '세트 헤더의 본체 불가 근거는 무시하면 안 된다');

  const unregistered = buildSheetAvailabilityReport({
    reqID: 'RQ-260823-001',
    results: [
      { 장비명: '캐논 RF 100-500', 수량: '1', 결과: '❓ 미등록 장비', 상세: '장비마스터/세트마스터에 없음' }
    ]
  });
  assert.equal(unregistered.status, 'unregistered');
  assert.match(unregistered.recommendedAction, /정확.*장비명.*가용.*재확인/);
  assert.doesNotMatch(unregistered.recommendedAction, /결과가 비어/);
});

test('buildHermesPostActionPrompt delegates result interpretation and reply prose to Hermes', () => {
  const prompt = buildHermesPostActionPrompt({
    job: { id: 'job-post-action', room_key: 'preview:hong', preview_text: '예약 가능할까요?' },
    initialDecision: completeSheetDecision(),
    sheetResult: {
      reqID: 'RQ-260724-001',
      results: [{ 장비명: '소니 FX3 바디세트', 수량: '1', 결과: '✅ 가용1', 상세: '예약 가능' }]
    },
    sheetPayload: {
      args: { 예약자명: '홍길동', 장비: [{ 이름: '소니 FX3 바디세트', 수량: 1 }] }
    }
  });

  assert.match(prompt, /POST-ACTION HERMES AI REASONING PASS/i);
  assert.match(prompt, /RQ-260724-001/);
  assert.match(prompt, /소니 FX3 바디세트/);
  assert.match(prompt, /outer code.*must not author customer-facing prose/is);
  assert.match(prompt, /"should_write_to_sheet": false/);
  assert.match(prompt, /"owner_case":/);
  assert.match(prompt, /replyMode="draft_only"/);
  assert.match(prompt, /owner_review_required.*true/is);
  assert.doesNotMatch(prompt, /may choose replyMode="auto_send"/);
  assert.match(prompt, /FINAL_JSON/);
});

test('buildHermesPostActionPrompt carries forward facts without duplicating bulky first-pass evidence', () => {
  const bulkyEvidence = `BULKY_EVIDENCE_${'x'.repeat(50000)}`;
  const prompt = buildHermesPostActionPrompt({
    job: { id: 'job-compact', room_key: 'preview:hong', preview_text: '예약 가능할까요?' },
    initialDecision: completeSheetDecision({
      customer: { name: '홍길동' },
      visible_messages_used: [{ sender: '홍길동', message: '예약 가능할까요?', time: '오후 1:00' }],
      follow_up_items: [{
        type: 'schedule_check',
        route: 'schedule',
        taskKey: 'compact-task',
        priority: 'high',
        status: 'open',
        title: '가용 확인',
        customer_name: '홍길동',
        summary: '가용 확인 필요',
        recommended_action: '시트 결과 확인',
        suggested_reply_draft: '',
        evidence: [bulkyEvidence],
        blocking_reason: null,
        due_hint: 'now'
      }]
    }),
    sheetResult: {
      reqID: 'RQ-260724-001',
      results: [{ 장비명: '소니 FX3 바디세트', 수량: '1', 결과: '✅ 가용1', 상세: '예약 가능' }]
    },
    sheetPayload: { args: { 예약자명: '홍길동', 장비: [{ 이름: '소니 FX3 바디세트', 수량: 1 }] } }
  });

  assert.doesNotMatch(prompt, /BULKY_EVIDENCE_/);
  assert.match(prompt, /compact-task/);
  assert.match(prompt, /RQ-260724-001/);
  assert.ok(prompt.length < 20000, `post-action prompt unexpectedly large: ${prompt.length}`);
});

test('validateAiPostActionDecisionContract prevents code-side or unsafe availability shortcuts', () => {
  const availableReport = {
    status: 'available',
    payload: { reqID: 'RQ-260724-001', status: 'available', results: [{ result: '✅ 가용1' }] }
  };
  assert.equal(validateAiPostActionDecisionContract(completePostActionDecision(), availableReport).valid, true);

  const rewritesSheet = completePostActionDecision({ should_write_to_sheet: true });
  const rewriteValidation = validateAiPostActionDecisionContract(rewritesSheet, availableReport);
  assert.equal(rewriteValidation.valid, false);
  assert.ok(rewriteValidation.errors.some((error) => error.includes('should_write_to_sheet must be false')));

  for (const status of ['available', 'warning', 'unavailable', 'unknown']) {
    const forcedAutoSend = validateAiPostActionDecisionContract(
      completePostActionDecision({
        owner_review_required: false,
        reply_decision: {
          replyMode: 'auto_send',
          text: status === 'unknown'
            ? '요청 접수했습니다. 재고 확인 후 바로 안내드릴게요.'
            : '확인 결과를 안내드립니다.',
          safetyClass: status === 'unknown' ? 'simple_ack' : 'authoritative_availability_answer'
        }
      }),
      { status, payload: { status, results: [] } }
    );
    assert.equal(forcedAutoSend.valid, false, `${status} schedule result must require owner review`);
    assert.ok(forcedAutoSend.errors.some((error) => error.includes('owner review')));
  }

  const missingScheduleTask = validateAiPostActionDecisionContract(
    completePostActionDecision({
      follow_up_items: [],
      reply_decision: { shouldCreateTask: false }
    }),
    availableReport
  );
  assert.equal(missingScheduleTask.valid, false);
  assert.ok(missingScheduleTask.errors.some((error) => error.includes('schedule follow-up')));
});

test('runHermesPostActionDecision returns a typed AI reconciliation over authoritative sheet facts', async () => {
  const outputs = [`FINAL_JSON\n\`\`\`json\n${JSON.stringify(completePostActionDecision())}\n\`\`\``];
  const prompts = [];
  const result = await runHermesPostActionDecision({
    config: { hermesCommand: 'fake-hermes', hermesTimeoutMs: 240000 },
    job: { id: 'job-post-action', room_key: 'preview:hong' },
    initialDecision: completeSheetDecision(),
    sheetResult: {
      reqID: 'RQ-260724-001',
      results: [{ 장비명: '소니 FX3 바디세트', 수량: '1', 결과: '✅ 가용1', 상세: '예약 가능' }]
    },
    sheetPayload: { args: { 예약자명: '홍길동', 장비: [{ 이름: '소니 FX3 바디세트', 수량: 1 }] } }
  }, {
    runHermesImpl: async (prompt) => {
      prompts.push(prompt);
      return outputs.shift();
    }
  });

  assert.equal(result.skipped, false);
  assert.equal(result.attempts, 1);
  assert.equal(result.decision.post_action_reconciled, true);
  assert.equal(result.decision.authoritative_sheet_result.status, 'available');
  assert.equal(result.decision.reply_decision.replyMode, 'draft_only');
  assert.equal(result.decision.owner_review_required, true);
  assert.match(prompts[0], /RQ-260724-001/);
});

test('suppressDecisionForUnreconciledSheetResult fails closed instead of sending stale AI prose', () => {
  const decision = suppressDecisionForUnreconciledSheetResult(
    completePostActionDecision(),
    { payload: { reqID: 'RQ-260724-001', status: 'available', results: [{ result: '✅ 가용1' }] } }
  );

  assert.equal(decision.post_action_reconciled, false);
  assert.equal(decision.authoritative_sheet_result.status, 'available');
  assert.equal(decision.suggested_reply_draft, '');
  assert.equal(decision.reply_decision.replyMode, 'no_reply');
  assert.equal(decision.reply_decision.safetyClass, 'no_send');
  assert.equal(canAutoSendCustomerAnswer(decision, { autoSendEnabled: true }).allowed, false);
});

test('fetchExistingConfirmRequestResultForDecision reads RQ result rows from 확인요청 search', async () => {
  const requested = [];
  const result = await fetchExistingConfirmRequestResultForDecision({
    gasApiUrl: 'https://gas.example/exec',
    sheetApiKey: 'secret',
    fetchImpl: async (url) => {
      requested.push(new URL(String(url)));
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          sheet: '확인요청',
          query: 'RQ-260531-003',
          headers: ['요청ID', '반출일', '반출시간', '반납일', '반납시간', '장비or세트명', '수량', '확인', '결과', '상세'],
          count: 2,
          results: [{
            row: 12,
            data: ['RQ-260531-003', '2026-05-30', '23:00', '2026-05-31', '23:00', '소니 캠 AX-700', '1', '', '✅ 가용1', '예약 가능']
          }, {
            row: 13,
            data: ['RQ-260531-003', '', '', '', '', '세트 기본 배터리', '2', '', 'ℹ️ 기본구성', '', '', '', '', '', '', '', '[세트]소니 캠 AX-700']
          }]
        })
      };
    }
  }, {
    reason: '기존 RQ 발견으로 중복 입력 방지: RQ-260531-003',
    existing_confirm_request_ids: ['RQ-260531-003']
  }, []);

  assert.equal(requested[0].searchParams.get('action'), 'search');
  assert.equal(requested[0].searchParams.get('sheet'), '확인요청');
  assert.equal(requested[0].searchParams.get('col'), 'A');
  assert.equal(requested[0].searchParams.get('query'), 'RQ-260531-003');
  assert.equal(result.reqID, 'RQ-260531-003');
  assert.equal(result.duplicate, true);
  assert.deepEqual(result.results, [
    { equipment: '소니 캠 AX-700', quantity: '1', result: '✅ 가용1', detail: '예약 가능' },
    { equipment: '세트 기본 배터리', quantity: '2', result: 'ℹ️ 기본구성', detail: '' }
  ]);
  assert.deepEqual(result.topLevelEquipment, [
    { 이름: '소니 캠 AX-700', 수량: 1 }
  ]);
});

test('fetchExistingConfirmRequestResultForDecision returns null when GAS has no exact RQ row', async () => {
  const result = await fetchExistingConfirmRequestResultForDecision({
    gasApiUrl: 'https://gas.example/exec',
    sheetApiKey: 'secret',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        sheet: '확인요청',
        query: 'RQ-260823-001',
        count: 0,
        results: []
      })
    })
  }, {
    existing_confirm_request_ids: ['RQ-260823-001']
  }, []);

  assert.equal(result, null);
});

test('fetchExistingConfirmRequestResultForDecision never infers RQ ids from prose', async () => {
  let fetches = 0;
  const result = await fetchExistingConfirmRequestResultForDecision({
    gasApiUrl: 'https://gas.example/exec',
    sheetApiKey: 'secret',
    fetchImpl: async () => {
      fetches += 1;
      throw new Error('must not fetch');
    }
  }, {
    reason: '기존 RQ-260531-003 발견',
    follow_up_items: [{ summary: 'RQ-260531-003 결과 확인' }]
  }, []);

  assert.equal(result, null);
  assert.equal(fetches, 0);
});

test('enrichFollowUpRowsWithSheetAvailability replaces inspect-RQ card with result-based report', () => {
  const rows = buildFollowUpRows({
    classification: 'reservation',
    confidence: 'high',
    customer: { name: '최재원' },
    follow_up_items: [{
      type: 'sheet_duplicate_check',
      route: 'schedule',
      priority: 'urgent',
      status: 'open',
      title: '최재원 AX-700 예약 가능 문의 응답 필요',
      customer_name: '최재원',
      summary: '확인요청 시트에는 이미 동일 고객/동일 반출일/동일 장비 RQ가 존재합니다.',
      recommended_action: '기존 확인요청 RQ의 확인 결과를 검토한 뒤 고객에게 가능 여부를 안내하세요.',
      suggested_reply_draft: '확인해보니 소니 캠 AX-700 해당 일정 예약 가능하십니다.',
      evidence: ['기존 RQ 발견']
    }]
  }, {
    id: '11111111-1111-4111-8111-111111111111',
    room_key: 'preview:choi'
  });

  const enriched = enrichFollowUpRowsWithSheetAvailability(rows, {
    reqID: 'RQ-260531-003',
    duplicate: true,
    results: [
      { 장비명: '소니 캠 AX-700', 수량: '1', 결과: '⚠️ 겹침(가용0)', 상세: '기존 예약과 겹침' }
    ]
  }, {
    args: {
      예약자명: '최재원',
      반출일: '2026-05-30',
      반출시간: '23:00',
      반납일: '2026-05-31',
      반납시간: '23:00',
      장비: [{ 이름: '소니 캠 AX-700', 수량: 1 }]
    }
  }, { classification: 'reservation', confidence: 'high', customer: { name: '최재원' } }, {
    id: '11111111-1111-4111-8111-111111111111',
    room_key: 'preview:choi'
  });

  assert.equal(enriched.length, 1);
  assert.equal(enriched[0].type, 'sheet_duplicate_check');
  assert.equal(enriched[0].payload.follow_up_route, 'schedule');
  assert.match(enriched[0].summary, /RQ-260531-003/);
  assert.match(enriched[0].recommended_action, /가능하다고 안내하지 말고/);
  assert.match(enriched[0].evidence.join('\n'), /⚠️ 겹침\(가용0\)/);
  assert.equal(enriched[0].suggested_reply_draft, '', 'stale AI prose must be cleared after authoritative availability changes');
});

test('enrichFollowUpRowsWithSheetAvailability handles duplicate RQ result without sheet payload', () => {
  const enriched = enrichFollowUpRowsWithSheetAvailability([], {
    reqID: 'RQ-260601-001',
    duplicate: true,
    results: [
      { 장비명: '소니 FX3 바디세트', 수량: '1', 결과: '✅ 가용1', 상세: '예약 가능' }
    ]
  }, null, { classification: 'reservation', confidence: 'high', customer: { name: '정민주' } }, {
    id: '22222222-2222-4222-8222-222222222222',
    room_key: 'preview:jung'
  });

  assert.equal(enriched.length, 1);
  assert.equal(enriched[0].customer_name, '정민주');
  assert.match(enriched[0].summary, /RQ-260601-001/);
  assert.match(enriched[0].evidence.join('\n'), /✅ 가용1/);
  assert.equal(enriched[0].payload.sheet_request, null);
  assert.equal(enriched[0].suggested_reply_draft, '', 'programmatic availability rows must not synthesize replies');
});

test('enrichFollowUpRowsWithSheetAvailability preserves post-action Hermes semantics while attaching facts', () => {
  const postDecision = {
    ...completePostActionDecision({
      follow_up_items: [{
        ...completePostActionDecision().follow_up_items[0],
        recommended_action: 'Hermes가 전체 결과를 보고 예약 진행 의사를 물으라고 판단했습니다.',
        suggested_reply_draft: '요청하신 전체 장비가 가능합니다. 이 일정으로 예약 진행해드릴까요?'
      }]
    }),
    post_action_reconciled: true,
    authoritative_sheet_result: { status: 'available' }
  };
  const rows = buildFollowUpRows(postDecision, { id: 'job-post', room_key: 'preview:hong' });
  const enriched = enrichFollowUpRowsWithSheetAvailability(rows, {
    reqID: 'RQ-260724-001',
    results: [{ 장비명: '소니 FX3 바디세트', 수량: '1', 결과: '✅ 가용1', 상세: '예약 가능' }]
  }, null, postDecision, { id: 'job-post', room_key: 'preview:hong' });

  assert.equal(enriched.length, 1);
  assert.equal(enriched[0].recommended_action, 'Hermes가 전체 결과를 보고 예약 진행 의사를 물으라고 판단했습니다.');
  assert.equal(enriched[0].suggested_reply_draft, '요청하신 전체 장비가 가능합니다. 이 일정으로 예약 진행해드릴까요?');
  assert.equal(enriched[0].payload.sheet_availability.status, 'available');
  assert.match(enriched[0].evidence.join('\n'), /✅ 가용1/);
});

test('extractConfirmRequestIds finds unique RQ ids in AI decisions and rows', () => {
  assert.deepEqual(extractConfirmRequestIds({
    reason: '기존 RQ-260531-003 발견',
    rows: [{ summary: '다시 RQ-260531-003 / 다른 RQ-260601-001' }]
  }), ['RQ-260531-003', 'RQ-260601-001']);
});

test('buildSheetFailureFollowUpRows creates actionable cards for validation errors and suppresses duplicates', () => {
  const decision = {
    classification: 'reservation',
    customer: { name: '박정민' }
  };
  const job = {
    id: '11111111-1111-4111-8111-111111111111',
    room_key: 'preview:park'
  };
  const sheetPayload = {
    args: {
      반출일: '2026-04-31',
      반출시간: '12:30',
      반납일: '2026-05-01',
      반납시간: '12:30',
      예약자명: '박정민',
      장비: [{ 이름: '어퓨쳐 600C', 수량: 2 }]
    }
  };
  const rows = buildSheetFailureFollowUpRows(decision, job, {
    success: false,
    error_type: 'sheet_validation',
    error: '셀 B52에 입력한 데이터가 이 셀에 설정된 데이터 확인 규칙을 위반했습니다.'
  }, sheetPayload);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, 'reservation_review');
  assert.equal(rows[0].priority, 'urgent');
  assert.equal(rows[0].decision_classification, 'sheet_write_rejected');
  assert.match(rows[0].summary, /GAS가 확인요청 입력을 거절/);
  assert.match(rows[0].evidence.join('\n'), /2026-04-31/);
  assert.equal(rows[0].suggested_reply_draft, '', 'deterministic failure plumbing must not author customer prose');

  assert.deepEqual(buildSheetFailureFollowUpRows(decision, job, {
    success: false,
    error_type: 'duplicate_request',
    error: '중복 요청: 동일 건이 이미 예약 등록되어 있습니다'
  }, sheetPayload), []);
});

test('buildFollowUpRows maps AI-decided follow-up items for remote dashboard', () => {
  const rows = buildFollowUpRows({
    classification: 'price',
    confidence: 'medium',
    customer: { name: '홍길동' },
    latest_customer_message_cluster: '견적서 받을 수 있을까요?',
    visible_messages_used: [
      { sender: '홍길동', message: '견적서 받을 수 있을까요?', time: '오후 3:10' }
    ],
    follow_up_items: [{
      type: 'quote_send',
      route: 'document',
      taskKey: 'fx3_quote_send',
      priority: 'high',
      status: 'open',
      title: 'FX3 견적서 발송',
      customer_name: '홍길동',
      summary: '고객이 FX3 견적서를 요청함',
      recommended_action: '스케줄과 가격 확인 후 견적서 발송',
      suggested_reply_draft: '감독님, 확인 후 견적서 보내드리겠습니다.',
      evidence: ['고객: 견적서 받을 수 있을까요?'],
      due_hint: 'today'
    }]
  }, { id: '11111111-1111-4111-8111-111111111111', room_key: 'room-label:홍길동' });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, 'quote_send');
  assert.equal(rows[0].priority, 'high');
  assert.equal(rows[0].customer_name, '홍길동');
  assert.equal(rows[0].job_id, '11111111-1111-4111-8111-111111111111');
  assert.equal(rows[0].decision_classification, 'price');
  assert.deepEqual(rows[0].evidence, ['고객: 견적서 받을 수 있을까요?']);
  assert.equal(rows[0].payload.latest_customer_message_cluster, '견적서 받을 수 있을까요?');
  assert.equal(rows[0].payload.visible_messages_used[0].message, '견적서 받을 수 있을까요?');
  assert.match(rows[0].follow_up_key, /^room-label:홍길동:홍길동:quote_send:/);
});

test('AI-declared unresolved work survives a later staff acknowledgement', () => {
  const rows = buildFollowUpRows({
    classification: 'faq',
    confidence: 'high',
    customer: { name: 'Customer' },
    latest_customer_message_cluster: 'An earlier customer question.',
    latest_staff_message: '네네',
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: false
    },
    follow_up_items: [{
      type: 'reservation_review',
      route: 'schedule',
      taskKey: 'unresolved_rental_dates',
      requiresHumanAction: true,
      actionFamily: 'reservation_change',
      businessKey: 'rq:RQ-260908-001',
      priority: 'normal',
      status: 'open',
      title: '대여 일정 확인',
      summary: '직원의 응답은 다른 질문에 대한 답변이며 대여 일정은 미정입니다.'
    }]
  }, { room_key: 'chat:staff-latest' });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].payload.requires_human_action, true);
  assert.equal(rows[0].payload.action_family, 'reservation_change');
  assert.equal(buildCanonicalFollowUpCases({customer:{name:'Customer'},
    safety_checks:{latest_customer_message_after_last_staff_reply:false},
    reply_decision:{replyMode:'no_reply',shouldCreateTask:true}}, {room_key:'chat:staff-latest'}, rows).length,1);
});

test('routeFollowUpToSlack maps follow-up types to the agent channels', () => {
  assert.deepEqual(routeFollowUpToSlack({ type: 'reservation_review' }), { route: 'schedule', channel: '스케쥴-agent' });
  assert.deepEqual(routeFollowUpToSlack({ type: 'quote_send' }), { route: 'document', channel: '서류발송-agent' });
  assert.deepEqual(routeFollowUpToSlack({ type: 'payment_check' }), { route: 'settlement', channel: '정산-agent' });
  assert.deepEqual(routeFollowUpToSlack({ type: 'reply_needed' }), { route: 'other', channel: '기타문의' });
  assert.deepEqual(routeFollowUpToSlack({ type: 'damage_repair' }), { route: 'inventory', channel: '재고관리-agent' });
});

test('routeFollowUpToSlack follows the explicit Hermes route and never scans prose to change it', () => {
  assert.deepEqual(routeFollowUpToSlack({
    type: 'reply_needed',
    summary: '견적서와 세금계산서라는 단어가 있지만 일반 문의입니다.',
    payload: { follow_up_route: 'other' }
  }), { route: 'other', channel: '기타문의' });
  assert.deepEqual(routeFollowUpToSlack({
    type: 'reply_needed',
    summary: '문서라는 단어가 반복됩니다. 견적서 견적서.',
    payload: { follow_up_route: 'schedule' }
  }), { route: 'schedule', channel: '스케쥴-agent' });
});

test('routeFollowUpToSlack keeps operational follow-ups out of document channel despite document words', () => {
  assert.deepEqual(routeFollowUpToSlack({
    type: 'damage_repair',
    title: '이기욱 파손 건 및 견적서 확인 후속',
    summary: '파손 확인과 견적서 금액 대조가 함께 필요합니다.'
  }), { route: 'inventory', channel: '재고관리-agent' });

  assert.deepEqual(routeFollowUpToSlack({
    type: 'completed_log',
    title: '박정우 6/10 예약 확정 건 확인요청 입력 필요',
    summary: '확인요청 입력 후 처리 완료 기록',
    payload: { follow_up_route: 'schedule' }
  }), { route: 'schedule', channel: '스케쥴-agent' });

  assert.deepEqual(routeFollowUpToSlack({
    type: 'completed_log',
    title: '이기욱 파손 건 및 견적서 확인 후속',
    summary: '파손 확인 후 완료 기록',
    payload: { follow_up_route: 'inventory' }
  }), { route: 'inventory', channel: '재고관리-agent' });

  assert.deepEqual(routeFollowUpToSlack({
    type: 'price_review',
    title: '박용배 견적 및 방문시간 답변 필요',
    summary: '고객이 방문 준비물과 금액을 물었습니다.'
  }), { route: 'other', channel: '기타문의' });
});

test('routeFollowUpToSlack routes an AI-explicit document card to the document channel', () => {
  assert.deepEqual(routeFollowUpToSlack({
    type: 'reply_needed',
    title: '하현준 사업자등록증·통장사본 전달 요청',
    summary: '고객이 사업자등록증과 통장사본 전달을 요청했습니다.',
    payload: { follow_up_route: 'document' }
  }), { route: 'document', channel: '서류발송-agent' });
});

test('routeFollowUpToSlack sends an AI-explicit reservation reply card to schedule agent', () => {
  assert.deepEqual(routeFollowUpToSlack({
    type: 'reply_needed',
    title: '이기욱 예약 후보 확인 필요',
    summary: '고객이 6/3~6/4 장비 예약 진행을 요청했습니다.',
    payload: { follow_up_route: 'schedule' }
  }), { route: 'schedule', channel: '스케쥴-agent' });
});

test('routeFollowUpToSlack keeps 확인요청 누락 recovery cards in schedule agent', () => {
  assert.deepEqual(routeFollowUpToSlack({
    type: 'reply_needed',
    title: 'ᄀ김준우 1 넵 그럼 예약부탁드립니다 자동 처리 확인 필요',
    summary: "채팅목록에는 '넵 그럼 예약부탁드립니다'가 보이나 실제 채팅방 맥락을 열어 확인하지 못했습니다.",
    recommended_action: '카카오 채팅방을 직접 열어 원문을 확인하고, 확인요청/계약마스터에 이미 처리됐는지 대조하세요. 누락이면 확인요청 입력 또는 답변을 처리하세요.',
    payload: { follow_up_route: 'schedule' }
  }), { route: 'schedule', channel: '스케쥴-agent' });
});

test('routeFollowUpToSlack keeps target Kakao mismatch diagnostics out of settlement despite payment preview text', () => {
  assert.deepEqual(routeFollowUpToSlack({
    type: 'reply_needed',
    title: '대상 카카오 대화 확인 불가',
    summary: "고객 요청: 헉 저는 최근에 메모리 빌린적이 없습니다. 잡 프리뷰는 '입금드릴게요!! 오전09:34'였지만 현재 열린 카카오 대화는 김나영 채팅이며 해당 메시지가 보이지 않았습니다.",
    recommended_action: '짧게 답변',
    evidence: [
      '고객: 헉 저는 최근에 메모리 빌린적이 없습니다',
      '직원: 죄송합니다. 감독님! 동명이인이어서 잘못 연락 드렸습니다!'
    ]
  }), { route: 'other', channel: '기타문의' });
});

test('routeFollowUpToSlack keeps reservation cards in schedule route even when evidence mentions 계약마스터', () => {
  assert.deepEqual(routeFollowUpToSlack({
    type: 'reservation_review',
    title: '김정혜 DJI 무선마이크 당일 예약 확인요청 입력 및 18시 수령 안내',
    summary: '확인요청 RQ-260609-004 가용확인 결과: DJI 마이크 미니2 x1: 세트',
    recommended_action: '기존 RQ 기준으로 처리하고 내부 등록/가용확인 상태를 확인하세요.',
    evidence: [
      '카카오 화면: 고객이 DJI 무선마이크 예약 정보를 제공',
      '계약마스터 조회: 거래ID 260609-005, 김정혜, 예약 상태',
      '스케줄상세 조회: 거래ID 260609-005, DJI 마이크 미니2, 상태 대기'
    ]
  }), { route: 'schedule', channel: '스케쥴-agent' });
});

test('buildSlackFollowUpMessage includes action buttons and deduplicated automation-style summary', () => {
  const message = buildSlackFollowUpMessage({
    id: 'follow-1',
    type: 'reservation_review',
    priority: 'urgent',
    status: 'open',
    title: '최재원 AX-700 예약 가능 문의',
    customer_name: '최재원',
    summary: '고객이 5/30 23:00~5/31 23:00 AX-700 가능 여부를 문의했습니다.',
    recommended_action: '확인요청 결과가 ✅ 가용이면 가능 안내 후 예약 진행 여부를 확인하세요.',
    suggested_reply_draft: '확인해보니 해당 일정 예약 가능하십니다.',
    evidence: ['확인요청 RQ-260531-003: ✅ 가용1'],
    payload: {
      sheet_request: {
        반출일: '2026-05-30',
        반출시간: '23:00',
        반납일: '2026-05-31',
        반납시간: '23:00',
        장비: [{ 이름: '소니 캠 AX-700', 수량: 1 }]
      },
      sheet_availability: {
        reqID: 'RQ-260531-003',
        status: 'available',
        duplicate: true,
        results: [{ equipment: '소니 캠 AX-700', quantity: '1', result: '✅ 가용1', detail: '예약 가능' }]
      },
      visible_messages_used: [
        { sender: '최재원', message: '소니 캠 AX-700 5월30일 밤부터 31일 밤까지 가능할까요?', time: '오후 5:01' },
        { sender: '빌리지님', message: '확인해보겠습니다.', time: '오후 5:02' }
      ]
    }
  });

  assert.equal(message.channel, '스케쥴-agent');
  assert.match(JSON.stringify(message.blocks), /village_followup_send/);
  assert.match(JSON.stringify(message.blocks), /village_followup_edit_send/);
  assert.match(JSON.stringify(message.blocks), /village_followup_status_done/);
  assert.match(JSON.stringify(message.blocks), /처리 요약/);
  assert.match(JSON.stringify(message.blocks), /⚠️ 현재 상태/);
  assert.match(JSON.stringify(message.blocks), /🧩 처리 내용/);
  assert.match(JSON.stringify(message.blocks), /🎒 장비 \/ 📅 기간/);
  assert.match(JSON.stringify(message.blocks), /➡️ 내가 할 일/);
  assert.match(JSON.stringify(message.blocks), /고객 요청/);
  assert.doesNotMatch(JSON.stringify(message.blocks), /근거/);
  assert.doesNotMatch(JSON.stringify(message.blocks), /추천 조치/);
  assert.doesNotMatch(JSON.stringify(message.blocks), /라우팅/);
  assert.doesNotMatch(JSON.stringify(message.blocks), /Agent 호출/);
  assert.doesNotMatch(JSON.stringify(message.blocks), /헤이빌리/);
  assert.match(JSON.stringify(message.blocks), /RQ-260531-003/);
  assert.match(JSON.stringify(message.blocks), /소니 캠 AX-700 x1: ✅ 가용1/);
  assert.match(JSON.stringify(message.blocks), /가능 안내 후 예약 진행 여부 확인/);
  assert.equal((JSON.stringify(message.blocks).match(/최재원/g) || []).length, 1);
  assert.equal((JSON.stringify(message.blocks).match(/예약 후보 확인/g) || []).length, 1);
  assert.equal((JSON.stringify(message.blocks).match(/RQ-260531-003/g) || []).length, 1);
  assert.doesNotMatch(JSON.stringify(message.blocks), /버튼 동작/);
  assert.doesNotMatch(JSON.stringify(message.blocks), /현재 초안으로 카카오 발송 요청/);
  assert.doesNotMatch(JSON.stringify(message.blocks), /대시보드/);
  assert.doesNotMatch(JSON.stringify(message.blocks), /\\n  /);
});

test('manual task card leads with one concrete action and never mentions or sends to a customer', () => {
  const message = buildSlackManualTaskMessage({
    id: 'manual-1',
    type: 'tax_invoice',
    customer_name: '윤영준',
    title: '260729-001 세금계산서 발행',
    summary: '고객이 사업자번호 2973501207로 세금계산서를 요청했습니다.',
    recommended_action: '사업자번호 2973501207로 세금계산서를 발행하세요.',
    suggested_reply_draft: '발행해드리겠습니다.',
    evidence: ['거래 260729-001 · VAT 포함 84,700원', '오늘 15시 방문 예정', 'Agent 호출 17회'],
    payload: {
      card_kind: 'follow_up_task',
      requires_human_action: true,
      action_family: 'invoice_issue',
      business_object_key: 'trade:260729-001'
    }
  }, {
    route: { route: 'follow_up', channel: 'C0BMNJY7H8D' },
    config: { slackMentionUserIds: ['U03EB8L0QDR'] }
  });

  const rendered = JSON.stringify(message.blocks);
  const sections = message.blocks.filter((block) => block.type === 'section');
  const metadata = message.blocks.find((block) => block.type === 'context');
  assert.equal(message.channel, 'C0BMNJY7H8D');
  assert.match(metadata.elements[0].text, /고객.*윤영준/);
  assert.match(metadata.elements[0].text, /대상.*260729-001/);
  assert.match(sections[0].text.text, /내가 할 일/);
  assert.match(sections[0].text.text, /2973501207로 세금계산서를 발행하세요/);
  assert.match(rendered, /세금계산서/);
  assert.match(rendered, /84,700원/);
  assert.match(rendered, /village_followup_status_in_progress/);
  assert.match(rendered, /village_followup_status_done/);
  assert.match(rendered, /village_followup_status_dismissed/);
  assert.doesNotMatch(rendered, /발행해드리겠습니다|village_followup_send|village_followup_edit_send/);
  assert.doesNotMatch(rendered, /처리 요약|현재 상태|처리 내용|권장 조치|Agent 호출/);
  assert.doesNotMatch(rendered, /<@U03EB8L0QDR>/);
  assert.doesNotMatch(message.text, /<@U03EB8L0QDR>/);
  assert.ok(message.text.length <= 40);
});

test('manual task card escapes action and fact text exactly once', () => {
  const message = buildSlackManualTaskMessage({
    id: 'manual-escape-1',
    recommended_action: 'Review A & B <today>',
    evidence: ['Fact A & B <today>'],
    payload: {
      requires_human_action: true,
      action_family: 'invoice_issue'
    }
  }, {
    route: { route: 'follow_up', channel: 'C0BMNJY7H8D' }
  });

  const rendered = JSON.stringify(message.blocks);
  assert.match(rendered, /Review A &amp; B &lt;today&gt;/);
  assert.match(rendered, /Fact A &amp; B &lt;today&gt;/);
  assert.doesNotMatch(rendered, /&amp;amp;|&amp;lt;|&amp;gt;/);
});

test('manual task card uses 업무 대상 확인 when no business object or customer is available', () => {
  const message = buildSlackManualTaskMessage({}, {
    route: { route: 'follow_up', channel: 'C0BMNJY7H8D' }
  });

  assert.equal(message.blocks[0].text.text, '업무 확인 · 업무 대상 확인');
  assert.match(message.text, /업무 대상 확인/);
});

test('manual task card preserves safe non-trade business object targets', () => {
  const cases = [
    ['request:RQ-260804-001', '요청 RQ-260804-001'],
    ['equipment:sony-fx3', '장비 sony-fx3'],
    ['task:quote-review', '업무 quote-review']
  ];

  for (const [businessObjectKey, expectedTarget] of cases) {
    const message = buildSlackManualTaskMessage({
      id: `manual-${businessObjectKey}`,
      customer_name: '윤영준',
      recommended_action: '대상을 확인하세요.',
      payload: {
        requires_human_action: true,
        action_family: 'inventory_check',
        business_object_key: businessObjectKey
      }
    }, { route: { route: 'follow_up', channel: 'C0BMNJY7H8D' } });

    const metadata = message.blocks.find((block) => block.type === 'context');
    assert.match(message.blocks[0].text.text, new RegExp(expectedTarget));
    assert.match(metadata.elements[0].text, new RegExp(expectedTarget));
    assert.match(message.text, new RegExp(expectedTarget));
  }
});

test('manual task plain-text header keeps customer ampersands readable while fallback escapes them', () => {
  const message = buildSlackManualTaskMessage({
    id: 'manual-plain-text-customer',
    customer_name: 'A & B',
    recommended_action: '업무를 확인하세요.',
    payload: { requires_human_action: true, action_family: 'document_approval' }
  }, { route: { route: 'follow_up', channel: 'C0BMNJY7H8D' } });

  assert.match(message.blocks[0].text.text, /A & B/);
  assert.match(message.text, /A &amp; B/);
  assert.doesNotMatch(message.blocks[0].text.text, /&amp;/);
  assert.doesNotMatch(message.text, /&amp;amp;/);
});

test('manual task fallback escapes customer-derived Slack mentions without changing its plain-text header', () => {
  const message = buildSlackManualTaskMessage({
    customer_name: '<@U03EB8L0QDR>',
    payload: { requires_human_action: true, action_family: 'document_approval' }
  }, { route: { route: 'follow_up', channel: 'C0BMNJY7H8D' } });

  assert.match(message.blocks[0].text.text, /<@U03EB8L0QDR>/);
  assert.doesNotMatch(message.blocks[0].text.text, /&lt;/);
  assert.doesNotMatch(message.text, /<@/);
  assert.match(message.text, /&lt;@U03EB8L0QDR&gt;/);
  assert.doesNotMatch(message.text, /&amp;amp;|&amp;lt;|&amp;gt;/);
  assert.ok(message.text.length <= 40);
});

test('inquiry card is a minimal Kakao pointer with an auto-reply check only', () => {
  const latest = '오늘 입금확인증 보내주시면 감사하겠습니다.';
  const draft = '입금확인증 요청을 확인해 접수하겠습니다.';
  const base = {
    id: 'inquiry-1', type: 'customer_inquiry', customer_name: '김영준',
    summary: latest,
    recommended_action: '직원 처리가 필요한 요청입니다. 다음 문장은 표시하지 않습니다.',
    suggested_reply_draft: draft,
    evidence: ['거래 260729-001 · VAT 포함 84,700원', 'worker.mjs:5800']
  };
  const options = {
    route: { route: 'inquiry', channel: 'C0BMRVDP2Q2' },
    config: { slackFollowUpChannel: 'C0BMNJY7H8D', slackMentionUserIds: ['U03EB8L0QDR'] }
  };
  const unanswered = buildSlackInquiryMessage({
    ...base,
    payload: { card_kind: 'inquiry_case', latest_customer_message_cluster: latest }
  }, options);
  const autoReplied = buildSlackInquiryMessage({
    ...base,
    payload: { card_kind: 'inquiry_case', latest_customer_message_cluster: latest, auto_reply_sent: true }
  }, options);

  const rendered = JSON.stringify(unanswered.blocks);
  assert.match(rendered, /카톡 채널 관리자에서 확인하세요/);
  assert.match(rendered, /📩 AI 응답 없음/);
  assert.match(JSON.stringify(autoReplied.blocks), /✅ AI 자동응답 보냄/);
  assert.doesNotMatch(rendered, /오늘 입금확인증 보내주시면 감사하겠습니다\./);
  assert.doesNotMatch(rendered, /AI 판단|직원 처리가 필요한 요청입니다|거래 260729-001/);
  assert.doesNotMatch(rendered, /입금확인증 요청을 확인해 접수하겠습니다\./);
  assert.doesNotMatch(rendered, /village_followup_send|village_followup_edit_send|답변 초안|답변 작성/);
  assert.match(rendered, /village_followup_status_done/);
  assert.match(rendered, /village_followup_open_kakao_manager/);
  assert.match(rendered, /business\.kakao\.com/);
  assert.doesNotMatch(rendered, /village_followup_open_manual_channel/);
  assert.doesNotMatch(rendered, /worker\.mjs|처리 요약|<@U03EB8L0QDR>/);
  assert.equal(unanswered.channel, 'C0BMRVDP2Q2');
  assert.match(autoReplied.text, /AI 응답됨/);
  assert.ok(unanswered.text.length <= 40);
});

test('inquiry fallback never replays the latest customer message or raw mentions', () => {
  const message = buildSlackInquiryMessage({
    customer_name: '고객',
    payload: {
      card_kind: 'inquiry_case',
      latest_customer_message_cluster: '<@U03EB8L0QDR> 확인 부탁드립니다.'
    }
  }, { route: { route: 'inquiry', channel: 'C0BMRVDP2Q2' } });

  assert.match(message.blocks[0].text.text, /고객/);
  assert.doesNotMatch(message.blocks[0].text.text, /&amp;/);
  assert.doesNotMatch(message.text, /<@|U03EB8L0QDR|확인 부탁드립니다/);
  assert.match(message.text, /카톡 확인/);
  assert.ok(message.text.length <= 40);
});

test('inquiry cards never render drafts or reply controls regardless of draft shape', () => {
  const rows = [
    {
      id: 'inquiry-empty', customer_name: '김정희', recommended_action: '답변 검토가 필요',
      payload: { card_kind: 'inquiry_case', latest_customer_message_cluster: '일정 확인 부탁드립니다.' }
    },
    {
      id: 'inquiry-failure', customer_name: '고객명 확인 필요', suggested_reply_draft: '잠시만 기다려주세요.',
      payload: { card_kind: 'inquiry_case', failure_kind: 'worker_error', latest_customer_message_cluster: '확인 필요' }
    },
    {
      id: 'inquiry-long', customer_name: '박정수',
      suggested_reply_draft: '첫째 줄\n둘째 줄\n보이면 안 되는 셋째 줄',
      payload: { card_kind: 'inquiry_case', latest_customer_message_cluster: '확인 부탁드립니다.' }
    }
  ];
  for (const row of rows) {
    const message = buildSlackInquiryMessage(row, { route: { route: 'inquiry', channel: 'C0BMRVDP2Q2' } });
    const rendered = JSON.stringify(message.blocks);
    assert.doesNotMatch(rendered, /잠시만 기다려주세요|첫째 줄|둘째 줄|보이면 안 되는 셋째 줄/);
    assert.doesNotMatch(rendered, /village_followup_send|village_followup_edit_send|답변 초안|답변 작성/);
    const actions = message.blocks.find((block) => block.type === 'actions');
    assert.deepEqual(
      actions.elements.map((element) => element.action_id),
      ['village_followup_status_done', 'village_followup_open_kakao_manager']
    );
  }
});

test('production inquiry constructor never replays customer text or evidence on the minimal card', () => {
  const latest = '현금영수증 부탁드립니다.';
  const row = buildInquiryCaseRow({
    customer: { name: 'A & B' },
    latest_customer_message_cluster: latest,
    recommended_action: '직원 처리가 필요합니다.'
  }, { room_key: 'chat:inquiry-evidence' }, [{
    customer_name: 'A & B',
    recommended_action: '직원 처리가 필요합니다.',
    evidence: [`고객: ${latest}`, `A & B: ${latest}`, '거래 260804-001 · 84,700원']
  }]);

  const message = buildSlackInquiryMessage(row, {
    route: { route: 'inquiry', channel: 'C0BMRVDP2Q2' }
  });
  const rendered = JSON.stringify(message.blocks);

  assert.doesNotMatch(rendered, /현금영수증 부탁드립니다\.|거래 260804-001/);
  assert.match(rendered, /카톡 채널 관리자에서 확인하세요/);
  assert.match(message.blocks[0].text.text, /A & B/);
  assert.doesNotMatch(message.blocks[0].text.text, /&amp;/);
  assert.match(message.text, /A &amp; B/);
  assert.doesNotMatch(message.text, /&amp;amp;/);
});

test('buildSlackFollowUpMessage delegates two-channel cards and honors configured mentions', () => {
  const inquiry = buildSlackFollowUpMessage({
    id: 'inquiry-1', customer_name: '윤영준', type: 'customer_inquiry',
    payload: { card_kind: 'inquiry_case', latest_customer_message_cluster: '현금영수증 부탁드립니다.' }
  }, {
    route: { route: 'inquiry', channel: 'CINQUIRY' },
    config: { slackMentionUserIds: ['U03EB8L0QDR'] }
  });
  const manual = buildSlackFollowUpMessage({
    id: 'manual-1', customer_name: '윤영준', type: 'tax_invoice', recommended_action: '세금계산서를 발행하세요.',
    payload: { card_kind: 'follow_up_task', requires_human_action: true, action_family: 'invoice_issue' }
  }, {
    route: { route: 'follow_up', channel: 'CFOLLOWUP' },
    config: { slackMentionUserIds: ['U03EB8L0QDR'] }
  });

  assert.match(JSON.stringify(inquiry.blocks), /카톡 채널 관리자에서 확인하세요/);
  assert.match(JSON.stringify(manual.blocks), /내가 할 일/);
  assert.match(JSON.stringify(inquiry.blocks), /<@U03EB8L0QDR>/);
  assert.match(inquiry.text, /<@U03EB8L0QDR>/);
  assert.match(JSON.stringify(manual.blocks), /<@U03EB8L0QDR>/);
  assert.match(manual.text, /<@U03EB8L0QDR>/);
});

test('follow-up case renders the current internal step without reply controls', () => {
  const row = {
    id: 'case-1', customer_name: '김영준', suggested_reply_draft: '완료되었습니다.',
    payload: {
      card_kind: 'follow_up_case', owner_channel: 'follow_up', phase: 'internal_action', state_version: 7,
      steps: [
        { step_key: 'invoice', action_family: 'invoice_issue', action: '세금계산서를 발행하세요.', status: 'pending' },
        { step_key: 'reply', action_family: 'reservation_change', action: '예약을 수정하세요.', status: 'pending' }
      ]
    }
  };
  const message = buildSlackFollowUpCaseMessage(row, { config: { slackFollowUpChannel: '후속업무', slackInquiryChannel: '카카오톡문의' } });
  const rendered = JSON.stringify(message);
  const actions = message.blocks.find((block) => block.type === 'actions').elements;

  assert.equal(message.channel, '후속업무');
  assert.match(rendered, /1\/2/);
  assert.match(rendered, /세금계산서를 발행하세요/);
  assert.match(rendered, /village_followup_step_done/);
  assert.doesNotMatch(rendered, /village_followup_send|village_followup_edit_send/);
  assert.deepEqual(JSON.parse(actions.find((element) => element.action_id === 'village_followup_step_done').value), { id: 'case-1', state_version: 7 });
  assert.doesNotMatch(rendered, /<@/);
});

test('follow-up case becomes a minimal Kakao pointer after internal steps complete', () => {
  const row = {
    id: 'case-1', customer_name: '김영준', suggested_reply_draft: '발행이 완료되었습니다.',
    payload: {
      card_kind: 'follow_up_case', owner_channel: 'follow_up', phase: 'customer_reply', state_version: 8,
      steps: [{ step_key: 'invoice', action_family: 'invoice_issue', action: '발행', status: 'done' }]
    }
  };
  const message = buildSlackFollowUpCaseMessage(row, { config: { slackFollowUpChannel: '후속업무', slackInquiryChannel: '카카오톡문의' } });
  const rendered = JSON.stringify(message);
  const actions = message.blocks.find((block) => block.type === 'actions').elements;

  assert.equal(message.channel, '후속업무');
  assert.match(rendered, /카톡 채널 관리자에서 확인하세요/);
  assert.doesNotMatch(rendered, /발행이 완료되었습니다|village_followup_send|village_followup_edit_send|답변 초안/);
  assert.match(rendered, /village_followup_reply_not_needed/);
  assert.match(rendered, /village_followup_open_kakao_manager/);
  assert.doesNotMatch(rendered, /village_followup_status_done/);
  assert.deepEqual(JSON.parse(actions.find((element) => element.action_id === 'village_followup_reply_not_needed').value), { id: 'case-1', state_version: 8 });
  assert.doesNotMatch(rendered, /<@/);
});

test('every canonical card button carries the case id and state version', () => {
  const config = { slackFollowUpChannel: '후속업무', slackInquiryChannel: '카카오톡문의' };
  const internal = buildSlackFollowUpCaseMessage({
    id: 'case-buttons', customer_name: 'Kim',
    payload: {
      card_kind: 'follow_up_case', owner_channel: 'follow_up', phase: 'internal_action', state_version: 11,
      steps: [{ step_key: 'one', action: 'Do work', status: 'pending' }]
    }
  }, { config });
  const reply = buildSlackFollowUpCaseMessage({
    id: 'case-buttons', customer_name: 'Kim', suggested_reply_draft: 'Reply now.',
    payload: {
      card_kind: 'follow_up_case', owner_channel: 'follow_up', phase: 'customer_reply', state_version: 11,
      steps: [{ step_key: 'one', action: 'Do work', status: 'done' }]
    }
  }, { config });
  const buttons = [...internal.blocks, ...reply.blocks]
    .filter((block) => block.type === 'actions')
    .flatMap((block) => block.elements);

  assert.deepEqual(buttons.map((button) => button.action_id).sort(), [
    'village_followup_open_kakao_manager',
    'village_followup_reply_not_needed',
    'village_followup_status_dismissed',
    'village_followup_status_in_progress',
    'village_followup_step_done'
  ]);
  for (const button of buttons) {
    assert.deepEqual(JSON.parse(button.value), { id: 'case-buttons', state_version: 11 });
  }
});

test('reply phase without a draft stays a minimal Kakao pointer', () => {
  const message = buildSlackFollowUpCaseMessage({
    id: 'case-no-draft', customer_name: 'Lee', suggested_reply_draft: '',
    recommended_action: 'Issue the invoice before replying.', evidence: ['trade 260804-001'],
    payload: {
      card_kind: 'follow_up_case', owner_channel: 'follow_up', phase: 'customer_reply', state_version: 4,
      latest_customer_message_cluster: 'Please issue the invoice and let me know.',
      ai_judgment: 'Invoice completed; a customer reply is still required.',
      core_facts: ['invoice 260804-001', 'issued today'],
      steps: [{ step_key: 'invoice', action: 'Issue invoice 260804-001', status: 'done' }]
    }
  }, { config: { slackFollowUpChannel: '후속업무', slackInquiryChannel: '카카오톡문의' } });
  const rendered = JSON.stringify(message);

  assert.doesNotMatch(rendered, /Please issue the invoice and let me know/);
  assert.doesNotMatch(rendered, /Invoice completed; a customer reply is still required/);
  assert.doesNotMatch(rendered, /invoice 260804-001|Issue invoice 260804-001/);
  assert.match(rendered, /카톡 채널 관리자에서 확인하세요/);
  assert.match(rendered, /📩 AI 응답 없음/);
  assert.match(rendered, /village_followup_open_kakao_manager/);
  assert.doesNotMatch(rendered, /답변 작성|"text":"수정"/);
  assert.doesNotMatch(rendered, /village_followup_send|village_followup_edit_send/);
});

test('follow-up case keeps late internal work on the original inquiry-channel card', () => {
  const row = {
    id: 'case-late', customer_name: '홍길동',
    payload: {
      card_kind: 'follow_up_case', owner_channel: 'inquiry', phase: 'internal_action', state_version: 2,
      steps: [{ step_key: 'invoice', action_family: 'invoice_issue', action: '세금계산서를 발행하세요.', status: 'pending' }]
    }
  };
  const message = buildSlackFollowUpCaseMessage(row, { config: { slackFollowUpChannel: '후속업무', slackInquiryChannel: '카카오톡문의' } });

  assert.equal(message.channel, '카카오톡문의');
  assert.match(JSON.stringify(message.blocks), /후속업무 발생/);
});

test('reply-only case stays in the inquiry channel and honors configured mentions', () => {
  const row = {
    id: 'case-reply', customer_name: '홍길동', suggested_reply_draft: '확인 후 안내드리겠습니다.',
    payload: { card_kind: 'follow_up_case', owner_channel: 'inquiry', phase: 'customer_reply', state_version: 3, steps: [] }
  };
  const message = buildSlackFollowUpMessage(row, {
    config: { twoChannelRoutingEnabled: true, slackFollowUpChannel: '후속업무', slackInquiryChannel: '카카오톡문의', slackMentionUserIds: ['U123'] }
  });
  const rendered = JSON.stringify(message);

  assert.equal(message.channel, '카카오톡문의');
  assert.doesNotMatch(rendered, /확인 후 안내드리겠습니다|village_followup_send|village_followup_edit_send/);
  assert.match(rendered, /village_followup_reply_not_needed/);
  assert.match(rendered, /village_followup_open_kakao_manager/);
  assert.match(rendered, /<@U123>/);
  assert.match(message.text, /<@U123>/);
});

test('Slack follow-up notification mentions the owner and names the task without staff message replay', () => {
  const message = buildSlackFollowUpMessage({
    id: 'follow-mobile-1',
    type: 'reservation_review',
    priority: 'urgent',
    customer_name: '홍길동',
    title: '홍길동 예약 변경 확인',
    summary: '예약 장비 변경 요청을 확인해야 합니다.',
    recommended_action: '변경 장비의 가용성을 확인하고 고객에게 결과 안내',
    suggested_reply_draft: '변경 가능 여부 확인 후 안내드리겠습니다.',
    payload: {
      visible_messages_used: [
        { sender: '홍길동', message: 'FX3를 다른 기체로 바꿀 수 있을까요?', time: '오전 8:00' },
        { sender: '빌리지님', message: '네네 바꿔드리겠습니다.', time: '오전 8:01' }
      ]
    }
  }, {
    config: { slackMentionUserIds: ['U03EB8L0QDR'] }
  });
  const blocks = JSON.stringify(message.blocks);

  assert.equal(message.text, '<@U03EB8L0QDR> 홍길동 · 예약 · 장비 가용 확인 후 안내');
  assert.match(blocks, /<@U03EB8L0QDR>/);
  assert.ok(message.text.length <= 40);
  assert.equal((blocks.match(/FX3를 다른 기체로 바꿀 수 있을까요\?/g) || []).length, 1);
  assert.doesNotMatch(blocks, /네네 바꿔드리겠습니다/);
  assert.match(blocks, /고객 요청/);
  assert.match(blocks, /내가 할 일/);
});

test('Slack failure card hides internal errors and does not offer a customer send button', () => {
  const message = buildSlackFollowUpMessage({
    id: 'follow-failure-1',
    type: 'reply_needed',
    priority: 'urgent',
    customer_name: '고객명 확인 필요',
    title: '카카오 자동처리 확인 필요',
    summary: 'worker exited 1: Error: Hermes decision failed after 2 attempts at file:///worker.mjs:5800',
    recommended_action: '카카오에서 고객명과 마지막 요청을 확인하고 처리 여부 결정',
    suggested_reply_draft: '감독님, 확인 후 바로 안내드리겠습니다.',
    payload: { failure_kind: 'worker_error' }
  });
  const rendered = JSON.stringify(message);

  assert.doesNotMatch(rendered, /worker exited|Hermes decision|file:\/\/\//);
  assert.doesNotMatch(rendered, /감독님, 확인 후 바로 안내드리겠습니다/);
  assert.doesNotMatch(rendered, /village_followup_send|village_followup_edit_send/);
  assert.match(rendered, /카카오에서 고객명과 마지막 요청을 확인하고 처리 여부 결정/);
});

test('buildSlackFollowUpMessage keeps warning availability cards actionable', () => {
  const message = buildSlackFollowUpMessage({
    id: 'follow-lee',
    type: 'reservation_review',
    priority: 'urgent',
    status: 'open',
    title: '이기욱 INSIDE FILM 예약 가용 확인 결과',
    customer_name: '이기욱 INSIDE FILM',
    summary: '기존 중복 RQ에서 읽은 결과입니다.',
    recommended_action: '확인요청 RQ-260601-010 결과에 경고가 있습니다.',
    suggested_reply_draft: '감독님, 확인 후 바로 안내드리겠습니다.',
    payload: {
      sheet_request: {
        반출일: '2026-06-03',
        반출시간: '05:30',
        반납일: '2026-06-04',
        반납시간: '05:30',
        장비: [{ 이름: 'Fx3 소니 GM 렌즈 세트', 수량: 1 }]
      },
      sheet_availability: {
        reqID: 'RQ-260601-010',
        status: 'warning',
        duplicate: true,
        results: [
          { equipment: 'Fx3 소니 GM 렌즈 세트', quantity: '1', result: '⚠️ 겹침', detail: '일부 구성 확인 필요' },
          { equipment: '솔리드컴 C1 PRO 7구', quantity: '1', result: '✅ 가용1', detail: '대체 가능' }
        ]
      }
    }
  });
  const blocks = JSON.stringify(message.blocks);

  assert.match(blocks, /요청/);
  assert.match(blocks, /RQ-260601-010/);
  assert.match(blocks, /기존 중복/);
  assert.match(blocks, /기존 확인요청에서 읽은 가용확인 결과입니다/);
  assert.match(blocks, /Fx3 소니 GM 렌즈 세트 x1: ⚠️ 겹침/);
  assert.match(blocks, /경고\/부족 항목 확인 후 대안 또는 추가확인 안내/);
  assert.doesNotMatch(blocks, /가용 결과 확인 후 답변/);
  assert.doesNotMatch(blocks, /Agent 호출/);
  assert.doesNotMatch(blocks, /헤이빌리/);
  assert.equal((blocks.match(/RQ-260601-010/g) || []).length, 1);
  assert.doesNotMatch(blocks, /\\n\\n•/);
});

test('enrichFollowUpRowWithOperationalCalculations calculates contract and RQ document amounts', async () => {
  const gvizBody = `/*O_o*/\ngoogle.visualization.Query.setResponse({"version":"0.6","status":"ok","table":{"cols":[{"label":"요청ID"},{"label":"반출일"},{"label":"반출시간"},{"label":"반납일"},{"label":"반납시간"},{"label":"장비or세트명"},{"label":"수량"},{"label":"결과"},{"label":"상세"},{"label":"예약자명"},{"label":"연락처"},{"label":"할인유형"},{"label":"비고"},{"label":"추가요청"}],"rows":[{"c":[{"v":"RQ-260531-007"},{"v":"Date(2026,5,1)","f":"2026. 6. 1"},{"v":"Date(1899,11,30,8,0,0)","f":"8:00"},{"v":"Date(2026,5,3)","f":"2026. 6. 3"},{"v":"Date(1899,11,30,23,59,0)","f":"23:59"},{"v":"V마운트 셋업"},{"v":3,"f":"3"},{"v":"❓ 미등록 장비"},{"v":"장비마스터/세트마스터에 없음"},{"v":"최민석"},{"v":"010-4506-6615"},{"v":"일반"},{"v":"마운드미디어"},{"v":"V마운트 확인"}]},{"c":[{"v":"RQ-260531-007"},null,null,null,null,{"v":"V마운트 배터리"},{"v":10,"f":"10"},{"v":"✅ 가용40"},{"v":"보유56"},null,null,null,null,null]},{"c":[{"v":"RQ-260531-007"},null,null,null,null,{"v":"V마운트 배터리 충전기"},{"v":1,"f":"1"},{"v":"✅ 가용6"},{"v":"보유10"},null,null,null,null,null]}]}});`;
  const config = {
    gasApiUrl: 'https://gas.example/exec',
    sheetApiKey: 'key',
    fetchImpl: async (url) => {
      const u = new URL(String(url));
      if (u.hostname === 'docs.google.com') {
        return { ok: true, status: 200, text: async () => gvizBody };
      }
      if (u.searchParams.get('action') === 'getVerifiedReferralDiscount') {
        return {ok:true,status:200,text:async()=>JSON.stringify({success:true,rate:0})};
      }
      const sheet = u.searchParams.get('sheet');
      const query = u.searchParams.get('query');
      if (sheet === '계약마스터' && query === '260530-003') {
        return { ok: true, status: 200, text: async () => JSON.stringify({ results: [{ data: ['260530-003', '최민석', '010-4506-6615', '', '', '', '', '', 3, '예약', '제휴', ''] }] }) };
      }
      if (sheet === '스케줄상세' && query === '260530-003') {
        return { ok: true, status: 200, text: async () => JSON.stringify({ results: [
          { data: ['260530-003-01', '260530-003', '소니 A7S3 바디세트', '소니 A7S3 바디세트', 1, '2026-06-01', '8:00', '2026-06-03', '23:00', '대기', '', 40000, '최민석'] },
          { data: ['260530-003-02', '260530-003', '소니 A7S3 바디세트', '소니 A7S3 바디(케이지)', 1, '2026-06-01', '8:00', '2026-06-03', '23:00', '대기', '', 0, '최민석'] },
          { data: ['260530-003-07', '260530-003', '소니 GM 70-200mm II', '소니 GM 70-200mm II', 1, '2026-06-01', '8:00', '2026-06-03', '23:00', '대기', '', 30000, '최민석'] },
          { data: ['260530-003-08', '260530-003', '셔틀러에이스 M (75볼)', '셔틀러에이스 M (75볼)', 1, '2026-06-01', '8:00', '2026-06-03', '23:00', '대기', '', 10000, '최민석'] }
        ] }) };
      }
      if (sheet === '세트마스터') {
        const price = query === 'V마운트 배터리' || query === 'V마운트 배터리 충전기' ? 5000 : 0;
        return { ok: true, status: 200, text: async () => JSON.stringify({ results: price ? [{ data: [query, '', '', '', '', '', price] }] : [] }) };
      }
      throw new Error(`unexpected URL ${url}`);
    }
  };

  const row = await enrichFollowUpRowWithOperationalCalculations(config, {
    id: 'follow-doc',
    type: 'contract_document',
    title: '최민석 2건 계약서 파일 발송 요청',
    customer_name: '최민석',
    summary: '계약마스터 260530-003 및 확인요청 RQ-260531-007 관련 서류 요청',
    recommended_action: '계약서 파일 2건을 발송하세요.',
    evidence: ['계약마스터 조회: 260530-003', '확인요청 조회: RQ-260531-007']
  });

  assert.match(row.recommended_action, /135,170원/);
  assert.match(row.recommended_action, /145,200원/);
  assert.match(row.recommended_action, /V마운트 셋업 x3/);
  assert.equal(row.payload.operational_calculation.totalVatIncluded, 280370);
});

test('enrichFollowUpRowWithOperationalCalculations does not price expanded components as another parent set', async () => {
  const gvizBody = `/*O_o*/\ngoogle.visualization.Query.setResponse({"version":"0.6","status":"ok","table":{"cols":[{"label":"요청ID"},{"label":"반출일"},{"label":"반출시간"},{"label":"반납일"},{"label":"반납시간"},{"label":"장비or세트명"},{"label":"수량"},{"label":"결과"},{"label":"상세"},{"label":"예약자명"},{"label":"연락처"},{"label":"할인유형"},{"label":"비고"},{"label":"추가요청"}],"rows":[{"c":[{"v":"RQ-260608-003"},{"v":"Date(2026,5,12)","f":"2026. 6. 12"},{"v":"Date(1899,11,30,9,0,0)","f":"9:00"},{"v":"Date(2026,5,12)","f":"2026. 6. 12"},{"v":"Date(1899,11,30,19,0,0)","f":"19:00"},{"v":"메모리*1 / 배터리*2 / 앞캡 / 렌즈 후드"},{"v":1,"f":"1"},{"v":"❓ 미등록 장비"},{"v":"장비마스터/세트마스터에 없음"},{"v":"조아현"},{"v":"010-6559-6771"},{"v":"일반"},null,null]},{"c":[{"v":"RQ-260608-003"},null,null,null,null,{"v":"소니 Z90"},{"v":1,"f":"1"},{"v":"✅ 가용1"},{"v":"세트"},null,null,null,null,null]}]}});`;
  const config = {
    gasApiUrl: 'https://gas.example/exec',
    sheetApiKey: 'key',
    fetchImpl: async (url) => {
      const u = new URL(String(url));
      if (u.hostname === 'docs.google.com') {
        return { ok: true, status: 200, text: async () => gvizBody };
      }
      if (u.searchParams.get('action') === 'getVerifiedReferralDiscount') {
        return {ok:true,status:200,text:async()=>JSON.stringify({success:true,rate:0})};
      }
      const sheet = u.searchParams.get('sheet');
      const query = u.searchParams.get('query');
      if (sheet === '세트마스터' && query === '소니 Z90') {
        return { ok: true, status: 200, text: async () => JSON.stringify({ results: [{ data: ['소니 Z90', '메모리*1 / 배터리*2 / 앞캡 / 렌즈 후드', 1, '', '', 'Y', 50000] }] }) };
      }
      if (sheet === '세트마스터' && query === '메모리*1 / 배터리*2 / 앞캡 / 렌즈 후드') {
        return { ok: true, status: 200, text: async () => JSON.stringify({ results: [{ data: ['소니 Z90', '메모리*1 / 배터리*2 / 앞캡 / 렌즈 후드', 1, '', '', 'Y', 50000] }] }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ results: [] }) };
    }
  };

  const row = await enrichFollowUpRowWithOperationalCalculations(config, {
    id: 'follow-z90',
    type: 'tax_invoice',
    title: '조아현 세금계산서 요청',
    customer_name: '조아현',
    summary: '확인요청 RQ-260608-003 관련 서류 요청',
    recommended_action: '금액 확인',
    evidence: ['확인요청 조회: RQ-260608-003']
  });

  assert.match(row.recommended_action, /VAT 포함 55,000원/);
  assert.doesNotMatch(row.recommended_action, /110,000원|110,010원/);
  assert.equal(row.payload.operational_calculation.totalVatIncluded, 55000);
  assert.deepEqual(row.payload.operational_calculation.unresolved, ['메모리*1 / 배터리*2 / 앞캡 / 렌즈 후드 x1']);
});

test('contract calculation exposes every zero-priced standalone item instead of presenting a partial total as complete', async () => {
  const config = {
    gasApiUrl: 'https://gas.example/exec',
    sheetApiKey: 'key',
    fetchImpl: async (url) => {
      const u = new URL(String(url));
      const sheet = u.searchParams.get('sheet');
      const query = u.searchParams.get('query');
      if (sheet === '계약마스터' && query === '260815-001') {
        return { ok: true, status: 200, text: async () => JSON.stringify({ results: [{ data: ['260815-001', '표영현', '', '', '', '', '', '', 1, '예약', '일반', ''] }] }) };
      }
      if (sheet === '스케줄상세' && query === '260815-001') {
        return { ok: true, status: 200, text: async () => JSON.stringify({ results: [
          { data: ['260815-001-01', '260815-001', '소니 GM 100-400mm', '소니 GM 100-400mm', 1, '2026-08-16', '13:00', '2026-08-16', '23:00', '대기', '', 30000, '표영현'] },
          { data: ['260815-001-02', '260815-001', '소니 GM 단렌즈(14)', '소니 GM 단렌즈(14)', 1, '2026-08-16', '13:00', '2026-08-16', '23:00', '대기', '', 0, '표영현'] },
          { data: ['260815-001-03', '260815-001', '사다리', '사다리', 1, '2026-08-16', '13:00', '2026-08-16', '23:00', '대기', '', 0, '표영현'] },
          { data: ['260815-001-04', '260815-001', '소니 GM 단렌즈(50) 별칭', '소니 GM 단렌즈(50)', 1, '2026-08-16', '13:00', '2026-08-16', '23:00', '대기', '', 0, '표영현'] }
        ] }) };
      }
      throw new Error(`unexpected URL ${url}`);
    }
  };

  const row = await enrichFollowUpRowWithOperationalCalculations(config, {
    id: 'follow-incomplete-price',
    type: 'price_review',
    customer_name: '표영현',
    summary: '거래 260815-001 총 금액 확인',
    recommended_action: '금액을 확인하세요.',
    evidence: ['계약마스터 260815-001']
  });

  assert.deepEqual(row.payload.operational_calculation.unresolved, [
    '소니 GM 단렌즈(14) x1',
    '사다리 x1',
    '소니 GM 단렌즈(50) x1'
  ]);
  assert.match(row.recommended_action, /미계산\/확인 필요/);
});

test('resolveSlackChannelId searches Slack channel names and caches the id', async () => {
  let calls = 0;
  const config = {
    slackBotToken: 'xoxb-test',
    slackFetchImpl: async (url, init) => {
      calls += 1;
      assert.match(String(url), /conversations\.list/);
      assert.equal(init.headers.authorization, 'Bearer xoxb-test');
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          ok: true,
          channels: [{ id: 'C123SCHEDULE', name: '스케쥴-agent' }]
        })
      };
    }
  };

  assert.equal(await resolveSlackChannelId('스케쥴-agent', config), 'C123SCHEDULE');
  assert.equal(await resolveSlackChannelId('스케쥴-agent', config), 'C123SCHEDULE');
  assert.equal(calls, 1);
});

test('resolveSlackChannelId resolves the document-send agent channel name', async () => {
  const config = {
    slackBotToken: 'xoxb-test',
    slackFetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        ok: true,
        channels: [{ id: 'C123DOCS', name: '서류발송-agent' }]
      })
    })
  };

  assert.equal(await resolveSlackChannelId('서류발송-agent', config), 'C123DOCS');
});

test('deliverSlackFollowUpRows suppresses Daily audit automation report rows', async () => {
  const requests = [];
  const result = await deliverSlackFollowUpRows({
    slackFollowUpEnabled: true,
    slackBotToken: 'xoxb-test',
    slackFetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
    },
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      return { ok: true, status: 200, text: async () => JSON.stringify([]) };
    }
  }, [{
    id: 'daily-audit-1',
    source: 'daily_audit',
    type: 'ops_issue',
    status: 'open',
    title: 'Daily audit worker timeout/skipped 이력 점검 필요',
    customer_name: '시스템',
    payload: { daily_audit_20260607: true }
  }]);

  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'automation_audit_rows');
  assert.equal(requests.length, 0);
});


test('deliverSlackFollowUpRows delivers real DOM watcher task rows even when audit metadata exists', async () => {
  const requests = [];
  const config = {
    slackFollowUpEnabled: true,
    slackBotToken: 'xoxb-test',
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    slackFetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('conversations.list')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ ok: true, channels: [{ id: 'C123SCHEDULE', name: '스케쥴-agent' }] })
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true, channel: 'C123SCHEDULE', ts: '171111.000200', message: { thread_ts: '171111.000200' } })
      };
    },
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      return {
        ok: true,
        status: 200,
        text: async () => init?.method === 'PATCH'
          ? JSON.stringify([{ id: 'follow-real-task', payload: { slack_delivery: { status: 'delivered' } } }])
          : JSON.stringify([{ payload: { daily_audit_20260608: { seen: true } } }])
      };
    }
  };

  const result = await deliverSlackFollowUpRows(config, [{
    id: 'follow-real-task',
    source: 'kakao_dom_bridge',
    type: 'reservation_review',
    status: 'open',
    priority: 'high',
    title: '테스트 고객 예약 변경 확인 필요',
    customer_name: '테스트 고객',
    summary: 'DOM watcher 실시간 고객 태스크',
    payload: { daily_audit_20260608: { discovered_by: 'audit' } }
  }]);

  assert.equal(result.skipped, false);
  assert.equal(result.results[0].ok, true);
  assert.ok(requests.some((r) => r.url.includes('chat.postMessage')));
});


test('deliverSlackFollowUpRows posts new rows once and writes delivery metadata', async () => {
  const requests = [];
  const config = {
    slackFollowUpEnabled: true,
    slackBotToken: 'xoxb-test',
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    slackFetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('conversations.list')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ ok: true, channels: [{ id: 'C123SCHEDULE', name: '스케쥴-agent' }] })
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true, channel: 'C123SCHEDULE', ts: '171111.000100', message: { thread_ts: '171111.000100' } })
      };
    },
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      assert.match(String(url), /ai_follow_up_items\?/);
      assert.match(String(url), /id=eq\.follow-1/);
      return {
        ok: true,
        status: 200,
        text: async () => init?.method === 'PATCH'
          ? JSON.stringify([{ id: 'follow-1', payload: { slack_delivery: { status: 'delivered' } } }])
          : JSON.stringify([{ payload: {} }])
      };
    }
  };

  const result = await deliverSlackFollowUpRows(config, [{
    id: 'follow-1',
    type: 'reservation_review',
    status: 'open',
    priority: 'high',
    title: '예약 확인',
    customer_name: '홍길동',
    summary: '요약'
  }]);

  assert.equal(result.skipped, false);
  assert.equal(result.results[0].ok, true);
  assert.ok(requests.some((r) => r.url.includes('chat.postMessage')));
  const patch = requests.find((r) => {
    if (!r.url.includes('supabase.example') || r.init?.method !== 'PATCH') return false;
    return Boolean(JSON.parse(r.init.body).payload?.slack_delivery?.message_ts);
  });
  assert.equal(JSON.parse(patch.init.body).payload.slack_delivery.message_ts, '171111.000100');
});

function followUpCaseDeliveryHarness({ failUpdate = false } = {}) {
  const requests = [];
  const delivery = { status: 'delivered', channel_id: 'CFOLLOW', message_ts: '200.1' };
  const config = {
    slackFollowUpEnabled: true,
    slackBotToken: 'xoxb-test',
    slackFollowUpChannel: 'CFOLLOW',
    slackInquiryChannel: 'CINQUIRY',
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    slackFetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      if (failUpdate && String(url).includes('chat.update')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: false, error: 'update_failed' }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, channel: 'CFOLLOW', ts: '200.1' }) };
    },
    fetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      const body = init.body ? JSON.parse(init.body) : null;
      const data = init.method === 'PATCH'
        ? [{ id: 'case-1', payload: body.payload }]
        : [{ payload: { slack_delivery: delivery } }];
      return { ok: true, status: 200, text: async () => JSON.stringify(data) };
    }
  };
  const row = {
    id: 'case-1', status: 'in_progress', customer_name: '?ㅼ쁺중', suggested_reply_draft: '?꾨즺되었습니다.',
    payload: {
      card_kind: 'follow_up_case', owner_channel: 'follow_up', phase: 'customer_reply', steps: [],
      slack_delivery: delivery
    }
  };
  return { requests, config, row };
}

test('follow-up case lifecycle updates the original Slack message without posting a replacement', async () => {
  const { requests, config, row } = followUpCaseDeliveryHarness();
  await deliverSlackFollowUpRows(config, [row]);
  assert.equal(requests.filter((request) => request.url.includes('chat.update')).length, 1);
  assert.equal(requests.some((request) => request.url.includes('chat.postMessage')), false);
});

test('failed chat.update never falls back to chat.postMessage', async () => {
  const { requests, config, row } = followUpCaseDeliveryHarness({ failUpdate: true });
  const result = await deliverSlackFollowUpRows(config, [row]);
  assert.equal(result.results[0].ok, false);
  assert.equal(requests.some((request) => request.url.includes('chat.postMessage')), false);
  const patch = requests.find((request) => request.url.includes('supabase.example') && request.init?.method === 'PATCH');
  const delivery = JSON.parse(patch.init.body).payload.slack_delivery;
  assert.equal(delivery.channel_id, 'CFOLLOW');
  assert.equal(delivery.message_ts, '200.1');
});

test('concurrent initial delivery claims allow only one processor to own chat.postMessage', async () => {
  let persisted = {
    id: 'case-claim',
    payload: { card_kind: 'follow_up_case', state_version: 1 }
  };
  const persist = async ({ delivery }) => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (persisted.payload.slack_delivery?.initial_claim_id) return [];
    persisted = { ...persisted, payload: { ...persisted.payload, slack_delivery: delivery } };
    return [persisted];
  };

  const claims = await Promise.all([
    claimInitialSlackDelivery({ row: persisted, channelId: 'C1', channelName: '후속업무', claimId: 'claim-a', claimedAt: '2026-08-04T00:00:00.000Z', persist }),
    claimInitialSlackDelivery({ row: persisted, channelId: 'C1', channelName: '후속업무', claimId: 'claim-b', claimedAt: '2026-08-04T00:00:00.000Z', persist })
  ]);

  assert.equal(claims.filter((claim) => claim.ok).length, 1);
  assert.equal(claims.filter((claim) => claim.reason === 'initial_delivery_claim_conflict').length, 1);
  assert.match(persisted.payload.slack_delivery.initial_claim_id, /^claim-[ab]$/);
  assert.equal(persisted.payload.slack_delivery.reconciliation_required, true);
});

test('post success followed by metadata failure is recovered by update and never posts twice', async () => {
  const requests = [];
  let failDeliveredMetadataOnce = true;
  let stored = {
    id: 'case-ambiguous', status: 'open', type: 'follow_up_case', customer_name: 'Kim', suggested_reply_draft: 'Reply.',
    payload: {
      card_kind: 'follow_up_case', owner_channel: 'follow_up', phase: 'customer_reply', state_version: 1,
      requires_reply: true, steps: []
    }
  };
  const config = {
    slackFollowUpEnabled: true,
    slackThreadFollowUpsEnabled: false,
    slackBotToken: 'xoxb-test',
    slackFollowUpChannel: 'CFOLLOW',
    slackInquiryChannel: 'CINQUIRY',
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    slackFetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('chat.postMessage')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, channel: 'CFOLLOW', ts: '300.1' }) };
      }
      if (String(url).includes('chat.update')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, channel: 'CFOLLOW', ts: '300.1' }) };
      }
      throw new Error(`unexpected Slack request: ${url}`);
    },
    fetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      const body = init.body ? JSON.parse(init.body) : null;
      if (init.method === 'PATCH') {
        const nextDelivery = body?.payload?.slack_delivery;
        if (nextDelivery?.status === 'initial_post_claimed' && stored.payload.slack_delivery?.initial_claim_id) {
          return { ok: true, status: 200, text: async () => JSON.stringify([]) };
        }
        if (nextDelivery?.status === 'delivered' && failDeliveredMetadataOnce) {
          failDeliveredMetadataOnce = false;
          return { ok: false, status: 500, text: async () => 'metadata write failed' };
        }
        stored = { ...stored, ...body, payload: { ...stored.payload, ...(body.payload || {}) } };
        return { ok: true, status: 200, text: async () => JSON.stringify([stored]) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify([{ id: stored.id, payload: stored.payload }]) };
    }
  };

  const first = await deliverSlackFollowUpRows(config, [stored]);
  assert.equal(first.results[0].ok, false);
  assert.equal(requests.filter((request) => request.url.includes('chat.postMessage')).length, 1);
  assert.equal(stored.payload.slack_delivery.reconciliation_required, true);
  assert.equal(stored.payload.slack_delivery.recovery_message_ts, '300.1');

  const second = await deliverSlackFollowUpRows(config, [stored]);
  assert.equal(second.results[0].ok, true);
  assert.equal(requests.filter((request) => request.url.includes('chat.postMessage')).length, 1);
  assert.equal(requests.filter((request) => request.url.includes('chat.update')).length, 1);
  assert.equal(stored.payload.slack_delivery.status, 'delivered');
  assert.equal(stored.payload.slack_delivery.message_ts, '300.1');
});

test('deliverSlackFollowUpRows posts same-conversation follow-ups as thread replies when enabled', async () => {
  const requests = [];
  const config = {
    slackFollowUpEnabled: true,
    slackThreadFollowUpsEnabled: true,
    slackBotToken: 'xoxb-test',
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    slackFetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('conversations.list')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ ok: true, channels: [{ id: 'C123SCHEDULE', name: '스케쥴-agent' }] })
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true, channel: 'C123SCHEDULE', ts: '171111.000300', message: { thread_ts: '171111.000100' } })
      };
    },
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      const href = String(url);
      if (href.includes('select=id%2Croom_key') || href.includes('select=id,room_key')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([{
          id: 'parent-1',
          room_key: 'kakao:park',
          customer_name: '박정우',
          type: 'reservation_review',
          status: 'open',
          payload: { slack_delivery: { status: 'delivered', channel_id: 'C123SCHEDULE', message_ts: '171111.000100', thread_ts: '171111.000100' } }
        }]) };
      }
      return {
        ok: true,
        status: 200,
        text: async () => init?.method === 'PATCH'
          ? JSON.stringify([{ id: 'child-1', payload: { slack_delivery: { status: 'delivered', is_thread_reply: true } } }])
          : JSON.stringify([{ payload: {} }])
      };
    }
  };

  const result = await deliverSlackFollowUpRows(config, [{
    id: 'child-1',
    room_key: 'kakao:park',
    type: 'completed_log',
    status: 'open',
    priority: 'normal',
    title: '박정우 6/10 예약 확정 건 확인요청 입력 필요',
    customer_name: '박정우',
    summary: '확인요청 입력 후속',
    payload: { follow_up_route: 'schedule', follow_up_task_key: 'reservation_2026_06_10' }
  }]);

  assert.equal(result.results[0].ok, true);
  const post = requests.find((r) => r.url.includes('chat.postMessage'));
  const body = JSON.parse(post.init.body);
  assert.equal(body.thread_ts, '171111.000100');
  const patch = requests.find((r) => {
    if (!r.url.includes('supabase.example') || r.init?.method !== 'PATCH') return false;
    return Boolean(JSON.parse(r.init.body).payload?.slack_delivery?.message_ts);
  });
  const payload = JSON.parse(patch.init.body).payload.slack_delivery;
  assert.equal(payload.is_thread_reply, true);
  assert.equal(payload.parent_follow_up_id, 'parent-1');
});

test('urgent equipment incidents are posted at channel level instead of being buried in an old thread', async () => {
  const requests = [];
  const config = {
    slackFollowUpEnabled: true,
    slackThreadFollowUpsEnabled: true,
    slackBotToken: 'xoxb-test',
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    slackChannels: { inventory: '재고관리-agent' },
    slackFetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('conversations.list')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ ok: true, channels: [{ id: 'CINVENTORY', name: '재고관리-agent' }] })
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true, channel: 'CINVENTORY', ts: '171111.000400' })
      };
    },
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      const href = String(url);
      if (href.includes('select=id%2Croom_key') || href.includes('select=id,room_key')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([{
          id: 'older-incident',
          room_key: 'kakao:baek',
          customer_name: '백남준',
          type: 'damage_repair',
          status: 'open',
          payload: { slack_delivery: { status: 'delivered', channel_id: 'CINVENTORY', message_ts: '171111.000100', thread_ts: '171111.000100' } }
        }]) };
      }
      const body = init?.body ? JSON.parse(init.body) : null;
      return {
        ok: true,
        status: 200,
        text: async () => init?.method === 'PATCH'
          ? JSON.stringify([{ id: 'urgent-incident', payload: body?.payload || {} }])
          : JSON.stringify([{ payload: {} }])
      };
    }
  };

  const result = await deliverSlackFollowUpRows(config, [{
    id: 'urgent-incident',
    room_key: 'kakao:baek',
    type: 'damage_repair',
    status: 'open',
    priority: 'urgent',
    title: '백남준 대여 중 렌즈 기스 긴급 확인',
    customer_name: '백남준',
    summary: '2470 렌즈에 기스가 보인다고 고객이 알림',
    recommended_action: '즉시 대화와 장비 상태를 확인하세요.',
    payload: {
      alert_level: 'p0',
      alert_reason: '대여 중 장비 상태에 즉시 사람 판단 필요',
      follow_up_route: 'inventory',
      requires_human_action: true,
      action_family: 'inventory_check'
    }
  }]);

  assert.equal(result.results[0].ok, true);
  const post = requests.find((request) => request.url.includes('chat.postMessage'));
  const body = JSON.parse(post.init.body);
  assert.equal(body.thread_ts, undefined);
  assert.equal(body.reply_broadcast, undefined);
});

function inquiryRefreshHarness(deliveryPatch = {}, cluster = '새 고객 메시지') {
  const requests = [];
  const delivery = {
    status: 'delivered',
    channel_id: 'CINQUIRY',
    message_ts: '171111.000100',
    thread_ts: '171111.000100',
    ...deliveryPatch
  };
  const config = {
    slackFollowUpEnabled: true,
    slackBotToken: 'xoxb-test',
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    slackFetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true, channel: 'CINQUIRY', ts: '171111.000100' })
      };
    },
    fetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      const body = init.body ? JSON.parse(init.body) : null;
      return {
        ok: true,
        status: 200,
        text: async () => init?.method === 'PATCH'
          ? JSON.stringify([{ id: 'inquiry-1', payload: body.payload }])
          : JSON.stringify([{ payload: { slack_delivery: delivery } }])
      };
    }
  };
  const row = {
    id: 'inquiry-1',
    room_key: 'chat:a',
    type: 'customer_inquiry',
    status: 'open',
    priority: 'normal',
    title: '윤영준 카카오톡 문의',
    customer_name: '윤영준',
    summary: cluster,
    suggested_reply_draft: '확인했습니다.',
    payload: {
      card_kind: 'inquiry_case',
      case_id: 'case-1',
      latest_customer_message_cluster: cluster,
      slack_delivery: delivery
    }
  };
  return { requests, config, row };
}

test('legacy delivered inquiry seeds content hashes without a broadcast', async () => {
  const { requests, config, row } = inquiryRefreshHarness();

  const result = await deliverSlackFollowUpRows(config, [row]);

  assert.equal(result.results[0].updatedSlack, true);
  assert.ok(requests.some((r) => r.url.includes('chat.update')));
  assert.equal(requests.some((r) => r.url.includes('chat.postMessage')), false);
  const patch = requests.find((r) => {
    if (!r.url.includes('supabase.example') || r.init?.method !== 'PATCH') return false;
    return Boolean(JSON.parse(r.init.body).payload?.slack_delivery?.message_ts);
  });
  const stored = JSON.parse(patch.init.body).payload.slack_delivery;
  assert.match(stored.last_rendered_content_hash, /^[a-f0-9]{64}$/);
  assert.match(stored.last_broadcast_customer_cluster_hash, /^[a-f0-9]{64}$/);
});

test('reprocessing the same customer cluster does not broadcast', async () => {
  const cluster = '현금영수증 부탁드립니다';
  const { requests, config, row } = inquiryRefreshHarness({
    last_rendered_content_hash: 'old-render',
    last_broadcast_customer_cluster_hash: customerClusterHash(cluster)
  }, cluster);

  await deliverSlackFollowUpRows(config, [row]);

  assert.ok(requests.some((r) => r.url.includes('chat.update')));
  assert.equal(requests.some((r) => r.url.includes('chat.postMessage')), false);
});

test('a new customer cluster updates the inquiry card AND broadcasts a channel-visible bell', async () => {
  const cluster = '이쪽으로 현금영수증 해주시면 감사하겠습니다.';
  const { requests, config, row } = inquiryRefreshHarness({
    last_rendered_content_hash: 'old-render',
    last_broadcast_customer_cluster_hash: customerClusterHash('이전 메시지')
  }, cluster);

  const result = await deliverSlackFollowUpRows(config, [row]);

  assert.equal(requests.filter((request) => request.url.includes('chat.update')).length, 1);
  const bells = requests.filter((request) => request.url.includes('chat.postMessage'));
  assert.equal(bells.length, 1);
  const bellBody = JSON.parse(bells[0].init.body);
  assert.equal(bellBody.reply_broadcast, true);
  assert.ok(String(bellBody.text).includes('갱신'));
  assert.equal(result.results[0].customerUpdateNotified, true);
  const patch = requests.find((request) => request.url.includes('supabase.example') && request.init?.method === 'PATCH');
  const stored = JSON.parse(patch.init.body).payload.slack_delivery;
  assert.match(stored.last_rendered_content_hash, /^[a-f0-9]{64}$/);
  assert.equal(stored.last_broadcast_customer_cluster_hash, customerClusterHash(cluster));
});

test('a newly delivered inquiry stores initial content hashes without an extra broadcast', async () => {
  const requests = [];
  const config = {
    slackFollowUpEnabled: true,
    slackBotToken: 'xoxb-test',
    slackChannels: { other: 'CINQUIRY' },
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    slackFetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, channel: 'CINQUIRY', ts: '200.1' }) };
    },
    fetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      const body = init.body ? JSON.parse(init.body) : null;
      const data = init.method === 'PATCH'
        ? [{ id: 'new-inquiry', payload: body.payload }]
        : [{ payload: {} }];
      return { ok: true, status: 200, text: async () => JSON.stringify(data) };
    }
  };
  const row = {
    id: 'new-inquiry', room_key: 'chat:a', customer_name: '윤영준', type: 'customer_inquiry', status: 'open',
    summary: '첫 문의', payload: { card_kind: 'inquiry_case', latest_customer_message_cluster: '첫 문의' }
  };

  await deliverSlackFollowUpRows(config, [row]);

  assert.equal(requests.filter((request) => request.url.includes('chat.postMessage')).length, 1);
  const patch = requests.find((request) => {
    if (!request.url.includes('supabase.example') || request.init.method !== 'PATCH') return false;
    return Boolean(JSON.parse(request.init.body).payload?.slack_delivery?.last_rendered_content_hash);
  });
  const stored = JSON.parse(patch.init.body).payload.slack_delivery;
  assert.match(stored.last_rendered_content_hash, /^[a-f0-9]{64}$/);
  assert.equal(stored.last_broadcast_customer_cluster_hash, customerClusterHash('첫 문의'));
});


test('upsertFollowUpRows preserves distinct Hermes tasks in the same conversation', async () => {
  const requests = [];
  const existing = {
    id: 'existing-1',
    follow_up_key: 'preview:min:최민석:contract_document:payment_docs',
    room_key: 'preview:min',
    customer_name: '최민석',
    type: 'contract_document',
    status: 'open',
    priority: 'high',
    title: '최민석 계약서 파일 발송 요청',
    summary: '고객이 계약서 파일 발송을 요청했습니다.',
    recommended_action: '계약서를 확인하세요.',
    evidence: ['최신 고객 메시지: 계약서 보내주세요'],
    payload: {
      follow_up_route: 'document',
      follow_up_task_key: 'payment_documents',
      slack_delivery: { status: 'delivered', channel_id: 'C123DOC', message_ts: '171111.000100' }
    }
  };
  const config = {
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    fetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('status=in.(done,dismissed)')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([]) };
      }
      if (String(url).includes('status=not.in.(done,dismissed)')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([existing]) };
      }
      if (init.method === 'POST') {
        const rows = JSON.parse(init.body);
        return { ok: true, status: 201, text: async () => JSON.stringify(rows.map((row, index) => ({ id: `new-${index}`, ...row }))) };
      }
      throw new Error(`unexpected request ${init.method || 'GET'} ${url}`);
    }
  };

  const result = await upsertFollowUpRows(config, [{
    follow_up_key: 'preview:min:최민석:payment_check:payment_check',
    room_key: 'preview:min',
    customer_name: '최민석',
    type: 'payment_check',
    status: 'open',
    priority: 'high',
    title: '최민석 V마운트 카드결제 확인',
    summary: '고객이 V마운트는 카드결제하겠다고 전달했습니다.',
    recommended_action: '카드결제 상태를 확인하세요.',
    evidence: ['카카오 최신 고객 메시지: 사장님 V마운트는 카드결제할게용'],
    payload: {
      follow_up_route: 'settlement',
      follow_up_task_key: 'v_mount_card_payment',
      latest_customer_message_cluster: '사장님 V마운트는 카드결제할게용'
    }
  }]);

  assert.equal(result.mergedActive, 0);
  assert.equal(result.rows[0].id, 'new-0');
  assert.equal(result.rows[0].type, 'payment_check');
  assert.ok(requests.some((r) => r.init?.method === 'POST'));
  assert.ok(!requests.some((r) => r.init?.method === 'PATCH'));
});

test('upsertFollowUpRows reuses one delivered card when Hermes changes the task key for the same active task', async () => {
  const requests = [];
  const existing = {
    id: 'existing-delivered-card',
    follow_up_key: 'chat:duplicate:customer:schedule_check:first-key',
    room_key: 'chat:duplicate',
    customer_name: '중복고객',
    type: 'schedule_check',
    status: 'open',
    priority: 'normal',
    title: '예약 확인',
    summary: '기존 예약 확인 카드',
    recommended_action: '예약을 확인하세요.',
    evidence: ['기존 증거'],
    payload: {
      follow_up_route: 'schedule',
      follow_up_task_key: 'reservation:customer:20260731',
      slack_delivery: {
        status: 'delivered',
        channel_id: 'C123SCHEDULE',
        message_ts: '171111.000100'
      }
    }
  };
  const config = {
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    fetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('status=in.(done,dismissed)')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([]) };
      }
      if (String(url).includes('status=not.in.(done,dismissed)')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([existing]) };
      }
      if (init.method === 'PATCH') {
        const patch = JSON.parse(init.body);
        return { ok: true, status: 200, text: async () => JSON.stringify([{ ...existing, ...patch }]) };
      }
      if (init.method === 'POST') {
        return { ok: true, status: 201, text: async () => JSON.stringify([{ id: 'duplicate-card' }]) };
      }
      throw new Error(`unexpected request ${init.method || 'GET'} ${url}`);
    }
  };

  const result = await upsertFollowUpRows(config, [{
    follow_up_key: 'chat:duplicate:customer:schedule_check:second-key',
    room_key: 'chat:duplicate',
    customer_name: '중복고객',
    type: 'schedule_check',
    status: 'open',
    priority: 'urgent',
    title: '예약 재확인',
    summary: '같은 예약을 다시 확인한 결과',
    recommended_action: '최신 결과만 확인하세요.',
    evidence: ['최신 증거'],
    payload: {
      follow_up_route: 'schedule',
      follow_up_task_key: 'schedule-rq-260728-001-review'
    }
  }]);

  assert.equal(result.mergedActive, 1);
  assert.equal(result.rows[0].id, 'existing-delivered-card');
  assert.equal(result.rows[0].payload.slack_delivery.message_ts, '171111.000100');
  assert.ok(requests.some((request) => request.init?.method === 'PATCH'));
  assert.ok(!requests.some((request) => request.init?.method === 'POST'));
});

test('upsertFollowUpRows inserts one card for task-key variants produced in the same batch', async () => {
  const requests = [];
  const config = {
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    fetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('status=in.(done,dismissed)')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([]) };
      }
      if (String(url).includes('status=not.in.(done,dismissed)')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([]) };
      }
      if (init.method === 'POST') {
        const rows = JSON.parse(init.body);
        return { ok: true, status: 201, text: async () => JSON.stringify(rows.map((row) => ({ id: 'one-card', ...row }))) };
      }
      throw new Error(`unexpected request ${init.method || 'GET'} ${url}`);
    }
  };
  const common = {
    room_key: 'chat:same-batch',
    customer_name: '배치고객',
    type: 'reservation_review',
    status: 'open',
    priority: 'high',
    recommended_action: '예약을 확인하세요.',
    payload: { follow_up_route: 'schedule' }
  };

  const result = await upsertFollowUpRows(config, [{
    ...common,
    follow_up_key: 'same-batch:first',
    title: '예약 구성 확인',
    summary: '첫 번째 표현',
    payload: { ...common.payload, follow_up_task_key: 'reservation:first-key' }
  }, {
    ...common,
    follow_up_key: 'same-batch:second',
    title: '예약 장비 재확인',
    summary: '같은 업무의 두 번째 표현',
    payload: { ...common.payload, follow_up_task_key: 'schedule:second-key' }
  }]);

  const post = requests.find((request) => request.init?.method === 'POST');
  assert.equal(JSON.parse(post.init.body).length, 1);
  assert.equal(result.rows.length, 1);
  assert.equal(result.merged, 1);
});

test('upsertFollowUpRows prefers the already delivered card over a newer undelivered duplicate', async () => {
  const requests = [];
  const common = {
    room_key: 'chat:prefer-delivered',
    customer_name: '전달고객',
    type: 'schedule_check',
    status: 'open',
    priority: 'high',
    payload: { follow_up_route: 'schedule' }
  };
  const undelivered = {
    ...common,
    id: 'newer-undelivered-row',
    updated_at: '2026-07-28T01:00:00.000Z',
    payload: { ...common.payload, follow_up_task_key: 'newer-key' }
  };
  const delivered = {
    ...common,
    id: 'older-delivered-card',
    updated_at: '2026-07-28T00:00:00.000Z',
    payload: {
      ...common.payload,
      follow_up_task_key: 'older-key',
      slack_delivery: {
        status: 'delivered',
        channel_id: 'C123SCHEDULE',
        message_ts: '171111.000200'
      }
    }
  };
  const config = {
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    fetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('status=in.(done,dismissed)')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([]) };
      }
      if (String(url).includes('status=not.in.(done,dismissed)')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([undelivered, delivered]) };
      }
      if (init.method === 'PATCH') {
        const patch = JSON.parse(init.body);
        const target = String(url).includes('older-delivered-card') ? delivered : undelivered;
        return { ok: true, status: 200, text: async () => JSON.stringify([{ ...target, ...patch }]) };
      }
      throw new Error(`unexpected request ${init.method || 'GET'} ${url}`);
    }
  };

  const result = await upsertFollowUpRows(config, [{
    ...common,
    follow_up_key: 'prefer-delivered:third-key',
    title: '같은 일정 재확인',
    summary: '기존 카드에서 갱신해야 하는 내용',
    recommended_action: '기존 카드만 확인하세요.',
    evidence: ['새 증거'],
    payload: { ...common.payload, follow_up_task_key: 'third-key' }
  }]);

  assert.equal(result.rows[0].id, 'older-delivered-card');
  assert.equal(result.rows[0].payload.slack_delivery.message_ts, '171111.000200');
  assert.ok(requests.some((request) => request.init?.method === 'PATCH' && String(request.url).includes('older-delivered-card')));
});

test('upsertFollowUpRows merges same room when customer name has message or company suffix', async () => {
  const requests = [];
  const existing = {
    id: 'existing-lee',
    follow_up_key: 'preview:lee:이기욱:reservation_review:2026-06-03',
    room_key: 'preview:lee',
    customer_name: '이기욱',
    type: 'reservation_review',
    status: 'open',
    priority: 'high',
    title: '이기욱 예약 확인요청 입력 완료',
    summary: '기존 RQ 입력 완료',
    recommended_action: 'RQ를 확인하세요.',
    evidence: ['기존 메시지'],
    payload: { follow_up_route: 'schedule', follow_up_task_key: 'reservation_2026_06_03' }
  };
  const config = {
    supabaseUrl: 'https://supabase.example',
    serviceRoleKey: 'service-role',
    followUpTable: 'ai_follow_up_items',
    fetchImpl: async (url, init = {}) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('status=in.(done,dismissed)')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([]) };
      }
      if (String(url).includes('status=not.in.(done,dismissed)')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([existing]) };
      }
      if (init.method === 'PATCH') {
        const patch = JSON.parse(init.body);
        return { ok: true, status: 200, text: async () => JSON.stringify([{ ...existing, ...patch }]) };
      }
      throw new Error(`unexpected request ${init.method || 'GET'} ${url}`);
    }
  };

  const result = await upsertFollowUpRows(config, [{
    follow_up_key: 'preview:lee:이기욱 inside film:reservation_review:2026-06-03',
    room_key: 'preview:lee',
    customer_name: '이기욱 INSIDE FILM 넵 그럴게 부탁드리겠습니다 !',
    type: 'reservation_review',
    status: 'open',
    priority: 'high',
    title: '이기욱 INSIDE FILM 예약 가용 확인 결과',
    summary: '고객이 6/3~6/4 장비 예약 진행을 요청했습니다.',
    recommended_action: '기존 RQ와 대조하세요.',
    evidence: ['최신 고객 메시지: 넵 그럴게 부탁드리겠습니다 !'],
    payload: { follow_up_route: 'schedule', follow_up_task_key: 'reservation_2026_06_03' }
  }]);

  assert.equal(result.mergedActive, 1);
  assert.equal(result.rows[0].id, 'existing-lee');
  assert.match(result.rows[0].summary, /6\/3~6\/4/);
  assert.ok(!requests.some((r) => r.init?.method === 'POST'));
});

test('filterFollowUpRowsAfterAutoReply follows only the authoritative classifier output', () => {
  const rows = [
    { type: 'reply_needed', title: '위치 문의 답변' },
    { type: 'price_review', title: '가격 확인' }
  ];

  assert.deepEqual(filterFollowUpRowsAfterAutoReply(rows, {
    state: 'succeeded', resolutionKind: 'auto_reply_readback'
  }), [
    { type: 'price_review', title: '가격 확인' }
  ]);
  assert.equal(filterFollowUpRowsAfterAutoReply(rows, { sent: true, readbackConfirmed: true }).length, 2);
});

test('buildFollowUpRows keeps local DOM job ids out of UUID job_id column', () => {
  const rows = buildFollowUpRows({
    classification: 'faq',
    confidence: 'high',
    customer: { name: '한이솔' },
    follow_up_items: [{
      type: 'contract_document',
      route: 'document',
      taskKey: 'payment_documents_370000',
      title: '거래명세서 발급 요청',
      summary: '고객이 거래명세서 금액을 알려줌'
    }]
  }, { jobId: 'dom-072d40c56a4cabdf', roomKey: 'preview:21d6b164a492d90e' });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].job_id, null);
  assert.match(rows[0].follow_up_key, /^preview:21d6b164a492d90e:한이솔:contract_document:/);
});

test('buildFollowUpRows preserves Hermes follow-ups even when conversation discovery failed', () => {
  const rows = buildFollowUpRows({
    classification: 'unclear',
    confidence: 'high',
    reason: 'matching Kakao conversation not visible within budget',
    safety_checks: {
      kakao_conversation_opened: false
    },
    customer: { name: 'hellodesk' },
    follow_up_items: [{
      type: 'reply_needed',
      route: 'other',
      taskKey: 'manual_chat_discovery',
      priority: 'high',
      status: 'open',
      title: 'Kakao 대화방 수동 확인 필요',
      customer_name: 'hellodesk',
      summary: '작업 증거의 navigation hint는 hellodesk였으나 Kakao Channel Manager 현재 채팅 목록/검색에서 해당 대화방을 확인하지 못했습니다.',
      recommended_action: '카카오 채널 관리자에서 hellodesk 대화방을 수동으로 찾으세요.',
      blocking_reason: 'matching Kakao conversation not visible within budget'
    }]
  }, { jobId: 'dom-no-match', roomKey: 'preview:03e2dc74d0122490' });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].payload.follow_up_task_key, 'manual_chat_discovery');
});

test('staff-latest turns preserve all explicit AI work and P0 escalation independently', () => {
  const staffLatest = {
    classification: 'reservation',
    confidence: 'high',
    customer: { name: '한결' },
    safety_checks: { kakao_conversation_opened: true, latest_customer_message_after_last_staff_reply: false },
    follow_up_items: [
      { type: 'reply_needed', route: 'other', taskKey: 'ack', title: '확인 답장', summary: '사장이 이미 답한 건' },
      { type: 'incident', route: 'schedule', taskKey: 'damage', title: '장비 파손 즉시 확인', summary: '파손 신고', alert_level: 'p0', alert_reason: '대여 중 파손' }
    ]
  };
  const rows = buildFollowUpRows(staffLatest, { roomKey: 'chat:staff-latest' });
  assert.equal(rows.length, 2, 'AI가 명시한 업무를 마지막 발신자만으로 제거하지 않는다');
  assert.equal(rows[1].title, '장비 파손 즉시 확인');
  assert.equal(buildCanonicalFollowUpCases(staffLatest, { room_key: 'chat:staff-latest' }, []).length, 0);

  // 대화를 열고도 판정 필드를 빼먹은 결정은 fail-closed로 잠근다.
  const omitted = { ...staffLatest, safety_checks: { kakao_conversation_opened: true } };
  assert.equal(buildCanonicalFollowUpCases(omitted, { room_key: 'chat:omitted' }, []).length, 0);
  const verdict = validateAiDecisionContract(omitted);
  assert.equal(verdict.valid, false);
  assert.match(verdict.errors.join('|'), /latest_customer_message_after_last_staff_reply/);
});

test('buildFollowUpRows uses a stable semantic key for same customer task across repeated jobs', () => {
  const first = buildFollowUpRows({
    classification: 'faq',
    confidence: 'high',
    customer: { name: '정시온' },
    follow_up_items: [{
      type: 'contract_document',
      route: 'document',
      taskKey: 'payment_documents_370000',
      priority: 'high',
      title: '정시온 고객 37만원 결제 서류 준비',
      summary: '고객이 오늘 37만원 결제 관련 서류 수령 가능 여부를 문의했습니다.',
      recommended_action: '부가세 포함 37만원 기준으로 필요한 결제/계약/정산 서류를 준비해 전달하세요.',
      evidence: ['37만원 결제 관련 서류 문의']
    }]
  }, { jobId: 'dom-first', roomKey: 'preview:jung-si-on' });
  const second = buildFollowUpRows({
    classification: 'faq',
    confidence: 'high',
    customer: { name: '정시온' },
    follow_up_items: [{
      type: 'contract_document',
      route: 'document',
      taskKey: 'payment_documents_370000',
      priority: 'high',
      title: '정시온 37만원 결제 서류 전달 요청',
      summary: '고객이 전화로 안내받았던 37만원 결제 관련 서류를 요청했습니다. 이전 대화상 계약서 PDF 맥락이 있습니다.',
      recommended_action: '기존 260502-004 정시온 계약/견적/결제 내역을 확인한 뒤 고객에게 필요한 결제 서류 또는 정산서를 전달하세요.',
      evidence: ['37만원 결제 관련 서류 요청']
    }]
  }, { jobId: 'dom-second', roomKey: 'preview:jung-si-on' });

  assert.equal(first[0].follow_up_key, second[0].follow_up_key);
  assert.match(first[0].follow_up_key, /^preview:jung-si-on:정시온:contract_document:/);
});

test('buildFollowUpRows uses the AI taskKey for repeated FAQ follow-ups without amounts or dates', () => {
  const first = buildFollowUpRows({
    classification: 'price',
    confidence: 'high',
    customer: { name: '최재형' },
    follow_up_items: [{
      type: 'price_review',
      route: 'other',
      taskKey: 'student_discount_policy',
      title: '학생 할인율 문의 답변 검토',
      summary: '고객이 학생 할인율이 몇 퍼센트인지 문의했습니다.'
    }]
  }, { jobId: 'dom-first', roomKey: 'preview:choi' });
  const second = buildFollowUpRows({
    classification: 'price',
    confidence: 'high',
    customer: { name: '최재형' },
    follow_up_items: [{
      type: 'price_review',
      route: 'other',
      taskKey: 'student_discount_policy',
      title: '최재형님 학생할인 비율 문의 확인',
      summary: '고객이 학생할인이 몇 프로인지 문의했습니다.'
    }]
  }, { jobId: 'dom-second', roomKey: 'preview:choi' });

  assert.equal(first[0].follow_up_key, second[0].follow_up_key);
  assert.match(first[0].follow_up_key, /discount_policy/);
});

test('semantic owner case prompt gives Hermes exact open-case identities to reuse', () => {
  const prompt = buildHermesPrompt({
    id: 'semantic-owner-case-prompt',
    roomKey: 'chat:jeong',
    preview_text: '애플박스가 없고 전화 부탁드립니다'
  }, {
    ownerCaseContext: {
      status: 'available',
      cases: [{
        caseKey: 'jeong:2026-09-03:applebox-pickup-missing',
        title: '정원근 애플박스 반출 누락',
        requestSummary: '예약한 애플박스 풀과 풀세트를 무인 반출하려는 문의',
        problemSummary: '현장에는 풀 하나만 있고 계약서도 확인되지 않음',
        nextActionSummary: '전화 안내 후 누락 장비와 계약서를 확인',
        tasks: [{ taskKey: 'applebox-pickup-recovery', taskLabel: '누락 장비와 계약서 확인' }]
      }]
    }
  });

  assert.match(prompt, /OWNER CASE CONTEXT/);
  assert.match(prompt, /jeong:2026-09-03:applebox-pickup-missing/);
  assert.match(prompt, /applebox-pickup-recovery/);
  assert.match(prompt, /같은 문의.*caseKey.*정확히 재사용/s);
  assert.match(prompt, /같은 업무.*taskKey.*정확히 재사용/s);
  assert.match(prompt, /장비.*날짜.*수량/s);
  assert.match(prompt, /예약 확인.*한두 단어.*금지/s);
  assert.match(prompt, /RQ.*거래ID.*자동화.*대표용 문구.*금지/s);
  assert.match(prompt, /단독 응답.*네.*대표용 문구.*금지/s);
  assert.doesNotMatch(prompt, /30분.*묶/);
});

test('Gateway turn loads only the exact-room owner case context and marks unavailable reads', async () => {
  const job = {
    jobId: 'semantic-context-job', roomKey: 'chat:semantic-context', roomRevision: 3,
    detectedAt: '2026-09-06T01:00:00.000Z', previewText: '애플박스가 없습니다'
  };
  const snapshot = createGatewayReadySnapshot(job, '2026-09-06T01:00:01.000Z');
  const calls = [];
  const turn = await workerModule.buildKakaoGatewayTurn({
    config: { workOrchestratorV2WorkItemsEnabled: true },
    job,
    capture: { snapshot },
    dependencies: {
      buildReadOnlyLookupContext: async () => ({}),
      buildReadOnlyRagContext: () => null,
      buildBrainContext: () => null,
      buildRecentBotSendsPromptText: () => '',
      buildCorrectionsPromptText: () => '',
      loadOwnerCaseContext: async (input) => {
        calls.push(input);
        return { status: 'available', cases: [] };
      },
      gatewayConfirmationToolAvailable: false
    },
    freshnessGuard: confirmationFreshnessGuard()
  });
  assert.deepEqual(calls, [{ roomKey: job.roomKey, limit: 20 }]);
  assert.deepEqual(turn.internal.ownerCaseContext, { status: 'available', cases: [] });

  const unavailable = await workerModule.buildKakaoGatewayTurn({
    config: { workOrchestratorV2WorkItemsEnabled: true }, job, capture: { snapshot },
    dependencies: {
      buildReadOnlyLookupContext: async () => ({}),
      buildReadOnlyRagContext: () => null,
      buildBrainContext: () => null,
      buildRecentBotSendsPromptText: () => '',
      buildCorrectionsPromptText: () => '',
      loadOwnerCaseContext: async () => { throw new Error('private backend detail'); },
      gatewayConfirmationToolAvailable: false
    },
    freshnessGuard: confirmationFreshnessGuard()
  });
  assert.deepEqual(unavailable.internal.ownerCaseContext, { status: 'unavailable', cases: [] });
  assert.doesNotMatch(unavailable.event.prompt, /private backend detail/);
});

test('semantic owner case metadata survives the reviewed follow-up row boundary', () => {
  const decision = {
    classification: 'reservation',
    confidence: 'high',
    customer: { name: '정원근' },
    owner_case: {
      caseKey: 'jeong:2026-09-03:applebox-pickup-missing',
      title: '정원근 애플박스 반출 누락',
      requestSummary: '예약한 애플박스 풀과 풀세트를 무인 반출하려는 문의입니다.',
      problemSummary: '현장에는 풀 하나만 있고 계약서도 확인되지 않았습니다.',
      nextActionSummary: '전화 안내 후 누락 장비와 계약서를 확인하세요.'
    },
    follow_up_items: [{
      type: 'schedule_check',
      route: 'inventory',
      taskKey: 'applebox-pickup-recovery',
      requiresHumanAction: true,
      priority: 'urgent',
      status: 'open',
      title: '정원근 애플박스 누락·전화·계약서 확인',
      customer_name: '정원근',
      summary: '같은 반출 건에 대한 연속 문의입니다.',
      recommended_action: '누락 장비와 계약서를 확인하세요.'
    }]
  };

  const [row] = buildFollowUpRows(decision, {
    jobId: 'semantic-owner-case-row',
    roomKey: 'chat:jeong'
  });

  assert.equal(row.payload.owner_case_key, decision.owner_case.caseKey);
  assert.equal(row.payload.owner_case_title, decision.owner_case.title);
  assert.equal(row.payload.owner_request_summary, decision.owner_case.requestSummary);
  assert.equal(row.payload.owner_problem_summary, decision.owner_case.problemSummary);
  assert.equal(row.payload.owner_next_action_summary, decision.owner_case.nextActionSummary);
  assert.equal(row.payload.owner_task_key, 'applebox-pickup-recovery');
  assert.equal(row.payload.owner_case_context_status, 'unavailable');
});

test('filterFollowUpRowsAgainstClosedHistory suppresses already dismissed topic tasks', () => {
  const rows = buildFollowUpRows({
    classification: 'price',
    confidence: 'high',
    customer: { name: '최재형' },
    follow_up_items: [
      {
        type: 'price_review',
        route: 'other',
        taskKey: 'student_discount_policy',
        title: '최재형님 학생 할인율 문의 답변 확인',
        summary: '고객이 위치 안내를 받은 뒤 학생 할인율이 몇 프로인지 문의했습니다.'
      },
      {
        type: 'reply_needed',
        route: 'other',
        taskKey: 'student_discount_policy',
        title: '최재형 고객 할인 문의 답장 필요',
        summary: '최신 고객 메시지가 직원 답변 이후 발생한 할인 문의입니다.'
      }
    ]
  }, { jobId: 'dom-second', roomKey: 'preview:choi' });
  const history = [{
    customer_name: '최재형',
    type: 'reply_needed',
    payload: { follow_up_route: 'other', follow_up_task_key: 'student_discount_policy' },
    status: 'dismissed',
    title: '학생 할인 문의 답장 필요',
    summary: '직원 답변 이후 고객이 새 할인 문의를 남겼습니다.'
  }];

  assert.equal(rows.length, 2);
  assert.deepEqual(filterFollowUpRowsAgainstClosedHistory(rows, history), []);
});

test('mergeFollowUpRowsByTopic preserves distinct AI-declared operational tasks', () => {
  const rows = buildFollowUpRows({
    classification: 'reservation',
    confidence: 'medium',
    customer: { name: '박재인' },
    follow_up_items: [
      {
        type: 'reply_needed',
        route: 'other',
        taskKey: 'return_ack',
        title: '반납 및 다음 회차 메모 확인 답장',
        summary: '고객의 반납 완료 및 다음 회차 일정 공유에 대해 짧은 확인 답장이 유용합니다.',
        recommended_action: '확인 답장을 보내세요.',
        suggested_reply_draft: '확인했습니다. 체크해두겠습니다.'
      },
      {
        type: 'damage_repair',
        route: 'inventory',
        taskKey: 'sony_battery_warning',
        title: '경고 메시지 뜬 소니 배터리 확인 필요',
        summary: '고객이 애플박스 위에 둔 소니 배터리가 경고 메시지 발생 배터리라고 설명했습니다.',
        recommended_action: '배터리 상태를 확인하세요.'
      },
      {
        type: 'schedule_check',
        route: 'schedule',
        taskKey: 'next_rental_2026_06_01',
        title: '다음 회차 6/1-6/2 및 5/31 밤 픽업 메모 확인',
        summary: '고객이 다음 회차 일정과 픽업 예정 시간을 전달했습니다.',
        recommended_action: '다음 회차 일정을 확인하세요.'
      }
    ]
  }, { jobId: 'dom-park', roomKey: 'preview:park' });

  const merged = mergeFollowUpRowsByTopic(rows);
  assert.equal(rows.length, 3);
  assert.equal(merged.length, 3);
});

test('buildFollowUpRows keeps one stable key for one reservation split by secondary topics', () => {
  const discount = buildFollowUpRows({
    classification: 'reservation',
    confidence: 'medium',
    customer: { name: '홍지수' },
    follow_up_items: [{
      type: 'reservation_review',
      route: 'schedule',
      taskKey: 'reservation_2026_06_06_burano_movi',
      priority: 'high',
      title: '홍지수님 6/6-6/7 브라노 풀세트 및 모비 문의 확인',
      summary: '고객이 6월 6-7일 브라노 풀세트 대여 가능 여부, 비학생 학생가 가능 여부, 모비 보유 여부를 문의함.',
      recommended_action: '기존 확인요청 건을 기준으로 재고 확인 및 가격 검토를 진행하세요.'
    }]
  }, { jobId: 'dom-hong-a', roomKey: 'preview:hong' });
  const operations = buildFollowUpRows({
    classification: 'reservation',
    confidence: 'medium',
    customer: { name: '홍지수' },
    follow_up_items: [{
      type: 'reservation_review',
      route: 'schedule',
      taskKey: 'reservation_2026_06_06_burano_movi',
      priority: 'high',
      title: '홍지수님 6/6-6/7 브라노 풀세트 + 모비 대여 가능 여부 및 학생가 문의',
      summary: '고객이 2026년 6월 6-7일 브라노 풀세트 대여 가능 여부와 비학생 학생가 적용 가능 여부를 문의했습니다.',
      recommended_action: '반출/반납 시간과 연락처를 요청하고 모비 보유 여부를 직원 확인 후 안내하세요.'
    }]
  }, { jobId: 'dom-hong-b', roomKey: 'preview:hong' });

  assert.equal(discount[0].follow_up_key, operations[0].follow_up_key);
  assert.match(discount[0].follow_up_key, /reservation_review/);
});

test('buildFollowUpTopicKey merges only when Hermes gives both cards the same route and taskKey', () => {
  const rows = buildFollowUpRows({
    classification: 'faq',
    confidence: 'medium',
    customer: { name: '이유찬' },
    follow_up_items: [
      {
        type: 'schedule_check',
        route: 'schedule',
        taskKey: 'intercom_availability',
        title: '인터컴 대여 가능 여부 배터리 상태 확인',
        summary: '고객이 인터콤 대여 가능 여부를 문의했고, 직원이 복귀 후 배터리 상태 확인이 필요하다고 답변한 상태입니다.'
      },
      {
        type: 'reply_needed',
        route: 'schedule',
        taskKey: 'intercom_availability',
        title: '인터콤 대여 가능 여부 문의 답변',
        summary: '고객이 인터콤도 대여 가능한지 문의했습니다.'
      }
    ]
  }, { jobId: 'dom-lee', roomKey: 'preview:lee' });

  const merged = mergeFollowUpRowsByTopic(rows);
  assert.notEqual(rows[0].follow_up_key, rows[1].follow_up_key);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].type, 'schedule_check');
});

test('mergeFollowUpRowsByTopic normalizes customer aliases with issue suffixes', () => {
  const rows = [
    {
      follow_up_key: 'a',
      customer_name: '한시우',
      type: 'damage_repair',
      payload: { follow_up_route: 'inventory', follow_up_task_key: 'missing_damaged_60x' },
      priority: 'normal',
      title: '한시우 미반납/파손 관련 반납 예정 확인',
      summary: '고객이 미반납 물품을 확인 후 가져다 드리겠다고 답변함.'
    },
    {
      follow_up_key: 'b',
      customer_name: '한시우/60x 파손',
      type: 'damage_repair',
      payload: { follow_up_route: 'inventory', follow_up_task_key: 'missing_damaged_60x' },
      priority: 'normal',
      title: '한시우 미반납/파손 관련 반납 확인 필요',
      summary: '고객이 미반납/확인 대상 물품을 확인 후 가져다 드리겠다고 답변함.'
    }
  ];

  assert.equal(mergeFollowUpRowsByTopic(rows).length, 1);
});

test('closeKakaoConversationWindow targets only the opened Kakao customer popup', { skip: process.platform !== 'darwin' }, async () => {
  const script = buildCloseKakaoConversationWindowAppleScript();
  assert.match(script, /close window w/);
  assert.match(script, / - 빌리지 - 카카오비즈니스/);

  let command;
  let args;
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  const spawnImpl = (cmd, nextArgs) => {
    command = cmd;
    args = nextArgs;
    return child;
  };

  const resultPromise = closeKakaoConversationWindow({ title: '정시온 - 빌리지 - 카카오비즈니스 파트너센터' }, { spawnImpl, timeoutMs: 1000 });
  child.stdout.write('closed_conversation_window\n');
  child.emit('close', 0);

  assert.deepEqual(await resultPromise, { status: 'closed_conversation_window' });
  assert.equal(command, 'osascript');
  assert.equal(args[0], '-e');
  assert.equal(args[2], '정시온 - 빌리지 - 카카오비즈니스 파트너센터');
  assert.equal(args[3], '정시온');
});

test('closeKakaoConversationWindow closes only the supplied Windows customer popup through CUA', async () => {
  const calls = [];
  const spawnImpl = (cmd, args) => {
    calls.push({ cmd, args });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    process.nextTick(() => {
      child.stdout.write(JSON.stringify({ ok: true }));
      child.emit('close', 0);
    });
    return child;
  };

  const result = await closeKakaoConversationWindow({
    pid: 8123,
    window_id: 4567,
    title: '정시온 - 빌리지 - 카카오비즈니스 파트너센터'
  }, { platform: 'win32', cuaDriverCommand: 'cua-driver', spawnImpl, timeoutMs: 1000 });

  assert.deepEqual(result, { status: 'closed_conversation_window' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'cua-driver');
  assert.equal(calls[0].args[0], 'call');
  assert.equal(calls[0].args[1], 'press_key');
  assert.deepEqual(JSON.parse(calls[0].args[2]), {
    pid: 8123,
    window_id: 4567,
    key: 'f4',
    modifiers: ['alt']
  });
});

test('closeKakaoConversationTargetViaDevtools closes only the target id', async () => {
  let requestedUrl = '';
  const target = { type: 'page', id: 'target-1', url: 'https://business.kakao.com/space/test/channel/_test/chats/123', close_safe: true };
  const result = await closeKakaoConversationTargetViaDevtools(target, {
    sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223',
    sharedGatewayIdle: () => true,
    fetchImpl: async (url) => {
      requestedUrl = String(url);
      if (requestedUrl.endsWith('/json/list')) return { ok: true, text: async () => JSON.stringify([
        { type: 'page', id: 'list', url: 'https://business.kakao.com/space/test/channel/_test/chats' }, target
      ]) };
      return { ok: true, status: 200, text: async () => 'Target is closing' };
    }
  });

  assert.equal(result.status, 'closed_conversation_target');
  assert.match(requestedUrl, /\/json\/close\/target-1$/);
});

test('owned CDP cleanup preserves Slack work and a changed or last control target', async () => {
  const target = { type: 'page', id: 'popup', url: 'https://business.kakao.com/space/test/channel/_test/chats/123', close_safe: true };
  const main = { type: 'page', id: 'main', url: 'https://business.kakao.com/space/test/channel/_test/chats' };
  for (const fixture of [
    { idle: [false], tabs: [main, target] },
    { idle: [true, false], tabs: [main, target] },
    { idle: [true], tabs: [target] },
    { idle: [true], tabs: [main, { ...target, url: main.url }] },
    { idle: [true], tabs: [main, { ...target, url: target.url + '4' }] }
  ]) {
    let reads = 0;
    const closed = [];
    await closeKakaoConversationTargetViaDevtools(target, {
      sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223',
      sharedGatewayIdle: () => fixture.idle[Math.min(reads++, fixture.idle.length - 1)],
      fetchImpl: async (url) => {
        if (String(url).includes('/json/close/')) closed.push(String(url));
        return { ok: true, text: async () => JSON.stringify(fixture.tabs) };
      }
    });
    assert.deepEqual(closed, [], 'finishing a worker must not close another active client or last control tab');
  }
});

test('owned CDP cleanup does not retry a failed close without a new ownership check', async () => {
  const target = { type: 'page', id: 'popup', url: 'https://business.kakao.com/space/test/channel/_test/chats/123', close_safe: true };
  const main = { type: 'page', id: 'main', url: 'https://business.kakao.com/space/test/channel/_test/chats' };
  let attempts = 0;
  await assert.rejects(closeKakaoConversationTargetViaDevtools(target, {
    sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223', sharedGatewayIdle: () => true,
    fetchImpl: async (url) => {
      if (String(url).endsWith('/json/list')) return { ok: true, text: async () => JSON.stringify([main, target]) };
      if (++attempts === 1) throw new Error('transient disconnect');
      return { ok: true, text: async () => 'Target is closing' };
    }
  }), /transient disconnect/);
  assert.equal(attempts, 1);
});

test('canAutoSendCustomerAnswer only allows high-confidence AI-approved safe replies', () => {
  const baseDecision = {
    confidence: 'high',
    kill_switch_observed: 'active',
    suggested_reply_draft: '네, 확인 후 안내드리겠습니다.',
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '네, 확인 후 안내드리겠습니다.',
      safetyClass: 'simple_ack',
      grounding: 'visible_conversation',
      requiresRag: false
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    }
  };

  assert.equal(canAutoSendCustomerAnswer(baseDecision, { autoSendEnabled: false }).allowed, false);
  assert.deepEqual(canAutoSendCustomerAnswer(baseDecision, { autoSendEnabled: true }), {
    allowed: true,
    reason: 'simple_ack',
    text: '네, 확인 후 안내드리겠습니다.',
    replyMode: 'auto_send',
    confidence: 'high',
    safetyClass: 'simple_ack',
    grounding: 'visible_conversation'
  });
  const authoritativeAvailability = {
    ...completePostActionDecision(),
    post_action_reconciled: true,
    authoritative_sheet_result: { status: 'available', reqID: 'RQ-260724-001' }
  };
  for (const status of ['available', 'warning', 'unavailable', 'unknown']) {
    const forcedAutoSend = {
      ...authoritativeAvailability,
      owner_review_required: false,
      authoritative_sheet_result: { status, reqID: 'RQ-260724-001' },
      reply_decision: {
        ...authoritativeAvailability.reply_decision,
        replyMode: 'auto_send',
        safetyClass: status === 'unknown' ? 'simple_ack' : 'authoritative_availability_answer'
      }
    };
    assert.deepEqual(canAutoSendCustomerAnswer(forcedAutoSend, { autoSendEnabled: true }), {
      allowed: false,
      reason: 'schedule_result_requires_owner_review'
    });
  }
  assert.equal(canAutoSendCustomerAnswer({ ...baseDecision, reply_decision: { ...baseDecision.reply_decision, replyMode: 'draft_only' } }, { autoSendEnabled: true }).allowed, false);
  assert.equal(canAutoSendCustomerAnswer({ ...baseDecision, confidence: 'medium', reply_decision: { ...baseDecision.reply_decision, confidence: 'medium' } }, { autoSendEnabled: true }).allowed, false);
  assert.equal(canAutoSendCustomerAnswer({ ...baseDecision, suggested_reply_draft: '예약 확정됐습니다', reply_decision: { ...baseDecision.reply_decision, text: '예약 확정됐습니다' } }, { autoSendEnabled: true }).allowed, false);
  assert.equal(canAutoSendCustomerAnswer({ ...baseDecision, classification: 'price' }, { autoSendEnabled: true }).allowed, true);
  assert.equal(canAutoSendCustomerAnswer({ ...baseDecision, classification: 'reservation_review' }, { autoSendEnabled: true }).allowed, true);
  assert.equal(canAutoSendCustomerAnswer({ ...baseDecision, classification: 'reservation' }, { autoSendEnabled: true }).allowed, true);
  assert.equal(canAutoSendCustomerAnswer({
    ...baseDecision,
    classification: 'reservation',
    reply_decision: {
      ...baseDecision.reply_decision,
      text: '재학증명서 확인했습니다! 6월 2일 19시 30분에 방문해 주시면 됩니다. 감사합니다.'
    }
  }, { autoSendEnabled: true }).allowed, true);
  assert.equal(canAutoSendCustomerAnswer({ ...baseDecision, owner_review_required: true }, { autoSendEnabled: true }).allowed, false);
  assert.equal(canAutoSendCustomerAnswer({ ...baseDecision, reply_decision: { ...baseDecision.reply_decision, text: '네 대여 가능합니다.' } }, { autoSendEnabled: true }).allowed, false);
  assert.equal(canAutoSendCustomerAnswer({ ...baseDecision, classification: 'reservation', reply_decision: { ...baseDecision.reply_decision, text: '네 예약 가능합니다.' } }, { autoSendEnabled: true }).allowed, false);
  assert.deepEqual(canAutoSendCustomerAnswer({
    ...baseDecision,
    classification: 'reservation',
    latest_customer_message_cluster: '그럼 이렇게 부탁드립니다',
    latest_staff_message: '네 감독님, 해당 구성 예약 가능합니다.',
    visible_messages_used: [
      { sender: '빌리지님', message: '네 감독님, 해당 구성 예약 가능합니다.', time: '오후 1:00' },
      { sender: '김채현', message: '그럼 이렇게 부탁드립니다', time: '오후 1:01' }
    ],
    reply_decision: {
      ...baseDecision.reply_decision,
      text: '네 감독님, 말씀 주신 구성으로 예약 확정해드렸습니다.',
      safetyClass: 'staff_confirmed_reservation_acceptance',
      grounding: 'staff_confirmation'
    }
  }, { autoSendEnabled: true }), {
    allowed: false,
    reason: 'reservation_registration_not_verified'
  });
  assert.equal(canAutoSendCustomerAnswer({ ...baseDecision, classification: 'faq', kill_switch_observed: 'price_paused' }, { autoSendEnabled: true }).allowed, true);
  assert.equal(workerModule.canExecuteCustomerReply({ ...baseDecision, classification: 'price' }, { status: 'price_paused' }).reason, 'kill_switch_price_paused');
});

test('screenshot-like schedule warning is owner-only while an ordinary FAQ remains auto-sendable', () => {
  const scheduleWarning = {
    ...completePostActionDecision(),
    post_action_reconciled: true,
    authoritative_sheet_result: {
      status: 'warning',
      reqID: 'RQ-260820-009',
      results: [{ result: '⚠️ 겹침(가용0)', detail: '백상원 반납8/22 11:40(40분겹침)' }]
    },
    owner_review_required: false,
    reply_decision: {
      ...completePostActionDecision().reply_decision,
      replyMode: 'auto_send',
      safetyClass: 'authoritative_availability_answer',
      text: '8/22 11:00~23:00 기준으로 다시 확인했습니다. 일부 구성은 일정이 겹칩니다.'
    }
  };
  assert.deepEqual(canAutoSendCustomerAnswer(scheduleWarning, { autoSendEnabled: true }), {
    allowed: false,
    reason: 'schedule_result_requires_owner_review'
  });

  const ordinaryFaq = {
    classification: 'faq',
    confidence: 'high',
    kill_switch_observed: 'active',
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '네, 신분증은 방문하실 때 지참해주시면 됩니다.',
      safetyClass: 'simple_ack',
      grounding: 'visible_conversation',
      requiresRag: false
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    }
  };
  assert.equal(canAutoSendCustomerAnswer(ordinaryFaq, { autoSendEnabled: true }).allowed, true);
});

function equipmentIncidentDecision(overrides = {}) {
  return {
    confidence: 'high',
    kill_switch_observed: 'active',
    classification: 'already_answered',
    customer: { name: '백남준' },
    latest_customer_message_cluster: '2470렌즈가 살짝 기스가 있는 것 같은데 교체가 어렵다면 그냥 쓰겠습니다.',
    visible_messages_used: [
      { sender: '백남준', message: '2470렌즈가 살짝 기스가 있는 것 같은데 지금 변경은 어렵겠죠?', time: '오후 11:31' },
      { sender: '백남준', message: '기다리기 어려워서 그냥 이거 사용할게요.', time: '오전 12:01' }
    ],
    follow_up_items: [{
      type: 'completed_log',
      route: 'inventory',
      taskKey: 'lens_condition_2470',
      requiresHumanAction: false,
      actionFamily: 'none',
      businessKey: '',
      priority: 'normal',
      status: 'done',
      title: '백남준 2470 렌즈 상태 안내',
      customer_name: '백남준',
      summary: '고객이 현재 장비를 그대로 사용',
      recommended_action: '',
      evidence: ['고객이 렌즈 기스 사진을 보냄'],
      alertLevel: 'p0',
      alertReason: '대여 중 장비 이상은 즉시 사람 판단이 필요함'
    }],
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '2470은 지금 상태 그대로 가져가시면 됩니다.',
      safetyClass: 'simple_ack',
      grounding: 'visible_conversation',
      requiresRag: false
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    },
    ...overrides
  };
}

test('equipment incident context cannot be auto-sent as a payment acknowledgement', () => {
  const decision = equipmentIncidentDecision({
    classification: 'price',
    follow_up_items: [{
      type: 'damage_repair',
      route: 'inventory',
      taskKey: 'lens_condition_2470',
      requiresHumanAction: true,
      actionFamily: 'inventory_check',
      businessKey: 'equipment:2470',
      priority: 'urgent',
      status: 'open',
      title: '백남준 2470 렌즈 기스 확인',
      summary: '고객이 렌즈 기스 사진을 보냄',
      recommended_action: '즉시 상태 확인',
      alertLevel: 'p0',
      alertReason: '대여 중 장비 상태에 즉시 사람 판단 필요'
    }],
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '결제하시고 오시는 길 확인했습니다. 2470 기스 사진도 봤어요. 여분이 있으면 교체해 드릴게요.',
      safetyClass: 'payment_receipt_ack',
      grounding: 'visible_conversation',
      requiresRag: false
    }
  });

  assert.deepEqual(canAutoSendCustomerAnswer(decision, { autoSendEnabled: true }), {
    allowed: false,
    reason: 'customer_equipment_incident_requires_human'
  });
});

test('equipment incident context cannot be auto-sent as a simple acknowledgement authorizing continued use', () => {
  assert.deepEqual(canAutoSendCustomerAnswer(equipmentIncidentDecision(), { autoSendEnabled: true }), {
    allowed: false,
    reason: 'customer_equipment_incident_requires_human'
  });
});

test('an explicit AI p0 decision reopens its own follow-up for urgent human review', () => {
  const rows = buildFollowUpRows(equipmentIncidentDecision(), {
    id: 'dom-baek-incident',
    room_key: 'kakao:baek',
    customer_name: '백남준'
  });
  const alert = rows.find((row) => row.payload?.alert_level === 'p0');

  assert.ok(alert);
  assert.equal(alert.type, 'completed_log');
  assert.equal(alert.priority, 'urgent');
  assert.equal(alert.status, 'open');
  assert.equal(alert.payload.requires_human_action, true);
});

test('urgent equipment incident Slack cards notify the whole channel and configured owner', () => {
  const message = buildSlackFollowUpMessage({
    id: 'urgent-alert-card',
    type: 'damage_repair',
    priority: 'urgent',
    status: 'open',
    customer_name: '백남준',
    title: '백남준 대여 중 렌즈 기스 긴급 확인',
    summary: '2470 렌즈 기스 사진 접수',
    recommended_action: '즉시 대화와 장비 상태를 확인하세요.',
    payload: {
      alert_level: 'p0',
      alert_reason: '대여 중 장비 이상',
      follow_up_route: 'inventory',
      requires_human_action: true,
      action_family: 'inventory_check'
    }
  }, {
    config: {
      slackMentionUserIds: ['UOWNER'],
      slackChannels: { inventory: '재고관리-agent' }
    }
  });

  assert.match(message.text, /<!channel>/);
  assert.match(message.text, /<@UOWNER>/);
});

test('only the AI explicit p0 field triggers escalation; urgent words and damage type do not', () => {
  const ordinary = {
    type: 'damage_repair',
    priority: 'urgent',
    title: '파손 긴급 확인',
    payload: { alert_level: 'none', incident_safety_alert: true }
  };
  assert.equal(isP0FollowUp(ordinary), false);
  assert.doesNotMatch(buildSlackFollowUpMessage(ordinary, { config: {} }).text, /<!channel>/);

  const explicit = {
    ...ordinary,
    payload: { alert_level: 'p0', alert_reason: 'AI가 즉시 기상 알림이 필요하다고 판단' }
  };
  assert.equal(isP0FollowUp(explicit), true);
  assert.match(buildSlackFollowUpMessage(explicit, { config: {} }).text, /<!channel>/);
});

test('follow-up topic merging cannot erase an AI explicit p0 alert', () => {
  const base = {
    customer_name: '백남준',
    room_key: 'kakao:baek',
    type: 'damage_repair',
    priority: 'urgent',
    status: 'open',
    title: '장비 상태 확인',
    summary: '같은 장비 상태 건',
    recommended_action: '확인',
    evidence: [],
    payload: { follow_up_route: 'inventory', follow_up_task_key: 'lens-2470', alert_level: 'none' }
  };
  const merged = mergeFollowUpRowsByTopic([
    base,
    {
      ...base,
      payload: {
        ...base.payload,
        alert_level: 'p0',
        alert_reason: '대여 중 장비 상태에 즉시 사람 판단 필요'
      }
    }
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].payload.alert_level, 'p0');
  assert.equal(merged[0].payload.alert_reason, '대여 중 장비 상태에 즉시 사람 판단 필요');
});

test('AI decision validation rejects an invalid p0 level and requires a p0 reason', () => {
  const base = equipmentIncidentDecision();
  const invalidLevel = structuredClone(base);
  invalidLevel.follow_up_items[0].alertLevel = 'urgent';
  assert.ok(validateAiDecisionContract(invalidLevel).errors.some((error) => error.includes('alertLevel')));

  const missingReason = structuredClone(base);
  missingReason.follow_up_items[0].alertReason = '';
  assert.ok(validateAiDecisionContract(missingReason).errors.some((error) => error.includes('alertReason')));
});

test('canAutoSendCustomerAnswer gates by grounding instead of topic category', () => {
  const baseDecision = {
    confidence: 'high',
    kill_switch_observed: 'active',
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '네, 확인 후 안내드리겠습니다.',
      safetyClass: 'simple_ack',
      grounding: 'visible_conversation',
      requiresRag: false
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    }
  };
  const groundedPriceQuote = {
    ...baseDecision,
    classification: 'price',
    reply_decision: {
      ...baseDecision.reply_decision,
      text: 'FX3 2일 대여 기준 정가에서 학생할인 30%와 장기할인 10%를 적용해 총 110,000원입니다. VAT 포함 금액입니다.',
      safetyClass: 'sensitive_commitment',
      grounding: 'authoritative_sheet',
      requiresRag: false
    }
  };
  const priceGate = canAutoSendCustomerAnswer(groundedPriceQuote, { autoSendEnabled: true }, {
    priceVerification: { complete: true, totalVatIncluded: 110000 }
  });
  assert.equal(priceGate.allowed, true);
  assert.equal(priceGate.safetyClass, 'sensitive_commitment');
  assert.equal(workerModule.canExecuteCustomerReply(groundedPriceQuote, { status: 'price_paused' }).reason, 'kill_switch_price_paused');
  assert.equal(canAutoSendCustomerAnswer({
    ...groundedPriceQuote,
    reply_decision: { ...groundedPriceQuote.reply_decision, grounding: 'visible_conversation' }
  }, { autoSendEnabled: true }).reason, 'sensitive_commitment_grounding_mismatch');
  assert.equal(canAutoSendCustomerAnswer({
    ...groundedPriceQuote,
    reply_decision: { ...groundedPriceQuote.reply_decision, grounding: 'none' }
  }, { autoSendEnabled: true }).reason, 'reply_grounding_missing');
  assert.equal(canAutoSendCustomerAnswer({
    ...groundedPriceQuote,
    reply_decision: { ...groundedPriceQuote.reply_decision, text: '총 110,000원이고 예약 확정됐습니다.' }
  }, { autoSendEnabled: true }).reason, 'sensitive_commitment_contains_reservation_confirmation');
  assert.equal(canAutoSendCustomerAnswer({
    ...baseDecision,
    classification: 'faq',
    reply_decision: {
      ...baseDecision.reply_decision,
      text: '환불 규정은 대여 시작 전날까지 취소하시면 전액 환불입니다.',
      safetyClass: 'current_policy_answer',
      grounding: 'current_confirmed_policy',
      requiresRag: false
    }
  }, { autoSendEnabled: true }).allowed, true);
  assert.equal(canAutoSendCustomerAnswer({
    ...baseDecision,
    classification: 'faq',
    reply_decision: {
      ...baseDecision.reply_decision,
      text: '파손 시 수리비는 실비 기준으로 청구되고 있습니다.',
      safetyClass: 'rag_grounded_answer',
      grounding: 'retrieved_rag',
      requiresRag: true
    }
  }, { autoSendEnabled: true }).allowed, true);
  assert.equal(canAutoSendCustomerAnswer({
    ...baseDecision,
    reply_decision: { ...baseDecision.reply_decision, safetyClass: 'no_send' }
  }, { autoSendEnabled: true }).reason, 'reply_safety_class_no_send_not_auto_sendable');
  assert.equal(canAutoSendCustomerAnswer({
    ...baseDecision,
    reply_decision: { ...baseDecision.reply_decision, safetyClass: 'document_handoff' }
  }, { autoSendEnabled: true }).reason, 'reply_safety_class_document_handoff_not_auto_sendable');
});

test('numeric price commitments require a complete outer sheet calculation and an exact total match', () => {
  const decision = {
    confidence: 'high',
    kill_switch_observed: 'active',
    classification: 'price',
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '총 결제 금액은 33,000원입니다.',
      safetyClass: 'sensitive_commitment',
      grounding: 'authoritative_sheet',
      requiresRag: false
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    }
  };

  assert.equal(
    canAutoSendCustomerAnswer(decision, { autoSendEnabled: true }).reason,
    'authoritative_price_verification_required'
  );
  assert.equal(
    canAutoSendCustomerAnswer(decision, { autoSendEnabled: true }, {
      priceVerification: { complete: false, totalVatIncluded: 33000, unresolved: ['단렌즈 x1'] }
    }).reason,
    'authoritative_price_verification_incomplete'
  );
  assert.equal(
    canAutoSendCustomerAnswer(decision, { autoSendEnabled: true }, {
      priceVerification: { complete: true, totalVatIncluded: 55000 }
    }).reason,
    'authoritative_price_total_mismatch'
  );
  assert.equal(
    canAutoSendCustomerAnswer(decision, { autoSendEnabled: true }, {
      priceVerification: { complete: true, totalVatIncluded: 33000 }
    }).allowed,
    true
  );
});

test('the live auto-send path re-reads the referenced trade and blocks a partial price before Kakao send', async (t) => {
  assert.equal(typeof workerModule.maybeAutoSendReply, 'function');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmp-price-verification-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const config = {
    autoSendEnabled: true,
    autoSendLogPath: path.join(tmpDir, 'auto-replies.ndjson'),
    gasApiUrl: 'https://gas.example/exec',
    sheetApiKey: 'key',
    fetchImpl: async (url) => {
      const u = new URL(String(url));
      const sheet = u.searchParams.get('sheet');
      const query = u.searchParams.get('query');
      if (sheet === '계약마스터' && query === '260815-001') {
        return { ok: true, status: 200, text: async () => JSON.stringify({ results: [{ data: ['260815-001', '표영현', '', '', '', '', '', '', 1, '예약', '일반', ''] }] }) };
      }
      if (sheet === '스케줄상세' && query === '260815-001') {
        return { ok: true, status: 200, text: async () => JSON.stringify({ results: [
          { data: ['260815-001-01', '260815-001', '소니 GM 100-400mm', '소니 GM 100-400mm', 1, '2026-08-16', '13:00', '2026-08-16', '23:00', '대기', '', 30000, '표영현'] },
          { data: ['260815-001-02', '260815-001', '소니 GM 단렌즈(14)', '소니 GM 단렌즈(14)', 1, '2026-08-16', '13:00', '2026-08-16', '23:00', '대기', '', 0, '표영현'] },
          { data: ['260815-001-03', '260815-001', '사다리', '사다리', 1, '2026-08-16', '13:00', '2026-08-16', '23:00', '대기', '', 0, '표영현'] }
        ] }) };
      }
      throw new Error(`unexpected URL ${url}`);
    }
  };
  const decision = {
    confidence: 'high',
    kill_switch_observed: 'active',
    classification: 'price',
    customer: { name: '표영현' },
    latest_customer_message_cluster: '어제 예약건 총 금액이 얼마인가요?',
    follow_up_items: [{
      type: 'price_review',
      route: 'settlement',
      taskKey: 'trade_total_260815_001',
      requiresHumanAction: false,
      actionFamily: 'none',
      businessKey: 'trade:260815-001',
      priority: 'normal',
      status: 'done',
      title: '표영현 예약 금액 안내',
      summary: '거래 260815-001 총 금액',
      recommended_action: '',
      evidence: ['계약마스터 260815-001', '스케줄상세 조회']
    }],
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '총 결제 금액은 33,000원입니다.',
      safetyClass: 'sensitive_commitment',
      grounding: 'authoritative_sheet',
      requiresRag: false
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    }
  };
  const job = {
    id: 'dom-live-price',
    room_key: 'kakao:pyo',
    preview_text: '표영현 금액 문의',
    unread_count: 1,
    events: [{ reason: 'top_rows_backstop', unread_count: 1 }]
  };

  const result = await workerModule.maybeAutoSendReply({ config, decision, job, navigationContext: {} });

  assert.equal(result.attempted, false);
  assert.equal(result.gate.reason, 'authoritative_price_verification_incomplete');
  assert.deepEqual(result.priceVerification.unresolved, [
    '소니 GM 단렌즈(14) x1',
    '사다리 x1'
  ]);
});

test('validateAiDecisionContract allows sheet-grounded sensitive_commitment auto_send and rejects ungrounded', () => {
  const buildDecision = (grounding) => ({
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '총 110,000원입니다.',
      safetyClass: 'sensitive_commitment',
      grounding,
      requiresRag: false
    }
  });
  const grounded = validateAiDecisionContract(buildDecision('authoritative_sheet'));
  assert.ok(!grounded.errors.some((entry) => entry.includes('sensitive_commitment')));
  const ungrounded = validateAiDecisionContract(buildDecision('visible_conversation'));
  assert.ok(ungrounded.errors.some((entry) => entry.includes('sensitive_commitment requires authoritative_sheet grounding')));
  const noSend = validateAiDecisionContract({
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '안내드립니다.',
      safetyClass: 'no_send',
      grounding: 'visible_conversation',
      requiresRag: false
    }
  });
  assert.ok(noSend.errors.some((entry) => entry.includes('no_send cannot use auto_send')));
});

test('validateAiDecisionContract fails provider error payloads instead of treating them as decisions', () => {
  const authError = validateAiDecisionContract({
    error: 'invalid_grant',
    error_description: 'Refresh token has been revoked',
    kill_switch_observed: 'active'
  });
  assert.equal(authError.valid, false);
  assert.ok(authError.errors.some((entry) => entry.includes('provider/tool error payload')));
  assert.ok(authError.errors.some((entry) => entry.includes('invalid_grant')));
  const empty = validateAiDecisionContract({});
  assert.equal(empty.valid, false);
  assert.ok(empty.errors.some((entry) => entry.includes('decision is empty')));
  const legitimateNoOp = validateAiDecisionContract({
    should_write_to_sheet: false,
    classification: 'ignore',
    reason: '광고 메시지'
  });
  assert.equal(legitimateNoOp.valid, true);
});

test('buildHermesPrompt scopes auto-send by grounding, not topic whitelist', () => {
  const prompt = buildHermesPrompt({ id: 'job-owner-mode', preview_text: '가격 문의' }, { gasApiUrl: 'https://example.test/exec' });
  assert.ok(prompt.includes('자동발송 범위는 주제(카테고리)가 아니라 근거로 정한다'));
  assert.ok(!prompt.includes('가격/환불/파손/세금 draft_only'));
  assert.ok(prompt.includes('파손·분실 배상 다툼, 환불 분쟁, 법적 문제'));
  assert.ok(prompt.includes('grounding="authoritative_sheet"'));
  assert.ok(prompt.includes('price_paused면 가격 자동발송 금지'));
});

test('buildBrainContext exposes Village Brain files only when present on disk', () => {
  const config = { brainContextPath: 'C:\\brain\\ctx.md', brainCustomerProfilesPath: 'C:\\brain\\profiles.jsonl' };
  assert.deepEqual(buildBrainContext(config, { existsImpl: () => true }), {
    enabled: true,
    contextPath: 'C:\\brain\\ctx.md',
    customerProfilesPath: 'C:\\brain\\profiles.jsonl'
  });
  assert.equal(buildBrainContext(config, { existsImpl: () => false }), null);
  const onlyContext = buildBrainContext(config, { existsImpl: (candidate) => candidate === 'C:\\brain\\ctx.md' });
  assert.equal(onlyContext.contextPath, 'C:\\brain\\ctx.md');
  assert.equal(onlyContext.customerProfilesPath, null);
  assert.equal(buildBrainContext({}, { existsImpl: () => true }), null);
});

test('buildHermesPrompt wires Village Brain owner context as advisory read-only knowledge', () => {
  const prompt = buildHermesPrompt({ id: 'job-brain', preview_text: '단골 문의' }, {
    brainContext: {
      enabled: true,
      contextPath: 'C:\\Village\\VILLAGE_Brain\\Ops\\brain-context-latest.md',
      customerProfilesPath: 'C:\\Village\\VILLAGE_Brain\\Ops\\customer-profiles.jsonl'
    }
  });
  assert.ok(prompt.includes('VILLAGE BRAIN OWNER CONTEXT'));
  assert.equal(prompt.includes('G-BRAIN OWNER CONTEXT'), false);
  assert.ok(prompt.includes('brain-context-latest.md'));
  assert.ok(prompt.includes('customer-profiles.jsonl'));
  assert.ok(prompt.includes('할인유형은 현재 대화 근거 우선'));
  assert.ok(prompt.includes('auto_send grounding으로 선언할 수 없다'));
  const withoutBrain = buildHermesPrompt({ id: 'job-brain-none', preview_text: '문의' });
  assert.equal(withoutBrain.includes('VILLAGE BRAIN OWNER CONTEXT'), false);
});

test('closeKakaoConversationTargetViaDevtools never closes the sole main tab after same-target navigation', async () => {
  let fetchCalls = 0;
  const result = await closeKakaoConversationTargetViaDevtools({ id: 'only-tab', close_safe: false }, {
    sharedGatewayIdle: () => true, cdpBaseUrl: 'http://127.0.0.1:9223',
    fetchImpl: async () => {
      fetchCalls += 1;
      throw new Error('must not close');
    }
  });

  assert.deepEqual(result, { status: 'skipped_unsafe_main_target', targetId: 'only-tab' });
  assert.equal(fetchCalls, 0);
});

test('reply prose cannot grant auto-send without an explicit Hermes safety and grounding class', () => {
  const base = {
    classification: 'reservation',
    confidence: 'high',
    kill_switch_observed: 'active',
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '네, 문의 내용 확인 후 안내드리겠습니다.'
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    }
  };

  assert.equal(canAutoSendCustomerAnswer(base, { autoSendEnabled: true }).reason, 'reply_safety_class_missing');
  assert.deepEqual(canAutoSendCustomerAnswer({
    ...base,
    reply_decision: {
      ...base.reply_decision,
      safetyClass: 'simple_ack',
      grounding: 'visible_conversation',
      requiresRag: false
    }
  }, { autoSendEnabled: true }), {
    allowed: true,
    reason: 'simple_ack',
    text: '아직 예약이 확정되지 않았습니다. 장비와 일정을 확인한 뒤 확정 여부를 안내드리겠습니다.',
    replyMode: 'auto_send',
    confidence: 'high',
    safetyClass: 'simple_ack',
    grounding: 'visible_conversation'
  });
});

test('safe payment receipt acknowledgements can auto-send without confirming payment', () => {
  const decision = {
    classification: 'payment_check',
    confidence: 'high',
    kill_switch_observed: 'active',
    latest_customer_message_cluster: '김경은 이름으로 입금 했습니다. 확인 부탁드립니다!',
    visible_messages_used: [
      { sender: '민경', message: '김경은 이름으로 입금 했습니다. 확인 부탁드립니다!', time: '오후 4:14' }
    ],
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '네, 입금 내역 확인해보겠습니다!',
      safetyClass: 'payment_receipt_ack',
      grounding: 'visible_conversation',
      requiresRag: false
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    }
  };

  assert.deepEqual(canAutoSendCustomerAnswer(decision, { autoSendEnabled: true }), {
    allowed: true,
    reason: 'payment_receipt_ack',
    text: '네, 입금 내역 확인해보겠습니다!',
    replyMode: 'auto_send',
    confidence: 'high',
    safetyClass: 'payment_receipt_ack',
    grounding: 'visible_conversation'
  });
  assert.deepEqual(autoReplyRequiresRagSupport(decision, decision.reply_decision.text), {
    required: false,
    reason: 'payment_receipt_ack'
  });
  assert.equal(canAutoSendCustomerAnswer({
    ...decision,
    reply_decision: { ...decision.reply_decision, text: '네, 입금 확인 완료됐습니다!' }
  }, { autoSendEnabled: true }).allowed, false);
});

test('staff wording needs registration verification even when mutable-policy RAG is unnecessary', () => {
  const decision = {
    classification: 'reservation',
    confidence: 'high',
    kill_switch_observed: 'active',
    latest_customer_message_cluster: '넵! 예약잡아주시면 감사드리겠습니다~',
    latest_staff_message: '넵, 감독님 가능하십니다! 예약 잡아드릴까요?',
    visible_messages_used: [
      { sender: '성치훈', message: '성치훈 / 010-4772-4055 / 개인사업자 / 7월 1일 07:00 ~ 7월 2일 07:00', time: '오후 3:48' },
      { sender: '빌리지님', message: '넵, 감독님 가능하십니다! 예약 잡아드릴까요?', time: '오후 4:00' },
      { sender: '성치훈', message: '넵! 예약잡아주시면 감사드리겠습니다~', time: '오후 4:01' }
    ],
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '넵 감독님, 예약 잡아드렸습니다!',
      safetyClass: 'staff_confirmed_reservation_acceptance',
      grounding: 'staff_confirmation',
      requiresRag: false
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    }
  };

  assert.equal(canAutoSendCustomerAnswer(decision, { autoSendEnabled: true }).reason, 'reservation_registration_not_verified');
  assert.deepEqual(autoReplyRequiresRagSupport(decision, decision.reply_decision.text), {
    required: false,
    reason: 'staff_confirmed_reservation_acceptance'
  });
});

test('live quote re-request guidance can auto-send without treating it as a new quote task', () => {
  const reply = '감독님, 최초에 보내드린 내 예약 링크에서 최신 견적서를 확인하실 수 있습니다. 장비/일정이 수정되면 그 링크의 견적서도 최신 내용으로 다시 계산됩니다.';
  const decision = {
    classification: 'faq',
    confidence: 'high',
    kill_switch_observed: 'active',
    latest_customer_message_cluster: '장비 수정했는데 견적서 다시 보내주실 수 있나요?',
    visible_messages_used: [
      { sender: '고객', message: '장비 수정했는데 견적서 다시 보내주실 수 있나요?', time: '오후 2:00' }
    ],
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: reply,
      safetyClass: 'live_quote_link_guidance',
      grounding: 'current_confirmed_policy',
      requiresRag: false
    },
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    }
  };

  assert.deepEqual(canAutoSendCustomerAnswer(decision, { autoSendEnabled: true }), {
    allowed: true,
    reason: 'live_quote_link_guidance',
    text: reply,
    replyMode: 'auto_send',
    confidence: 'high',
    safetyClass: 'live_quote_link_guidance',
    grounding: 'current_confirmed_policy'
  });
  assert.deepEqual(autoReplyRequiresRagSupport(decision, reply), {
    required: false,
    reason: 'live_quote_link_guidance'
  });
});

test('autoReplyRequiresRagSupport skips RAG for pre-approved bankbook/business-registration file handoff', () => {
  assert.deepEqual(autoReplyRequiresRagSupport({
    classification: 'faq',
    latest_customer_message_cluster: '통장 사본이랑 사업자등록증 보내주세요',
    reply_decision: {
      safetyClass: 'document_handoff',
      grounding: 'visible_conversation',
      requiresRag: false,
      attachmentKeys: ['village_bankbook_copy', 'village_business_registration'],
      alreadyDelivered: false
    }
  }, '요청하신 통장 사본과 사업자등록증 전달드립니다.'), {
    required: false,
    reason: 'document_handoff'
  });
});

test('RAG requirement comes from Hermes grounding metadata, not keywords or classification', () => {
  assert.deepEqual(autoReplyRequiresRagSupport({
    classification: 'faq',
    reply_decision: {
      safetyClass: 'simple_ack',
      grounding: 'visible_conversation',
      requiresRag: false
    }
  }, '주소를 확인해 보겠습니다.'), {
    required: false,
    reason: 'simple_ack'
  });
  assert.deepEqual(autoReplyRequiresRagSupport({
    classification: 'reservation',
    reply_decision: {
      safetyClass: 'rag_grounded_answer',
      grounding: 'retrieved_rag',
      requiresRag: true
    }
  }, '확인된 안내입니다.'), {
    required: true,
    reason: 'rag_grounded_answer'
  });
});

test('standard document auto-send only triggers from latest customer request, not old history', () => {
  const decision = {
    classification: 'faq',
    kill_switch_observed: 'active',
    latest_customer_message_cluster: '감사합니다! podong@dodam.media 으로 세금계산서 발행해주시면 입금진행하겠습니다',
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    },
    visible_messages_used: [
      { sender: '김예지', message: '또, 빌리지렌탈샵의 사업자 / 통장사본도 부탁드립니다' },
      { sender: '빌리지님', message: '안녕하세요 빌리지입니다. 요청하신 통장 사본과 사업자등록증 보내드립니다.' },
      { sender: '김예지', message: '감사합니다! podong@dodam.media 으로 세금계산서 발행해주시면 입금진행하겠습니다' }
    ]
  };

  assert.equal(isCustomerDocumentAssetRequest(decision), false);
  assert.equal(canAutoSendCustomerDocumentAssets(decision, { autoSendEnabled: true }).reason, 'document_handoff_not_ai_planned');
});

test('standard document auto-send is blocked after a staff document delivery message', () => {
  const decision = {
    classification: 'faq',
    kill_switch_observed: 'active',
    latest_customer_message_cluster: '사업자등록증이랑 통장 사본 부탁드립니다',
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    },
    visible_messages_used: [
      { sender: '김예지', message: '사업자등록증이랑 통장 사본 부탁드립니다' },
      { sender: '빌리지님', message: '요청하신 통장 사본과 사업자등록증 전달드립니다.' }
    ],
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '요청하신 서류를 전달드립니다.',
      safetyClass: 'document_handoff',
      grounding: 'visible_conversation',
      requiresRag: false,
      attachmentKeys: ['village_bankbook_copy', 'village_business_registration'],
      alreadyDelivered: true
    }
  };

  assert.equal(customerDocumentAssetsAlreadySent(decision), true);
  assert.equal(canAutoSendCustomerDocumentAssets(decision, { autoSendEnabled: true }).reason, 'customer_document_assets_already_sent');
});

test('standard document auto-send does not treat customer tax-invoice business-registration upload as Village document request', () => {
  const decision = {
    classification: 'ignore',
    kill_switch_observed: 'active',
    latest_customer_message_cluster: '알티스트레이블 사업자등록증 (1) (1).pdf, ivan@rtstlabel.com, 여기로 세금계산서 발행해 주시면 감사하겠습니다!, 발행해주시고 말씀한번 해주시면 감사하겠습니다',
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    },
    visible_messages_used: [
      { sender: '하현준', message: '세금계산서 발급받고 싶습니다. 사업자등록증좀 전달해주시면 감사하겠습니다' },
      { sender: '빌리지님', message: '세금계산서 발급하실 거면 저희가 아니라 감독님 사업자등록증 보내주셔야되는데 확인 되실까요?' },
      { sender: '하현준', message: '알티스트레이블 사업자등록증 (1) (1).pdf' },
      { sender: '하현준', message: 'ivan@rtstlabel.com' },
      { sender: '하현준', message: '여기로 세금계산서 발행해 주시면 감사하겠습니다!' },
      { sender: '하현준', message: '발행해주시고 말씀한번 해주시면 감사하겠습니다' }
    ]
  };

  assert.equal(isCustomerDocumentAssetRequest(decision), false);
  assert.equal(canAutoSendCustomerDocumentAssets(decision, { autoSendEnabled: true }).reason, 'document_handoff_not_ai_planned');
});

test('standard document auto-send allows explicit Village bankbook/business-registration request in latest turn', (t) => {
  const assetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'village-document-assets-'));
  const assetPaths = [
    path.join(assetDir, 'bankbook.jpeg'),
    path.join(assetDir, 'business-registration.jpeg')
  ];
  for (const assetPath of assetPaths) fs.writeFileSync(assetPath, 'fixture');
  t.after(() => fs.rmSync(assetDir, { recursive: true, force: true }));
  const decision = {
    classification: 'faq',
    kill_switch_observed: 'active',
    latest_customer_message_cluster: '빌리지렌탈샵의 사업자 / 통장사본도 부탁드립니다',
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    },
    visible_messages_used: [
      { sender: '김예지', message: '빌리지렌탈샵의 사업자 / 통장사본도 부탁드립니다' }
    ],
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '요청하신 통장 사본과 사업자등록증 전달드립니다.',
      safetyClass: 'document_handoff',
      grounding: 'visible_conversation',
      requiresRag: false,
      attachmentKeys: ['village_bankbook_copy', 'village_business_registration'],
      alreadyDelivered: false
    }
  };

  assert.equal(isCustomerDocumentAssetRequest(decision), true);
  assert.equal(canAutoSendCustomerDocumentAssets(decision, {
    autoSendEnabled: true,
    customerDocumentAssetPaths: assetPaths
  }).reason, 'document_handoff');
});

test('document attachments require explicit Hermes attachment intent and never trigger from prose alone', (t) => {
  const assetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'village-document-plan-'));
  const assetPaths = [path.join(assetDir, 'bankbook.jpeg'), path.join(assetDir, 'business.jpeg')];
  for (const assetPath of assetPaths) fs.writeFileSync(assetPath, 'fixture');
  t.after(() => fs.rmSync(assetDir, { recursive: true, force: true }));

  const proseOnly = {
    classification: 'faq',
    kill_switch_observed: 'active',
    latest_customer_message_cluster: '통장 사본과 사업자등록증 보내주세요',
    safety_checks: {
      kakao_conversation_opened: true,
      did_not_classify_from_preview_only: true,
      latest_customer_message_after_last_staff_reply: true
    }
  };
  assert.equal(isCustomerDocumentAssetRequest(proseOnly), false);
  assert.equal(canAutoSendCustomerDocumentAssets(proseOnly, {
    autoSendEnabled: true,
    customerDocumentAssetPaths: assetPaths
  }).allowed, false);

  const planned = {
    ...proseOnly,
    reply_decision: {
      replyMode: 'auto_send',
      confidence: 'high',
      text: '요청하신 두 서류를 전달드립니다.',
      safetyClass: 'document_handoff',
      grounding: 'visible_conversation',
      requiresRag: false,
      attachmentKeys: ['village_bankbook_copy', 'village_business_registration'],
      alreadyDelivered: false
    }
  };
  assert.equal(isCustomerDocumentAssetRequest(planned), true);
  assert.deepEqual(canAutoSendCustomerDocumentAssets(planned, {
    autoSendEnabled: true,
    customerDocumentAssetPaths: assetPaths
  }), {
    allowed: true,
    reason: 'document_handoff',
    text: '요청하신 두 서류를 전달드립니다.',
    replyMode: 'auto_send',
    confidence: 'high',
    attachmentPaths: assetPaths.map((assetPath) => path.resolve(assetPath)),
    safetyClass: 'document_handoff',
    grounding: 'visible_conversation'
  });
});

test('autoReplyRequiresRagSupport marks FAQ and policy/procedure replies for RAG verification', () => {
  assert.deepEqual(autoReplyRequiresRagSupport({
    classification: 'faq',
    reply_decision: { safetyClass: 'current_policy_answer', grounding: 'current_confirmed_policy', requiresRag: false }
  }, '네, 주소 안내드릴게요.'), {
    required: true,
    reason: 'current_policy_answer'
  });
  assert.deepEqual(autoReplyRequiresRagSupport({
    classification: 'reservation',
    reply_decision: { safetyClass: 'simple_ack', grounding: 'visible_conversation', requiresRag: false }
  }, '네, 확인했습니다.'), {
    required: false,
    reason: 'simple_ack'
  });
  assert.deepEqual(autoReplyRequiresRagSupport({
    classification: 'reservation',
    reply_decision: { safetyClass: 'current_policy_answer', grounding: 'current_confirmed_policy', requiresRag: false }
  }, '방문 수령 절차 안내드리겠습니다.'), {
    required: true,
    reason: 'current_policy_answer'
  });
});

test('autoReplyRequiresRagSupport marks mutable policy FAQ for current-policy or RAG verification', () => {
  assert.deepEqual(mutablePolicyAutoReplyRisk({
    latest_customer_message_cluster: '학생할인 몇 프로인가요?'
  }, '학생 할인은 30%입니다.'), {
    mutable: true,
    reason: 'mutable_policy_terms'
  });
  assert.deepEqual(autoReplyRequiresRagSupport({
    classification: 'faq',
    latest_customer_message_cluster: '비학생인데 학생가 적용 가능한가요?',
    reply_decision: { safetyClass: 'current_policy_answer', grounding: 'current_confirmed_policy', requiresRag: false }
  }, '학생가는 적용 어렵습니다.'), {
    required: true,
    reason: 'current_policy_answer'
  });
});

test('currentConfirmedPolicyAutoReplySupport allows owner-confirmed latest discount facts', () => {
  assert.deepEqual(currentConfirmedPolicyAutoReplySupport({
    latest_customer_message_cluster: '학생할인 몇 프로인가요?'
  }, '학생 할인은 30%입니다.'), {
    applicable: true,
    allowed: true,
    reason: 'current_confirmed_policy_match',
    topics: ['student_discount_rate'],
    failedTopics: []
  });
  assert.equal(currentConfirmedPolicyAutoReplySupport({
    latest_customer_message_cluster: '학생할인 몇 프로인가요?'
  }, '학생 할인은 40%입니다.').allowed, false);
  assert.equal(currentConfirmedPolicyAutoReplySupport({
    latest_customer_message_cluster: '보증금 있나요?'
  }, '보증금은 없습니다.').reason, 'policy_not_in_current_confirmed_set_use_rag');
  assert.deepEqual(currentConfirmedPolicyAutoReplySupport({
    latest_customer_message_cluster: '영업시간이 어떻게 되나요?'
  }, '저희는 24시간 운영하고 있습니다.'), {
    applicable: true,
    allowed: true,
    reason: 'current_confirmed_policy_match',
    topics: ['business_hours_policy'],
    failedTopics: []
  });
});

test('policy content lives in current-confirmed-policy.json and gates fail closed without it', () => {
  const config = loadCurrentConfirmedPolicyConfig();
  assert.ok(config, 'the policy config file must ship with the worker');
  assert.match(config.prompt.current_confirmed_policy, /학생 30%/);
  assert.ok(config.topics.some((topic) => topic.key === 'long_term_discount_policy'));
  // 확정 정책(+3시간)의 문구도 대여일수 검증에서 인정되어야 한다 (구 +6시간 문구만 인정하던 회귀 방지).
  assert.equal(currentConfirmedPolicyAutoReplySupport({
    latest_customer_message_cluster: '3시간 넘으면 하루 더 계산되나요?'
  }, '3시간 이내 초과는 같은 일수이고, 그 이상은 +1일로 계산됩니다.').allowed, true);

  // 설정 파일이 없으면 내장값으로 조용히 돌지 않고 정책 주제 auto_send를 전면 보류한다.
  resetCurrentConfirmedPolicyConfigCache();
  process.env.VILLAGE_POLICY_CONFIG_PATH = path.join(os.tmpdir(), 'no-such-policy-config.json');
  try {
    assert.deepEqual(currentConfirmedPolicyAutoReplySupport({
      latest_customer_message_cluster: '학생할인 몇 프로인가요?'
    }, '학생 할인은 30%입니다.'), {
      applicable: false,
      allowed: false,
      reason: 'policy_config_unavailable'
    });
    assert.deepEqual(mutablePolicyAutoReplyRisk({
      latest_customer_message_cluster: '학생할인 몇 프로인가요?'
    }, ''), { mutable: true, reason: 'policy_config_unavailable' });
  } finally {
    delete process.env.VILLAGE_POLICY_CONFIG_PATH;
    resetCurrentConfirmedPolicyConfigCache();
  }
});

test('set quotes are grounded by 세트마스터 alone — component ❓ rows never block pricing', () => {
  // 2026-08-17 567399b가 "모든 독립 품목의 단가" 문구를 넣으면서 세트 구성품(AC라인 등,
  // 단가 없는 포함 액세서리)까지 품목으로 세어 세트 견적 자동발송이 멈췄다(강소원 사례).
  // 청구 라인 정의를 프롬프트에 고정해 같은 회귀를 막는다.
  const prompt = buildHermesPrompt({ id: 'job-price' }, { ragContext: { enabled: true } });
  assert.match(prompt, /세트 전체가 1개/);
  assert.match(prompt, /가격 근거를 깨지 않는다/);
  assert.doesNotMatch(prompt, /모든 독립 품목의 단가/);
});

test('terminal acknowledgement is an advisory prompt hint, never a code-level skip', () => {
  const withHint = buildHermesPrompt({ id: 'job-hint' }, { terminalAckHint: { matched: true, reason: 'terminal_acknowledgement' } });
  assert.match(withHint, /TERMINAL_ACK_HINT/);
  assert.match(withHint, /운영 맥락이 남아 있거나 실질 질문이 보이면 이 힌트를 무시/);
  const withoutHint = buildHermesPrompt({ id: 'job-plain' }, {});
  assert.doesNotMatch(withoutHint, /TERMINAL_ACK_HINT/);
  // 조기 반환 경로가 다시 생기면 안 된다: 워커 소스에 스킵 상태가 존재하지 않아야 한다.
  const workerSource = fs.readFileSync(new URL('./worker.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(workerSource, /ai_skipped_terminal_acknowledgement/);
});

test('buildAutoReplyRagQuestion includes current Kakao context and proposed reply without asking current stock truth', () => {
  const question = buildAutoReplyRagQuestion({
    decision: {
      classification: 'faq',
      customer: { name: '박정병' },
      latest_customer_message_cluster: '혹시 코모도 x도 보유중이신가요?',
      visible_messages_used: [
        { sender: '박정병', message: '혹시 코모도 x도 보유중이신가요?' },
        { sender: '빌리지님', message: '확인해보겠습니다.' }
      ]
    },
    replyText: '안녕하세요 감독님! 코모도 X는 현재 보유 목록에서 확인이 안 됩니다.'
  });

  assert.match(question, /박정병/);
  assert.match(question, /혹시 코모도 x도 보유중/);
  assert.match(question, /AI가 보내려는 답변 초안/);
  assert.match(question, /현재 재고\/예약 가능 여부\/스케줄 확정은 판단하지 말고/);
});

test('buildAutoReplyRagQuestion tells RAG current confirmed policy wins over older history', () => {
  const question = buildAutoReplyRagQuestion({
    decision: {
      classification: 'faq',
      customer: { name: '최재형' },
      latest_customer_message_cluster: '학생 할인율이 몇 퍼센트인가요?'
    },
    replyText: '학생 할인은 30%입니다.'
  });

  assert.match(question, /현재 확정 정책/);
  assert.match(question, /학생30%/);
  assert.match(question, /확정 정책에 없는 보증금\/환불\/계좌\/증빙/);
});

test('evaluateAutoReplyRagSupport allows owner-confirmed current policy FAQ without RAG', async () => {
  let called = false;
  const supported = await evaluateAutoReplyRagSupport({
    config: {},
    decision: {
      classification: 'faq',
      customer: { name: '최필립' },
      latest_customer_message_cluster: '안녕하세요. 영업시간이 어떻게 되나요?',
      reply_decision: { safetyClass: 'current_policy_answer', grounding: 'current_confirmed_policy', requiresRag: false }
    },
    replyText: '안녕하세요! 빌리지는 24시간 운영합니다.',
    askImpl: async () => {
      called = true;
      throw new Error('RAG should not be called for current confirmed business hours');
    }
  });

  assert.equal(supported.allowed, true);
  assert.equal(supported.reason, 'current_confirmed_policy_match');
  assert.deepEqual(supported.currentPolicy.topics, ['business_hours_policy']);
  assert.equal(called, false);
});

test('evaluateAutoReplyRagSupport requires high-confidence retrieved RAG for FAQ auto-send', async () => {
  const base = {
    config: { villageAiUrl: 'https://village-ai.example', ragTimeoutMs: 1000 },
    decision: {
      classification: 'faq',
      customer: { name: '홍길동' },
      latest_customer_message_cluster: '위치가 어디인가요?',
      reply_decision: { safetyClass: 'rag_grounded_answer', grounding: 'retrieved_rag', requiresRag: true }
    },
    job: { preview_text: '홍길동 위치가 어디인가요? 오후 2:30' },
    replyText: '빌리지는 서울 마포구 동교로 23길 32, 2층입니다.'
  };
  const supported = await evaluateAutoReplyRagSupport({
    ...base,
    askImpl: async (payload) => ({
      text: `근거 있음: ${payload.question.slice(0, 20)}`,
      confidence: 'high',
      knowledgeSource: 'retrieved',
      ownerReview: false,
      usedSources: [{ id: 'source-1' }],
      logId: 'rag-1'
    })
  });
  const weak = await evaluateAutoReplyRagSupport({
    ...base,
    askImpl: async () => ({ text: '일반 답변', confidence: 'high', knowledgeSource: 'general', ownerReview: false })
  });

  assert.equal(supported.allowed, true);
  assert.equal(supported.reason, 'rag_high_confidence_retrieved');
  assert.equal(supported.logId, 'rag-1');
  assert.equal(weak.allowed, false);
  assert.equal(weak.reason, 'rag_not_strong_enough_for_auto_send');
});

test('evaluateAutoReplyRagSupport allows owner-confirmed current policy auto-send without RAG', async () => {
  let called = false;
  const supported = await evaluateAutoReplyRagSupport({
    config: { villageAiUrl: 'https://village-ai.example', ragTimeoutMs: 1000 },
    decision: {
      classification: 'faq',
      customer: { name: '최재형' },
      latest_customer_message_cluster: '학생 할인은 몇 프로예요?',
      reply_decision: { safetyClass: 'current_policy_answer', grounding: 'current_confirmed_policy', requiresRag: false }
    },
    replyText: '학생 할인은 30%입니다.',
    askImpl: async () => {
      called = true;
      return {
        text: '학생 할인은 과거에 30%로 안내했습니다.',
        confidence: 'high',
        knowledgeSource: 'retrieved',
        ownerReview: false
      };
    }
  });

  assert.equal(supported.allowed, true);
  assert.equal(supported.reason, 'current_confirmed_policy_match');
  assert.equal(called, false);
  assert.deepEqual(supported.currentPolicy.topics, ['student_discount_rate']);
});

test('evaluateAutoReplyRagSupport blocks current policy mismatch and uses RAG for unconfirmed policy FAQ', async () => {
  const mismatch = await evaluateAutoReplyRagSupport({
    config: { villageAiUrl: 'https://village-ai.example', ragTimeoutMs: 1000 },
    decision: {
      classification: 'faq',
      customer: { name: '최재형' },
      latest_customer_message_cluster: '학생 할인은 몇 프로예요?',
      reply_decision: { safetyClass: 'current_policy_answer', grounding: 'current_confirmed_policy', requiresRag: false }
    },
    replyText: '학생 할인은 40%입니다.',
    askImpl: async () => {
      throw new Error('RAG should not be called for current-policy mismatch');
    }
  });
  let called = false;
  const unknown = await evaluateAutoReplyRagSupport({
    config: { villageAiUrl: 'https://village-ai.example', ragTimeoutMs: 1000 },
    decision: {
      classification: 'faq',
      customer: { name: '홍길동' },
      latest_customer_message_cluster: '보증금 있나요?',
      reply_decision: { safetyClass: 'rag_grounded_answer', grounding: 'retrieved_rag', requiresRag: true }
    },
    replyText: '보증금 안내드리겠습니다.',
    askImpl: async () => {
      called = true;
      return {
        text: '보증금 정책 근거 있음',
        confidence: 'high',
        knowledgeSource: 'retrieved',
        ownerReview: false,
        logId: 'rag-deposit'
      };
    }
  });

  assert.equal(mismatch.allowed, false);
  assert.equal(mismatch.reason, 'current_policy_mismatch_requires_review');
  assert.equal(unknown.allowed, true);
  assert.equal(unknown.reason, 'rag_high_confidence_retrieved');
  assert.equal(unknown.logId, 'rag-deposit');
  assert.equal(called, true);
});

test('isAutoSendEligibleLiveJob allows unread same-day rows and blocks dated/backfill rows from auto-send', () => {
  const now = new Date('2026-06-02T06:50:00.000Z'); // 2026-06-02 15:50 KST
  assert.deepEqual(isAutoSendEligibleLiveJob({
    replayedFromSupabase: true,
    preview_text: '중요 홍길동 1 네 감사합니다 오후 3:45',
    unread_count: 1,
    events: [{ reason: 'top_row_changed', unreadCount: 1 }]
  }, { now }), {
    eligible: false,
    reason: 'supabase_recovery_never_auto_sends'
  });
  assert.deepEqual(isAutoSendEligibleLiveJob({
    preview_text: 'recent booking preview',
    events: [{ reason: 'startup_catchup' }]
  }, { now }), {
    eligible: false,
    reason: 'startup_catchup_never_auto_sends'
  });
  assert.deepEqual(isAutoSendEligibleLiveJob({
    preview_text: '중요 홍길동 네 감사합니다 오후 3:45',
    events: [{ reason: 'top_row_changed' }]
  }, { now }), {
    eligible: true,
    reason: 'top_row_live_time_format'
  });
  assert.deepEqual(isAutoSendEligibleLiveJob({
    preview_text: '중요 김찬위 차가 많이 막혀서 좀 늦을거 같습니다! 죄송합니다 오후 4:28',
    detectedAt: '2026-06-29T07:41:48.086Z',
    events: [{ reason: 'top_row_changed' }]
  }, { now: new Date('2026-06-29T07:49:35.920Z') }), {
    eligible: true,
    reason: 'top_row_live_time_format'
  });
  assert.deepEqual(isAutoSendEligibleLiveJob({
    preview_text: '중요 김찬위 차가 많이 막혀서 좀 늦을거 같습니다! 죄송합니다 오후 4:28',
    detectedAt: '2026-06-29T06:41:48.086Z',
    events: [{ reason: 'top_row_changed' }]
  }, { now: new Date('2026-06-29T07:49:35.920Z') }), {
    eligible: false,
    reason: 'top_row_time_outside_live_window'
  });
  assert.deepEqual(isAutoSendEligibleLiveJob({
    preview_text: '중요 성치훈 성치훈 / 개인사업자 / 7월 1일 07:00 ~ 7월 2일 07:00 감사합니다! 오후 3:48',
    events: [{ reason: 'top_row_changed' }]
  }, { now: new Date('2026-06-29T06:50:00.000Z') }), {
    eligible: true,
    reason: 'top_row_live_time_format'
  });
  assert.deepEqual(isAutoSendEligibleLiveJob({
    preview_text: '중요 홍길동 네 감사합니다 오후 3:45',
    events: [{ reason: 'top_row_changed' }]
  }, { now: new Date('2026-06-02T08:00:00.000Z') }), {
    eligible: false,
    reason: 'top_row_time_outside_live_window'
  });
  assert.equal(isAutoSendEligibleLiveJob({ preview_text: '중요 홍길동 네 감사합니다 오후 3:45', events: [{ reason: 'mutation' }] }, { now }).eligible, false);
  assert.equal(isAutoSendEligibleLiveJob({ payload: { previewText: '중요 홍길동 네 감사합니다 오후 3:45', events: [{ reason: 'top_row_changed' }] } }, { now }).eligible, true);
  assert.deepEqual(isAutoSendEligibleLiveJob({
    preview_text: '중요 홍길동 3 네 감사합니다 오후 3:45',
    unread_count: 3,
    events: [{ reason: 'top_rows_backstop' }]
  }, { now }), {
    eligible: true,
    reason: 'top_row_unread'
  });
  assert.deepEqual(isAutoSendEligibleLiveJob({
    preview_text: '중요 홍길동 네 감사합니다 오후 3:45',
    unread_count: null,
    events: [{ reason: 'top_rows_backstop', unreadCount: 3 }]
  }, { now }), {
    eligible: true,
    reason: 'top_row_unread'
  });
  assert.deepEqual(isAutoSendEligibleLiveJob({
    preview_text: '중요 홍길동 3 네 감사합니다 6월 2일',
    unread_count: 3,
    events: [{ reason: 'top_rows_backstop' }]
  }, { now }), {
    eligible: true,
    reason: 'top_row_unread'
  });
  assert.deepEqual(isAutoSendEligibleLiveJob({
    preview_text: '중요 홍길동 안녕하세요. 영업시간이 어떻게 되나요? 6월 2일',
    events: [{ reason: 'top_row_changed' }]
  }, { now }), {
    eligible: true,
    reason: 'top_row_current_date_label'
  });
  assert.equal(isAutoSendEligibleLiveJob({
    preview_text: '중요 홍길동 3 네 감사합니다 5월 26일',
    unread_count: 3,
    events: [{ reason: 'top_rows_backstop' }]
  }, { now }).eligible, false);
  assert.equal(isAutoSendEligibleLiveJob({ preview_text: '중요 홍길동 네 감사합니다 오후 3:45', events: [{ reason: 'top_rows_backstop' }] }, { now }).eligible, false);
  assert.equal(isAutoSendEligibleLiveJob({ preview_text: '중요 한시우/60x 파손 video 5월 25일', events: [{ reason: 'top_row_changed' }] }, { now }).eligible, false);
  // A live discussion about an older rental is still a current message.
  assert.equal(isAutoSendEligibleLiveJob({ preview_text: '중요 배성문 1월 15일 건은 4만원입니다. 오후 3:45', events: [{ reason: 'top_row_changed' }] }, { now }).eligible, true);
});

test('auto reply dedupe key uses customer message and outgoing text', () => {
  const key = buildAutoReplyDedupeKey({
    job: { preview_text: '최재형 1 빌리지 위치가 어떻게 되나요? 오전 2:29' },
    decision: {
      customer: { name: '최재형' },
      visible_messages_used: [
        { sender: '빌리지님', message: '이전 답변' },
        { sender: '최재형', message: '빌리지 위치가 어떻게 되나요?' }
      ],
      reply_decision: { text: '빌리지는 서울 마포구 동교로 23길 32, 2층입니다.' }
    }
  });

  assert.match(key, /최재형/);
  assert.match(key, /빌리지 위치가 어떻게 되나요/);
  assert.match(key, /동교로 23길 32/);
});

test('auto reply dedupe key prefers stable room key over inconsistent customer label', () => {
  const first = buildAutoReplyDedupeKey({
    job: { roomKey: 'preview:cd489b98fab6669f', preview_text: '김예지2 감사합니다 오후 11:11' },
    decision: {
      customer: { name: '김예지2' },
      visible_messages_used: [{ sender: '김예지', message: '감사합니다! podong@dodam.media 으로 세금계산서 발행해주시면 입금진행하겠습니다' }],
      reply_decision: { text: '요청하신 통장 사본과 사업자등록증 전달드립니다.' }
    }
  });
  const second = buildAutoReplyDedupeKey({
    job: { room_key: 'preview:cd489b98fab6669f', preview_text: '김예지2 감사합니다 오후 11:11' },
    decision: {
      customer: { name: '김예지' },
      visible_messages_used: [{ sender: '김예지', message: '감사합니다! podong@dodam.media 으로 세금계산서 발행해주시면 입금진행하겠습니다' }],
      reply_decision: { text: '요청하신 통장 사본과 사업자등록증 전달드립니다.' }
    }
  });

  assert.equal(first, second);
  assert.match(first, /^preview:cd489b98fab6669f\|/);
});

test('hasRecentSentAutoReply blocks duplicate sent replies only inside window', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmp-auto-replies-'));
  const logPath = path.join(tmpDir, 'auto-replies.ndjson');
  const now = new Date('2026-05-26T17:40:00.000Z');
  const key = '최재형|빌리지 위치가 어떻게 되나요?|동교로 23길 32';
  fs.writeFileSync(logPath, [
    JSON.stringify({ at: '2026-05-26T17:20:00.000Z', dedupeKey: key, result: { sent: true } }),
    JSON.stringify({ at: '2026-05-26T16:00:00.000Z', dedupeKey: 'other', result: { sent: true } })
  ].join('\n'));

  assert.equal(hasRecentSentAutoReply({ autoSendLogPath: logPath }, key, { now, windowMs: 30 * 60 * 1000 }), true);
  assert.equal(hasRecentSentAutoReply({ autoSendLogPath: logPath }, key, { now, windowMs: 5 * 60 * 1000 }), false);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('findKakaoMessageInputElementIndex finds the Kakao message input field', () => {
  const tree = `
- [10] AXStaticText = "한이솔"
- [41] AXTextArea "채팅 메시지 입력 폼" value=""
- [42] AXButton "전송"
`;
  assert.equal(findKakaoMessageInputElementIndex(tree), 41);
  assert.equal(findKakaoSendButtonElementIndex(tree), 42);
  assert.equal(kakaoConversationContainsMessage('- [20] AXStaticText = "네 확인했습니다."', '네 확인했습니다.'), true);
});

test('findKakaoMessageInputElementIndex uses Kakao input form context instead of address bar', () => {
  const tree = `
- [4] AXGroup actions=[AXShowMenu]
  - [6] AXTextField = "business.kakao.com/_xhPMls/chats/4925133758027996" (주소창 및 검색창)
- [681] AXGroup
  - [682] AXGroup (채팅 메시지 입력 폼)
    - [684] AXStaticText = "채팅 메시지 입력 폼"
    - [685] AXTextArea actions=[AXShowMenu, AXScrollToVisible]
    - [693] AXGroup
      - [694] AXButton actions=[AXShowMenu, AXScrollToVisible]
  - [695] AXButton "전송" DISABLED actions=[AXShowMenu, AXScrollToVisible]
`;
  assert.equal(findKakaoMessageInputElementIndex(tree), 685);
  assert.equal(findKakaoSendButtonElementIndex(tree), 695);
});

test('sendKakaoMessageViaChrome clicks send button and verifies sent bubble', { skip: process.platform !== 'darwin' }, async () => {
  const calls = [];
  let stateCalls = 0;
  const spawnImpl = (cmd, args) => {
    calls.push({ cmd, args });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    process.nextTick(() => {
      if (cmd === 'osascript') {
        child.stdout.end('');
      } else if (args[1] === 'get_window_state') {
        stateCalls += 1;
        child.stdout.end(JSON.stringify({
          tree_markdown: stateCalls === 1
            ? '- [41] AXTextArea "채팅 메시지 입력 폼" value=""\n- [42] AXButton "전송"'
            : stateCalls === 2
              ? '- [41] AXTextArea "채팅 메시지 입력 폼" value="네 확인했습니다."\n- [42] AXButton "전송"'
              : '- [20] AXStaticText = "네 확인했습니다."\n- [41] AXTextArea "채팅 메시지 입력 폼" value=""'
        }));
      } else {
        child.stdout.end('{}');
      }
      child.emit('close', 0);
    });
    return child;
  };

  const result = await sendKakaoMessageViaChrome('네 확인했습니다.', {
    conversation_window: { pid: 123, window_id: 456, title: '고객 - 빌리지 - 카카오비즈니스 파트너센터' }
  }, { spawnImpl });

  assert.equal(result.sent, true);
  assert.equal(result.reason, 'sent_via_chrome_verified');
  assert.equal(calls[0].cmd, 'osascript');
  assert.equal(calls[1].args[1], 'get_window_state');
  assert.equal(calls[2].args[1], 'type_text');
  assert.match(calls[2].args[2], /네 확인했습니다/);
  assert.equal(calls[4].args[1], 'get_window_state');
  assert.equal(calls[5].args[1], 'click');
  assert.equal(calls[7].args[1], 'get_window_state');
});

test('sendKakaoMessageViaChrome falls back to DevTools target when AX window is unavailable', async () => {
  const evalCalls = [];
  const result = await sendKakaoMessageViaChrome('확인했습니다.', {
    conversation_target: {
      id: 'chat',
      title: '오래된고객 - 빌리지 - 카카오비즈니스 파트너센터',
      url: 'https://business.kakao.com/_xhPMls/chats/123',
      webSocketDebuggerUrl: 'ws://chat'
    }
  }, {
    evaluateImpl: async (target, expression) => {
      evalCalls.push({ target, expression });
      return { sent: true, reason: 'sent_via_devtools_verified', window_title: target.title };
    }
  });

  assert.equal(result.sent, true);
  assert.equal(result.reason, 'sent_via_devtools_verified');
  assert.equal(result.via_devtools, true);
  assert.equal(result.readback_confirmed, true);
  assert.equal(result.observed_reply_hash, createHash('sha256').update('확인했습니다.').digest('hex'));
  assert.equal(evalCalls.filter(call => call.expression.includes('textarea[placeholder*="메시지"]')).length, 1,
    'the fallback performs one input operation, even when read-only duplicate checks run first');
});

test('actual auto-reply sender emits a source-correlated content-free readback receipt', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-reply-readback-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const replyText = '네 확인했습니다.';
  const replyHash = createHash('sha256').update(replyText).digest('hex');
  const sourceEventKey = 'event-readback-1';
  const confirmedAt = '2026-09-02T01:02:03.000Z';
  const result = await workerModule.maybeAutoSendReply({
    config: {
      autoSendEnabled: true,
      autoSendLogPath: path.join(tmpDir, 'auto-replies.ndjson'),
      fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify({ data: [['active']] }) })
    },
    decision: {
      classification: 'simple_ack', confidence: 'high', kill_switch_observed: 'active',
      customer: { name: '테스트' },
      reply_decision: {
        replyMode: 'auto_send', confidence: 'high', text: replyText,
        safetyClass: 'simple_ack', grounding: 'visible_conversation', requiresRag: false
      },
      safety_checks: {
        kakao_conversation_opened: true,
        did_not_classify_from_preview_only: true,
        latest_customer_message_after_last_staff_reply: true
      }
    },
    job: {
      id: 'job-readback-1', sourceEventKey, room_key: 'room-readback-1',
      preview_text: '테스트 문의', unread_count: 1,
      events: [{ reason: 'top_rows_backstop', unread_count: 1 }]
    },
    navigationContext: {},
    dependencies: {
      now: () => new Date(confirmedAt),
      sendKakaoMessage: async () => ({
        sent: true, reason: 'sent_via_devtools_verified',
        readback_confirmed: true, observed_reply_hash: replyHash
      })
    }
  });

  const expectedId = `reply-readback-${createHash('sha256')
    .update(`village-auto-reply-readback:${sourceEventKey}:${replyHash}`)
    .digest('hex')}`;
  assert.deepEqual(result.readbackReceipt, { id: expectedId, confirmedAt });
  assert.equal(JSON.stringify(result.readbackReceipt).includes(replyText), false);
  assert.equal(Object.hasOwn(result, 'transportMessageId'), false);
});

test('sendKakaoMessageViaDevtools refuses sent=true without a conversation target', async () => {
  assert.deepEqual(await sendKakaoMessageViaDevtools('확인했습니다.', {}), {
    sent: false,
    reason: 'conversation_target_missing'
  });
});

test('sendKakaoMessageViaDevtools attaches local files through Chrome DevTools after text send', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kakao-attach-'));
  const bankbookPath = path.join(dir, 'bankbook.jpeg');
  const businessPath = path.join(dir, 'business.jpeg');
  fs.writeFileSync(bankbookPath, 'bankbook');
  fs.writeFileSync(businessPath, 'business');
  const cdpCalls = [];
  const evalExpressions = [];
  let snapshots=0;

  const result = await sendKakaoMessageViaDevtools('요청하신 통장 사본과 사업자등록증 전달드립니다.', {
    conversation_target: {
      id: 'chat',
      title: '최재형 - 빌리지 - 카카오비즈니스 파트너센터',
      webSocketDebuggerUrl: 'ws://example.test/devtools/page/chat'
    }
  }, {
    attachmentPaths: [bankbookPath, businessPath],
    evaluateImpl: async (_target, expression) => {
      evalExpressions.push(expression);
      if (expression.includes('kakaoConversationText')) return {href:'https://business.kakao.com/chats/test',
        messages:snapshots++ ? ['bankbook.jpeg','business.jpeg'].map(text=>({role:'staff',text})) : []};
      if (expression.includes('kakaoSendMessage')) {
        return { sent: true, reason: 'sent_via_devtools_verified', window_title: '최재형' };
      }
      return { sendClicked: true, selectedFileCount: 2, window_title: '최재형' };
    },
    cdpCallImpl: async (_target, method, params) => {
      cdpCalls.push({ method, params });
      if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (method === 'DOM.querySelector') return { nodeId: 42 };
      if (method === 'DOM.setFileInputFiles') return {};
      return {};
    }
  });

  assert.equal(result.sent, true);
  assert.equal(result.attachments.attached, true);
  assert.deepEqual(cdpCalls.find((call) => call.method === 'DOM.setFileInputFiles').params.files, [bankbookPath, businessPath]);
  assert.equal(evalExpressions.some((expression) => expression.includes('kakaoSendPendingAttachments')), true);
});

test('sendKakaoMessageViaChrome reactivates target window and retries disabled send button', { skip: process.platform !== 'darwin' }, async () => {
  const calls = [];
  let stateCalls = 0;
  let clickCalls = 0;
  const spawnImpl = (cmd, args) => {
    calls.push({ cmd, args });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    process.nextTick(() => {
      if (cmd === 'osascript') {
        child.stdout.end('');
        child.emit('close', 0);
      } else if (args[1] === 'get_window_state') {
        stateCalls += 1;
        const tree = stateCalls >= 4
          ? '- [20] AXStaticText = "네 확인했습니다."\n- [41] AXTextArea "채팅 메시지 입력 폼" value=""'
          : '- [41] AXTextArea "채팅 메시지 입력 폼" value="네 확인했습니다."\n- [42] AXButton "전송"';
        child.stdout.end(JSON.stringify({ tree_markdown: tree }));
        child.emit('close', 0);
      } else if (args[1] === 'click') {
        clickCalls += 1;
        if (clickCalls === 1) {
          child.stderr.end('AXButton "전송" is disabled (AXEnabled = false)');
          child.emit('close', 1);
        } else {
          child.stdout.end('{}');
          child.emit('close', 0);
        }
      } else {
        child.stdout.end('{}');
        child.emit('close', 0);
      }
    });
    return child;
  };

  const result = await sendKakaoMessageViaChrome('네 확인했습니다.', {
    conversation_window: { pid: 123, window_id: 456, title: '고객 - 빌리지 - 카카오비즈니스 파트너센터' }
  }, { spawnImpl });

  assert.equal(result.sent, true);
  assert.equal(result.retried_after_frontmost_activation, true);
  assert.equal(clickCalls, 2);
  assert.ok(calls.filter((call) => call.cmd === 'osascript').length >= 3);
});

test('sendKakaoMessageViaChrome treats Chrome activation failure as non-fatal and verifies send', async () => {
  let stateCalls = 0;
  const spawnImpl = (cmd, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    process.nextTick(() => {
      if (cmd === 'osascript') {
        child.stderr.end('not authorised to send Apple events');
        child.emit('close', 1);
      } else if (args[1] === 'get_window_state') {
        stateCalls += 1;
        child.stdout.end(JSON.stringify({
          tree_markdown: stateCalls >= 3
            ? '- [20] AXStaticText = "네 확인했습니다."\n- [41] AXTextArea "채팅 메시지 입력 폼" value=""'
            : '- [41] AXTextArea "채팅 메시지 입력 폼" value="네 확인했습니다."\n- [42] AXButton "전송"'
        }));
        child.emit('close', 0);
      } else {
        child.stdout.end('{}');
        child.emit('close', 0);
      }
    });
    return child;
  };

  const result = await sendKakaoMessageViaChrome('네 확인했습니다.', {
    conversation_window: { pid: 123, window_id: 456, title: '고객 - 빌리지 - 카카오비즈니스 파트너센터' }
  }, { spawnImpl });

  assert.equal(result.sent, true);
  assert.equal(result.reason, 'sent_via_chrome_verified');
});

test('sendKakaoMessageViaChrome refuses sent=true when Kakao bubble is not verified', async () => {
  const spawnImpl = (_cmd, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    process.nextTick(() => {
      if (args[0] === '-e') {
        child.stdout.end('');
      } else if (args[1] === 'get_window_state') {
        child.stdout.end(JSON.stringify({
          tree_markdown: '- [41] AXTextArea "채팅 메시지 입력 폼" value=""\n- [42] AXButton "전송"'
        }));
      } else {
        child.stdout.end('{}');
      }
      child.emit('close', 0);
    });
    return child;
  };

  const result = await sendKakaoMessageViaChrome('네 확인했습니다.', {
    conversation_window: { pid: 123, window_id: 456, title: '고객 - 빌리지 - 카카오비즈니스 파트너센터' }
  }, { spawnImpl });

  assert.equal(result.sent, false);
  assert.equal(result.reason, 'send_not_verified_in_conversation');
});

test('mapDecisionToStatusPatch routes write and no-write decisions to review states', () => {
  assert.deepEqual(mapDecisionToStatusPatch({ should_write_to_sheet: true }, { sheetResult: { success: true } }), {
    status: 'needs_human_review',
    error_message: null
  });
  assert.deepEqual(mapDecisionToStatusPatch({ should_write_to_sheet: true }, {
    sheetResult: {
      success: false,
      error_type: 'sheet_validation',
      error: '셀 B52에 입력한 데이터가 이 셀에 설정된 데이터 확인 규칙을 위반했습니다.'
    }
  }), {
    status: 'needs_human_review',
    error_message: 'GAS sheet write rejected: 셀 B52에 입력한 데이터가 이 셀에 설정된 데이터 확인 규칙을 위반했습니다.'
  });
  assert.deepEqual(mapDecisionToStatusPatch({ should_write_to_sheet: true }, {
    sheetResult: {
      success: false,
      error_type: 'duplicate_request',
      error: '중복 요청: 동일 건이 이미 예약 등록되어 있습니다'
    }
  }), {
    status: 'ai_skipped_needs_review',
    error_message: 'GAS duplicate skipped: 중복 요청: 동일 건이 이미 예약 등록되어 있습니다'
  });
  assert.deepEqual(mapDecisionToStatusPatch({ should_write_to_sheet: false, reason: '정보부족' }), {
    status: 'ai_skipped_needs_review',
    error_message: '정보부족'
  });
});

test('kakao partner-center alimtalk placeholder is filtered out of conversation evidence', () => {
  const tree = `
- [11] AXStaticText = "김세원"
- [20] AXStaticText = "입금 완료했습니다"
- [21] AXStaticText = "보낸 메시지 가이드"
- [22] AXStaticText = "알림톡/브랜드메시지는 관리자센터에서 확인할 수 없어요."
- [23] AXStaticText = "알림톡/브랜드메시지는 관리자센터에서 확인할 수 없어요. 오전 10:32"
- [30] AXStaticText = "따로 전화해서 안내받았습니다"
`;
  const evidence = extractKakaoConversationEvidence(tree, { title: '김세원 - 빌리지', hints: ['김세원'], maxItems: 10 });
  assert.deepEqual(evidence.visible_static_text_tail, ['김세원', '입금 완료했습니다', '따로 전화해서 안내받았습니다']);
  assert.equal(isKakaoUiPlaceholderLine('알림톡/브랜드메시지는 관리자센터에서 확인할 수 없어요. 오후 08:54'), true);
  assert.equal(isKakaoUiPlaceholderLine('입금 확인했습니다'), false);
});

test('room reply dedupe key ignores the latest customer message so nagging loops collapse to one key', () => {
  const replyText = '반납 날짜와 시간을 한 번만 다시 알려주세요!';
  const first = buildRoomReplyDedupeKey({
    job: { room_key: 'chat:12345', preview_text: '임선 반출 변경 요청 오전 3:35' },
    decision: { customer: { name: '임선' } },
    replyText
  });
  const second = buildRoomReplyDedupeKey({
    job: { room_key: 'chat:12345', preview_text: '임선 아까 직원분께 확인 받았습니다 오전 4:08' },
    decision: { customer: { name: '임선' } },
    replyText
  });
  assert.equal(first, second);
  assert.equal(first.startsWith('chat:12345|'), true);
  assert.equal(buildRoomReplyDedupeKey({ job: { room_key: 'chat:12345' }, decision: {}, replyText: '' }), '');
});

test('hasRecentSentAutoReply supports the roomReplyKey field with a long window', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmp-room-replies-'));
  const logPath = path.join(tmpDir, 'auto-replies.ndjson');
  const now = new Date('2026-08-11T12:00:00.000Z');
  const roomKey = 'chat:12345|반납 날짜와 시간을 한 번만 다시 알려주세요!';
  const lines = [
    JSON.stringify({ at: '2026-08-11T02:00:00.000Z', dedupeKey: 'x|y|z', roomReplyKey: roomKey, result: { sent: true } }),
    JSON.stringify({ at: '2026-08-09T02:00:00.000Z', dedupeKey: 'a|b|c', roomReplyKey: roomKey, result: { sent: true } })
  ];
  fs.writeFileSync(logPath, lines.join(String.fromCharCode(10)));

  assert.equal(hasRecentSentAutoReply({ autoSendLogPath: logPath }, roomKey, { now, windowMs: 24 * 60 * 60 * 1000, keyField: 'roomReplyKey' }), true);
  assert.equal(hasRecentSentAutoReply({ autoSendLogPath: logPath }, roomKey, { now: new Date('2026-08-13T12:00:00.000Z'), windowMs: 24 * 60 * 60 * 1000, keyField: 'roomReplyKey' }), false);
  assert.equal(hasRecentSentAutoReply({ autoSendLogPath: logPath }, 'chat:12345|다른 답장', { now, windowMs: 24 * 60 * 60 * 1000, keyField: 'roomReplyKey' }), false);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('offline resolution reports count as terminal acknowledgements under the conservative guards', () => {
  const liveResolved = {
    previewText: '중요 임선 아 그부분 이야기해서 해결됐습니다 오전 9:44',
    customerName: '임선',
    events: [{ reason: 'mutation' }, { reason: 'top_row_changed' }]
  };
  const navigation = {
    status: 'opened_target_chat',
    conversation_evidence: {
      hint_matched: true,
      visible_static_text_tail: ['빌리지님', '전화로 안내드렸습니다', '임선', '아 그부분 이야기해서 해결됐습니다']
    }
  };
  assert.equal(classifyConservativeTerminalAcknowledgement(liveResolved, navigation).matched, true);

  // 운영 맥락(예약/입금/장비 등)이 화면에 남아 있으면 여전히 Hermes 판단으로 넘긴다.
  assert.equal(classifyConservativeTerminalAcknowledgement(liveResolved, {
    ...navigation,
    conversation_evidence: {
      hint_matched: true,
      visible_static_text_tail: ['빌리지님', '입금 확인 후 처리하겠습니다', '임선', '아 그부분 이야기해서 해결됐습니다']
    }
  }).matched, false);

  // 물음표가 있으면 실질 질문이므로 종결로 처리하지 않는다.
  assert.equal(classifyConservativeTerminalAcknowledgement({
    ...liveResolved,
    previewText: '중요 임선 해결됐을까요? 오전 9:45'
  }, navigation).matched, false);
});

test('buildRecentBotSendsPromptText lists only fresh sends for the same room or customer', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmp-recent-sends-'));
  const logPath = path.join(tmpDir, 'auto-replies.ndjson');
  const now = new Date('2026-08-11T12:00:00.000Z');
  const lines = [
    JSON.stringify({ at: '2026-08-11T03:43:00.000Z', customer: '임선', dedupeKey: 'chat:12345|반출 변경|반납 일시를 알려주세요', result: { sent: true, text: '반납 날짜와 시간을 한 번만 다시 알려주세요!' } }),
    JSON.stringify({ at: '2026-08-03T03:43:00.000Z', customer: '임선', dedupeKey: 'chat:12345|옛 메시지|옛 답장', result: { sent: true, text: '7일 밖의 옛 발송' } }),
    JSON.stringify({ at: '2026-08-11T04:00:00.000Z', customer: '박수정', dedupeKey: 'chat:99999|다른 방|다른 답장', result: { sent: true, text: '다른 방 발송' } }),
    JSON.stringify({ at: '2026-08-11T04:05:00.000Z', customer: '임선', dedupeKey: 'chat:77777|동명이인 방|다른 답장', result: { sent: true, text: '다른 방의 동명이인 발송' } }),
    JSON.stringify({ at: '2026-08-11T04:07:00.000Z', customer: '임선', dedupeKey: '임선|방키 없던 발송|답장', result: { sent: true, text: '방 키 없던 시절의 같은 고객 발송' } }),
    JSON.stringify({ at: '2026-08-11T04:10:00.000Z', customer: '임선', dedupeKey: 'chat:12345|차단|차단', result: { sent: false, text: '차단된 시도' } })
  ];
  fs.writeFileSync(logPath, lines.join(String.fromCharCode(10)));

  const block = buildRecentBotSendsPromptText({ autoSendLogPath: logPath }, { room_key: 'chat:12345', customerName: '임선' }, { now });
  assert.match(block, /RECENT_BOT_SENDS/);
  assert.match(block, /반납 날짜와 시간을 한 번만 다시 알려주세요!/);
  assert.doesNotMatch(block, /옛 발송/);
  assert.doesNotMatch(block, /다른 방 발송/);
  assert.doesNotMatch(block, /동명이인 발송/, '방 키를 아는 동명이인 발송은 다른 방에 주입되면 안 된다');
  assert.match(block, /방 키 없던 시절의 같은 고객 발송/, '방 키가 없던 발송은 이름 폴백으로 매칭한다');
  assert.doesNotMatch(block, /차단된 시도/);
  assert.equal(buildRecentBotSendsPromptText({ autoSendLogPath: logPath }, {}, { now }), '');
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('buildHermesPrompt embeds the recent bot sends block and the owner-manual policy lines', () => {
  const sendsBlock = ['', 'RECENT_BOT_SENDS (자동응대 봇이 이 방/고객에게 최근 7일 내 실제 발송한 메시지, 최신이 마지막):', '- [2026-08-11T03:43:00.000Z] 반납 날짜와 시간을 한 번만 다시 알려주세요!', ''].join(String.fromCharCode(10));
  const prompt = buildHermesPrompt({ id: 'job-1' }, { recentBotSends: sendsBlock });
  assert.match(prompt, /RECENT_BOT_SENDS/);
  assert.match(prompt, /사장\(사람\)의 수동 응대/);
  assert.match(prompt, /재확인 질문을 만들지 마라/);
  assert.match(prompt, /알림톡\/브랜드메시지는 관리자센터에서 확인할 수 없어요/);
});


test('confirmation batch execution preflights all periods and preserves both actual receipts', async () => {
  const first = completeSheetDecision();
  const second = completeSheetDecision({ sheet_row_candidate: {start_date:'2026-07-25',pickup_time:'10:00'} });
  const calls = [];
  const receipt = await workerModule.executeVillageConfirmationRequest({
    config: {}, job: {jobId:'batch',roomKey:'room',roomRevision:7}, roomRevision:7,
    decision:{...first,confirmation_requests:[first,second]},
    dependencies:{
      freshnessGuard:confirmationFreshnessGuard(),
      fetchEquipmentCatalogSnapshot:async()=>{calls.push('catalog');return confirmationCatalogForDecision(first);},
      enrichSheetPayloadWithCustomerDbDiscount:async(_config,payload)=>({payload}),
      ensureConfirmRequestDiscountApplied:async()=>({skipped:true}),
      appendToSheet:async(_config,payload)=>{calls.push(payload.args.반출일);return {success:true,reqID:`RQ-260907-00${calls.length-1}`,results:[]};}
    }
  });
  assert.equal(receipt.status,'ok');
  assert.deepEqual(calls,['catalog','2026-07-24','2026-07-25']);
  assert.deepEqual(receipt.request_ids,['RQ-260907-001','RQ-260907-002']);
});

test('confirmation batch rejects an unverified item with no customer wording before creating the first period', async () => {
  const first=completeSheetDecision();
  const second = completeSheetDecision({
    sheet_row_candidate: { start_date: '2026-07-25', equipment: [{ item: 'invented alias', quantity: 1 }] },
    reservation_inquiry: {
      ...first.reservation_inquiry,
      equipment_requested: [{
        ...first.reservation_inquiry.equipment_requested[0],
        raw_text: '',
        exact_name_from_equipment_catalog: 'invented alias',
        exact_name_from_set_master: null
      }]
    }
  });
  let writes=0;
  const receipt=await workerModule.executeVillageConfirmationRequest({
    job:{jobId:'batch',roomKey:'room',roomRevision:7},roomRevision:7,
    decision:{...first,confirmation_requests:[first,second]},
    dependencies:{freshnessGuard:confirmationFreshnessGuard(),fetchEquipmentCatalogSnapshot:async()=>confirmationCatalogForDecision(first),appendToSheet:async()=>{writes++;return{success:true};},enrichSheetPayloadWithCustomerDbDiscount:async(_config,payload)=>({payload})}
  });
  assert.equal(writes,0);
  assert.equal(receipt.status,'failed');
});

test('confirmation batch rejects a child missing disposition before any lookup or write', async () => {
  const first = completeSheetDecision();
  const second = completeSheetDecision({ sheet_row_candidate: { start_date: '2026-07-25' } });
  delete second.inquiry_disposition;
  const forbidden = async () => assert.fail('invalid batch must fail before external effects');
  const receipt = await workerModule.executeVillageConfirmationRequest({
    job: { jobId: 'batch', roomKey: 'room', roomRevision: 7 },
    decision: { ...first, confirmation_requests: [first, second] },
    dependencies: { fetchEquipmentCatalogSnapshot: forbidden, appendToSheet: forbidden }
  });
  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.request_results.length, 0);
  assert.deepEqual(receipt.unattempted_indices, [0, 1]);
});


test('appendToSheet preserves uncertain pending cutover evidence without replay', async () => {
  let calls=0;
  const result=await workerModule.appendToSheet({gasApiUrl:'https://example.test/exec',sheetApiKey:'test',fetchImpl:async()=>{
    calls++; return new Response(JSON.stringify({success:false,error:'cutover uncertain',code:'pending_request_cutover_uncertain',effectiveRequestId:'RQ-260907-099',replacedReqIDs:['RQ-260907-001'],appliedStages:['new_rows_inserted']}));
  }},{action:'run',func:'insertAndCheckRequest',args:{}});
  assert.equal(calls,1);
  assert.equal(result.partial_success,true);
  assert.equal(result.uncertainWrite,true);
  assert.equal(result.reqID,'RQ-260907-099');
  assert.equal(result.error_type,'pending_request_cutover_uncertain');
});


test('inventory review preserves an unregistered staff-approved reservation without asserting registration', () => {
  const decision = gatewayDecisionFixture({
    classification: 'already_answered', should_write_to_sheet: false, owner_review_required: true,
    existing_confirm_request_ids: ['RQ-260914-014'],
    reservation_inquiry: { is_reservation_inquiry: true, confirmed: true, already_registered: false },
    follow_up_items: [{
      type: 'reservation_review', route: 'inventory', taskKey: 'inventory:approved-reservation',
      priority: 'high', status: 'open', title: 'Approved reservation equipment mapping review',
      customer_name: 'Test customer', summary: 'The approved reservation has an unresolved catalog item.',
      recommended_action: 'Resolve the equipment mapping and finish the approved registration.',
      suggested_reply_draft: '', evidence: ['The staff approved the current customer plan.'],
      blocking_reason: 'Catalog mapping warning', requiresHumanAction: true,
      actionFamily: 'inventory_check', businessKey: 'request:RQ-260914-014', due_hint: 'now'
    }],
    reply_decision: { replyMode: 'no_reply', text: '', shouldCreateTask: true, safetyClass: 'no_send' }
  });
  const accepted = validateAiDecisionContract(decision);
  assert.equal(accepted.valid, true, accepted.errors.join('; '));
  assert.equal(decision.reservation_inquiry.already_registered, false);
  assert.equal(decision.should_write_to_sheet, false);
  for (const change of [
    { status: 'closed' }, { taskKey: '' }, { actionFamily: 'document_approval' },
    { requiresHumanAction: false }, { type: 'faq_answer' }, { route: 'document' }
  ]) {
    const invalid = structuredClone(decision);
    Object.assign(invalid.follow_up_items[0], change);
    assert.equal(validateAiDecisionContract(invalid).valid, false, JSON.stringify(change));
  }
  const dropped = structuredClone(decision);
  dropped.reply_decision.shouldCreateTask = false;
  assert.equal(validateAiDecisionContract(dropped).valid, false);
});

test('registered date change can retain another pending addon RQ as context without authorizing its mutation', async () => {
  const mutation = registeredMutationFixture('date_time_change');
  const decision = registeredDecisionFixture({
    staff_confirmed_mutation: mutation, existing_confirm_request_ids: ['RQ-260914-011']
  });
  const accepted = validateAiDecisionContract(decision, { roomRevision: 7 });
  assert.equal(accepted.valid, true, accepted.errors.join('; '));
  assert.equal(Object.hasOwn(decision.staff_confirmed_mutation, 'request_id'), false);
  const falselyTargeted = structuredClone(decision);
  falselyTargeted.staff_confirmed_mutation.request_id = 'RQ-260914-011';
  assert.equal(validateAiDecisionContract(falselyTargeted, { roomRevision: 7 }).valid, false);
  const unchecked = structuredClone(decision);
  unchecked.safety_checks.duplicate_checked_schedule_detail = false;
  assert.equal(validateAiDecisionContract(unchecked, { roomRevision: 7 }).valid, false);
  const { job, turn } = gatewayTurnFixture();
  const prepared = await workerModule.prepareKakaoGatewayDecision({
    job, turn, finalText: JSON.stringify(decision), trustedToolReceipts: []
  });
  assert.equal(prepared.decision.owner_review_required, true);
  assert.equal(prepared.decision.trusted_registered_reservation_change_receipt, undefined);
});

test('composite registered receipt proves both period and equipment while retaining unrelated rows', async () => {
  const { job, turn } = gatewayTurnFixture();
  const mutation = registeredMutationFixture('equipment_and_date_change', { date_change: {
    new_start_date: '2026-08-27', new_start_time: '07:00', new_end_date: '2026-08-27', new_end_time: '18:00'
  } });
  const exact = registeredReceiptFixture(job, { mutation_kind: mutation.kind, authorized_mutation: mutation });
  const afterRows = exact.authoritative_result.after.schedule.rows;
  exact.authoritative_result.after = registeredAuthoritativeState({ startTime: '07:00', rows: afterRows });
  for (const failure of [null, 'period', 'equipment', 'unrelated-row']) {
    const receipt = structuredClone(exact);
    if (failure === 'period') receipt.authoritative_result.after = registeredAuthoritativeState({ rows: afterRows });
    if (failure === 'equipment') receipt.authoritative_result.after = registeredAuthoritativeState({
      startTime: '07:00', rows: exact.authoritative_result.before.schedule.rows
    });
    if (failure === 'unrelated-row') receipt.authoritative_result.after = registeredAuthoritativeState({
      startTime: '07:00', rows: [afterRows[0], { ...afterRows[1], qty: 3 }]
    });
    let replayCalls = 0;
    const prepared = await workerModule.prepareKakaoGatewayDecision({
      config: {}, job, turn,
      finalText: 'FINAL_JSON\n' + JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: mutation })),
      trustedToolReceipts: [receipt],
      dependencies: { executeRegisteredReservationChange: async () => { replayCalls += 1; } }
    });
    assert.equal(replayCalls, 0);
    if (!failure) {
      assert.equal(prepared.gatewaySafetyFailures.length, 0, JSON.stringify(prepared.gatewaySafetyFailures));
      assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
      assert.equal(prepared.decision.staff_confirmed_mutation.kind, 'equipment_and_date_change');
    } else {
      assert.equal(prepared.gatewaySafetyFailures.includes('trusted_registered_change_readback_contradiction'), true, failure);
      assert.equal(prepared.decision.owner_review_required, true, failure);
      assert.equal(prepared.decision.reply_decision.safetyClass, 'no_send');
    }
  }
});


test('single component replacement receipt requires the same schedule ID, parent, quantity and all unrelated rows', async () => {
  const { job, turn } = gatewayTurnFixture();
  const beforeRows = REGISTERED_SET_ROWS.slice(0, 3);
  const mutation = registeredMutationFixture('equipment_replace', {
    expected_before: [{ schedule_id: beforeRows[1].scheduleId, name: beforeRows[1].name, quantity: beforeRows[1].qty }],
    desired_after: [{ name: 'Replacement component', quantity: 1 }]
  });
  const exactAfter = beforeRows.map((row, index) => index === 1 ? { ...row, name: 'Replacement component' } : { ...row });
  for (const failure of [null, 'row-id', 'parent', 'qty', 'sibling', 'missing-parent', 'mixed']) {
    const afterRows = structuredClone(exactAfter);
    const currentMutation = structuredClone(mutation);
    const before = structuredClone(beforeRows);
    if (failure === 'row-id') afterRows[1].scheduleId = '260824-008-04';
    if (failure === 'parent') afterRows[1].setName = 'Different Set';
    if (failure === 'qty') afterRows[1].qty = 2;
    if (failure === 'sibling') afterRows[2].name = 'Changed sibling';
    if (failure === 'missing-parent') { before.shift(); afterRows.shift(); }
    if (failure === 'mixed') currentMutation.desired_after.push({ name: 'Unpaired addition', quantity: 1 });
    const receipt = registeredReceiptFixture(job, { authorized_mutation: currentMutation, authoritative_result: {
      before: registeredAuthoritativeState({ rows: before }), after: registeredAuthoritativeState({ rows: afterRows })
    } });
    const prepared = await workerModule.prepareKakaoGatewayDecision({ config: {}, job, turn,
      finalText: 'FINAL_JSON\n' + JSON.stringify(registeredDecisionFixture({ staff_confirmed_mutation: currentMutation })),
      trustedToolReceipts: [receipt] });
    if (!failure) {
      assert.equal(prepared.gatewaySafetyFailures.length, 0, JSON.stringify(prepared.gatewaySafetyFailures));
      assert.equal(prepared.decision.reply_decision.replyMode, 'no_reply');
    } else assert.equal(prepared.gatewaySafetyFailures.includes('trusted_registered_change_readback_contradiction'), true, failure);
  }
});

test('trusted cancellation survives finalization and contradictory cancelled readback stays unresolved',async()=>{
 const {job,turn}=gatewayTurnFixture();
 const initial=registeredReceiptFixture(job);
 const before=initial.authoritative_result.before; before.contract.status='예약';
 const mutation=registeredMutationFixture('reservation_cancel',{expected_before:before.schedule.rows.map(r=>({schedule_id:r.scheduleId,name:r.name,quantity:r.qty})),desired_after:[]});
 delete mutation.request_id;
 const after={...before,contract:{...before.contract,status:'취소'},schedule:{rows:[],periods:[],topLevelQuantities:{}},ledger:null};
 const receipt=registeredReceiptFixture(job,{mutation_kind:mutation.kind,authorized_mutation:mutation,applied_stages:['updateContractStatus'],authoritative_result:{before,after}});
 delete receipt.authoritative_result.requestFinalization;
 for(const failure of [null,'status','rows','period','scope']){
  const current=structuredClone(receipt);
  if(failure==='status')current.authoritative_result.after.contract.status='예약';
  if(failure==='rows')current.authoritative_result.after.schedule.rows=[before.schedule.rows[0]];
  if(failure==='period')current.authoritative_result.after.contract.startTime='11:00';
  if(failure==='scope')current.authoritative_result.before.schedule.rows.pop();
  const prepared=await workerModule.prepareKakaoGatewayDecision({config:{},job,turn,finalText:'FINAL_JSON\n'+JSON.stringify(registeredDecisionFixture({staff_confirmed_mutation:mutation,existing_confirm_request_ids:[]})),trustedToolReceipts:[current]});
  if(!failure){assert.deepEqual(prepared.gatewaySafetyFailures,[]);assert.equal(prepared.decision.reply_decision.replyMode,'no_reply');}
  else assert.equal(prepared.gatewaySafetyFailures.includes('trusted_registered_change_readback_contradiction'),true,failure);
 }
});

test('native external allocation requires exact full row readback and retains independent physical follow-up',async()=>{
 const {job,turn}=gatewayTurnFixture();const m=registeredMutationFixture('external_supply_allocation',{expected_before:[{schedule_id:'260824-008-07',name:'모니터',quantity:2}],desired_after:[],external_supply:{supplier:'제휴샵',quantity:1,expected_note:''}});delete m.request_id;
 const before={sources:[{sheet:'스케줄상세',count:1,headers:[],results:[{row:2,data:['260824-008-07','260824-008','모니터','모니터',2,'2026-08-27','06:00','2026-08-27','18:00','대기','',40000,'고객']}]},{sheet:'계약마스터',count:1,headers:[],results:[{row:2,data:['260824-008','고객']}]}]};const after=structuredClone(before);after.sources[0].results[0].data[10]='[외부조달] 제휴샵 | 모니터 | 1대 | 2026-08-27 06:00 ~ 2026-08-27 18:00';
 const receipt=registeredReceiptFixture(job,{mutation_kind:m.kind,authorized_mutation:m,authoritative_result:{before,after},applied_stages:['setScheduleSupplyAllocation']});
 const {registeredReservationChangeRequestDigest}=await import('./staff-confirmed-mutation.mjs');receipt.request_digest=registeredReservationChangeRequestDigest({schema:'village-registered-reservation-change-request/v1',job_id:job.jobId,room_key:job.roomKey,room_revision:job.roomRevision,lease_id:receipt.lease_id,mutation:m});
 const follow={type:'reservation_review',route:'inventory',taskKey:'external-return',requiresHumanAction:true,actionFamily:'inventory_check',businessKey:'trade:260824-008',priority:'high',status:'open',title:'외부 장비 반환 확인',customer_name:'고객',summary:'수급은 확정, 실제 반환 별도',recommended_action:'반납 확인',suggested_reply_draft:'',evidence:['외부 확보'],alertLevel:'none'};
 const decision=registeredDecisionFixture({staff_confirmed_mutation:m,existing_confirm_request_ids:[],follow_up_items:[follow,{...follow,route:'document',taskKey:'quote-price-review',actionFamily:'document_approval',title:'미확정 단가 확인',summary:'별도 단가 미확정',recommended_action:'단가 근거 확인'}]});
 for(const altered of [false,true]){const r=structuredClone(receipt);if(altered)r.authoritative_result.after.sources[0].results[0].data[4]=3;const result=await workerModule.prepareKakaoGatewayDecision({config:{},job,turn,finalText:'FINAL_JSON\n'+JSON.stringify(decision),trustedToolReceipts:[r]});assert.equal(result.decision.reply_decision.replyMode,altered?'draft_only':'no_reply');if(!altered){assert.deepEqual(result.gatewaySafetyFailures,[]);assert.equal(result.decision.follow_up_items.some(i=>i.taskKey==='external-return'),true);assert.equal(result.decision.follow_up_items.some(i=>i.taskKey==='quote-price-review'),true)}}
});

test('verified host quotation intent survives preparation before any native delivery receipt exists',async()=>{
 const {job,turn}=gatewayTurnFixture();
 const decision=documentDecisionFixture({classification:'price',owner_review_required:false,
  price_quote:{source:'trade',id:'261031-009'},
  reply_decision:{replyMode:'auto_send',text:'요청하신 견적서 금액은 부가세 포함 157,080원입니다.',confidence:'high',
   safetyClass:'sensitive_commitment',grounding:'authoritative_sheet',requiresRag:false,shouldCreateTask:false}});
 for(const enabled of [true,false]){
  const prepared=await workerModule.prepareKakaoGatewayDecision({config:{verifiedPricingAutoSendEnabled:enabled},job,turn,finalText:JSON.stringify(decision),trustedToolReceipts:[]});
  assert.equal(prepared.decision.reply_decision.replyMode,enabled?'auto_send':'draft_only');
  assert.equal(prepared.gatewaySafetyFailures.includes('document_execution_without_trusted_receipt'),!enabled);
 }
});
