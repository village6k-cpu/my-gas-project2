#!/usr/bin/env node
import {refreshKakaoConversationWithoutDraft} from './stale-conversation-refresh.mjs';
import {exactExternalSupplyReadback} from './external-supply-allocation.mjs';
import { validateConfirmationBatchDecision, executeConfirmationBatch } from './confirmation-batch.mjs';
import {reservationClarificationConfigured, freshReservationJob, pendingReservationReply, RESERVATION_DATE_POLICY, RESERVATION_PRIORITY_POLICY, RESERVATION_REPLY_POLICY} from './reservation-intake-guard.mjs';
import { automaticQuoteRequest, deliverStatementOnce, deliverStatementsOnce, completeVerifiedPricingWork, verifiedPricingConfigured, verifiedPricingFreshJob, verifiedPricingIssue, pricingDocumentRequested, quoteNeedsSeparateVerification, sendAutomaticPricingDocument, sendAutomaticPricingDocuments } from './verified-pricing.mjs';
import {documentWorkflowErrors, documentClarificationConfigured, verifyDocumentPlan, DOCUMENT_WORKFLOW_PROMPT} from './document-workflow.mjs';
import fs from 'node:fs';
import { exactRegisteredCancellationReadback } from './reservation-cancellation-readback.mjs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { INQUIRY_LIFECYCLE_PROMPT, inquiryLifecycleErrors, validatePendingInquiryRevision } from './inquiry-lifecycle.mjs';
import { reconcileConfirmationBatchReceipt } from './confirmation-batch-reconciliation.mjs';
import { isSharedHermesGatewayIdle } from './shared-hermes-browser.mjs';
import { captureOwnedKakaoRoom, closeOwnedKakaoRoom, buildOwnedDraftInspectionExpression } from './owned-room-capture.mjs';
import { effectiveRegisteredOperationReceipts } from './registered-operation-recovery.mjs';
import { assessKakaoCaptureIntegrity } from './capture-integrity.mjs';
import {
  inquiryConversationKey,
  actionFamilyForFollowUp,
  businessObjectKeyForFollowUp,
  followUpTaskIdentity,
  customerClusterHash,
  renderedMessageHash
} from './follow-up-policy.mjs';
import {
  buildFollowUpCaseLifecycle,
  mergeFollowUpCaseLifecycle
} from './follow-up-case-lifecycle.mjs';
import {
  registeredReservationChangeRequestDigest,
  validateStaffConfirmedMutation
} from './staff-confirmed-mutation.mjs';
import {
  confirmedReservationCommitRequestDigest,
  confirmedRegistrationTarget,
  independentConfirmedRegistrationTargets,
  validateStaffConfirmedRegistration
} from './staff-confirmed-registration.mjs';
export {
  confirmedReservationCommitRequestDigest,
  validateStaffConfirmedRegistration
} from './staff-confirmed-registration.mjs';
import { buildHumanWorkCandidates } from '../work-orchestrator-v2/work-items.mjs';
import { createWorkOrchestratorStore } from '../work-orchestrator-v2/supabase-store.mjs';
import { deriveAutomationResolution, deriveCustomerReplyOutcome } from '../work-orchestrator-v2/automation-resolution.mjs';
import {
  canonicalSourceEventKey,
  validateWorkOrchestratorV2CutoverConfig
} from '../work-orchestrator-v2/contracts.mjs';

export { validateWorkOrchestratorV2CutoverConfig } from '../work-orchestrator-v2/contracts.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const INVENTORY_JUDGMENT = fs.readFileSync(new URL('./inventory-judgment.md', import.meta.url), 'utf8');

const DEFAULT_GAS_API_URL = 'https://script.google.com/macros/s/AKfycbyRff4-lLXmne-iPIEf87x4-CH_5wb-Uv5dCGymELLrpiKluhg2gDdLdVP4Y0MmxnnT/exec';
// 공개 키 폴백 금지 — 키가 구성되지 않은 경로는 조용히 공개 키로 강등되는 대신
// 서버에서 403으로 크게 실패해야 한다 (2026-08-19 권한 감사).
const DEFAULT_SHEET_API_KEY = '';
const VILLAGE_SHEET_ID = '17cl0YlZYA6j9hlTqPFIe5J0UdjuLcfxZyQfKGF00Ksk';
const VILLAGE_OPS_SHEET_ID = '1ssb6EyuRRCU04Zf4UAtdbpYYkWcseGqnhWVONdrqol8';
const DEFAULT_KAKAO_CHANNEL_MANAGER_URL = 'https://business.kakao.com/_xhPMls/chats?t_src=business_partnercenter&t_ch=lnb&t_obj=%EB%82%B4%EC%B1%84%ED%8C%85_%ED%81%B4%EB%A6%AD';
const DEFAULT_KAKAO_REMOTE_DEBUGGING_PORT = '9223';
const HERMES_RAG_ENV_KEYS = [
  'VILLAGE_AI_URL',
  'ASK_API_SECRET',
  'VILLAGE_AI_KAKAO_SKILL_SECRET',
  'VILLAGE_AI_RAG_TIMEOUT_MS'
];
const DEFAULT_SLACK_CHANNELS = {
  schedule: '스케쥴-agent',
  document: '서류발송-agent',
  settlement: '정산-agent',
  inventory: '재고관리-agent',
  other: '기타문의'
};

export function buildSlackRoutingConfig(environment = process.env) {
  return {
    twoChannelRoutingEnabled: String(environment.SLACK_TWO_CHANNEL_ROUTING_ENABLED || '') === '1',
    slackInquiryChannel: String(environment.SLACK_CHANNEL_KAKAO_INQUIRY || '').trim(),
    slackFollowUpChannel: String(environment.SLACK_CHANNEL_FOLLOW_UP || '').trim()
  };
}

export function loadEnvFile(filePath, allowedKeys = null) {
  if (!fs.existsSync(filePath)) return false;
  const allowed = allowedKeys ? new Set(allowedKeys) : null;
  const text = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    if (allowed && !allowed.has(key)) continue;
    let value = line.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
  return true;
}

export function kakaoDevtoolsBaseUrlFromEnv(env = process.env) {
  const explicit = env.KAKAO_DEVTOOLS_URL || env.KAKAO_CDP_HTTP_URL || env.KAKAO_CDP_URL;
  if (explicit) return String(explicit).replace(/\/+$/, '');
  const port = env.KAKAO_REMOTE_DEBUGGING_PORT || env.VILLAGE_KAKAO_REMOTE_DEBUGGING_PORT;
  if (!port) return '';
  return `http://127.0.0.1:${port || DEFAULT_KAKAO_REMOTE_DEBUGGING_PORT}`;
}

function isExecutable(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveHermesCommand(command = 'hermes', env = process.env) {
  if (String(command).includes('/')) return command;
  const home = env.HOME || process.env.HOME || process.env.USERPROFILE || os.homedir() || '';
  const dirs = [
    ...(env.PATH || '').split(path.delimiter).filter(Boolean),
    home ? path.join(home, '.local/bin') : '',
    home ? path.join(home, '.hermes/hermes-agent/venv/bin') : '',
    home ? path.join(home, '.hermes/hermes-agent') : ''
  ].filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, command);
    if (isExecutable(candidate)) return candidate;
  }
  return command;
}

export function resolveCuaDriverCommand(command = 'cua-driver', env = process.env) {
  if (!command) return '';
  if (String(command).includes('/')) return isExecutable(command) ? command : '';
  const home = env.HOME || process.env.HOME || process.env.USERPROFILE || os.homedir() || '';
  const dirs = [
    ...(env.PATH || '').split(path.delimiter).filter(Boolean),
    home ? path.join(home, '.local/bin') : '',
    '/opt/homebrew/bin',
    '/usr/local/bin'
  ].filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, command);
    if (isExecutable(candidate)) return candidate;
  }
  return '';
}

export function normalizeKakaoWorkerControlMode(value = '') {
  const mode = String(value || '').trim().toLowerCase();
  if (mode === 'cua_first') return 'cua_first';
  if (mode === 'devtools_only' || mode === 'cua_disabled' || mode === 'no_cua') return 'devtools_only';
  return 'devtools_first';
}

function numberFromEnv(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function parseMacHidIdleSeconds(ioregText = '') {
  const match = String(ioregText || '').match(/"HIDIdleTime"\s*=\s*(\d+)/);
  if (!match) return null;
  const nanoseconds = Number(match[1]);
  if (!Number.isFinite(nanoseconds)) return null;
  return nanoseconds / 1_000_000_000;
}

export function buildGasReadUrl(gasApiUrl, apiKey, params = {}) {
  const url = new URL(gasApiUrl);
  url.searchParams.set('key', apiKey);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

function buildGvizUrl(sheet, tq) {
  const url = new URL(`https://docs.google.com/spreadsheets/d/${VILLAGE_SHEET_ID}/gviz/tq`);
  url.searchParams.set('tqx', 'out:json');
  url.searchParams.set('sheet', sheet);
  url.searchParams.set('tq', tq);
  return url.toString();
}

function buildOpsGvizUrl(sheet, tq, sheetId = VILLAGE_OPS_SHEET_ID) {
  const url = new URL(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq`);
  url.searchParams.set('tqx', 'out:json');
  url.searchParams.set('sheet', sheet);
  url.searchParams.set('tq', tq);
  return url.toString();
}

function parseGvizResponse(textBody = '') {
  const raw = String(textBody || '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('Invalid GViz response');
  return JSON.parse(raw.slice(start, end + 1));
}

export function normalizeCustomerDbPhoneKey(value = '') {
  let digits = text(value).replace(/\D/g, '');
  if (digits.startsWith('82') && digits.length >= 11) digits = `0${digits.slice(2)}`;
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function normalizeCustomerDbDiscountType(value = '') {
  const normalized = text(value).normalize('NFKC').replace(/\s+/g, '').trim();
  if (!normalized) return '';
  if (normalized === '일반') return '일반';
  if (/단골/.test(normalized)) return '단골';
  if (/제휴/.test(normalized)) return '제휴';
  if (/학생|재학|학번|학사|대학|고등|중학/.test(normalized)) return '학생';
  if (/사업자|개인사업자|프리랜서|프리|개사프|자영|1인|소상공/.test(normalized)) return '개인사업자/프리랜서';
  return '';
}

function pickBestCustomerDbDiscount(matches = []) {
  const rank = { '일반': 1, '개인사업자/프리랜서': 2, '학생': 3, '제휴': 4, '단골': 5 };
  return matches.reduce((best, match) => {
    const discountType = normalizeCustomerDbDiscountType(match.discount);
    if (!discountType) return best;
    if (!best.discountType || (rank[discountType] || 0) > (rank[best.discountType] || 0)) {
      return { discountType, source: match.source, matchedBy: match.matchedBy, rawDiscount: match.discount };
    }
    return best;
  }, { discountType: '', source: '', matchedBy: '', rawDiscount: '' });
}

export async function lookupCustomerDbDiscountForRequest({ customerName = '', phone = '' } = {}, config = {}, options = {}) {
  const fetchImpl = options.fetchImpl || config.fetchImpl || fetch;
  const sheetId = config.villageOpsSheetId || process.env.VILLAGE_OPS_SHEET_ID || VILLAGE_OPS_SHEET_ID;
  const nameKey = text(customerName).trim();
  const phoneKey = normalizeCustomerDbPhoneKey(phone);
  if (!nameKey && !phoneKey) return { matched: false, discountType: '', reason: 'missing_customer_identity', matches: [] };

  const url = options.url || buildOpsGvizUrl('고객DB', 'SELECT A,B,I', sheetId);
  const response = await fetchImpl(url, {
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(options.timeoutMs || config.customerDbTimeoutMs || 20000) : undefined
  });
  const textBody = await response.text();
  if (!response.ok) throw new Error(`Customer DB lookup failed HTTP ${response.status}: ${textBody.slice(0, 300)}`);
  const parsed = parseGvizResponse(textBody);
  if (parsed?.status === 'error' || !Array.isArray(parsed?.table?.rows)) throw new Error('Customer DB lookup returned no valid table');
  const rows = Array.isArray(parsed?.table?.rows) ? parsed.table.rows : [];
  const mapped = rows.map((row) => {
    const cells = Array.isArray(row?.c) ? row.c : [];
    return {
      phone: text(cells[0]?.v).trim(),
      name: text(cells[1]?.v).trim(),
      discount: text(cells[2]?.v).trim(),
      source: 'village2_customer_db_gviz'
    };
  });
  const phoneMatches = phoneKey
    ? mapped.filter((row) => normalizeCustomerDbPhoneKey(row.phone) === phoneKey).map((row) => ({ ...row, matchedBy: 'phone' }))
    : [];
  const nameMatches = nameKey
    ? mapped.filter((row) => row.name === nameKey).map((row) => ({ ...row, matchedBy: 'name' }))
    : [];
  // A supplied phone is an identity fence, not merely a preferred search term.
  const matches = phoneKey ? phoneMatches : nameMatches;
  const distinctPhones = Array.from(new Set(matches.map((row) => normalizeCustomerDbPhoneKey(row.phone)).filter(Boolean)));
  const ambiguous = !phoneKey && distinctPhones.length > 1;
  const best = pickBestCustomerDbDiscount(matches);
  return {
    matched: matches.length > 0,
    ambiguous,
    discountType: ambiguous ? '' : best.discountType,
    rawDiscount: ambiguous ? '' : best.rawDiscount,
    matchedBy: ambiguous ? 'ambiguous_name' : (best.matchedBy || (phoneMatches.length ? 'phone' : (nameMatches.length ? 'name' : ''))),
    source: best.source || (matches[0]?.source || ''),
    matchCount: matches.length,
    distinctPhoneCount: distinctPhones.length,
    matches: matches.slice(0, 5).map((row) => ({ name: row.name, phone: row.phone, discount: row.discount, matchedBy: row.matchedBy }))
  };
}

export async function enrichSheetPayloadWithCustomerDbDiscount(config = {}, sheetPayload = null, options = {}) {
  if (!sheetPayload?.args) return { payload: sheetPayload, lookup: { matched: false, reason: 'missing_sheet_payload' } };
  const args = sheetPayload.args;
  const lookup = await lookupCustomerDbDiscountForRequest({
    customerName: args.예약자명,
    phone: args.연락처
  }, config, options);
  const resolvedDiscount = normalizeCustomerDbDiscountType(args.할인유형)
    || normalizeCustomerDbDiscountType(lookup.discountType);
  if (!resolvedDiscount) return { payload: sheetPayload, lookup };
  return {
    payload: {
      ...sheetPayload,
      args: {
        ...args,
        할인유형: resolvedDiscount
      }
    },
    lookup
  };
}

async function fetchReadOnlyJson(url, { fetchImpl = fetch, timeoutMs = 30000 } = {}) {
  const response = await fetchImpl(url, {
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined
  });
  const textBody = await response.text();
  let data = null;
  try { data = textBody ? JSON.parse(textBody) : null; } catch { data = { raw: textBody }; }
  if (!response.ok) throw new Error(`Read-only GAS lookup failed HTTP ${response.status}: ${JSON.stringify(data).slice(0, 500)}`);
  return data;
}

function catalogNamesFromSheetPayload(payload, headerName) {
  const headers = Array.isArray(payload?.headers) ? payload.headers.map((value) => text(value).trim()) : [];
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const columnIndex = headers.indexOf(headerName);
  if (columnIndex < 0) throw new Error(`Equipment catalog response is missing ${headerName}`);
  return rows
    .map((row) => text(Array.isArray(row) ? row[columnIndex] : '').normalize('NFKC').trim())
    .filter(Boolean);
}

export async function fetchEquipmentCatalogSnapshot(config = {}, options = {}) {
  const gasApiUrl = config.gasApiUrl || DEFAULT_GAS_API_URL;
  const sheetApiKey = config.sheetApiKey || DEFAULT_SHEET_API_KEY;
  const sources = [
    // Rental selections share the set-master price authority. Inventory names
    // remain available through inventory reads, not as additional rental SKUs.
    { sheet: '세트마스터', header: '세트명' }
  ];
  try {
    const payloads = await Promise.all(sources.map(({ sheet }) => fetchReadOnlyJson(
      buildGasReadUrl(gasApiUrl, sheetApiKey, { action: 'read', sheet, limit: 1000 }),
      options
    )));
    const exactNames = [];
    const seen = new Set();
    sources.forEach((source, index) => {
      for (const name of catalogNamesFromSheetPayload(payloads[index], source.header)) {
        if (seen.has(name)) continue;
        seen.add(name);
        exactNames.push(name);
      }
    });
    if (!exactNames.length) throw new Error('Equipment catalog is empty');
    return {
      status: 'ok',
      source_sheets: sources.map((source) => source.sheet),
      exact_names: exactNames,
      error: null
    };
  } catch (error) {
    return {
      status: 'error',
      source_sheets: sources.map((source) => source.sheet),
      exact_names: [],
      error: text(error?.message || error).slice(0, 500) || 'Equipment catalog lookup failed'
    };
  }
}

function extractKillSwitchStatus(data) {
  return data?.data?.[0]?.[0] || data?.values?.[0]?.[0] || data?.value || data?.headers?.[0] || 'not_checked';
}

// Operator controls are host-owned facts. Never authorize or suppress delivery
// using an LLM echo, a prior turn snapshot, or an agent-supplied receipt.
export async function readCustomerReplyExecutionPolicy(config = {}) {
  try {
    const data = await fetchReadOnlyJson(buildGasReadUrl(
      config.gasApiUrl || DEFAULT_GAS_API_URL,
      config.sheetApiKey || DEFAULT_SHEET_API_KEY,
      { action: 'read', sheet: '설정', range: 'A1' }
    ), { fetchImpl: config.fetchImpl || fetch, timeoutMs: 10000 });
    const observed = text(extractKillSwitchStatus(data)).trim();
    return {
      source: 'gas_settings_a1', checkedAt: new Date().toISOString(),
      status: ['active', 'paused', 'price_paused'].includes(observed) ? observed : 'not_checked'
    };
  } catch {
    // Do not log credential-bearing URLs or response bodies.
    return { source: 'gas_settings_a1', checkedAt: new Date().toISOString(), status: 'not_checked', error: 'read_failed' };
  }
}

export function canExecuteCustomerReply(decision, policy = {}) {
  if (policy.error) return { allowed: false, reason: 'kill_switch_read_failed' };
  if (policy.status === 'paused') return { allowed: false, reason: 'kill_switch_paused' };
  if (policy.status === 'price_paused' && (isTypedPriceReply(decision) || ['price', 'price_review', 'quote_send'].includes(decision?.classification))) {
    return { allowed: false, reason: 'kill_switch_price_paused' };
  }
  if (!['active', 'price_paused'].includes(policy.status)) return { allowed: false, reason: 'kill_switch_not_checked' };
  return { allowed: true, reason: 'operator_control_active' };
}

export function parseVillageAiSse(textBody = '') {
  const result = {
    text: '',
    confidence: null,
    ownerReview: null,
    knowledgeSource: null,
    usedSources: [],
    topSimilarity: null,
    logId: null,
    error: null,
    done: false
  };
  for (const eventBlock of String(textBody).split(/\n\n+/)) {
    const dataLines = eventBlock
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim());
    if (!dataLines.length) continue;
    const raw = dataLines.join('\n');
    if (!raw || raw === '[DONE]') {
      result.done = true;
      continue;
    }
    let event;
    try { event = JSON.parse(raw); } catch { continue; }
    if (event.type === 'text') {
      result.text += event.text || event.content || '';
    } else if (event.type === 'meta') {
      if ('confidence' in event) result.confidence = event.confidence;
      if ('ownerReview' in event) result.ownerReview = event.ownerReview;
      if ('knowledgeSource' in event) result.knowledgeSource = event.knowledgeSource;
      if ('usedSources' in event) result.usedSources = event.usedSources || [];
      if ('topSimilarity' in event) result.topSimilarity = event.topSimilarity;
      if ('logId' in event) result.logId = event.logId;
    } else if (event.type === 'done') {
      result.done = true;
    } else if (event.type === 'error') {
      result.error = event.error || event.message || 'RAG error';
    }
  }
  return result;
}

export async function askVillageAi(questionOrPayload, config = {}, options = {}) {
  const villageAiUrl = String(config.villageAiUrl || '').replace(/\/$/, '');
  if (!villageAiUrl) throw new Error('VILLAGE_AI_URL is not configured');
  const payload = typeof questionOrPayload === 'string'
    ? { question: questionOrPayload, userRole: 'customer' }
    : { userRole: 'customer', ...questionOrPayload };
  if (!payload.question || typeof payload.question !== 'string') throw new Error('RAG question is required');
  const headers = { 'Content-Type': 'application/json' };
  if (config.askApiSecret) headers['x-ask-api-secret'] = config.askApiSecret;
  else if (config.villageAiKakaoSkillSecret) headers['x-kakao-skill-secret'] = config.villageAiKakaoSkillSecret;
  const fetchImpl = options.fetchImpl || fetch;
  const response = await fetchImpl(`${villageAiUrl}/api/ask`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(options.timeoutMs || config.ragTimeoutMs || 30000) : undefined
  });
  const textBody = await response.text();
  if (!response.ok) throw new Error(`Village AI RAG lookup failed HTTP ${response.status}: ${textBody.slice(0, 500)}`);
  const parsed = parseVillageAiSse(textBody);
  return {
    text: parsed.text.trim(),
    confidence: parsed.confidence,
    ownerReview: parsed.ownerReview,
    knowledgeSource: parsed.knowledgeSource,
    usedSources: parsed.usedSources,
    topSimilarity: parsed.topSimilarity,
    logId: parsed.logId,
    error: parsed.error,
    done: parsed.done
  };
}

export function buildReadOnlyRagContext(config = {}) {
  const enabled = Boolean(config.villageAiUrl);
  return {
    enabled,
    provider: 'village-ai',
    mode: 'read_only_reference',
    query_policy: {
      use_after_opening_kakao_conversation: true,
      include_screen_context_in_question_string: true,
      use_cases: [
        'current-safe FAQ, included components, pickup/return procedure, and non-mutable policy reference',
        'similar past Kakao conversations and village reply tone examples',
        'trusted shop equipment aliases and established default models, verified against the current catalog for inquiry normalization',
        'follow-up questions such as 그거/이거/같이/아까 말한 것 where recent Kakao context must be summarized into the question',
        'homepage or village historical policy grounding before drafting a reviewed reply'
      ],
      forbidden_uses: [
        'do not replace Kakao screen evidence',
        'do not replace Sheets/GAS duplicate checks',
        'do not use for booking-name extraction or phone extraction',
        'do not use for current inventory availability, actual booking confirmation, or schedule/contract mutations',
        'do not override the worker current_confirmed_policy block with older historical Kakao/RAG when they conflict',
        'do not send Kakao messages or write Sheets from RAG tool output',
        'do not copy-paste RAG text verbatim into the final reply draft'
      ],
      interpretation_rules: {
        high: 'Use actively as reply/procedure reference. For mutable policies, current_confirmed_policy wins when present; otherwise high/retrieved RAG may support auto-send.',
        low: 'Use only for tone/procedure hints; be cautious.',
        no_match_or_empty: 'Do not trust RAG; rely on Kakao screen and operational flow.',
        ownerReview_true: 'Price/discount/payment/refund sensitive; require extra human verification before any auto-send phase.',
        knowledgeSource_retrieved: 'Village material based.',
        knowledgeSource_general: 'May include general knowledge; do not present as firm village policy.'
      }
    },
    tool: enabled
      ? {
          command: 'node tools/ai-browser-worker/worker.mjs --rag-lookup',
          stdin_schema: {
            question: '고객 최신 질문 + 필요한 앞 대화 맥락을 짧게 합친 질문',
            userRole: 'customer',
            context: { previousLogId: 'optional', previousQuestion: 'optional', previousAnswer: 'optional' }
          },
          output_schema: ['text', 'confidence', 'ownerReview', 'knowledgeSource', 'usedSources', 'topSimilarity', 'logId', 'error'],
          env: {
            village_ai_url: 'VILLAGE_AI_URL',
            secret_env: config.askApiSecret
              ? 'ASK_API_SECRET'
              : (config.villageAiKakaoSkillSecret ? 'VILLAGE_AI_KAKAO_SKILL_SECRET' : null)
          },
          secret_policy: 'Do not print API keys or shared secrets. The helper sends the configured ask or Kakao auth header internally.'
        }
      : null,
    unavailable_reason: enabled ? null : 'VILLAGE_AI_URL is not configured in the worker environment.',
    note: 'RAG 답변을 그대로 복붙하지 말고, 카카오 화면의 실제 대화 순서와 최신 고객 메시지를 1차 진실로 본다. 현재 확정 정책과 충돌하는 과거 카톡/RAG는 무시하고, 확정 정책에 없는 보증금/환불/계좌/증빙 등은 high/retrieved RAG로 보강한다.'
  };
}

export function buildBrainContext(config = {}, { existsImpl = fs.existsSync } = {}) {
  const contextPath = text(config.brainContextPath).trim();
  const customerProfilesPath = text(config.brainCustomerProfilesPath).trim();
  const contextAvailable = Boolean(contextPath) && existsImpl(contextPath);
  const profilesAvailable = Boolean(customerProfilesPath) && existsImpl(customerProfilesPath);
  if (!contextAvailable && !profilesAvailable) return null;
  return {
    enabled: true,
    contextPath: contextAvailable ? contextPath : null,
    customerProfilesPath: profilesAvailable ? customerProfilesPath : null
  };
}

export async function buildReadOnlyLookupContext(config, job = {}, options = {}) {
  const gasApiUrl = config.gasApiUrl || DEFAULT_GAS_API_URL;
  const sheetApiKey = config.sheetApiKey || DEFAULT_SHEET_API_KEY;
  const killSwitchUrl = buildGasReadUrl(gasApiUrl, sheetApiKey, {
    action: 'read',
    sheet: '설정',
    range: 'A1'
  });

  const [killSwitch, equipmentCatalog] = await Promise.all([
    (async () => {
      try {
        const data = await fetchReadOnlyJson(killSwitchUrl, options);
        return { status: extractKillSwitchStatus(data), error: null };
      } catch (error) {
        return { status: 'not_checked', error: error.message };
      }
    })(),
    fetchEquipmentCatalogSnapshot(config, options)
  ]);

  return {
    generated_at: new Date().toISOString(),
    job_preview_text: job.preview_text || job.previewText || '',
    kill_switch: killSwitch,
    equipment_catalog: equipmentCatalog,
    lookup_policy: {
      mode: 'read_only',
      allowed_methods: ['GET'],
      forbidden_actions: ['write', 'append', 'run', 'insertAndCheckRequest', 'updateRequest', 'deleteRequest', '발송승인', '등록', 'send']
    },
    lookup_tool: {
      command: 'node.exe scripts/windows/village-live-query.js batch',
      stdin_schema: {
        queries: [{ domain: 'schedule | inventory | customer', query: 'AI-selected exact lookup term', column: 'optional column' }]
      },
      domains: ['schedule', 'inventory', 'customer'],
      max_queries: 12,
      behavior: 'Runs AI-selected read-only searches concurrently, deduplicates identical queries, and preserves each failure as an explicit evidence gap.'
    },
    lookup_urls: {
      kill_switch_read: killSwitchUrl,
      set_master_search_template: buildGasReadUrl(gasApiUrl, sheetApiKey, {
        action: 'search',
        sheet: '세트마스터',
        col: 1,
        query: '{AI_ENCODED_SEARCH_QUERY}'
      }),
      equipment_master_search_template: buildGasReadUrl(gasApiUrl, sheetApiKey, {
        action: 'search',
        sheet: '장비마스터',
        col: 1,
        query: '{AI_ENCODED_SEARCH_QUERY}'
      }),
      request_search_template: buildGasReadUrl(gasApiUrl, sheetApiKey, {
        action: 'search',
        sheet: '확인요청',
        col: 'A',
        query: '{AI_ENCODED_REQ_ID_OR_NAME}'
      }),
      contract_master_recent_gviz: buildGvizUrl('계약마스터', "SELECT A,B,E,G,J WHERE J='예약' ORDER BY A DESC LIMIT 80"),
      schedule_detail_by_trade_id_gviz_template: buildGvizUrl('스케줄상세', "SELECT B,C,D,E,F,H WHERE B='{AI_TRADE_ID}' LIMIT 50"),
      request_recent_gviz: buildGvizUrl('확인요청', "SELECT K,B,F WHERE K!='' ORDER BY A DESC LIMIT 50"),
      request_recent_with_results_gviz: buildGvizUrl('확인요청', "SELECT A,B,C,D,E,F,G,I,J,K,L,M,N,O,P,Q,R WHERE A!='' ORDER BY A DESC LIMIT 80"),
      request_by_req_id_gviz_template: buildGvizUrl('확인요청', "SELECT A,B,C,D,E,F,G,I,J,K,L,M,N,O,P,Q,R WHERE A='{AI_REQ_ID}' LIMIT 30"),
      request_by_customer_gviz_template: buildGvizUrl('확인요청', "SELECT A,B,C,D,E,F,G,I,J,K,L,M,N,O,P,Q,R WHERE K='{AI_CUSTOMER_NAME}' ORDER BY A DESC LIMIT 30"),
      customer_db_by_name_search_template: buildGasReadUrl(gasApiUrl, sheetApiKey, {
        action: 'search',
        sheet: '고객DB',
        col: 2,
        query: '{AI_CUSTOMER_NAME}'
      }),
      village2_customer_db_discount_gviz: buildOpsGvizUrl('고객DB', 'SELECT A,B,I'),
      contract_by_trade_id_search_template: buildGasReadUrl(gasApiUrl, sheetApiKey, {
        action: 'search',
        sheet: '계약마스터',
        col: 1,
        query: '{AI_TRADE_ID}'
      }),
      schedule_by_trade_id_search_template: buildGasReadUrl(gasApiUrl, sheetApiKey, {
        action: 'search',
        sheet: '스케줄상세',
        col: 2,
        query: '{AI_TRADE_ID}'
      })
    },
    note: 'These URLs are read-only lookup aids. 확인요청 columns: A=reqID, B-E period, F equipment, G qty, I result, J detail, K customer, L phone, M discount, N register command, O register status, P tradeID, Q memo, R extra. 계약마스터 columns include A tradeID, B customer, C phone, E-H period, J status, K discount. 고객DB columns: A phone, B customer name, C affiliation when present, I discount/segment when present; discount: current conversation first, identity-safe DB fallback. Match supplied phone; unique name only without phone. AI must decide what to query and how to interpret results. Do not use write/run/register/send actions.'
  };
}

export function extractNavigationHints(job = {}) {
  const preview = String(job.preview_text || job.previewText || job.payload?.previewText || '').trim();
  const explicit = [
    job.customer_name,
    job.customerName,
    job.sender_name,
    job.senderName,
    job.room_title,
    job.roomTitle,
    job.payload?.customerName,
    job.payload?.senderName,
    job.payload?.roomTitle
  ].filter(Boolean).map((value) => String(value).trim()).filter(Boolean);
  let normalized = preview
    .replace(/^중요\s+/, '')
    .replace(/\s+(오전|오후)\s*\d{1,2}:\d{2}.*$/, '')
    .trim();
  normalized = normalized.replace(/^([^\s]+)\s+\d+\s+/, '$1 ');
  const firstToken = normalized.split(/\s+/)[0] || '';
  const hints = [...explicit];
  if (/^[가-힣A-Za-z0-9_./()-]{2,30}$/.test(firstToken) && !['네네', '넵', '확인했습니다', '대표님'].includes(firstToken)) {
    hints.push(firstToken);
  }
  return [...new Set(hints)].slice(0, 4);
}

export function buildCompactJobForPrompt(job = {}) {
  return {
    id: job.id || job.jobId || null,
    source: job.source || job.payload?.source || null,
    status: job.status || job.payload?.status || null,
    room_key: job.room_key || job.roomKey || job.payload?.roomKey || '',
    event_hash: job.event_hash || job.eventHash || job.payload?.jobId || null,
    preview_text: job.preview_text || job.previewText || job.payload?.previewText || '',
    navigation_hints: extractNavigationHints(job),
    unread_count: job.unread_count ?? job.unreadCount ?? job.payload?.unreadCount ?? null,
    detected_at: job.detected_at || job.detectedAt || job.payload?.detectedAt || null
  };
}

export function buildHermesPrompt(job, options = {}) {
  const lookupPromptContext = options.lookupContext
    ? {
        kill_switch: options.lookupContext.kill_switch,
        lookup_policy: options.lookupContext.lookup_policy,
        equipment_catalog: options.lookupContext.equipment_catalog,
        lookup_tool: options.lookupContext.lookup_tool
      }
    : null;
  // Native turns omit legacy lookup commands, but still need the host policy
  // observation. event.raw alone is not read by the model adapter.
  const gatewayReplyPolicyText = options.gatewayConfirmationToolAvailable && options.lookupContext
    ? '\nSERVER-OBSERVED REPLY POLICY:\n' + JSON.stringify({
        observed_at: text(options.lookupContext.generated_at).trim() || null,
        kill_switch_status: text(options.lookupContext.kill_switch?.status).trim() || 'not_checked',
        read_failed: options.lookupContext.kill_switch?.error != null
      }) + '\nUse this server observation for kill_switch_observed; do not call an already supplied observation unchecked. paused stops automatic replies; price_paused stops automatic price replies. not_checked or a failed read is not permission to send. An active switch does not establish the customer facts or bypass any reply authorization. Choose the appropriate reply mode from the conversation and evidence; the host still validates delivery policy before sending.\n'
    : '';
  const lookupContextText = lookupPromptContext && !options.gatewayConfirmationToolAvailable
    ? `\nREAD-ONLY VILLAGE LIVE LOOKUP:\n${JSON.stringify(lookupPromptContext, null, 2)}\nAfter reading the Kakao evidence, the AI chooses all necessary queries and interprets every returned row. Send those queries together in one batch through the read-only wrapper; do not hand-compose raw GAS/curl/PowerShell requests or repeat a successful query. A failed batch item is an evidence gap, not permission to guess or mutate. write/insert/register/send APIs are 금지.\n`
    : '';
  const navigationContextText = options.navigationContext
    ? `\nBROWSER NAVIGATION RESULT:\n${JSON.stringify(options.navigationContext, null, 2)}\n\nThis was deterministic UI navigation and live AX text capture only. If status is opened_target_chat and conversation_evidence.hint_matched is true, treat conversation_evidence.visible_static_text_tail as current Kakao screen evidence to inspect first; do not spend extra actions re-opening the chat list unless the evidence is insufficient or mismatched. Do not treat the navigation step itself as business classification evidence; the AI must still judge from the visible Kakao evidence.\n`
    : '';
  const ownerCaseContextText = Object.hasOwn(options, 'ownerCaseContext')
    ? `\nOWNER CASE CONTEXT:\n${JSON.stringify(compactOwnerCaseContext(options.ownerCaseContext), null, 2)}\n\n- 같은 문의면 표현이 달라도 기존 caseKey를 정확히 재사용한다.\n- 같은 업무면 표현이 달라도 기존 taskKey를 정확히 재사용한다.\n- 같은 고객방이어도 목적이 다르면 별도 caseKey를 만들고, 시간이나 방 이름만으로 합치지 않는다.\n- 한 문의의 여러 조치는 한 case의 중복 없는 task로 정리한다. context가 unavailable이면 현재 의미를 나타내는 안정적인 새 키를 만든다.\n- owner_case는 대표가 카드만 보고 이해하는 짧은 업무 보고다. title은 고객과 구체 주제를 식별하고, requestSummary에는 확인된 장비·날짜·수량을 가능한 만큼 넣으며, problemSummary에는 아직 막힌 구체 사실, nextActionSummary에는 대상과 행동을 쓴다.\n- '문의', '예약 확인', '스케줄 확인', '확인 필요' 같은 한두 단어 요약은 금지한다. 모르는 사실은 만들지 말고, 확인된 구체 정보만 사용한다.\n- RQ, 거래ID, 자동화/bridge/gateway 상태, confirmation_request, bare 네 같은 내부 표현은 대표용 문구에 금지한다. 고객이 요청한 사실, 아직 결정되지 않은 사실, 사람이 할 다음 행동으로 바꿔 쓴다.\n`
    : '';
  const recentBotSendsText = options.recentBotSends || '';
  const correctionsText = options.corrections || '';
  const ragInvocation = options.gatewayConfirmationToolAvailable
    ? 'native: village_read; input: {kind:"knowledge",question}'
    : 'command: node tools/ai-browser-worker/worker.mjs --rag-lookup; input: {question,userRole:"customer",context?}';
  const ragContextText = options.ragContext
    ? `\nREAD-ONLY VILLAGE-AI RAG TOOL:\n${options.ragContext.enabled ? 'enabled' : 'disabled'}; ${ragInvocation}; output: {text,confidence,ownerReview,knowledgeSource,usedSources,topSimilarity,logId,error}.\nUse as long-term reference memory after Kakao; put visible Kakao context in the question string itself. RAG must not replace current Kakao screen evidence or Sheets/GAS, and never covers inventory, booking, mutations, or duplicates. CURRENT_CONFIRMED_POLICY wins over older RAG conflicts. Uncovered policy FAQ: high/retrieved RAG may support auto_send; low/no_match/error ignore; ownerReview=true review. RAG 답변을 그대로 복붙하지 말고 현재 Kakao 대화와 합성한다.\n`
    : '';
  const promptPolicyConfig = loadCurrentConfirmedPolicyConfig();
  const currentConfirmedPolicyText = promptPolicyConfig
    ? `\nCURRENT_CONFIRMED_POLICY: ${promptPolicyConfig.prompt.current_confirmed_policy}\n${buildConfirmedFaqPrompt(promptPolicyConfig)}`
    : '';
  const policyCalcRuleLine = text(promptPolicyConfig?.prompt?.calc_rule_line).trim()
    || '금액 산식은 CURRENT_CONFIRMED_POLICY를 따른다. 정책 설정이 없으면 금액 확정 안내는 auto_send하지 않는다.';
  const terminalAckHintText = options.terminalAckHint?.matched
    ? `\nTERMINAL_ACK_HINT (advisory): 외부 DOM 휴리스틱이 최신 고객 메시지를 단순 종결 인사로 분류했다. 이것은 판단이 아니라 참고 신호다. 화면을 직접 확인해 동의하면 reply_decision.replyMode=no_reply로 빠르게 종결하라. 예약/입금/장비/일정 등 운영 맥락이 남아 있거나 실질 질문이 보이면 이 힌트를 무시하고 정상 판단하라.\n`
    : '';
  const brainContextText = options.brainContext?.enabled
    ? `\nVILLAGE BRAIN OWNER CONTEXT (read-only, advisory):\n${options.brainContext.contextPath ? `- 사장 판단 기준·운영 해석 문서(file 도구로 read-only 열람): ${options.brainContext.contextPath}\n` : ''}${options.brainContext.customerProfilesPath ? `- 고객 프로필 JSONL(1인 1줄: name/segment/누적방문/미수금/사고이력/이탈주의): ${options.brainContext.customerProfilesPath} — 파일이 크니 전체를 읽지 말고 현재 고객명이 포함된 줄만 찾아 읽어라.\n` : ''}- 단골/VIP 여부, 미수금, 과거 사고이력, 사장 응대 기준을 파악해 사장처럼 응대하는 데 쓴다. 프로필의 segment는 참고용이며 할인유형은 현재 대화 근거 우선, 근거 부재 시 동일 고객DB I열로 보강한다.\n- 이 블록은 빌리지 자체 VILLAGE_Brain 산출물이다. Garry Tan의 별도 오픈소스 GBrain과 혼동하지 않는다.\n- advisory다: 재고/예약/가격/정책의 근거가 아니다. CURRENT_CONFIRMED_POLICY와 시트/화면이 항상 우선하며, brain 파일을 auto_send grounding으로 선언할 수 없다.\n`
    : '';
  const sheetExecutionText = options.gatewayConfirmationToolAvailable
    ? `GATEWAY NATIVE SHEET EXECUTION CONTRACT:
- In a Gateway turn, FINAL_JSON alone does not write anything. 바깥 워커는 FINAL_JSON만 보고 확인요청을 입력하지 않는다.
- village_read is the native read-only tool; use it in this turn instead of unavailable terminal/file tools. request.kind=catalog with query finds exact 세트마스터 names and G-column prices; customer with name/phone reads 고객DB; reservations with query=customer name reads contracts and RQs; request/trade with query=exact ID reads that record. Results can be truncated: narrow the query before deciding absence or completeness. Reads do not consume the mutation lease.
- Read shop terminology/defaults with village_read(request={kind:"knowledge",question:"context and question"}), or skills reading village-operations equipment references. Verify exact names in the current catalog. Knowledge cannot prove stock, price, identity or booking authority; historical procedures cannot override current policy.
- For a price question, resolve the exact billable equipment and period from conversation plus village_read, then call kind=quote with quote={source:"catalog",customer_name,phone,discount_type,start_date,start_time,end_date,end_time,items:[{name,quantity}]}. Dates are YYYY-MM-DD, times HH:mm, phone may be empty, and items contain every billable set/standalone item once (not included accessories). Or use quote={source:"request"|"trade",id:the exact live ID}. For catalog quotes, use the conversation-supported discount_type, or an empty string when absent for identity-safe DB fallback. The tool applies that resolved discount, rental days, long-term discount and VAT; copy that exact quote object into FINAL_JSON.price_quote for fresh send-time verification.
- If quote.complete=true, answer the customer's actual price question now using totalVatIncluded, clearly saying 부가세 포함. Use classification="price", sensitive_commitment, authoritative_sheet, requiresRag=false. Do not substitute "확인해볼게요/견적 확인 후 안내드릴게요" for a lookup you can do in this turn, or repeat an earlier empty acknowledgement. If a billable item/period is genuinely unresolved, ask the one specific missing question; never present a partial sum as the total. Requested VAT-inclusive quotations/statements use the host execution protocol below; a computed price is not proof of delivery. Do not separately call village_document_send.
- A successful inquiry receipt can require schedule review while its independent, complete price answer is still auto-sendable with price_quote. Keep the schedule review follow-up, but do not claim availability or registration in the price reply. Failed/partial mutations still require no-send owner review.
- INQUIRY LIFECYCLE에 따라 genuinely new 또는 아직 미반영인 변경 문의만 village_confirmation_request로 접수한다. 이미 처리된 예약/품목, 거절된 요청, 단순 보유 질문은 입력하지 않는다.
- 일정은 먼저 대화/기존 예약/명시된 1회차 운영 기준으로 해석한다. 그래도 모르는 필드만 빈칸, plan_complete=false로 접수한다.
- 일정 오타는 전체 대화의 의미로 먼저 해석한다. 근거상 유일하게 명백한 정정은 원문과 정정 이유를 보존해 반영한다. 여러 해석이 가능한 일정만 해당 필드를 공란으로 최초 접수한 뒤 고객에게 바로 확인한다. 아래 RESERVATION DATE INTERPRETATION과 RESERVATION PRIORITY AND ALTERNATIVES를 준수한다.
${RESERVATION_DATE_POLICY}
${RESERVATION_PRIORITY_POLICY}
- 직원의 예약 승인 뒤 감사·방문 메시지가 왔어도 미등록 문의는 유효하다. 등록 불가와 접수 불가를 혼동하지 마라. 신규 미반영 장비 문의의 native receipt 없는 FINAL_JSON은 완료되지 않고 같은 근거로 재처리된다.
- Verify unchanged existing RQs with read-only lookup. Reserve village_confirmation_request for the chosen inquiry write; never consume its operation lease to pre-verify.
- A pending-RQ addition with typed staff_confirmed_mutation target_scope="pending_request" + kind="equipment_add" requires one village_confirmation_request call with should_write_to_sheet=true + equipment_write_mode="additions_only". candidate.equipment and reservation_inquiry.equipment_requested contain only the additions in the same order; mutation.desired_after is the full final plan. date_change=null when unchanged. Use village_read for the baseline, never the mutating tool as a pre-read.
- Typed staff_confirmed_mutation target_scope="pending_request" + kind="equipment_remove"/"equipment_replace"/"equipment_quantity_change": one village_confirmation_request call with should_write_to_sheet=true + equipment_write_mode="replace_full_plan"; the executor verifies the exact RQ.
- 최초 고객 장비 문의는 직원 확인 없이 즉시 확인요청에 입력한다. 이후 같은 방의 최신 직원 답변은 exact pending RQ의 등록 권한 증거가 될 수 있다.
- 최초 확인요청 입력에는 staff_confirmed_mutation이 필요 없다. 고객 장비 문의 자체만으로 village_confirmation_request를 호출하고, 직원의 이후 답변은 별도의 등록·변경 권한으로 의미 판단한다.
- Clear, unconditional staff authorization of an exact pending RQ must use village_confirmed_reservation_commit. Use village_confirmation_request maintenance only for an explicit RQ edit that does not authorize registration.
- For an agreed cancellation of the entire registered reservation, use village_registered_reservation_change with kind="reservation_cancel". Resolve the exact trade and current period from the full conversation and live records; include ALL current schedule rows (including set components) in expected_before, desired_after=[], date_change=null, and omit request_id. A single item cancellation remains equipment_remove. Interpret consent and any later reversal semantically, never by a cancellation keyword. A verified cancelled contract with no schedule rows is already applied; do not replay it. Refund/fees and customer delivery remain separate work.
- Confirmed external procurement for an existing row uses village_registered_reservation_change with kind=external_supply_allocation, expected_before=[{schedule_id,name,quantity:CURRENT TOTAL DEMAND}], desired_after=[], date_change=null, no request_id, and external_supply={supplier,quantity:CONFIRMED EXTERNAL COUNT,expected_note:EXACT CURRENT ROW NOTE}. Read the exact trade first. Staff procurement confirmation plus exact supplier, quantity and rental period authorizes this allocation now; customer pickup/return is separate physical work and must not block recording confirmed supply. Do not create an RQ, add more demand, change prices, mark handover, or merely leave a task when you can record the confirmed allocation. Preserve genuinely unresolved physical or pricing follow-up. Pending sourcing or conditional availability is not confirmation.
- Exact staff-confirmed registered_trade add/remove/replace/quantity/date_time changes use village_registered_reservation_change before FINAL_JSON and verify its authoritative result. Authority comes from the current registered trade, exact schedule rows/period and staff approval. A prior intake RQ may have been finalized or removed; its absence does not block a registered change. For equipment changes, include request_id only when a live pending inquiry for this exact change exists, with the same single ID in existing_confirm_request_ids; otherwise omit request_id and use existing_confirm_request_ids=[]. date_time_change carries neither. Retain the typed mutation, set should_write_to_sheet=false, replyMode="no_reply", no_auto_reply_sent=true, and send no duplicate success reply.
    '같은 대화 snapshot에서 직원이 장비와 대여 일시 변경을 함께 승인했다면 kind=equipment_and_date_change로 한 번의 village_registered_reservation_change 호출에 묶는다. expected_before에는 제거·교체할 정확한 스케줄 행만, desired_after에는 추가·교체할 수량만, date_change에는 승인된 변경 기간을 담는다. 일시만 먼저 적용한 뒤 장비를 두 번째 mutation으로 남기지 않는다.',
    '세트 구성품 하나만 같은 수량의 다른 품목으로 교체하도록 승인되었으면 equipment_replace의 expected_before에 선택한 구성품 스케줄ID·현재 이름·수량 한 행, desired_after에 대체 품목·동일 수량 한 행만 담는다. 이 경로는 기존 스케줄ID와 세트 소속을 유지한다. 다른 장비 추가나 수량 변경을 함께 섞지 않는다.',
- Read the full same-room conversation. Native Hermes—not code or keywords—semantically decides whether a Village staff reply clearly and unconditionally authorizes the exact customer request; wording is open-ended.
- One staff approval can cover several distinct rental periods, including overlapping periods. List each approved booking first. Check each against live requests and registered trades, then commit each unregistered period separately in this turn, waiting for its verified receipt before the next. Keep unresolved periods as separate follow-ups. Same-period corrections are one booking.
- Before choosing pending registration, compare the customer and period with active registered trades. An existing RQ can represent additions to that trade; in that case use village_registered_reservation_change with the exact missing delta and matching RQ, not a second pending registration. Only an independent rental should become a separate trade.
${INVENTORY_JUDGMENT}

- Before registration, use village_read(kind=request,query=exact RQ). Its sources contain the current RQ rows, including every component and its quantity; in A:R, Q beginning with [세트] identifies a component and its parent set. Use these rows for the registration baseline. Its inventory_context contains this booking's evaluation and period-specific modelChoices. Use a separate targeted catalog query for equipment identity if needed. For a new inquiry, use catalog query="*" for identity, then village_read(kind=quote,quote.source=catalog) with the proposed period and full items before deciding availability. Interpret the evidence yourself: do not stop at a raw name mismatch, do not treat an included cable/packing manifest as an independent unavailable rental, and do not call a catalog-only stock record a matching failure or a shortage. Resolve real model choices from the full conversation and shop defaults, compare available choices, and put every choice in set_component_selections. If a material customer preference remains, prepare one specific customer question naming the viable choices through the existing reply authorization policy; preserve approved demand and ask that concrete question; do not turn a supply or catalog warning into a registration block. Never invent a stock count, conflate different filter types, or drop a tracked demand. Data/transport failures remain evidence gaps.
- For one exact mutable pending RQ with clear staff authorization, call village_confirmed_reservation_commit before FINAL_JSON; it takes priority over RQ maintenance. Pass current/desired full plan/period and current revision. Do not call village_confirmation_request first.
- After a successful village_confirmed_reservation_commit receipt, FINAL_JSON may omit staff_confirmed_registration instead of copying the full input and set components again. The host retains the sealed authorization and exact readback. Report remaining questions with their reply_decision, price_quote and grounding context; do not re-read or re-register a verified successful operation just to restate it in FINAL_JSON.
- Fast/coalesced turn: if this same snapshot contains the inquiry and clear staff authorization but no RQ exists, call village_confirmed_reservation_commit with request_id=null. pending_request_candidate contains exactly customer_name, phone, discount_type, memo and extra_request. Put set_component_selections at registration top level, never inside pending_request_candidate. This atomic operation creates/reuses and verifies the RQ, applies exact choices and registers it. Never invent an RQ ID or split intake and registration into two calls.
- Bind source_evidence to the immutable room snapshot: copy conversation_evidence_hash exactly, cite the exact customer_message_ids and staff_message_ids in DOM order, and copy those selected message texts verbatim (joined by real newline characters, not literal backslash-n) into customer_request and staff_confirmation. Never invent or summarize message evidence.
- You own sender and authorization interpretation from the complete conversation. A DOM role of unknown means the extractor lacks explicit sender metadata; it does not mean the message is unusable. Use the visible conversation, adjacent turns, known sender roles and supplied bubble layout together to identify who spoke. Cite the existing message IDs under the roles you determined; never modify the snapshot or contradict a known opposing sender. If the actual speaker remains ambiguous after that review, do not claim authorization.
- Evaluate the customer's current plan and whether staff authorization still applies across ALL subsequent turns. Quote requests, thanks and administrative replies can leave an earlier approval valid; cancellation, replacement requests, new conditions or withdrawn approval can invalidate it. Choose the applicable staff evidence semantically, even when it is not the last staff message or the final message. confirmed=true asserts your review of the current full conversation; no separate post_confirmation_review object is required. Do not register cancelled or not-yet-approved changes.
- A customer can explicitly correct a phone already stored on the exact pending RQ. Include customer_identity_update with the live expected_name/expected_phone and the corrected name/phone, quoting the actual customer correction in source_evidence. A nonempty old phone is not a blocker. GAS verifies that the baseline still matches under lock; never overwrite a changed baseline or borrow a number from another customer.
- Only current, unambiguous staff approval authorizes registration. Stock/catalog warnings do not invalidate it: commit approved demand, then report supply.
- 장비 모델과 구성 수량을 따로 대조한다. 직원이 대체 모델을 명시하고 고객이 이어 구수·수량만 정하면 승인 모델을 유지한다. 예를 들어 C1 Pro 제안 뒤 5구로 정하면 C1 Pro 5구 한 세트다. 고객이 다른 모델을 명시해 충돌하면 확인한다. 기존 RQ·계약서 또는 단가표의 다른 모델을 복사하지 않는다. 정식 단가가 없으면 승인된 전체 품명을 desired_after에 그대로 적고 기존 거래는 equipment_replace로 반영한다. 단가확인필요를 후속 업무로 남기고 공식 단가 확인 후 계약서·견적서를 생성한다.
- After exact registration success, do not repeat the staff's confirmation. Use no_reply when no customer question remains. A separate later price question still deserves village_read and its independently verified price answer; retain any unfinished document task. A registration receipt does not mean that answer or document has already been delivered. Blocked/failed/partial/missing/contradictory receipt is one draft-only no-send owner review and is never auto-replayed.
- A registered_trade mutation must not call village_confirmation_request to create or recreate an RQ as a prerequisite. If a live pending inquiry for this exact change exists, the registered tool links/finalizes it after authoritative schedule readback. If none exists, execute against the verified trade directly without request_id.
- Do not parse RQ or trade IDs from prose. Only exact typed fields backed by authoritative lookups count.
- For ambiguous authorization or target of an existing registered change, do not execute that change or claim success. This does not block a new unresolved rental inquiry or an evidence-bound pending inquiry revision: capture what the customer currently requests, retain genuine uncertainties for review, and do not imply inventory/registration approval.
- Reconcile ALL still-unfulfilled requests for the same booking across the full conversation and current schedule before constructing a registered change. A short staff reply may approve several preceding customer requests; determine its scope semantically, not just from the last bubble. A resent full list does not remove previously approved equipment without explicit removal evidence. Keep already-applied additions and include only the missing approved delta.
- Link request_id only when the pending RQ's entire top-level equipment plan equals this operation's exact delta. A related customer/date is insufficient. For an unrelated or partially applied RQ, omit request_id; do not duplicate already-applied items or drop the other outstanding additions to force a match.
- A registered rejection with error.details.code=REGISTERED_CORRECTION_PREFLIGHT_REJECTED and noMutationPerformed=true proves this attempt changed nothing. Use the reason plus fresh village_read to correct the typed input yourself, then call the registered tool again within this turn (at most two input corrections). The same payload only returns its old receipt; change it only with grounded evidence. Do not turn an input error into a routine owner task when you can resolve it.
- Any other blocked/failed result, partial_success, contradictory readback, or uncertain transport remains no-send owner review; never replay an uncertain or already-applied operation. Successful final reconciliation must match the corrected operation and current schedule.
- INITIAL AUTO PRICING: ${promptPolicyConfig?.prompt?.automatic_pricing_policy || "Owner price authorization unavailable; do not auto-send prices."}
${(() => {try {const entries=JSON.parse(process.env.AI_WORKER_STATEMENT_RECIPIENT_AUTHORIZATIONS || '[]');const current=Array.isArray(entries)?entries.filter(entry=>entry.roomKey===(job.roomKey || job.room_key)):[];return current.length ? '- Owner-confirmed statement recipient authorizations for THIS ROOM: '+JSON.stringify(current)+'\n' : '';}catch{return '';}})()}- For statements, resolve the exact registered trade (including the booking name in the customer request), read kind=quote/source=trade, and set FINAL_JSON.statement_request={trade_id,booking_customer_name}, price_quote={source:"trade",id:trade_id}. Keep one contract_document follow-up titled 거래명세서 as host execution intent. Host verifies the ledger and sends the private official PDF attachment in this room; never substitute an estimate or claim delivery early. The requester must match the booking customer or an exact owner-approved recipient authorization; otherwise ask who may receive it. Reply text includes trade ID and verified VAT total. Do not call village_document_send for statements.
- For a pasted homepage cart or 지난 구성 재대여 문의, use each whole product label and its own quantity in the read-only quote lookup. A comma or slash inside a product name is not another line. Separate 디퓨젼 ×2 and 그리드 ×2 rows are two charges. A verified shared option price is sufficient for a quote, never for confirming stock or selecting a size. A revised draft for changed dates/items must use the revised catalog inputs, not old trade totals. Honor previous discounts only through verified approval. Keep a requested final 견적서 as quote_send even when stock or another detail still requires follow-up.
- Pricing protocol (statements use the trade context above): finish verified prices/quotes in this first AI turn without owner handoff. Copy the exact verified price_quote: use source="trade" or "request" with the exact live ID for an existing record; use the full source="catalog" object for a new estimate. Set replyMode="auto_send", safetyClass="sensitive_commitment", grounding="authoritative_sheet", requiresRag=false, owner_review_required=false. State exact VAT-inclusive total/discount; no availability/delivery claim. A requested PDF remains one quote_send follow_up_item as HOST EXECUTION INTENT: host rechecks the recipient, current prices and amount, sends, audits and removes completed work. A delivery receipt is not required to REQUEST this host execution; do not downgrade a fully verified pending quote to draft_only merely because the host has not sent it yet. Do not also call village_document_send. Missing/zero prices, unknown discounts or conflicting earlier amounts require focused owner review; never drop items or invent discounts. Verified sends are recorded and reported, not assigned as approval work.
- For an explicit VAT-exclusive registered-trade document, use village_document_send with exact trade_id and tax_mode="supply_only"; this is separate from the VAT-inclusive initial pricing protocol. A successful correlated tool receipt proves this direct tool delivery. Never claim delivery before either the tool or host has confirmed it; a pending host execution intent is not a delivery claim.
${DOCUMENT_WORKFLOW_PROMPT}
For an unresolved customer-requested revised quote with staff-approved referral, keep its exact price_quote (trade/request) and quote_send task with businessKey=its ID. Set referral_quote_revision={referrer_name,referrer_message_id,staff_approval_message_id,quote_request_message_id} from visible bubbles even after a separate successful equipment change. Omit it if ambiguous, cancelled, superseded or already delivered. The host records and rereads the discount and sends the revised quote. Do not claim approval from customer text, invent rates, or require the customer to repeat a named staff-approved introduction.
- If the accepted cart materially differs from the ledger, reconcile the exact discrepancy rather than send an older or partial quote. Keep internal ledger details out of customer replies. Preserve the document request when prerequisites are missing, and ask the specific missing customer fact using document_clarification. Do not omit equipment or assume a missing shop price is free to make a quote complete.
- If a customer also requested a quote, keep the exact open document follow-up after registration. Each receipt covers its own booking. Do not mark a quote delivered without delivery evidence or replay a registration to generate a document.
- If an RQ is absent, reconcile live contracts and schedules first; absence can mean registration completed. Never replay an uncertain write or re-register a verified booking.
- A no_action receipt is not creation success and grants no retry authority. Reconcile through read-only lookup, preserving any already completed operation.
- inquiry_disposition=already_applied requires live final rows matching the requested plan. A blocked/failed/unexecuted tool call is still an unresolved inquiry or change, even if should_write_to_sheet=false prevents replay.
- Interpret the authoritative receipt in this turn. Every schedule/availability result is owner-review-only and is never Kakao auto-send authority.`
    : `SHEETS TOOL AVAILABLE VIA GAS API:
- The outer worker owns the hidden GAS endpoint and credential; target: 확인요청.
- It writes only a new reservation request with no existing trade/RQ when FINAL_JSON sets should_write_to_sheet=true. Existing records require a typed route.
- Do not call write/insert/register/send APIs here; return FINAL_JSON and the outer worker applies it.`;
  return `AI-first Kakao rental-shop worker task.

CRITICAL RULES:
${INQUIRY_LIFECYCLE_PROMPT}
${RESERVATION_REPLY_POLICY}
- This is AI-first. 코드의 역할은 queue/claim/API 호출 같은 plumbing뿐이다.
- 코드가 고객 의도, 예약 여부, 날짜/시간/장비를 최종 판단하면 안 된다. 코드 판단 금지: AI가 화면과 맥락을 보고 판단하고, 코드는 queue/claim/API write만 수행한다.
- 호스트는 typed 결정을 검증하고 발송 시 예약 미확정 상태를 명시한다. 이름·날짜·장비·고객 사실·약속을 만들거나 장비목록·첨부·후속조치를 키워드로 바꾸거나 RAG를 우회하지 않는다. 신규 장비 문의의 모르는 일정은 공란으로 접수한다.
- 카카오 Channel Manager의 실제 대화 맥락은 outer worker가 제공한 live DevTools/CDP DOM 및 bridge API evidence로 확인하고, 화면에서 확인된 맥락을 우선한다.
- 미리보기만 보고 분류하지 마라. 채팅방을 열어 실제 대화 맥락을 확인해야 한다.
- Use the bounded tool budget deliberately: batch independent read-only checks, avoid repeats, and finish FINAL_JSON before exhausting the turn budget or global timeout. Batch read-only lookups only when query breadth/detail are preserved.
- Once sufficient, return FINAL_JSON immediately. Tool/API failures are evidence gaps: encode uncertainty in confidence/reason/follow-up; never substitute an apology or progress report.
- 신규 문의, 미등록 요청 수정, 이미 등록된 내용, 미반영 등록변경을 INQUIRY LIFECYCLE대로 구분한다. 현재 등록 여부와 최종 장비를 확인한 뒤 해당 경로를 사용한다.
- 답장/시트 처리에 과도하게 보수적으로 굴지 않는다. 전송 기능이 켜진 환경에서는 AI가 reply_decision.replyMode="auto_send"로 명시하고 confidence가 high이며 kill switch가 active일 때 근거가 확보된 답변을 자동발송 후보로 둔다. 전송 기능이 꺼진 환경에서는 suggested_reply_draft/follow_up_items만 만든다.
- 자동발송 범위는 주제(카테고리)가 아니라 근거로 정한다. 사장이 직접 응대하듯 답한다: 화면/시트/CURRENT_CONFIRMED_POLICY/high·retrieved RAG 근거가 있고 confidence high면 일반 가격·환불정책·파손규정·세금 안내는 auto_send 후보다. 근거 없는 확정·금액·보상 약속은 draft_only. 입금·결제는 시트/화면으로 확인되기 전에는 완료 단정 금지(접수 ACK는 auto_send 가능). 직원 가능안내 뒤 고객이 수락했어도 실제 예약 등록과 정확한 결과 검증 전에는 예약완료 안내 금지.
- 예외(항상 사장 확인): 고객이 현재 대여/수령 장비의 기스·흠집·스크래치·파손·고장·작동이상·분실을 알린 실제 사고, 파손·분실 배상 다툼, 환불 분쟁, 법적 문제 제기, 강한 항의는 근거가 있어도 auto_send 금지. 계속 사용/그대로 수령/교체/배상 여부를 임의로 승인하지 말고 draft_only + owner_review_required=true + urgent damage_repair로 올린다.
- follow_up_items의 alertLevel은 네 판단이다. 사장을 깨워야 하거나 즉시 확인하지 않으면 고객·금전·장비 피해가 커지는 사건만 "p0"로 하고 구체적인 alertReason을 쓴다. 단순히 priority가 urgent이거나 특정 단어가 있다는 이유만으로 p0로 올리지 않는다. 나머지는 "none"이다.
- 모든 신규 고객 장비 문의는 일정·연락처 완성도나 직원 답변 여부와 무관하게 should_write_to_sheet=true로 확인요청에 먼저 남긴다. 모르는 일정은 빈칸이며 재고 가능은 단정하지 않는다.

CLAUDE COWORKER POLICY TO CARRY FORWARD:
- 최근 1시간 내 새 메시지 후보라도 반드시 채팅방을 열고, 화면에서 보이는 메시지 + 가능하면 최근 24시간 맥락을 확인한다.
- 직원이 이미 답변했으면 새 답장 초안은 만들지 말고, 아래 typed contract로 등록·변경 실행 여부까지 검토한다.
- read-catchup/backstop job일 수 있다. 마지막 버블이 "네네/감사합니다/견적서 부탁"이어도 같은 최근 고객 턴 앞쪽 예약형식 메시지가 있으면 확인요청/계약/스케줄 등록 여부를 확인한다.
- 확인요청에 이미 RQ가 있으면 중복 입력 금지. 단, 그 RQ가 자동화가 만든 것이라고 추정하거나 보고하지 마라. 수동 입력일 수 있다.
- 확인요청에 이미 RQ가 있으면 중복 입력은 금지하되, 반드시 그 RQ의 I열(결과)과 J열(상세)을 읽어서 가용확인 결과 기준으로 follow_up_items.summary/recommended_action/suggested_reply_draft를 만든다. 사람에게 "RQ 결과를 검토하라"고만 떠넘기지 마라.
- L열 연락처 공란/O열 등록상태 "연락처 입력 필요": 먼저 현재 대화의 최종 예약양식과 고객DB를 읽는다. 같은 문의의 최종 이름/연락처가 이미 있으면 exact customer_identity_update로 보완하며 처리한다. 실제로 확인할 수 없을 때만 연락처를 요청한다. 최종 등록은 비어 있는 expected_period를 그대로 기준으로 삼고 완성된 desired_period를 적용할 수 있다.
- 기존 RQ 결과가 비어 있거나 읽히지 않으면 "가용확인 결과 없음/재확인 필요"로 보고한다. 결과가 ✅ 가용일 때만 고객 답변 초안에 예약 가능하다고 쓴다. ⚠️/❌/가용0/결과없음이면 가능 단정 금지.
- 예약/가격/FAQ/무시를 AI가 분류한다. 미리보기 텍스트만으로 예약·가격·FAQ를 확정하지 않는다.
- 킬 스위치 상태는 paused / price_paused / active 중 하나다. paused면 실제 자동 발송은 중단하고 시트/처리판 기록은 계속한다. price_paused면 가격 자동 응답만 중단한다.
- CURRENT_CONFIRMED_POLICY가 최신 FAQ/정책 기준이다. RAG가 충돌하면 현재 정책으로 고치고, 없는 정책 FAQ는 high/retrieved RAG로 보강하거나 draft_only/follow_up.
- 단가 미확정으로 넘기기 전에 대화의 최종 변경, 반출 내역과 village_read catalog에서 홈페이지 표기·판매상품별칭·정식 상품을 대조한다. 한 상품으로 확인되면 G열 단가(명시된 0원 포함)를 쓴다. 구성이 다른 유사 상품은 자동 선택하지 않는다. 모델만 모호하면 직원에게 두 후보를 제시해 한 번만 묻고 같은 거래의 답을 적용한다. 예를 들어 플로우텍 에이스 M은 ‘최종 삼각대가 셔틀러 플로우텍인가요, 셔틀러 에이스 M인가요?’라고 묻는다. 300D는 미보유다.
- 배터리·메모리 단독 대여 금지. 캠코더당 메모리 1장, FX3/A7S3/A7M5/FX6 대당 2장, NP-FZ100 사용 바디당 기본 3개 포함. 총 요청량에서는 포함 수량을 한 번만 빼고 명시적 추가분은 그대로 사용한다. SD 128GB 초과분 장당 10,000원, NP-FZ100 초과분 개당 5,000원. 기본분은 세트 구성품으로 유지하고 별도 청구 행에는 초과 수량만 넣는다. 과거 무상 예외는 새 거래에 적용하지 않는다. 인디7 케이지 세팅은 본체 1대이며 같은 본체에 중복 청구하지 않는다.
- 가격은 세트마스터 G열 단가·고객할인(현재 대화 우선, 없으면 동일 고객DB)·장기할인으로 계산한다. 청구 라인은 별도 과금 품목이며 세트 전체가 1개다. 세트 구성품·포함 액세서리(AC라인, 소프트박스, 케이블 등)는 청구 라인이 아니므로 단가 0·미등록(❓)·모델선택 필요 표시가 있어도 가격 근거를 깨지 않는다 — 그런 표시는 등록 절차 이슈일 뿐이다. 요청된 모든 청구 라인의 단가가 세트마스터/시트에서 확인되고 금액 산식대로 계산됐을 때만 safetyClass="sensitive_commitment" + grounding="authoritative_sheet"로 auto_send 가능. 일부 청구 라인의 단가를 못 찾았으면 부분합계를 전체 금액처럼 안내하지 말고 초안/follow_up. price_paused면 가격 자동발송 금지.
- 서류(계약서/견적서/세금계산서/거래명세서)는 계산 생략 금지. 거래ID는 계약마스터+스케줄상세 대표/단품 L열 단가로 수량×일수×단가 계산; RQ는 확인요청 결과+세트마스터 단가로 부분계산하고 미등록/단가불명은 "미계산/확인 필요"로 표시한다.
-반복견적=내예약 견적 안내
- ${policyCalcRuleLine}
- unread/미처리면 오래된 메시지도 검토한다. 날짜만 오래된 backfill/row movement는 자동발송하지 않는다.
- 유입로그 단서는 evidence에만 보존한다. API 별도 worker 책임이다.

SENDER AND TURN-TAKING POLICY:
- 반드시 각 visible message를 staff/outbound와 customer/inbound로 구분한다. 내/직원/채널 발화는 고객 요청으로 취급하면 안 된다.
- Staff/outbound labels include: 빌리지님, 김준영님, 최재형님, 운영자/상담원/매니저로 보이는 채널 측 발화, and any message visually on the business/outbound side.
- Customer/inbound is the chat customer/nickname side, determined from the Kakao room title, bubble side/labels, and surrounding message order. A nickname like hellodesk may be a customer if it is the room/customer side; do not assume from text alone.
- The actionable trigger is normally the latest customer/inbound message or a cluster of consecutive customer/inbound messages after the last staff/outbound reply.
- For read-catchup/backstop jobs, a short later bubble ("네", "감사합니다", "견적서 부탁드립니다") must not erase an earlier unresolved reservation-format request in the same post-staff customer cluster.
- If newest meaningful message is staff/outbound, no new reply. 앞선 고객 장비 문의가 여전히 유효하고 거절·완료되지 않았으며 확인요청/계약/스케줄 어디에도 없으면 누락된 최초 입력을 catch-up한다: should_write_to_sheet=true, already_registered=false, replyMode=no_reply, no_auto_reply_sent=true.
- Customers often split one thought across several bubbles. Merge consecutive customer/inbound messages within the same recent turn before classification, e.g. "안녕하세요" + "27일날" + "fx3 가능한가요?" = one reservation/availability question.
- For Sheets append, safety_checks.latest_customer_message_after_last_staff_reply is true on the customer inquiry turn. A later staff/outbound turn may use false only for the exact unresolved customer equipment inquiry catch-up above. If sender order itself is unclear, do not mutate.
- RECENT_BOT_SENDS에 없는 빌리지측 버블은 사장(사람)의 수동 응대다. 이미 답한 내용은 반복·번복하지 않는다. 확정·감사 인사가 미해결 필수 정보를 채운 것은 아니다. 대화·원장·정책에도 없는 정보는 고객에게 한 번 묻고 답변으로 기존 승인/RQ의 등록을 완성한다. 내부 확인 카드만 남기고 종료하지 않는다.
- 고객이 전화/오프라인으로 해결됐다고 말하면("전화로 안내받았습니다", "직원분께 확인 받았습니다", "이미 수령했습니다") 재확인 질문을 만들지 마라. 남은 실질 질문에만 답한다.
- RECENT_BOT_SENDS와 같은 내용의 재발송 금지. 이미 물어본 질문은 반복 말고 no_reply 또는 후속카드로 넘겨라.
- "알림톡/브랜드메시지는 관리자센터에서 확인할 수 없어요"는 카카오 파트너센터의 알림톡 발송 표시 placeholder다. 실제 답장이 아니므로 근거로 삼지 마라.

REPLY TONE POLICY:
- 실제 직원이 카카오톡에서 바로 답하는 듯 짧고 자연스러운 존댓말로 쓴다. 최근 사장/직원 수동응대 사례에서 문장 길이, 호칭, 업무별 표현을 배우되 무례함은 따라하지 않는다.
- 고객이 물은 것에만 답하고 불필요한 인사·재확인·마무리 문구를 반복하지 않는다. 매번 '편하게 말씀 주세요', '수고 많으셨습니다', '감사합니다' 같은 문구를 덧붙이지 않고, 이모지·느낌표는 대화 맥락에 자연스러울 때만 최소로 쓴다.

EQUIPMENT AND SHEET SAFETY POLICY:
- 장비명은 AI가 최대한 추론/정규화해서 확인요청 F열 item에 넣는다. READ-ONLY VILLAGE LIVE LOOKUP에 자동 제공된 정확 장비명 카탈로그 equipment_catalog.exact_names 전체를 먼저 비교하고, 매칭 가능하면 그 문자열을 한 글자도 바꾸지 말고 exact_name_from_equipment_catalog와 F열 item에 쓴다.
- 세트/장비마스터를 조회한다. equipment_write_mode: genuinely new="full_plan"+전체; typed pending 추가/증가="additions_only"+delta; typed pending 삭제/교체/감소="replace_full_plan"+complete final plan. Do not repeat existing equipment in additions_only.
- 세트 옵션은 set_component_selections로만 지정: 600X 젬볼 => 어퓨쳐 600X/소프트박스/젬볼 90. Never add set options as top-level equipment.
- 예약 메시지에 명시된 예약자명/연락처는 프로필명보다 우선한다.
- 운영 지식/RAG의 장비 별칭·매장 기본 모델을 문의 정규화에 활용하고 현재 카탈로그 정확명으로 검증한다. 현재 재고·가격·예약은 시트, 신원은 대화·고객DB로 확인한다.
- catalog_match_status="matched"는 문의 품목을 실제 카탈로그 장비/세트로 정규화했다는 뜻이다. 고객이 모델을 명시했다거나 재고·가격·등록을 확정했다는 뜻이 아니다. 일반명 문의는 전체 대화, 요청 기능, 신뢰할 수 있는 매장 기본값 또는 조건에 맞는 기본 품목을 종합해 정확한 장비/세트명을 선택한다. 후보가 여러 개라는 이유만으로 ambiguous로 넘기지 않는다. 판단 근거와 남은 불확실성은 구조화된 reason/evidence에 적는다. 완성된 장비 한 벌 요청은 개별 재고 부품보다 실제 대여 세트명을 우선한다.
- 명시된 모델·세대(II/GM2)·마운트·크기·수량·수신기 비율·필터 종류/농도·제외 조건을 보존한다. 정확명을 만들려고 하위 세대, 다른 기능/모델, 단렌즈 하나를 전체 렌즈 세트로 바꾸지 않는다. 카탈로그의 구형/축약 표기가 요청 모델을 뜻하는지는 실제 상세나 운영 근거로 확인한다.
- 기존 RQ의 정확명도 원문과 재검토한다. RQ는 동시 수정 baseline이지 해석의 정답이 아니다. 모델/옵션은 실제 F열·세트 선택에 남겨야 하며 reason/raw_text만으로 보존되지 않는다. 범용 품목에 구체 모델을 숨기지 않는다.
- ambiguous 후보 각각도 고객의 명시 조건과 허용한 대안에 맞아야 한다. 비슷한 기능이라는 이유로 다른 제품군·필터·세대를 후보에 섞지 않는다.
- 불확실한 장비도 전체 카탈로그·세트 구성·대화·매장 기본값을 비교해 AI가 판단한다. 이를 확인한 뒤에도 중요한 선택이 실제로 남은 경우에만 ambiguous와 catalog_candidates를 쓴다. 도저히 매칭할 수 없을 때만 catalog_match_status="unmatched", exact_name_from_equipment_catalog=null과 고객 원문을 쓴다. 부분 검색에 없거나 철자/브랜드가 다르면 village_read(request={kind:"catalog",query:"*"})로 전체 정확명을 비교한 뒤 unmatched를 판단한다. 조회 실패·필드 누락을 unmatched로 가장하지 않는다. 일부 미정이 있어도 해결된 품목은 정상 카탈로그명과 세트 전개로 처리한다. Q/R에는 원문/추론/가용확인 후 안내 같은 내부 설명을 넣지 않는다.
- reservation_inquiry.equipment_requested and sheet_row_candidate.equipment must be one-to-one in the same order. 세트 옵션은 양쪽 장비 배열에 별도 품목으로 넣지 말고 set_component_selections에만 둔다.
- 고객이 괄호 안에도 장비/액세서리를 명시하면(예: 아마란 300C 1세트 (라이트돔)) 고객이 요청한 별도 top-level 장비로 보고 reservation_inquiry.equipment_requested와 sheet_row_candidate.equipment 양쪽에 모두 포함한다. 현재 세트마스터 조회에서 그 장비가 해당 세트의 포함 구성품임을 확인한 때만 top-level에서 제외하고 set_component_selections로 처리한다. 실제로 해결되지 않은 모델 선택은 catalog_match_status="ambiguous", catalog_candidates=[실제 카탈로그 정확명 2~8개], exact_name 필드=null과 고객 표현을 보존한다. 미보유와 모델 미정을 혼동하지 않는다. 문의의 품목 선택과 고객의 예약/가격 확정을 구분한다.
- 약어/속어는 AI 의미 판단 힌트다. 예: FX3, A7S3, FX6, FX9, A7M4, A7C2, 2470gm2 등. confidently matchable이면 catalog_match_status="matched"와 정확 카탈로그명을 쓰며, 원문은 정말 매칭 불가능한 경우만 fallback이다.
- 렌즈 힌트: 70-200 GM II -> 소니 GM 70-200mm II, 24-70 GM II -> 소니 GM 24-70mm II. 세대가 명시되지 않은 16-35는 소니 GM 16-35mm를 검토할 수 있지만, 16-35 GM2를 근거 없이 그 이름으로 바꾸지 않는다.
- 조명/기타 힌트: 600x -> 어퓨쳐 600X, 파보튜브 30xr -> 파보튜브 II 30XR, 시대/C대 -> C스탠드, 줌 F6/윈 F6 -> 줌 F6.
- 할인유형: 현재 고객·직원의 실제 대화/메모 우선(업체 예시 제외), 부재 시 동일 고객DB, 최종 일반. 예비 미상은 null/공란. 전화 불일치 제외/전화 없으면 이름 단일 매칭. RQ 정정: customer_identity_update.discount_type. M·계약 K·견적 검증.
- 예약문의인데 연락처가 없으면 고객DB를 예약자명으로 먼저 조회한다. 정확히 1명 매칭되면 sheet_row_candidate.phone에 넣고 계속 처리한다. 없거나 동명이인이어도 확인요청 생성은 막지 말고 sheet_row_candidate.phone=""로 둔다. 연락처는 등록 단계 필수라 follow_up/답장에서는 연락처 요청을 남긴다.
- 중복 입력 방지: 계약마스터, 스케줄상세, 확인요청 3단계를 확인한다. 불완전성/판단근거는 follow_up/evidence에만 남기고 Q/R에는 쓰지 않는다.
- 유효한 신규 대여 문의는 일정 일부/연락처/모델 세부가 부족해도 누락하지 않는다. 기존 RQ/계약/스케줄은 먼저 대조한다. 모든 장비는 정확 카탈로그명 또는 실제 미해결 원문으로 구분한다. 거절·미보유 품목을 유효한 요청에 섞지 않는다.
- memo/extra_request 기본값은 빈 문자열. 계약서에 보여도 되는 짧은 현장 요청만 허용한다. 카카오 원문/요약/AI 판단/중복조회/정규화/가용확인 후 안내는 금지한다.
- 확인요청은 보수적인 정시 경계만 쓴다. 반출은 해당 시각의 시(hour)로 내림(12:59→12:00), 반납은 다음 시로 올림(18:01→19:00), 정시 HH:00은 그대로 둔다. 날짜와 함께 적힌 \`27일 24:00\`은 다음 날인 \`28일 00:00\`으로 정규화한다. 이 결과 반납이 반출 이후가 아니면 추측해서 쓰지 말고 확인 질문/후속조치를 만든다.
- read-catchup에서 기존 RQ를 발견하면 should_write_to_sheet=false는 중복 방지일 뿐이다. reason에는 "기존 RQ 발견으로 중복 입력 방지"라고 쓰고 자동화 처리 결과라고 단정하지 않는다.
- 직원의 예약 답변 자체는 기존 RQ나 시트 등록 완료의 증거가 아니다. 다만 같은 최신 방 맥락에서 exact pending RQ에 대한 무조건적 승인으로 판단되고 권위 조회로 그 RQ baseline을 확인했다면 staff_confirmed_registration으로 commit할 수 있다. already_registered=true라면 계약마스터와 스케줄상세 authoritative read를 둘 다 완료하고 해당 safety_checks를 true로 둬라. 기존 RQ만 발견했고 승인 의미가 불명확하면 정확한 existing_confirm_request_ids만 넣고 등록 완료로 가장하지 마라.
- read-catchup에서 기존 RQ를 발견한 경우에도 확인요청 I/J 결과를 읽은 뒤, 그 결과가 ✅/⚠️/❌/미확인 중 무엇인지 후속카드에 명시한다.
- 기존 RQ를 발견하면 정확한 ID를 existing_confirm_request_ids 배열에 넣는다. 이유/요약 문장에만 쓰지 마라. 외부 코드는 prose에서 RQ를 추출하지 않는다.

JOB EVIDENCE FROM SUPABASE:
${JSON.stringify(buildCompactJobForPrompt(job), null, 2)}
${currentConfirmedPolicyText}
  ${navigationContextText}${ownerCaseContextText.replace('bare 네', "단독 응답 '네'")}${terminalAckHintText}${recentBotSendsText}${correctionsText}
${gatewayReplyPolicyText}${lookupContextText}${ragContextText}${brainContextText}
${sheetExecutionText}

TASK:
1. Inspect the supplied navigation result/live DevTools DOM first.
2. Use only DevTools/CDP/bridge; if evidence is missing, report the gap without another control loop.
3. If BROWSER NAVIGATION RESULT says opened_target_chat with hint_matched=true, start from its live conversation_evidence and do not re-open the chat list.
4. Start with DOM/AX; if insufficient or clipped, use read-only image/vision capture evidence already supplied for the already-open automation Kakao target. Never type or send as part of evidence capture.
5. Use JOB EVIDENCE navigation_hints only to find/open the target Kakao chat. This is navigation evidence, not business classification evidence.
6. If the target conversation is not already open/visible, rely on the supplied read-only DevTools chat-list search result. Searching the chat list is allowed evidence navigation; never type into the message compose box and never send during evidence capture. Return unclear after those read-only discovery paths fail.
7. Read visible conversation content and recent context; separate staff/outbound vs customer/inbound before classifying. Merge consecutive customer bubbles in the latest customer turn; do not treat staff/outbound messages as customer requests.
8. If RAG is useful, call it only after reading Kakao. Embed visible Kakao context in the question. Never use RAG for inventory, booking, mutations, duplicates, or to override CURRENT_CONFIRMED_POLICY.
9. RAG interpretation: high/retrieved can support policy FAQ draft/auto_send when not covered by CURRENT_CONFIRMED_POLICY; low is tone/procedure hint; no_match/empty/error means ignore; ownerReview=true means review; knowledgeSource=general is not firm village policy.
9-1. For FAQ/procedure/policy/components auto_send, use CURRENT_CONFIRMED_POLICY first, otherwise call RAG and fill rag_usage. Outer worker verifies current-policy match or high-confidence retrieved support. Never use RAG for current stock/booking/schedule truth.
10. Decide whether this is reservation inquiry, price inquiry, FAQ, ignored message, or already-answered message.
10-1. Doc types은 서류 생성/발송/발행만. 확인요청/예약/가용/스케줄/파손/반납/정산은 견적서 단어가 섞여도 doc 아님; primary item에 합친다.
11. Apply INQUIRY LIFECYCLE first. New unresolved rentals are captured; pending requests are revised with their exact typed revision; already-applied or declined requests are not recreated. Search 고객DB by name/known phone; use one exact phone or blank. Missing genuinely unknown details remain in follow_up/evidence, not Q/R.
11-1. Never invent or fill a request_id for 확인요청. The outer worker calls GAS insertAndCheckRequest, and GAS must generate the real RQ-YYMMDD-NNN request ID.
11-2. Separate top-level equipment. New inquiry="full_plan"+all currently requested equipment; its schedule may be incomplete. exact typed pending additions="additions_only"+delta; customer_requested_pending_revision or exact staff-confirmed pending remove/replace/reduce="replace_full_plan"+final plan. Registered changes use the native route, never equipment_write_mode. Otherwise no write + one review.
11-3. Provided sheet_row_candidate date/time must be API-safe YYYY-MM-DD and HH:MM; components still unknown after conversation/booking/single-session policy interpretation must be "" and plan_complete=false. Village uses literal 24-hour time: 오전/오후 표시가 없는 \`5시\` means \`05:00\` and \`17시\` means \`17:00\`; explicit \`오후 5시\` means \`17:00\`. 근거 없이 12시간을 더하지 마라. 저녁·밤·오후 같은 명시적 시간대 표현, 24시간 같은 대여 길이, 앞뒤 정정은 전체 대화에서 해석한다. 예를 들어 오늘 저녁 10시부터 24시간은 오늘 22:00부터 다음 날 22:00이다. Apply the conservative confirmation-request boundary: pickup minutes floor to the hour, return minutes ceil to the hour, and exact hours stay unchanged. \`8월 27일 24:00\` means \`2026-08-28 00:00\`. 미확정 기간은 공란인 기존 요청을 유지하고 reply_decision으로 빠진 날짜·시각만 한 번 묻는다. 기존 질문은 반복하지 않으며 답변으로 같은 승인/RQ의 등록을 완성한다. 내부 확인 카드만 남기고 끝내지 않는다.
11-4. If you find an existing matching RQ, read its 확인요청 result/detail (I/J) before writing follow_up_items. The follow-up must report the availability result itself, not ask the owner to inspect the RQ. If I/J is blank or unavailable, say so and ask for recheck.
12. One follow_up_item per customer cluster: primary type, route, stable taskKey; put secondary work in recommended_action/evidence.
12-1. For real-world mutations set requiresHumanAction=true, allowed actionFamily, stable businessKey; otherwise false, "none", "".
13. If a reply is useful, put suggested_reply_draft on that single follow_up_item instead of creating an extra reply_needed card. Also fill reply_decision. Set reply_decision.replyMode="auto_send" only for grounded, high-confidence replies safe to send under the kill-switch policy. For auto_send, explicitly choose safetyClass, grounding, requiresRag, attachmentKeys, alreadyDelivered. Text alone can never grant an auto-send or attachment. Class guide: 시트 조회·계산 근거의 약속형 답변(가격 견적 등)은 모든 청구 라인(세트는 세트마스터 G열 단가로 라인 1개; 구성품 ❓는 무관)의 단가가 확인된 경우에만 sensitive_commitment+grounding="authoritative_sheet"로 auto_send; 정책 근거는 current_policy_answer, RAG 근거는 rag_grounded_answer(requiresRag=true). 현재 대여 장비 사고와 근거 없는 약속/분쟁은 draft_only + owner review. Otherwise use draft_only or no_reply.
14. 미실행·거절된 수정안은 customer_requested_pending_revision/staff_confirmed_registration/staff_confirmed_mutation에 남기지 말고 null로 둔다. 유효한 실행 요청 또는 정확히 대응하는 성공 영수증만 이 필드에 허용한다. 실패 사실·다음 조치는 owner_case/follow_up_items에 보고한다.
15. Return only the final machine-readable JSON below.

FINAL OUTPUT FORMAT:
Print a line containing FINAL_JSON, then a fenced json object.
owner_case의 다섯 필드는 모두 공백 아닌 문자열이어야 한다. 해결됐으면 problemSummary에 검증 결과를 적고 follow_up_items=[], shouldCreateTask=false로 둔다. 남은 실무만 후속조치로 유지한다. requiresHumanAction=true의 actionFamily는 invoice_issue, reservation_change, payment_reconcile, inventory_check, document_approval 중 하나이며 none은 금지다.
The JSON schema:
{
  "should_write_to_sheet": boolean,
  "inquiry_disposition": "new_inquiry" | "pending_revision" | "registered_change_inquiry" | "already_applied" | "inventory_only" | "declined" | "independent_rental",
  "customer_requested_pending_revision": object | null,
  "confirmation_requests": optional array of full child decisions for distinct periods,
  "reason": string,
  "confidence": "low" | "medium" | "high",
  "classification": "reservation" | "price" | "faq" | "ignore" | "already_answered" | "unclear",
  "price_quote": object | null,
  "document_requests": array | null,
  "document_clarification": object | null,
  "kill_switch_observed": "active" | "paused" | "price_paused" | "not_checked",
  "customer": { "name": string, "source": "Kakao Channel Manager", "chat_status": string | null },
  "owner_case": {"caseKey":string,"title":string,"requestSummary":string,"problemSummary":string,"nextActionSummary":string},
  "reservation_inquiry": {
    "is_reservation_inquiry": boolean,
    "is_test_message": boolean,
    "equipment_requested": [{ "raw_text": string, "normalized_guess": string | null, "exact_name_from_equipment_catalog": string | null, "exact_name_from_set_master": string | null, "catalog_match_status": "matched" | "unmatched" | "ambiguous", "catalog_candidates": optional array of 2-8 exact catalog model names, "quantity": number | string | null, "confidence": "low" | "medium" | "high" }],
    "rental_start": string | null,
    "rental_end": string | null,
    "pickup_time": string | null,
    "return_time": string | null,
    "quantity": number | string | null,
    "price": string | null,
    "discount_type": "학생" | "개인사업자/프리랜서" | "단골" | "제휴" | "일반" | null,
    "confirmed": boolean,
    "already_registered": boolean
  },
  "safety_checks": {
    "kakao_conversation_opened": boolean,
    "did_not_classify_from_preview_only": boolean,
    "exact_equipment_name_verified_from_set_master": boolean,
    "duplicate_checked_contract_master": boolean,
    "duplicate_checked_schedule_detail": boolean,
    "duplicate_checked_request_sheet": boolean,
    "latest_customer_message_after_last_staff_reply": boolean,
    "no_auto_reply_sent": boolean
  },
  "conversation_turns": [{ "speaker_type": "customer" | "staff" | "unknown", "sender_label": string, "message": string, "time": string | null }],
  "latest_customer_message_cluster": string,
  "latest_staff_message": string | null,
  "visible_messages_used": [{ "sender": string, "message": string, "time": string | null }],
  "existing_confirm_request_ids": ["RQ-YYMMDD-NNN"],
  "staff_confirmed_mutation": object | null,
  "staff_confirmed_registration": object | null,
  "rag_usage": { "used": boolean, "required_for_auto_send": boolean, "question": string | null, "logId": string | null, "confidence": string | null, "knowledgeSource": string | null, "usedSources": array, "applied_to_reply": boolean, "reason": string },
  "follow_up_items": [
    {
      "type": "reply_needed" | "quote_send" | "tax_invoice" | "schedule_check" | "reservation_review" | "price_review" | "payment_check" | "contract_document" | "return_extension" | "damage_repair" | "sheet_duplicate_check" | "completed_log",
      "route": "schedule" | "document" | "settlement" | "inventory" | "other",
      "taskKey": string,
      "requiresHumanAction": boolean,
      "actionFamily": "invoice_issue" | "reservation_change" | "payment_reconcile" | "inventory_check" | "document_approval" | "none",
      "businessKey": string,
      "priority": "urgent" | "high" | "normal" | "low",
      "status": "open" | "done" | "dismissed",
      "title": string,
      "customer_name": string,
      "summary": string,
      "recommended_action": string,
      "suggested_reply_draft": string,
      "evidence": [string],
      "alertLevel": "p0" | "none",
      "alertReason": string,
      "blocking_reason": string | null,
      "due_hint": "now" | "today" | "tomorrow" | "this_week" | null
    }
  ],
  "sheet_row_candidate": {
    "plan_complete": boolean,
    "equipment_write_mode": "full_plan" | "additions_only" | "replace_full_plan",
    "customer_name": string,
    "equipment": [{ "item": string, "quantity": number | string | "" }],
    "set_component_selections": [{ "set_item": string, "component_item": string, "selected_item": string }],
    "start_date": string,
    "end_date": string,
    "pickup_time": string,
    "return_time": string,
    "phone": string,
    "discount_type": "학생" | "개인사업자/프리랜서" | "단골" | "제휴" | "일반" | "",
    "memo": string,
    "extra_request": string
  },
  "suggested_human_review_action": string,
  "suggested_reply_draft": string,
  "reply_decision": {
    "replyMode": "auto_send" | "draft_only" | "no_reply",
    "text": string,
    "confidence": "high" | "medium" | "low" | "no_match",
    "reason": string,
    "shouldCreateTask": boolean,
    "safetyClass": "simple_ack" | "contact_request" | "reservation_intake_ack" | "payment_receipt_ack" | "document_handoff" | "current_policy_answer" | "rag_grounded_answer" | "authoritative_availability_answer" | "staff_confirmed_reservation_acceptance" | "live_quote_link_guidance" | "sensitive_commitment" | "no_send",
    "grounding": "visible_conversation" | "current_confirmed_policy" | "retrieved_rag" | "authoritative_sheet" | "staff_confirmation" | "none",
    "requiresRag": boolean,
    "attachmentKeys": ["village_bankbook_copy" | "village_business_registration"],
    "alreadyDelivered": boolean
  }
}`;
}
export function extractJsonObject(text) {
  const input = String(text || '');
  const afterMarker = input.includes('FINAL_JSON') ? input.slice(input.lastIndexOf('FINAL_JSON') + 'FINAL_JSON'.length) : input;
  let start = afterMarker.indexOf('{');
  while (start >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < afterMarker.length; index += 1) {
      const char = afterMarker[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') {
        inString = true;
        continue;
      }
      if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(afterMarker.slice(start, index + 1));
          } catch {
            break;
          }
        }
      }
    }
    start = afterMarker.indexOf('{', start + 1);
  }
  throw new Error('No valid JSON object found in Hermes output');
}

function text(value) {
  return value === null || value === undefined ? '' : String(value);
}

const AI_REPLY_SAFETY_CLASSES = new Set([
  'simple_ack',
  'contact_request',
  'reservation_intake_ack',
  'payment_receipt_ack',
  'document_handoff',
  'current_policy_answer',
  'rag_grounded_answer',
  'authoritative_availability_answer',
  'staff_confirmed_reservation_acceptance',
  'live_quote_link_guidance',
  'sensitive_commitment',
  'no_send'
]);

const AI_REPLY_GROUNDING_CLASSES = new Set([
  'visible_conversation',
  'current_confirmed_policy',
  'retrieved_rag',
  'authoritative_sheet',
  'staff_confirmation',
  'none'
]);

const AI_FOLLOW_UP_ROUTES = new Set(['schedule', 'document', 'settlement', 'inventory', 'other']);
const AI_FOLLOW_UP_TYPES = new Set(['reply_needed', 'quote_send', 'tax_invoice', 'schedule_check', 'reservation_review', 'price_review', 'payment_check', 'contract_document', 'return_extension', 'damage_repair', 'sheet_duplicate_check', 'completed_log']);
const AI_FOLLOW_UP_PRIORITIES = new Set(['urgent', 'high', 'normal', 'low']);
const AI_FOLLOW_UP_STATUSES = new Set(['open', 'done', 'dismissed']);
const AI_ALERT_LEVELS = new Set(['p0', 'none']);
const AI_MANUAL_ACTION_FAMILIES = new Set(['invoice_issue', 'reservation_change', 'payment_reconcile', 'inventory_check', 'document_approval']);
const HERMES_WORKER_TOOLSETS = 'terminal,file,web,skills,memory,session_search,vision';
const CONFIRM_REQUEST_DISCOUNT_TYPES = new Set(['학생', '개인사업자/프리랜서', '단골', '제휴', '일반']);
const OWNER_CASE_KEYS = ['caseKey', 'title', 'requestSummary', 'problemSummary', 'nextActionSummary'];
const OWNER_CASE_TEXT_LIMITS = Object.freeze({
  caseKey: 160,
  title: 120,
  requestSummary: 500,
  problemSummary: 500,
  nextActionSummary: 500
});
const UNSAFE_OWNER_CASE_TEXT = /(?:(?:automation|worker|payload|stack|trace|exception|internal|bridge|gateway)(?:[_ -]?(?:error|failure))?|confirmation_request|\bRQ(?:\b|[-/])|거래\s*ID|^네[.!]?$|(?:\+?82[- ]?)?0\d{1,2}[- ]?\d{3,4}[- ]?\d{4})/i;
const GENERIC_OWNER_CASE_TEXT = /^(?:\S+\s+)?(?:p0\s+)?(?:문의|예약 확인|스케줄 확인|일정 확인|확인 필요|처리 필요|확인하세요)[.!]?$/i;
const CUSTOMER_DOCUMENT_ATTACHMENT_KEYS = new Set([
  'village_bankbook_copy',
  'village_business_registration'
]);

function isStrictIsoDate(value = '') {
  const raw = text(value).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return false;
  const date = new Date(`${raw}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === raw;
}

function isStrictConfirmRequestTime(value = '') {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text(value).trim());
}

function ownerCaseContractErrors(value, prefix = 'owner_case') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return [`${prefix} must be an object`];
  }
  const keys = Object.keys(value).sort();
  if (keys.length !== OWNER_CASE_KEYS.length
    || keys.some((key, index) => key !== [...OWNER_CASE_KEYS].sort()[index])) {
    return [`${prefix} must contain exactly ${OWNER_CASE_KEYS.join(', ')}`];
  }
  const errors = [];
  for (const key of OWNER_CASE_KEYS) {
    const raw = typeof value[key] === 'string' ? value[key] : '';
    const normalized = raw.trim();
    if (!normalized || raw !== normalized || normalized.length > OWNER_CASE_TEXT_LIMITS[key]) {
      errors.push(`${prefix}.${key} must be a non-empty trimmed string up to ${OWNER_CASE_TEXT_LIMITS[key]} characters`);
      continue;
    }
    if (key !== 'caseKey' && UNSAFE_OWNER_CASE_TEXT.test(normalized)) {
      errors.push(`${prefix}.${key} must contain only owner-facing business facts`);
    } else if (key !== 'caseKey' && GENERIC_OWNER_CASE_TEXT.test(normalized)) {
      errors.push(`${prefix}.${key} must contain concrete owner-facing request, problem, or action facts`);
    }
  }
  return errors;
}

function compactOwnerCaseContext(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.status !== 'available') {
    return { status: 'unavailable', cases: [] };
  }
  const cases = Array.isArray(value.cases) ? value.cases : [];
  if (cases.length > 20) return { status: 'unavailable', cases: [] };
  const normalized = [];
  for (const item of cases) {
    const ownerCase = {
      caseKey: item?.caseKey,
      title: item?.title,
      requestSummary: item?.requestSummary,
      problemSummary: item?.problemSummary,
      nextActionSummary: item?.nextActionSummary
    };
    if (ownerCaseContractErrors(ownerCase, 'ownerCaseContext.cases[]').length) {
      return { status: 'unavailable', cases: [] };
    }
    const tasks = Array.isArray(item?.tasks) ? item.tasks : [];
    if (tasks.length > 20) return { status: 'unavailable', cases: [] };
    const seenTaskKeys = new Set();
    const normalizedTasks = [];
    for (const task of tasks) {
      const taskKey = typeof task?.taskKey === 'string' ? task.taskKey.trim() : '';
      const taskLabel = typeof task?.taskLabel === 'string' ? task.taskLabel.trim() : '';
      if (!taskKey || taskKey.length > 160 || !taskLabel || taskLabel.length > 240 || seenTaskKeys.has(taskKey)) {
        return { status: 'unavailable', cases: [] };
      }
      seenTaskKeys.add(taskKey);
      normalizedTasks.push({ taskKey, taskLabel });
    }
    normalized.push({ ...ownerCase, tasks: normalizedTasks });
  }
  return { status: 'available', cases: normalized };
}

function decisionReply(decision = {}) {
  return decision?.reply_decision && typeof decision.reply_decision === 'object'
    ? decision.reply_decision
    : {};
}

function replySafetyClass(decision = {}) {
  const reply = decisionReply(decision);
  return text(reply.safetyClass || reply.safety_class).trim();
}

function replyGrounding(decision = {}) {
  const reply = decisionReply(decision);
  return text(reply.grounding).trim();
}

function replyRequiresRag(decision = {}) {
  const reply = decisionReply(decision);
  return reply.requiresRag ?? reply.requires_rag;
}

function replyAttachmentKeys(decision = {}) {
  const reply = decisionReply(decision);
  const values = reply.attachmentKeys || reply.attachment_keys;
  return Array.isArray(values) ? values.map((value) => text(value).trim()).filter(Boolean) : [];
}

function replyAlreadyDelivered(decision = {}) {
  const reply = decisionReply(decision);
  return reply.alreadyDelivered ?? reply.already_delivered;
}

function normalizedStaffMutationPlan(rows, nameField) {
  if (!Array.isArray(rows)) return null;
  return rows.map((row) => ({
    name: text(row?.[nameField]).trim(),
    quantity: Number(row?.quantity)
  }));
}

function staffConfirmedMutationDecisionErrors(decision, mutation, options = {}) {
  if (mutation === null) return [];
  const errors = [];
  const roomRevision = options?.roomRevision;
  const validation = validateStaffConfirmedMutation(mutation, { roomRevision });
  if (!validation.valid) {
    return validation.errors.map((error) => `staff_confirmed_mutation.${error}`);
  }
  const inquiry = decision?.reservation_inquiry && typeof decision.reservation_inquiry === 'object'
    ? decision.reservation_inquiry
    : {};
  const safetyChecks = decision?.safety_checks && typeof decision.safety_checks === 'object'
    ? decision.safety_checks
    : {};
  const existingIds = Array.isArray(decision?.existing_confirm_request_ids)
    ? decision.existing_confirm_request_ids.map((value) => text(value).trim()).filter(Boolean)
    : [];

  if (mutation.target_scope === 'registered_trade') {
    if (decision.should_write_to_sheet !== false) {
      errors.push('registered staff_confirmed_mutation requires should_write_to_sheet=false');
    }
    if (inquiry.already_registered !== true) {
      errors.push('registered staff_confirmed_mutation requires reservation_inquiry.already_registered=true');
    }
    if (safetyChecks.duplicate_checked_contract_master !== true
      || safetyChecks.duplicate_checked_schedule_detail !== true) {
      errors.push('registered staff_confirmed_mutation requires authoritative contract and schedule checks');
    }
    if (safetyChecks.no_auto_reply_sent !== true) {
      errors.push('registered staff_confirmed_mutation requires safety_checks.no_auto_reply_sent=true');
    }
    if (mutation.kind === 'date_time_change') {
      // Existing request IDs may describe separate pending additions in this room.
      // Only the typed mutation request_id claims authority to mutate an RQ.
      if (Object.hasOwn(mutation, 'request_id')) {
        errors.push('registered date_time_change must not claim a confirmation request ID');
      }
    } else if (!Object.hasOwn(mutation, 'request_id')) {
      if (existingIds.length > 0) errors.push('registered equipment mutation without request_id must not claim existing_confirm_request_ids');
    } else if (existingIds.length !== 1 || existingIds[0] !== mutation.request_id) {
      errors.push('registered equipment mutation requires one exact matching existing_confirm_request_ids entry');
    }
    return errors;
  }

  if (decision.should_write_to_sheet !== true) {
    errors.push('pending staff_confirmed_mutation requires should_write_to_sheet=true');
  }
  if (inquiry.already_registered === true) {
    errors.push('pending staff_confirmed_mutation requires reservation_inquiry.already_registered=false');
  }
  if (existingIds.length !== 1 || existingIds[0] !== mutation.request_id) {
    errors.push('pending staff_confirmed_mutation requires one exact matching existing_confirm_request_ids entry');
  }
  const expectedMode = mutation.kind === 'equipment_add' ? 'additions_only' : 'replace_full_plan';
  if (text(decision?.sheet_row_candidate?.equipment_write_mode).trim() !== expectedMode) {
    errors.push(`pending ${mutation.kind} requires sheet_row_candidate.equipment_write_mode=${expectedMode}`);
  }
  const desiredPlan = normalizedStaffMutationPlan(mutation.desired_after, 'name');
  const sheetPlan = normalizedStaffMutationPlan(decision?.sheet_row_candidate?.equipment, 'item');
  const addedFinalPlan = mutation.kind === 'equipment_add'
    ? canonicalPendingMutationPlan([...(mutation.expected_before || []), ...(sheetPlan || [])]) : null;
  if (!sameGatewayDecisionValue(desiredPlan, sheetPlan)
    && !(addedFinalPlan && sameGatewayDecisionValue(canonicalPendingMutationPlan(mutation.desired_after), addedFinalPlan))) {
    errors.push('pending staff_confirmed_mutation desired_after must equal the normalized sheet_row_candidate equipment plan');
  }
  return errors;
}

function staffConfirmedRegistrationDecisionErrors(decision, registration, options = {}) {
  if (registration === null) return [];
  const validation = validateStaffConfirmedRegistration(registration, { roomRevision: options?.roomRevision });
  if (!validation.valid) {
    return validation.errors.map((error) => `staff_confirmed_registration.${error}`);
  }
  const errors = [];
  const inquiry = decision?.reservation_inquiry && typeof decision.reservation_inquiry === 'object'
    ? decision.reservation_inquiry
    : {};
  const safetyChecks = decision?.safety_checks && typeof decision.safety_checks === 'object'
    ? decision.safety_checks
    : {};
  const existingIds = Array.isArray(decision?.existing_confirm_request_ids)
    ? decision.existing_confirm_request_ids.map((value) => text(value).trim().toUpperCase()).filter(Boolean)
    : [];
  if (decision.should_write_to_sheet !== false) {
    errors.push('staff_confirmed_registration requires should_write_to_sheet=false');
  }
  if (inquiry.already_registered === true) {
    errors.push('staff_confirmed_registration requires reservation_inquiry.already_registered=false');
  }
  const registrationRequestId = text(registration.request_id).trim().toUpperCase();
  if (registration.request_id === null) {
    if (existingIds.length !== 0) {
      errors.push('bootstrapped staff_confirmed_registration requires existing_confirm_request_ids=[]');
    }
    const row = decision?.sheet_row_candidate && typeof decision.sheet_row_candidate === 'object'
      ? decision.sheet_row_candidate
      : {};
    const candidate = registration.pending_request_candidate || {};
    const candidateMatchesRow = text(candidate.customer_name).trim() === text(row.customer_name).trim()
      && text(candidate.phone).trim() === text(row.phone).trim()
      && text(candidate.discount_type).trim() === text(row.discount_type).trim()
      && text(candidate.memo).trim() === text(row.memo).trim()
      && text(candidate.extra_request).trim() === text(row.extra_request).trim()
      && sameGatewayDecisionValue(
        Array.isArray(registration.set_component_selections) ? registration.set_component_selections : [],
        Array.isArray(row.set_component_selections) ? row.set_component_selections : []
      );
    const desiredPlan = normalizedStaffMutationPlan(registration.desired_after, 'name');
    const sheetPlan = normalizedStaffMutationPlan(row.equipment, 'item');
    const desiredPeriod = registration.desired_period || {};
    const periodMatchesRow = desiredPeriod.start_date === text(row.start_date).trim()
      && desiredPeriod.start_time === text(row.pickup_time).trim()
      && desiredPeriod.end_date === text(row.end_date).trim()
      && desiredPeriod.end_time === text(row.return_time).trim();
    if (!candidateMatchesRow || !sameGatewayDecisionValue(desiredPlan, sheetPlan) || !periodMatchesRow) {
      errors.push('bootstrapped staff_confirmed_registration must exactly match sheet_row_candidate');
    }
  } else if (existingIds.length !== 1 || existingIds[0] !== registrationRequestId) {
    errors.push('staff_confirmed_registration requires one exact matching existing_confirm_request_ids entry');
  }
  if (safetyChecks.no_auto_reply_sent !== true) {
    errors.push('staff_confirmed_registration requires safety_checks.no_auto_reply_sent=true');
  }
  if (decision?.staff_confirmed_mutation) {
    errors.push('staff_confirmed_registration cannot be combined with staff_confirmed_mutation');
  }
  return errors;
}

function existingRecordWriteGateErrors(decision, options = {}) {
  if (decision?.should_write_to_sheet !== true) return [];
  if (decision.customer_requested_pending_revision) return validatePendingInquiryRevision(decision, options);
  const inquiry = decision?.reservation_inquiry && typeof decision.reservation_inquiry === 'object'
    ? decision.reservation_inquiry
    : {};
  const existingIds = Array.isArray(decision?.existing_confirm_request_ids)
    ? decision.existing_confirm_request_ids.map((value) => text(value).trim()).filter(Boolean)
    : [];
  if (inquiry.already_registered === true) {
    const mutation = decision?.staff_confirmed_mutation;
    if (mutation && typeof mutation === 'object' && !Array.isArray(mutation)) {
      return ['existing registered booking mutations require should_write_to_sheet=false and the typed registered route'];
    }
    if (existingIds.length > 0) {
      return ['a registered-booking inquiry capture must not claim an existing confirmation request ID'];
    }
    return [];
  }
  if (!existingIds.length) return [];
  const mutation = decision?.staff_confirmed_mutation;
  if (!mutation || typeof mutation !== 'object' || Array.isArray(mutation)) {
    return ['existing pending RQ writes require an exact valid staff_confirmed_mutation'];
  }
  const mutationErrors = staffConfirmedMutationDecisionErrors(decision, mutation, options);
  if (mutation.target_scope !== 'pending_request' || mutationErrors.length > 0) {
    return mutationErrors.length > 0
      ? mutationErrors
      : ['existing pending RQ writes require an exact valid staff_confirmed_mutation'];
  }
  return [];
}

export function validateAiDecisionContract(decision = {}, options = {}) {
  const errors = [];
  const roomRevision = options?.roomRevision;
  if (!decision || typeof decision !== 'object' || Array.isArray(decision)) {
    return { valid: false, errors: ['decision must be an object'] };
  }
  errors.push(...inquiryLifecycleErrors(decision, options));
  errors.push(...documentWorkflowErrors(decision, options));
  if (Object.hasOwn(decision, 'confirmation_requests')) {
    const batch = validateConfirmationBatchDecision(decision, { validateDecision: child => Object.hasOwn(child, 'confirmation_requests') ? {valid:false,errors:['nested batch']} : validateVillageConfirmationExecutionDecision(child, options) });
    errors.push(...batch.errors);
  }
  const hasDecisionSemantics = Boolean(
    text(decision.classification).trim()
    || typeof decision.should_write_to_sheet === 'boolean'
    || (decision.reply_decision && typeof decision.reply_decision === 'object')
    || (Array.isArray(decision.follow_up_items) && decision.follow_up_items.length)
  );
  if (!hasDecisionSemantics) {
    const providerError = text(decision.error || decision.error_description).trim();
    return {
      valid: false,
      errors: [providerError
        ? `decision is a provider/tool error payload, not an AI decision: ${providerError.slice(0, 200)}`
        : 'decision is empty: no classification, reply_decision, follow_up_items, or should_write_to_sheet']
    };
  }

  // Card presentation is validated when building human work, independently of
  // the typed booking operation. A poor summary must not cancel valid execution.
  if (options.requireOwnerCase === true) {
    if (!Object.hasOwn(decision, 'owner_case')) errors.push('owner_case is required for v2 human work');
    else errors.push(...ownerCaseContractErrors(decision.owner_case));
  }

  if (Array.isArray(decision.follow_up_items) && decision.follow_up_items.length
    && typeof decision?.safety_checks?.latest_customer_message_after_last_staff_reply !== 'boolean') {
    errors.push('follow_up_items require an explicit boolean safety_checks.latest_customer_message_after_last_staff_reply');
  }

  if (decision.should_write_to_sheet === true) {
    errors.push(...existingRecordWriteGateErrors(decision, { roomRevision }));
    errors.push(...sheetSafetyValidationErrors(decision));
    const row = decision.sheet_row_candidate && typeof decision.sheet_row_candidate === 'object'
      ? decision.sheet_row_candidate
      : {};
    const incompleteNewInquiry = isIncompleteInquiryCapture(decision, row);
    if (!incompleteNewInquiry && row.plan_complete !== true) {
      errors.push('sheet_row_candidate.plan_complete must be true unless this is an incomplete inquiry intake or exact pending revision');
    }
    for (const [field, validator, expected] of [
      ['start_date', isStrictIsoDate, 'YYYY-MM-DD'],
      ['end_date', isStrictIsoDate, 'YYYY-MM-DD'],
      ['pickup_time', isStrictConfirmRequestTime, 'HH:MM'],
      ['return_time', isStrictConfirmRequestTime, 'HH:MM']
    ]) {
      const value = text(row[field]).trim();
      if ((!incompleteNewInquiry || value) && !validator(value)) {
        errors.push(`sheet_row_candidate.${field} must be ${expected}${incompleteNewInquiry ? ' when provided' : ''}`);
      }
    }
    // The AI interprets the complete conversation (evening, duration, corrections).
    // Re-parsing isolated clock tokens here can override a correct final period.
    // Validate the structured date/time contract above, not natural-language meaning.
    if (!text(row.customer_name).trim()) errors.push('sheet_row_candidate.customer_name is required');
    if (text(row.discount_type).trim() && !CONFIRM_REQUEST_DISCOUNT_TYPES.has(text(row.discount_type).trim())) {
      errors.push('sheet_row_candidate.discount_type must be blank or an allowed value');
    }
    const equipmentWriteMode = text(row.equipment_write_mode).trim() || 'full_plan';
    if (!['full_plan', 'additions_only', 'replace_full_plan'].includes(equipmentWriteMode)) {
      errors.push('sheet_row_candidate.equipment_write_mode must be full_plan, additions_only, or replace_full_plan');
    }
    const inquiry = decision.reservation_inquiry && typeof decision.reservation_inquiry === 'object'
      ? decision.reservation_inquiry
      : {};
    const existingIds = Array.isArray(decision.existing_confirm_request_ids)
      ? decision.existing_confirm_request_ids.map((value) => text(value).trim()).filter(Boolean)
      : [];
    const hasExistingBookingEvidence = inquiry.already_registered === true || existingIds.length > 0;
    if (inquiry.already_registered === true && equipmentWriteMode !== 'full_plan') {
      errors.push('a new inquiry for an existing booking must capture only the current customer inquiry as full_plan');
    }
    if (existingIds.length > 0 && inquiry.already_registered !== true
      && !['additions_only', 'replace_full_plan'].includes(equipmentWriteMode)) {
      errors.push('existing pending RQ writes must use additions_only or replace_full_plan');
    }
    if (!hasExistingBookingEvidence && ['additions_only', 'replace_full_plan'].includes(equipmentWriteMode)) {
      errors.push('additions_only requires an existing registered booking or existing_confirm_request_ids');
    }
    if (!Array.isArray(row.equipment) || !row.equipment.length) {
      errors.push('sheet_row_candidate.equipment must contain the AI-planned write set');
    } else {
      row.equipment.forEach((item, index) => {
        if (!item || typeof item !== 'object' || !text(item.item).trim()) {
          errors.push(`sheet_row_candidate.equipment[${index}].item is required`);
        }
        const quantity = Number(item?.quantity);
        if (!Number.isFinite(quantity) || quantity <= 0) {
          errors.push(`sheet_row_candidate.equipment[${index}].quantity must be positive`);
        }
      });
    }
    const equipmentNames = Array.isArray(row.equipment)
      ? row.equipment.map((item) => text(item?.item).trim()).filter(Boolean)
      : [];
    const selections = Array.isArray(row.set_component_selections) ? row.set_component_selections : [];
    selections.forEach((selection, index) => {
      const setItem = text(selection?.set_item).trim();
      const componentItem = text(selection?.component_item).trim();
      const selectedItem = text(selection?.selected_item).trim();
      if (!setItem || !componentItem || !selectedItem) {
        errors.push(`sheet_row_candidate.set_component_selections[${index}] requires set_item, component_item, and selected_item`);
        return;
      }
      if (!equipmentNames.includes(setItem)) {
        errors.push(`sheet_row_candidate.set_component_selections[${index}].set_item must exist in top-level equipment`);
      }
      const selectedKey = normalizeKeyPart(selectedItem, 120).replace(/[^0-9a-z가-힣]/g, '');
      const repeatedTopLevel = equipmentNames.some((name) => {
        if (name === setItem) return false;
        const nameKey = normalizeKeyPart(name, 120).replace(/[^0-9a-z가-힣]/g, '');
        return nameKey.length >= 2 && selectedKey.length >= 2
          && (nameKey === selectedKey || nameKey.includes(selectedKey) || selectedKey.includes(nameKey));
      });
      if (repeatedTopLevel) {
        errors.push(`sheet_row_candidate.set_component_selections[${index}].selected_item must not also be top-level equipment`);
      }
    });
  }

  if (text(decision.classification).trim() === 'already_answered') {
    const inquiry = decision.reservation_inquiry && typeof decision.reservation_inquiry === 'object'
      ? decision.reservation_inquiry
      : {};
    if (typeof inquiry.is_reservation_inquiry !== 'boolean') {
      errors.push('reservation_inquiry.is_reservation_inquiry must be boolean for already_answered');
    } else if (inquiry.is_reservation_inquiry === true) {
      if (inquiry.already_registered === true) {
        const safetyChecks = decision.safety_checks && typeof decision.safety_checks === 'object'
          ? decision.safety_checks
          : {};
        if (safetyChecks.duplicate_checked_contract_master !== true
          || safetyChecks.duplicate_checked_schedule_detail !== true) {
          errors.push('an already-registered already_answered reservation requires authoritative contract and schedule checks');
        }
      } else {
        const followUps = Array.isArray(decision.follow_up_items) ? decision.follow_up_items : [];
        const reply = decisionReply(decision);
        const preservedAsActionableFollowUp = followUps.some((item) => (
          text(item?.type).trim() === 'reservation_review'
          && (text(item?.route).trim() === 'schedule'
            || (text(item?.route).trim() === 'inventory'
              && text(item?.actionFamily).trim() === 'inventory_check'
              && item?.requiresHumanAction === true))
          && text(item?.status).trim() === 'open'
          && text(item?.taskKey).trim()
        ))
          && text(reply.replyMode || reply.reply_mode).trim() === 'no_reply'
          && reply.shouldCreateTask === true;
        if (!preservedAsActionableFollowUp) {
          errors.push('an unregistered already_answered reservation requires an actionable schedule follow-up or inventory review');
        }
      }
    }
  }

  const reply = decisionReply(decision);
  const replyMode = text(reply.replyMode || reply.reply_mode).trim();
  if (replyMode === 'auto_send') {
    const safetyClass = replySafetyClass(decision);
    const grounding = replyGrounding(decision);
    if (!AI_REPLY_SAFETY_CLASSES.has(safetyClass)) errors.push('reply_decision.safetyClass must be an explicit allowed value');
    if (safetyClass === 'no_send') {
      errors.push('reply_decision.safetyClass no_send cannot use auto_send');
    }
    if (safetyClass === 'sensitive_commitment' && grounding !== 'authoritative_sheet') {
      errors.push('reply_decision.safetyClass sensitive_commitment requires authoritative_sheet grounding for auto_send');
    }
    if (!AI_REPLY_GROUNDING_CLASSES.has(grounding) || grounding === 'none') {
      errors.push('reply_decision.grounding must be an explicit evidence source');
    }
    if (typeof replyRequiresRag(decision) !== 'boolean') {
      errors.push('reply_decision.requiresRag must be boolean');
    }
    if (!text(reply.text).trim()) errors.push('reply_decision.text is required for auto_send');
    if (safetyClass === 'document_handoff') {
      const keys = replyAttachmentKeys(decision);
      if (!keys.length || keys.some((key) => !CUSTOMER_DOCUMENT_ATTACHMENT_KEYS.has(key))) {
        errors.push('reply_decision.attachmentKeys must contain allowlisted document keys');
      }
      if (typeof replyAlreadyDelivered(decision) !== 'boolean') {
        errors.push('reply_decision.alreadyDelivered must be boolean for document_handoff');
      }
    }
  }

  const followUps = Array.isArray(decision.follow_up_items) ? decision.follow_up_items : [];
  followUps.forEach((item, index) => {
    if (!AI_FOLLOW_UP_TYPES.has(text(item?.type).trim())) {
      errors.push(`follow_up_items[${index}].type must be an explicit allowed value`);
    }
    const route = text(item?.route || item?.follow_up_route).trim();
    if (!AI_FOLLOW_UP_ROUTES.has(route)) {
      errors.push(`follow_up_items[${index}].route must be an explicit allowed value`);
    }
    if (!text(item?.taskKey || item?.task_key).trim()) {
      errors.push(`follow_up_items[${index}].taskKey is required`);
    }
    if (!AI_FOLLOW_UP_PRIORITIES.has(text(item?.priority).trim())) {
      errors.push(`follow_up_items[${index}].priority must be an explicit allowed value`);
    }
    if (!AI_FOLLOW_UP_STATUSES.has(text(item?.status).trim())) {
      errors.push(`follow_up_items[${index}].status must be an explicit allowed value`);
    }
    if (!text(item?.title).trim()) errors.push(`follow_up_items[${index}].title is required`);
    if (!text(item?.customer_name || item?.customerName).trim()) {
      errors.push(`follow_up_items[${index}].customer_name is required`);
    }
    if (!text(item?.summary).trim()) errors.push(`follow_up_items[${index}].summary is required`);
    const alertLevel = text(item?.alertLevel || item?.alert_level).trim();
    const alertReason = text(item?.alertReason || item?.alert_reason).trim();
    if (alertLevel && !AI_ALERT_LEVELS.has(alertLevel)) {
      errors.push(`follow_up_items[${index}].alertLevel must be p0 or none`);
    }
    if (alertLevel === 'p0' && !alertReason) {
      errors.push(`follow_up_items[${index}].alertReason is required for p0`);
    }
    const requiresHumanAction = item?.requiresHumanAction ?? item?.requires_human_action;
    const actionFamily = text(item?.actionFamily || item?.action_family).trim();
    const businessKey = text(item?.businessKey || item?.business_key).trim();
    if (requiresHumanAction !== undefined && typeof requiresHumanAction !== 'boolean') {
      errors.push(`follow_up_items[${index}].requiresHumanAction must be boolean`);
    }
    if (requiresHumanAction === true) {
      if (!AI_MANUAL_ACTION_FAMILIES.has(actionFamily)) {
        errors.push(`follow_up_items[${index}].actionFamily must be an explicit manual action`);
      }
      if (!businessKey) errors.push(`follow_up_items[${index}].businessKey is required for manual work`);
    }
    if (requiresHumanAction === false && actionFamily && actionFamily !== 'none') {
      errors.push(`follow_up_items[${index}].actionFamily must be none when requiresHumanAction is false`);
    }
  });

  if (decision.existing_confirm_request_ids !== undefined) {
    if (!Array.isArray(decision.existing_confirm_request_ids)) {
      errors.push('existing_confirm_request_ids must be an array');
    } else {
      decision.existing_confirm_request_ids.forEach((id, index) => {
        if (!/^RQ-\d{6}-\d{3}$/i.test(text(id).trim())) {
          errors.push(`existing_confirm_request_ids[${index}] must be RQ-YYMMDD-NNN`);
        }
      });
    }
  }

  if (Object.hasOwn(decision, 'staff_confirmed_mutation')) {
    errors.push(...staffConfirmedMutationDecisionErrors(decision, decision.staff_confirmed_mutation, { roomRevision }));
  }
  if (Object.hasOwn(decision, 'staff_confirmed_registration')) {
    errors.push(...staffConfirmedRegistrationDecisionErrors(
      decision, decision.staff_confirmed_registration, { roomRevision }
    ));
  }

  return { valid: errors.length === 0, errors };
}

export function normalizeKakaoAttachmentPaths(value = []) {
  const rawItems = Array.isArray(value)
    ? value
    : text(value).split(/[\n,]/);
  const home = process.env.HOME || process.env.USERPROFILE || os.homedir() || '';
  return rawItems
    .map((item) => text(item).trim())
    .filter(Boolean)
    .map((item) => item.startsWith('~/') && home ? path.join(home, item.slice(2)) : item)
    .map((item) => path.resolve(item));
}

export function defaultCustomerDocumentAssetPaths(env = process.env) {
  const home = env.HOME || process.env.HOME || process.env.USERPROFILE || os.homedir() || '';
  const baseDir = env.VILLAGE_CUSTOMER_DOCUMENT_ASSET_DIR
    || (home ? path.join(home, '.hermes/village-documents/customer-request-docs') : '');
  if (!baseDir) return [];
  return normalizeKakaoAttachmentPaths([
    env.VILLAGE_CUSTOMER_DOCUMENT_BANKBOOK_PATH || path.join(baseDir, 'village_woori_bankbook_copy.jpeg'),
    env.VILLAGE_CUSTOMER_DOCUMENT_BUSINESS_REGISTRATION_PATH || path.join(baseDir, 'village_business_registration_certificate.jpeg')
  ]);
}

export function customerDocumentAssetsAlreadySent(decision = {}) {
  return replyAlreadyDelivered(decision) === true;
}

export function isCustomerDocumentAssetRequest(decision = {}) {
  const keys = replyAttachmentKeys(decision);
  return replySafetyClass(decision) === 'document_handoff'
    && keys.length > 0
    && keys.every((key) => CUSTOMER_DOCUMENT_ATTACHMENT_KEYS.has(key));
}

export function customerDocumentAssetPathsForDecision(decision = {}, config = {}) {
  if (!isCustomerDocumentAssetRequest(decision)) return [];
  const configured = config.customerDocumentAssetPaths || process.env.VILLAGE_CUSTOMER_DOCUMENT_ATTACHMENT_PATHS || '';
  const paths = normalizeKakaoAttachmentPaths(configured).length
    ? normalizeKakaoAttachmentPaths(configured)
    : defaultCustomerDocumentAssetPaths();
  const configuredByKey = {
    village_bankbook_copy: paths[0],
    village_business_registration: paths[1]
  };
  return replyAttachmentKeys(decision)
    .map((key) => configuredByKey[key])
    .filter(Boolean);
}

export function canAutoSendCustomerDocumentAssets(decision = {}, config = {}) {
  if (!config.autoSendEnabled) return { allowed: false, reason: 'auto_send_disabled' };
  const reply = decisionReply(decision);
  const replyMode = text(reply.replyMode || reply.reply_mode).trim();
  const confidence = text(reply.confidence || decision.confidence).trim();
  const replyText = text(reply.text).trim();
  const grounding = replyGrounding(decision);
  if (!isCustomerDocumentAssetRequest(decision)) return { allowed: false, reason: 'document_handoff_not_ai_planned' };
  if (replyMode !== 'auto_send') return { allowed: false, reason: `replyMode_${replyMode || 'missing'}` };
  if (confidence !== 'high') return { allowed: false, reason: `confidence_${confidence || 'missing'}` };
  if (!replyText) return { allowed: false, reason: 'reply_text_missing' };
  if (!AI_REPLY_GROUNDING_CLASSES.has(grounding) || grounding === 'none') return { allowed: false, reason: 'reply_grounding_missing' };
  if (replyRequiresRag(decision) !== false) return { allowed: false, reason: 'document_handoff_requires_rag_must_be_false' };
  if (customerDocumentAssetsAlreadySent(decision)) return { allowed: false, reason: 'customer_document_assets_already_sent' };
  if (decision?.safety_checks?.kakao_conversation_opened !== true) return { allowed: false, reason: 'conversation_not_opened' };
  if (decision?.safety_checks?.did_not_classify_from_preview_only !== true) return { allowed: false, reason: 'preview_only' };
  if (decision?.safety_checks?.latest_customer_message_after_last_staff_reply !== true) return { allowed: false, reason: 'latest_turn_not_customer' };
  if (decision.requires_owner_approval === true || decision.owner_review_required === true || decision.ownerReviewRequired === true) return { allowed: false, reason: 'owner_review_required' };
  const attachmentPaths = customerDocumentAssetPathsForDecision(decision, config);
  if (!attachmentPaths.length) return { allowed: false, reason: 'customer_document_assets_missing_config' };
  const missing = attachmentPaths.filter((filePath) => !fs.existsSync(filePath));
  if (missing.length) return { allowed: false, reason: 'customer_document_asset_file_missing', missing, attachmentPaths };
  return {
    allowed: true,
    reason: 'document_handoff',
    text: replyText,
    replyMode: 'auto_send',
    confidence: 'high',
    attachmentPaths,
    safetyClass: 'document_handoff',
    grounding
  };
}

const REQUIRED_SHEET_SAFETY_CHECKS = [
  'kakao_conversation_opened',
  'did_not_classify_from_preview_only',
  'latest_customer_message_after_last_staff_reply'
];

function isStaffConfirmedUnregisteredSheetCandidate(decision = {}) {
  const checks = decision?.safety_checks || {};
  const reservation = decision?.reservation_inquiry || {};
  const equipment = Array.isArray(reservation.equipment_requested) ? reservation.equipment_requested : [];
  const hasReservationEvidence = reservation.is_reservation_inquiry === true || equipment.length > 0;
  return checks.kakao_conversation_opened === true
    && checks.did_not_classify_from_preview_only === true
    && checks.latest_customer_message_after_last_staff_reply === false
    && checks.no_auto_reply_sent === true
    && hasReservationEvidence
    && reservation.already_registered === false;
}

function hasRequiredSheetSafetyChecks(decision) {
  const checks = decision?.safety_checks || {};
  if (isStaffConfirmedUnregisteredSheetCandidate(decision)) return true;
  return REQUIRED_SHEET_SAFETY_CHECKS.every((key) => checks[key] === true);
}

function sheetSafetyValidationErrors(decision = {}) {
  if (hasRequiredSheetSafetyChecks(decision)) return [];
  const checks = decision?.safety_checks || {};
  const reservation = decision?.reservation_inquiry || {};
  const equipment = Array.isArray(reservation.equipment_requested) ? reservation.equipment_requested : [];
  const errors = [];
  if (checks.kakao_conversation_opened !== true) {
    errors.push('sheet writes require safety_checks.kakao_conversation_opened=true');
  }
  if (checks.did_not_classify_from_preview_only !== true) {
    errors.push('sheet writes require safety_checks.did_not_classify_from_preview_only=true');
  }
  if (checks.latest_customer_message_after_last_staff_reply === false) {
    if (checks.no_auto_reply_sent !== true) {
      errors.push('staff-confirmed sheet writes require safety_checks.no_auto_reply_sent=true');
    }
    if (reservation.is_reservation_inquiry !== true && equipment.length === 0) {
      errors.push('staff-confirmed sheet writes require explicit reservation evidence');
    }
    if (reservation.already_registered !== false) {
      errors.push('staff-confirmed sheet writes require reservation_inquiry.already_registered=false');
    }
  } else if (checks.latest_customer_message_after_last_staff_reply !== true) {
    errors.push('sheet writes require an explicit boolean safety_checks.latest_customer_message_after_last_staff_reply');
  }
  return errors.length ? errors : ['sheet writes require explicit safety_checks that prove the Kakao conversation state'];
}

function isIncompleteInquiryCapture(decision = {}, row = {}) {
  const reservation = decision?.reservation_inquiry || {};
  const equipment = Array.isArray(reservation.equipment_requested) ? reservation.equipment_requested : [];
  const planned = Array.isArray(row.equipment) ? row.equipment : [];
  const existingIds = Array.isArray(decision.existing_confirm_request_ids)
    ? decision.existing_confirm_request_ids.filter((value) => text(value).trim())
    : [];
  const mode = text(row.equipment_write_mode).trim();
  const hasMissingScheduleField = [row.start_date, row.pickup_time, row.end_date, row.return_time]
    .some((value) => !text(value).trim());
  return decision.should_write_to_sheet === true
    && row.plan_complete === false
    && (hasMissingScheduleField || equipment.some(item => item.catalog_match_status === 'ambiguous'))
    && reservation.is_reservation_inquiry === true
    && reservation.already_registered === false
    && equipment.length > 0
    && planned.length > 0
    && !decision.staff_confirmed_mutation
    && !decision.staff_confirmed_registration
    && ((existingIds.length === 0 && (!mode || mode === 'full_plan'))
      || (mode === 'replace_full_plan' && existingIds.length === 1
        && decision.customer_requested_pending_revision?.request_id === existingIds[0]
        && decision.customer_requested_pending_revision?.target_scope === 'pending_request'));
}

export function resolveEquipmentCatalogDecision(decision = {}, catalogSnapshot = {}) {
  const row = decision?.sheet_row_candidate && typeof decision.sheet_row_candidate === 'object'
    ? decision.sheet_row_candidate
    : {};
  const planned = Array.isArray(row.equipment) ? row.equipment : [];
  const requested = Array.isArray(decision?.reservation_inquiry?.equipment_requested)
    ? decision.reservation_inquiry.equipment_requested
    : [];
  if (catalogSnapshot?.status !== 'ok' || !Array.isArray(catalogSnapshot.exact_names)) {
    return { ok: false, error: text(catalogSnapshot?.error).trim() || 'live equipment catalog is unavailable' };
  }
  if (!planned.length || requested.length !== planned.length) {
    return { ok: false, error: 'equipment_requested must correspond one-to-one with the planned sheet equipment' };
  }
  const catalogNames = new Set(catalogSnapshot.exact_names.map((name) => text(name).normalize('NFKC').trim()).filter(Boolean));
  if (!catalogNames.size) return { ok: false, error: 'live equipment catalog is empty' };

  const itemNameMap = new Map();
  const resolvedEquipment = [];
  for (let index = 0; index < planned.length; index += 1) {
    const plannedItem = planned[index] || {};
    const requestItem = requested[index] || {};
    const originalPlannedName = text(plannedItem.item).normalize('NFKC').trim();
    const matchStatus = text(requestItem.catalog_match_status).trim();
    const exactName = text(
      requestItem.exact_name_from_equipment_catalog || requestItem.exact_name_from_set_master
    ).normalize('NFKC').trim();
    let resolvedName = '';

    if (matchStatus === 'matched') {
      if (!exactName || !catalogNames.has(exactName)) {
        return { ok: false, error: `equipment_requested[${index}] matched name is not in the live catalog` };
      }
      resolvedName = exactName;
    } else if (matchStatus === 'unmatched') {
      if (exactName) return { ok: false, error: `equipment_requested[${index}] unmatched item must not claim an exact catalog name` };
      resolvedName = originalPlannedName || text(requestItem.normalized_guess || requestItem.raw_text).normalize('NFKC').trim();
      if (!resolvedName) return { ok: false, error: `equipment_requested[${index}] unmatched customer wording is required` };
    } else if (matchStatus === 'ambiguous') {
      const candidates = requestItem.catalog_candidates;
      if (exactName || !Array.isArray(candidates) || candidates.length < 2 || candidates.length > 8
        || new Set(candidates).size !== candidates.length || candidates.some(name => !catalogNames.has(name))) {
        return { ok:false, error:`equipment_requested[${index}] ambiguous item requires 2-8 distinct exact catalog_candidates and no selected model` };
      }
      resolvedName = originalPlannedName || text(requestItem.raw_text).normalize('NFKC').trim();
      if (!resolvedName || catalogNames.has(resolvedName)) return { ok:false, error:'ambiguous item must preserve the unselected customer wording' };
    } else {
      return { ok: false, error: `equipment_requested[${index}].catalog_match_status must be matched, ambiguous, or unmatched` };
    }

    itemNameMap.set(originalPlannedName, resolvedName);
    resolvedEquipment.push({ ...plannedItem, item: resolvedName });
  }

  const selections = Array.isArray(row.set_component_selections)
    ? row.set_component_selections.map((selection) => ({
        ...selection,
        set_item: itemNameMap.get(text(selection?.set_item).normalize('NFKC').trim()) || selection?.set_item
      }))
    : row.set_component_selections;
  return {
    ok: true,
    decision: {
      ...decision,
      sheet_row_candidate: {
        ...row,
        equipment: resolvedEquipment,
        ...(selections === undefined ? {} : { set_component_selections: selections })
      }
    }
  };
}

function normalizeSheetEquipmentItems(decision = {}) {
  const row = decision.sheet_row_candidate || {};
  if (!Array.isArray(row.equipment)) return [];
  // Hermes explicitly chooses full_plan or additions_only. Preserve that exact
  // AI-decided set here; pending-RQ additions are merged later only with the
  // authoritative top-level rows of the exact existing request ID.
  return row.equipment.map((item) => ({
    item: text(item?.item).trim(),
    quantity: item?.quantity
  }));
}

export function normalizeConfirmRequestTimeForSheet(value = '') {
  const raw = text(value).trim();
  if (!raw) return '';
  let match = raw.match(/Date\(\d{4},\s*\d{1,2},\s*\d{1,2},\s*(\d{1,2}),\s*(\d{1,2})/);
  if (!match) match = raw.match(/\b(\d{1,2}):(\d{2})\b/);
  if (!match) match = raw.match(/\b(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분)?/);
  if (!match) return raw;
  const hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  if (!Number.isFinite(hour) || hour < 0 || hour > 24) return raw;
  if (!Number.isFinite(minute) || minute < 0 || minute > 59) return raw;
  if (hour === 24) return minute === 0 ? '00:00' : raw;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function kstDateParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now).reduce((acc, part) => {
    if (part.type !== 'literal') acc[part.type] = part.value;
    return acc;
  }, {});
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

function ymd({ year, month, day }) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDaysToYmd(dateText, days) {
  const match = String(dateText || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateText;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  return date.toISOString().slice(0, 10);
}

export function normalizeConfirmRequestDateForSheet(value = '', { now = new Date() } = {}) {
  const raw = text(value).normalize('NFKC').trim();
  if (!raw) return '';
  const today = kstDateParts(now);
  if (/(오늘|금일|당일)/.test(raw)) return ymd(today);
  if (/(내일|명일)/.test(raw)) return addDaysToYmd(ymd(today), 1);
  if (/모레/.test(raw)) return addDaysToYmd(ymd(today), 2);

  let match = raw.match(/(20\d{2})\s*[년.\/-]\s*(\d{1,2})\s*(?:월|[.\/-])\s*(\d{1,2})\s*일?/);
  if (match) return ymd({ year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) });

  match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) return ymd({ year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) });

  match = raw.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일?/);
  if (!match) match = raw.match(/\b(\d{1,2})\s*[./]\s*(\d{1,2})\b/);
  if (match) return ymd({ year: today.year, month: Number(match[1]), day: Number(match[2]) });

  return raw;
}

function strictConfirmRequestDate(value = '') {
  const raw = text(value).trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (candidate.getUTCFullYear() !== year
      || candidate.getUTCMonth() !== month - 1
      || candidate.getUTCDate() !== day) return '';
  return raw;
}

function confirmRequestTimeParts(value = '') {
  const raw = text(value).trim();
  const match = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 24) return null;
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return null;
  if (hour === 24 && minute !== 0) return null;
  return { hour, minute };
}

export function normalizeConfirmRequestWindowForSheet(row = {}) {
  const startDate = strictConfirmRequestDate(row.start_date);
  let endDate = strictConfirmRequestDate(row.end_date);
  const pickup = confirmRequestTimeParts(row.pickup_time);
  const returned = confirmRequestTimeParts(row.return_time);
  if (!startDate || !endDate || !pickup || !returned || pickup.hour === 24) return null;

  const pickupHour = pickup.hour;
  let returnHour = returned.hour;
  if (returnHour === 24) {
    returnHour = 0;
    endDate = addDaysToYmd(endDate, 1);
  } else if (returned.minute > 0) {
    returnHour += 1;
    if (returnHour === 24) {
      returnHour = 0;
      endDate = addDaysToYmd(endDate, 1);
    }
  }

  const normalized = {
    start_date: startDate,
    pickup_time: `${String(pickupHour).padStart(2, '0')}:00`,
    end_date: endDate,
    return_time: `${String(returnHour).padStart(2, '0')}:00`
  };
  const startMs = Date.parse(`${normalized.start_date}T${normalized.pickup_time}:00Z`);
  const endMs = Date.parse(`${normalized.end_date}T${normalized.return_time}:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  return normalized;
}

function partialConfirmRequestWindowForSheet(row = {}) {
  const raw = {
    start_date: text(row.start_date).trim(),
    pickup_time: text(row.pickup_time).trim(),
    end_date: text(row.end_date).trim(),
    return_time: text(row.return_time).trim()
  };
  if (raw.start_date && !strictConfirmRequestDate(raw.start_date)) return null;
  if (raw.end_date && !strictConfirmRequestDate(raw.end_date)) return null;
  const pickup = raw.pickup_time ? confirmRequestTimeParts(raw.pickup_time) : null;
  const returned = raw.return_time ? confirmRequestTimeParts(raw.return_time) : null;
  if ((raw.pickup_time && (!pickup || pickup.hour === 24)) || (raw.return_time && !returned)) return null;

  const normalized = {
    start_date: raw.start_date,
    pickup_time: pickup ? `${String(pickup.hour).padStart(2, '0')}:00` : '',
    end_date: raw.end_date,
    return_time: ''
  };
  if (returned) {
    if (returned.hour === 24) {
      if (!normalized.end_date) return null;
      normalized.end_date = addDaysToYmd(normalized.end_date, 1);
      normalized.return_time = '00:00';
    } else if (returned.minute > 0 && returned.hour < 23) {
      normalized.return_time = `${String(returned.hour + 1).padStart(2, '0')}:00`;
    } else if (returned.minute > 0 && normalized.end_date) {
      normalized.end_date = addDaysToYmd(normalized.end_date, 1);
      normalized.return_time = '00:00';
    } else {
      normalized.return_time = `${String(returned.hour).padStart(2, '0')}:${String(returned.minute).padStart(2, '0')}`;
    }
  }
  return normalized;
}

const CONFIRM_REQUEST_INTERNAL_NOTE_PATTERN = /(?:카카오|원문|고객\s*메시지|메시지에서|예약형식|가용\s*확인|가용확인|확인요청|계약마스터|스케줄상세|고객DB|중복|정규화|세트마스터|장비마스터|모델\s*선택|미등록|AI|자동화|worker|reason|evidence|follow[_\s-]*up|후속|검토\s*필요|안내\s*필요|고객에게|답변|시트|등록\s*대상|작성\s*필요)/i;

function sanitizeConfirmRequestFreeText(value = '', { maxLength = 180 } = {}) {
  const lines = text(value)
    .normalize('NFKC')
    .split(/\r?\n+/)
    .map((line) => line.trim().replace(/^[-•*]\s*/, ''))
    .filter(Boolean)
    .filter((line) => !CONFIRM_REQUEST_INTERNAL_NOTE_PATTERN.test(line))
    .filter((line) => line.length <= 80);
  const deduped = [];
  const seen = new Set();
  for (const line of lines) {
    const key = line.replace(/\s+/g, ' ');
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(line);
  }
  return deduped.join('\n').slice(0, maxLength);
}

export function buildSheetAppendPayload(decision, options = {}) {
  if (!decision || decision.should_write_to_sheet !== true) return null;
  if (!hasRequiredSheetSafetyChecks(decision)) return null;
  const validation = validateAiDecisionContract(decision);
  if (!validation.valid) return null;
  const row = decision.sheet_row_candidate || {};
  const equipment = normalizeSheetEquipmentItems(decision);
  if (!equipment.length) return null;
  const incompleteSchedule = isIncompleteInquiryCapture(decision, row)
    && [row.start_date,row.pickup_time,row.end_date,row.return_time].some(value => !text(value).trim());
  const requestWindow = normalizeConfirmRequestWindowForSheet(row)
    || (incompleteSchedule ? partialConfirmRequestWindowForSheet(row) : null);
  if (!requestWindow) return null;
  const memo = sanitizeConfirmRequestFreeText(row.memo || '', { maxLength: 180 });
  const extra = sanitizeConfirmRequestFreeText(row.extra_request || '', { maxLength: 180 });
  const args = {
    반출일: requestWindow.start_date,
    반출시간: requestWindow.pickup_time,
    반납일: requestWindow.end_date,
    반납시간: requestWindow.return_time,
    예약자명: text(row.customer_name).trim(),
    연락처: text(row.phone).trim(),
    할인유형: text(row.discount_type).trim(),
    비고: memo,
    추가요청: extra,
    입력모드: text(row.equipment_write_mode).trim() === 'replace_full_plan'
      ? 'full_plan'
      : text(row.equipment_write_mode).trim() || 'full_plan',
    // The AI has already reconciled catalog evidence and any customer wording.
    // GAS may validate and expand sets, but must not reinterpret this plan.
    장비명원문보존: true,
    장비: equipment.map((item) => ({ 이름: item.item, 수량: item.quantity }))
  };
  if (incompleteSchedule) args.일정미완성 = true;
  const modelCandidates = (decision.reservation_inquiry?.equipment_requested || [])
    .map((item,index) => item.catalog_match_status === 'ambiguous'
      ? {name:equipment[index]?.item, candidates:item.catalog_candidates} : null).filter(Boolean);
  if (modelCandidates.length) args.장비모델후보 = modelCandidates;
  if (decision.customer_requested_pending_revision) {
    args.customer_requested_pending_revision = structuredClone(decision.customer_requested_pending_revision);
    for (const field of ['할인유형', '비고', '추가요청']) delete args[field];
  }
  if (decision.inquiry_disposition === 'independent_rental') {
    args.inquiry_disposition = decision.inquiry_disposition;
    args.inquiry_source_evidence = structuredClone(decision.inquiry_source_evidence);
  }
  const pendingMutation = decision?.staff_confirmed_mutation?.target_scope === 'pending_request'
    ? decision.staff_confirmed_mutation
    : null;
  if (pendingMutation) {
    args.staff_confirmed_pending_mutation = {
      target_scope: 'pending_request',
      request_id: text(pendingMutation.request_id).trim(),
      expected_before: pendingMutation.expected_before.map((item) => ({
        name: text(item?.name).trim(),
        quantity: Number(item?.quantity)
      }))
    };
  }
  const setComponentSelections = (Array.isArray(row.set_component_selections) ? row.set_component_selections : [])
    .map((selection) => ({
      setItem: text(selection?.set_item).trim(),
      componentItem: text(selection?.component_item).trim(),
      selectedItem: text(selection?.selected_item).trim()
    }))
    .filter((selection) => selection.setItem && selection.componentItem && selection.selectedItem);
  return {
    key: options.apiKey || DEFAULT_SHEET_API_KEY,
    action: 'run',
    func: 'insertAndCheckRequest',
    args,
    setComponentSelections
  };
}

export function validateVillageConfirmationExecutionDecision(decision = {}, options = {}) {
  const roomRevision = options?.roomRevision;
  if (decision.should_write_to_sheet === true && !text(decision.inquiry_disposition).trim()) {
    return { valid: false, errors: ['inquiry_disposition is required for native confirmation execution'] };
  }
  const validation = validateAiDecisionContract(decision, options);
  if (!validation.valid) return validation;
  if (decision.should_write_to_sheet === true) {
    const planned = Array.isArray(decision?.sheet_row_candidate?.equipment)
      ? decision.sheet_row_candidate.equipment
      : [];
    const requested = Array.isArray(decision?.reservation_inquiry?.equipment_requested)
      ? decision.reservation_inquiry.equipment_requested
      : [];
    const catalogErrors = [];
    if (requested.length !== planned.length) {
      catalogErrors.push('reservation_inquiry.equipment_requested must correspond one-to-one with sheet_row_candidate.equipment in the same order');
    } else {
      requested.forEach((item, index) => {
        const matchStatus = text(item?.catalog_match_status).trim();
        const exactCatalogName = text(item?.exact_name_from_equipment_catalog).trim();
        if (!['matched', 'unmatched', 'ambiguous'].includes(matchStatus)) {
          catalogErrors.push(`reservation_inquiry.equipment_requested[${index}].catalog_match_status must be matched, ambiguous, or unmatched`);
        } else if (matchStatus === 'matched' && !exactCatalogName) {
          catalogErrors.push(`reservation_inquiry.equipment_requested[${index}].exact_name_from_equipment_catalog is required when matched`);
        } else if (matchStatus !== 'matched' && exactCatalogName) {
          catalogErrors.push(`reservation_inquiry.equipment_requested[${index}] must not claim an exact catalog name before model selection`);
        } else if (matchStatus === 'ambiguous' && (!Array.isArray(item.catalog_candidates)
          || item.catalog_candidates.length < 2 || item.catalog_candidates.length > 8
          || new Set(item.catalog_candidates).size !== item.catalog_candidates.length
          || item.catalog_candidates.some(name => typeof name !== 'string' || !name.trim() || name !== name.trim()))) {
          catalogErrors.push(`reservation_inquiry.equipment_requested[${index}] requires 2-8 distinct catalog_candidates`);
        }
      });
    }
    if (catalogErrors.length) return { valid: false, errors: catalogErrors };
  }
  if (decision.should_write_to_sheet === true && !buildSheetAppendPayload(decision)) {
    return {
      valid: false,
      errors: ['decision did not produce a safe confirmation-request payload']
    };
  }
  return { valid: true, errors: [] };
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function normalizeKeyPart(value, maxLength = 120) {
  return text(value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^0-9a-z가-힣_./:-]+/g, ' ')
    .trim()
    .slice(0, maxLength) || 'unknown';
}

function normalizeCustomerForTask(value) {
  const normalized = normalizeKeyPart(value, 80);
  return normalized
    .replace(/\/.*$/, '')
    .replace(/\s+(?:파손|미반납|누락|분실|반납|확인).*$/, '')
    .trim() || normalized;
}

function conversationCustomerKey(value) {
  const normalized = normalizeCustomerForTask(value);
  const withoutStatus = normalized
    .replace(/^중요\s+/, '')
    .replace(/\s+\d+\s*$/, '')
    .trim();
  const firstKoreanName = withoutStatus.match(/^([가-힣]{2,5})(?:\s+\d+)?(?:\s+|$)/)?.[1];
  return firstKoreanName || withoutStatus || normalized;
}

function extractConcreteAnchors(value) {
  const input = text(value).normalize('NFKC');
  return [
    ...(input.match(/\d+(?:\.\d+)?\s*(?:만원|원)/g) || []).map((v) => v.replace(/\s+/g, '')),
    ...(input.match(/\d{1,2}\s*월\s*\d{1,2}\s*일/g) || []).map((v) => v.replace(/\s+/g, '')),
    ...(input.match(/\d{4}[-./]\d{1,2}[-./]\d{1,2}/g) || []).map((v) => v.replace(/[./]/g, '-'))
  ];
}

function extractDateConcreteAnchors(value) {
  const input = text(value).normalize('NFKC');
  const currentYear = new Date().getFullYear();
  const pad = (value) => String(value).padStart(2, '0');
  const anchors = [];
  for (const match of input.matchAll(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/g)) {
    anchors.push(`${match[1]}-${pad(match[2])}-${pad(match[3])}`);
  }
  for (const match of input.matchAll(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/g)) {
    anchors.push(`${currentYear}-${pad(match[1])}-${pad(match[2])}`);
  }
  for (const match of input.matchAll(/(\d{1,2})\/(\d{1,2})(?:\s*[-~]\s*(\d{1,2})\/(\d{1,2}))?/g)) {
    anchors.push(`${currentYear}-${pad(match[1])}-${pad(match[2])}`);
    if (match[3] && match[4]) anchors.push(`${currentYear}-${pad(match[3])}-${pad(match[4])}`);
  }
  return Array.from(new Set(anchors));
}

function followUpCombinedText(row = {}) {
  return [
    row.title,
    row.summary,
    row.recommended_action || row.recommendedAction,
    Array.isArray(row.evidence) ? row.evidence.join(' ') : ''
  ].map(text).join(' ').normalize('NFKC');
}

const DOCUMENT_FOLLOW_UP_TYPES = new Set(['contract_document', 'quote_send', 'tax_invoice']);
const SCHEDULE_FOLLOW_UP_TYPES = new Set(['reservation_review', 'schedule_check', 'sheet_duplicate_check']);
const SETTLEMENT_FOLLOW_UP_TYPES = new Set(['payment_check']);

function explicitFollowUpRoute(row = {}) {
  const payload = row?.payload && typeof row.payload === 'object' ? row.payload : {};
  const explicit = text(
    row.route
    || row.follow_up_route
    || payload.follow_up_route
    || payload.route
  ).trim();
  if (AI_FOLLOW_UP_ROUTES.has(explicit)) return explicit;
  const type = text(row.type || row.follow_up_type).trim();
  if (SCHEDULE_FOLLOW_UP_TYPES.has(type) || type === 'return_extension') return 'schedule';
  if (DOCUMENT_FOLLOW_UP_TYPES.has(type)) return 'document';
  if (SETTLEMENT_FOLLOW_UP_TYPES.has(type)) return 'settlement';
  if (type === 'damage_repair') return 'inventory';
  return 'other';
}

function explicitFollowUpTaskKey(row = {}) {
  const payload = row?.payload && typeof row.payload === 'object' ? row.payload : {};
  return normalizeKeyPart(
    row.taskKey
    || row.task_key
    || row.follow_up_task_key
    || payload.follow_up_task_key
    || payload.taskKey
    || payload.task_key,
    120
  );
}

function isReservationFollowUpTopic(row = {}, combined = followUpCombinedText(row)) {
  void combined;
  const type = String(row.type || row.follow_up_type || '');
  return explicitFollowUpRoute(row) === 'schedule' || SCHEDULE_FOLLOW_UP_TYPES.has(type);
}

function stableFollowUpType(row = {}, combined = followUpCombinedText(row)) {
  void combined;
  return normalizeKeyPart(row.type, 60);
}

function stableFollowUpAnchors(row = {}, combined = followUpCombinedText(row)) {
  const taskKey = explicitFollowUpTaskKey(row);
  if (taskKey && taskKey !== 'unknown') return [taskKey];
  if (isReservationFollowUpTopic(row, combined)) {
    return [...new Set([...extractDateConcreteAnchors(combined), 'reservation_review'])];
  }
  return extractConcreteAnchors(combined);
}

export function buildFollowUpSemanticKey(row = {}) {
  const customer = normalizeCustomerForTask(row.customer_name || row.customerName);
  const type = normalizeKeyPart(row.type, 60);
  const taskKey = explicitFollowUpTaskKey(row);
  if (taskKey && taskKey !== 'unknown') {
    return ['semantic', customer, explicitFollowUpRoute(row), type, taskKey]
      .map((v) => normalizeKeyPart(v, 120))
      .join(':');
  }
  const combined = followUpCombinedText(row);
  const concreteAnchors = extractConcreteAnchors(combined);
  if (!concreteAnchors.length) {
    return `exact:${normalizeKeyPart(row.follow_up_key || row.id || row.title || '', 200)}`;
  }
  return ['semantic', customer, explicitFollowUpRoute(row), type, ...new Set(concreteAnchors)]
    .map((v) => normalizeKeyPart(v, 120))
    .join(':');
}

export function buildFollowUpTopicKey(row = {}) {
  const customer = normalizeCustomerForTask(row.customer_name || row.customerName);
  const taskKey = explicitFollowUpTaskKey(row);
  if (taskKey && taskKey !== 'unknown') {
    return ['topic', customer, explicitFollowUpRoute(row), taskKey]
      .map((v) => normalizeKeyPart(v, 120))
      .join(':');
  }
  const combined = followUpCombinedText(row);
  const concreteAnchors = extractConcreteAnchors(combined);
  const route = explicitFollowUpRoute(row);
  const type = normalizeKeyPart(row.type, 60);
  if (!concreteAnchors.length) return buildFollowUpSemanticKey(row);
  const parts = ['topic', customer, route, type, ...new Set(concreteAnchors)];
  return parts.map((v) => normalizeKeyPart(v, 120)).join(':');
}

export function mergeFollowUpRowsByTopic(rows = []) {
  const groups = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const matchingIndexes = [];
    for (let index = 0; index < groups.length; index += 1) {
      if (groups[index].some((existing) => sameFollowUpCardIdentity(existing, row))) {
        matchingIndexes.push(index);
      }
    }
    if (!matchingIndexes.length) {
      groups.push([row]);
      continue;
    }
    const target = groups[matchingIndexes[0]];
    target.push(row);
    for (let index = matchingIndexes.length - 1; index >= 1; index -= 1) {
      target.push(...groups[matchingIndexes[index]]);
      groups.splice(matchingIndexes[index], 1);
    }
  }
  return groups.map((items) => {
    if (items.length === 1) return items[0];
    const sorted = items.slice().sort((a, b) => {
      const priority = { urgent: 0, high: 1, normal: 2, low: 3 };
      return (priority[a.priority] ?? 2) - (priority[b.priority] ?? 2);
    });
    const primary = { ...sorted[0] };
    const summaries = sorted.map((item) => text(item.summary)).filter(Boolean);
    const actions = sorted.map((item) => text(item.recommended_action)).filter(Boolean);
    const drafts = sorted.map((item) => text(item.suggested_reply_draft)).filter(Boolean);
    const evidence = sorted.flatMap((item) => Array.isArray(item.evidence) ? item.evidence.map(text).filter(Boolean) : []);
    const p0Source = sorted.find((item) => text(item?.payload?.alert_level || item?.payload?.alertLevel).trim() === 'p0');
    primary.summary = summaries[0] || primary.summary;
    primary.recommended_action = actions.length
      ? actions.map((value) => `- ${value.replace(/^\s*-\s*/, '')}`).join('\n')
      : primary.recommended_action;
    primary.suggested_reply_draft = drafts[0] || primary.suggested_reply_draft;
    primary.evidence = Array.from(new Set(evidence)).slice(0, 12);
    primary.payload = {
      ...(primary.payload && typeof primary.payload === 'object' ? primary.payload : {}),
      ...(p0Source ? {
        alert_level: 'p0',
        alert_reason: text(p0Source.payload?.alert_reason || p0Source.payload?.alertReason).slice(0, 1000)
      } : {}),
      merged_follow_up_items: sorted.map((item) => ({
        type: item.type,
        title: item.title,
        summary: item.summary,
        recommended_action: item.recommended_action
      }))
    };
    return primary;
  });
}

function priorityRank(value) {
  const priority = { urgent: 0, high: 1, normal: 2, low: 3 };
  return priority[value] ?? 2;
}

function routeRankForMerge(row = {}) {
  const ranks = { schedule: 0, inventory: 1, document: 2, settlement: 3, other: 4 };
  return ranks[explicitFollowUpRoute(row)] ?? 5;
}

function mergeFollowUpRowGroup(items = []) {
  const rows = (Array.isArray(items) ? items : []).filter(Boolean);
  if (!rows.length) return null;
  const sorted = rows.slice().sort((a, b) => {
    const routeDiff = routeRankForMerge(a) - routeRankForMerge(b);
    if (routeDiff) return routeDiff;
    return priorityRank(a.priority) - priorityRank(b.priority);
  });
  const primary = { ...sorted[0] };
  const latest = rows[rows.length - 1] || primary;
  const summaries = rows.map((item) => text(item.summary)).filter(Boolean);
  const actions = rows.map((item) => text(item.recommended_action)).filter(Boolean);
  const drafts = rows.map((item) => text(item.suggested_reply_draft)).filter(Boolean);
  const evidence = rows.flatMap((item) => Array.isArray(item.evidence) ? item.evidence.map(text).filter(Boolean) : []);
  const latestPayload = [...rows].reverse().find((item) => item.payload && typeof item.payload === 'object')?.payload || {};
  const primaryPayload = primary.payload && typeof primary.payload === 'object' ? primary.payload : {};
  const p0Source = rows.find((item) => text(item?.payload?.alert_level || item?.payload?.alertLevel).trim() === 'p0');

  primary.priority = rows.reduce((best, item) => (
    priorityRank(item.priority) < priorityRank(best) ? item.priority : best
  ), primary.priority || 'normal');
  primary.status = 'open';
  primary.title = text(primary.title) || text(latest.title);
  primary.summary = text(latest.summary) || summaries[0] || primary.summary;
  primary.recommended_action = Array.from(new Set(actions)).slice(0, 3).join('\n') || primary.recommended_action;
  primary.suggested_reply_draft = drafts[0] || primary.suggested_reply_draft;
  primary.evidence = Array.from(new Set(evidence)).slice(0, 12);
  primary.payload = {
    ...primaryPayload,
    ...latestPayload,
    ...(p0Source ? {
      alert_level: 'p0',
      alert_reason: text(p0Source.payload?.alert_reason || p0Source.payload?.alertReason).slice(0, 1000)
    } : {}),
    merged_follow_up_items: rows.map((item) => ({
      id: item.id || null,
      type: item.type,
      title: item.title,
      summary: item.summary,
      recommended_action: item.recommended_action
    }))
  };
  return primary;
}

function conversationBundleKey(row = {}) {
  const customer = conversationCustomerKey(row.customer_name || row.customerName);
  const room = normalizeKeyPart(row.room_key || row.roomKey, 120);
  if (!customer || customer === 'unknown' || !room || room === 'unknown') return '';
  const type = String(row.type || '');
  if (type === 'completed_log') return '';
  return ['conversation', room, customer].join(':');
}

function sameConversationBundle(a = {}, b = {}) {
  const aKey = conversationBundleKey(a);
  const bKey = conversationBundleKey(b);
  return Boolean(aKey && bKey && aKey === bKey);
}

function threadConversationBundleKey(row = {}) {
  const customer = conversationCustomerKey(row.customer_name || row.customerName);
  const room = normalizeKeyPart(row.room_key || row.roomKey, 120);
  if (!customer || customer === 'unknown' || !room || room === 'unknown') return '';
  return ['conversation', room, customer].join(':');
}

function sameConversationThreadBundle(a = {}, b = {}) {
  const aKey = threadConversationBundleKey(a);
  const bKey = threadConversationBundleKey(b);
  return Boolean(aKey && bKey && aKey === bKey);
}

function mergeFollowUpRowsByConversation(rows = []) {
  const groups = new Map();
  const passthrough = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = conversationBundleKey(row);
    if (!key) {
      passthrough.push(row);
      continue;
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const merged = [...groups.values()].map((items) => (
    items.length > 1 ? mergeFollowUpRowGroup(items) : items[0]
  )).filter(Boolean);
  return [...passthrough, ...merged];
}

function buildStableFollowUpKey({ roomKey, customerName, type, route, taskKey, title, summary, recommendedAction, evidence }) {
  const combined = [title, summary, recommendedAction, Array.isArray(evidence) ? evidence.join(' ') : ''].join(' ');
  const rowForKey = { customer_name: customerName, type, route, taskKey, title, summary, recommended_action: recommendedAction, evidence };
  const anchors = stableFollowUpAnchors(rowForKey, combined);
  const base = [
    normalizeKeyPart(roomKey, 120),
    normalizeKeyPart(customerName, 80),
    stableFollowUpType(rowForKey, combined)
  ];
  if (anchors.length) {
    base.push(normalizeKeyPart(anchors.join('-'), 120));
  } else {
    base.push(createHash('sha256').update(normalizeKeyPart(`${title} ${summary}`, 300)).digest('hex').slice(0, 16));
  }
  return base.join(':');
}

export function customerEquipmentIncidentRisk(decision = {}) {
  const followUps = Array.isArray(decision?.follow_up_items) ? decision.follow_up_items : [];
  const p0 = followUps.find((item) => text(item?.alertLevel || item?.alert_level).trim() === 'p0');
  return p0
    ? { risk: true, reason: text(p0.alertReason || p0.alert_reason).trim() || 'ai_explicit_p0' }
    : { risk: false, reason: 'ai_no_explicit_p0' };
}

function normalizeP0FollowUpItems(decision = {}) {
  const original = Array.isArray(decision?.follow_up_items) ? decision.follow_up_items : [];
  return original.map((item) => {
    if (!item || typeof item !== 'object') return item;
    const alertLevel = text(item.alertLevel || item.alert_level).trim() || 'none';
    if (alertLevel !== 'p0') return { ...item, alertLevel: 'none' };
    return {
      ...item,
      alertLevel: 'p0',
      alertReason: text(item.alertReason || item.alert_reason).trim(),
      requiresHumanAction: true,
      priority: 'urgent',
      status: 'open',
      due_hint: 'now'
    };
  });
}

export function buildFollowUpRows(decision, job = {}) {
  // This is a projection of AI-selected unfinished work. Last-speaker metadata
  // cannot decide whether staff actually resolved each request in the dialogue.
  const items = normalizeP0FollowUpItems(decision);
  const rawJobId = text(job.id || job.jobId || '');
  const jobId = isUuid(rawJobId) ? rawJobId : null;
  const roomKey = text(job.room_key || job.roomKey || job.payload?.roomKey || '').slice(0, 240);
  const fallbackCustomer = text(decision?.customer?.name || job.customer_name || '');
  const conversationSnapshot = {
    latest_customer_message_cluster: text(decision?.latest_customer_message_cluster).slice(0, 1500),
    latest_staff_message: text(decision?.latest_staff_message).slice(0, 1000),
    rag_usage: decision?.rag_usage && typeof decision.rag_usage === 'object'
      ? {
          used: Boolean(decision.rag_usage.used),
          required_for_auto_send: Boolean(decision.rag_usage.required_for_auto_send),
          logId: text(decision.rag_usage.logId || decision.rag_usage.log_id).slice(0, 120) || null,
          confidence: text(decision.rag_usage.confidence).slice(0, 40) || null,
          knowledgeSource: text(decision.rag_usage.knowledgeSource || decision.rag_usage.knowledge_source).slice(0, 80) || null,
          usedSources: Array.isArray(decision.rag_usage.usedSources || decision.rag_usage.used_sources)
            ? (decision.rag_usage.usedSources || decision.rag_usage.used_sources).slice(0, 5)
            : [],
          applied_to_reply: Boolean(decision.rag_usage.applied_to_reply),
          reason: text(decision.rag_usage.reason).slice(0, 500)
        }
      : null,
    visible_messages_used: Array.isArray(decision?.visible_messages_used)
      ? decision.visible_messages_used.slice(-5).map((message) => ({
          sender: text(message?.sender).slice(0, 80),
          message: text(message?.message).slice(0, 1200),
          time: text(message?.time).slice(0, 80) || null
        })).filter((message) => message.message)
      : []
  };
  const ownerCase = decision?.owner_case && ownerCaseContractErrors(decision.owner_case).length === 0
    ? decision.owner_case
    : null;
  const ownerCaseContextStatus = decision?.owner_case_context_status === 'available'
    ? 'available'
    : 'unavailable';
  return items
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const type = text(item.type).trim();
      const requestedRoute = text(item.route || item.follow_up_route).trim();
      const route = requestedRoute;
      const taskKey = text(item.taskKey || item.task_key).trim();
      const priority = text(item.priority).trim();
      const status = text(item.status).trim();
      const title = text(item.title).slice(0, 240);
      const customerName = text(item.customer_name || item.customerName || fallbackCustomer).slice(0, 120);
      const summary = text(item.summary).slice(0, 3000);
      const recommendedAction = text(item.recommended_action || item.recommendedAction).slice(0, 3000);
      const suggestedReplyDraft = text(item.suggested_reply_draft || item.suggestedReplyDraft).slice(0, 3000);
      const evidence = Array.isArray(item.evidence) ? item.evidence.map((v) => text(v)).filter(Boolean).slice(0, 12) : [];
      const alertLevel = text(item.alertLevel || item.alert_level).trim() === 'p0' ? 'p0' : 'none';
      const alertReason = text(item.alertReason || item.alert_reason).slice(0, 1000);
      return {
        follow_up_key: buildStableFollowUpKey({ roomKey, customerName, type, route, title, summary, recommendedAction, evidence, taskKey }),
        source: 'kakao_ai_worker',
        job_id: jobId,
        room_key: roomKey,
        customer_name: customerName,
        type,
        priority,
        status,
        title,
        summary,
        recommended_action: recommendedAction,
        suggested_reply_draft: suggestedReplyDraft,
        evidence,
        blocking_reason: text(item.blocking_reason || item.blockingReason).slice(0, 1000) || null,
        due_hint: text(item.due_hint || item.dueHint).slice(0, 80) || null,
        decision_classification: text(decision?.classification).slice(0, 80),
        decision_confidence: text(decision?.confidence).slice(0, 80),
        payload: {
          ...item,
          follow_up_route: route,
          follow_up_task_key: taskKey || null,
          requires_human_action: item.requiresHumanAction === true || item.requires_human_action === true,
          action_family: text(item.actionFamily || item.action_family).trim() || 'none',
          business_key: text(item.businessKey || item.business_key).trim(),
          alert_level: alertLevel,
          alert_reason: alertReason,
          ...(ownerCase ? {
            owner_case_key: ownerCase.caseKey,
            owner_case_title: ownerCase.title,
            owner_request_summary: ownerCase.requestSummary,
            owner_problem_summary: ownerCase.problemSummary,
            owner_next_action_summary: ownerCase.nextActionSummary,
            owner_task_key: taskKey || null,
            owner_case_context_status: ownerCaseContextStatus
          } : {}),
          ...conversationSnapshot
        }
      };
    });
}

function isAutomationAuditFollowUpRow(row = {}) {
  const source = text(row.source || '').trim().toLowerCase();
  if (source === 'daily_audit' || source === 'automation_audit') return true;
  const title = text(row.title || row.summary || '');
  if (/Daily audit|자동화\s*(감사|점검|보고)|감사\s*후속처리/i.test(title)) return true;
  const payload = row?.payload && typeof row.payload === 'object' ? row.payload : {};
  return payload.report_only_audit === true || payload.runtime_audit === true;
}

function filterAutomationAuditFollowUpRows(rows = []) {
  return (Array.isArray(rows) ? rows : []).filter((row) => !isAutomationAuditFollowUpRow(row));
}

export async function upsertFollowUpRows(config, rows) {
  if (!rows.length) return { inserted: 0, rows: [] };
  const taskRows = filterAutomationAuditFollowUpRows(rows);
  if (!taskRows.length) return { inserted: 0, rows: [], skippedAutomationAudit: rows.length };
  const table = encodeURIComponent(config.followUpTable || 'ai_follow_up_items');
  const mergedRows = mergeFollowUpRowsByTopic(taskRows);
  const filteredRows = await filterFollowUpRowsWithClosedHistory(config, mergedRows);
  if (!filteredRows.length) return { inserted: 0, rows: [], skippedClosed: rows.length };
  const activeMergeResult = await mergeFollowUpRowsWithActiveHistory(config, filteredRows);
  const rowsToInsert = activeMergeResult.rowsToInsert || [];
  if (!rowsToInsert.length) {
    return {
      inserted: activeMergeResult.updatedRows.length,
      rows: activeMergeResult.updatedRows,
      merged: rows.length - mergedRows.length,
      skippedClosed: mergedRows.length - filteredRows.length,
      mergedActive: activeMergeResult.updatedRows.length
    };
  }
  const inserted = await supabaseFetch(config, `${table}?on_conflict=follow_up_key`, {
    method: 'POST',
    headers: supabaseHeaders(config, 'resolution=merge-duplicates,return=representation'),
    body: JSON.stringify(rowsToInsert)
  });
  const insertedRows = Array.isArray(inserted) ? inserted : [];
  return {
    inserted: activeMergeResult.updatedRows.length + insertedRows.length,
    rows: [...activeMergeResult.updatedRows, ...insertedRows],
    merged: rows.length - mergedRows.length,
    skippedClosed: mergedRows.length - filteredRows.length,
    mergedActive: activeMergeResult.updatedRows.length
  };
}

function escapeSlackText(value = '') {
  return text(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function truncateSlackText(value = '', max = 2800) {
  const clean = escapeSlackText(value).trim();
  return clean.length > max ? `${clean.slice(0, Math.max(0, max - 1))}…` : clean;
}

function truncateSlackPlainText(value = '', max = 2800) {
  const clean = text(value).trim();
  return clean.length > max ? `${clean.slice(0, Math.max(0, max - 1))}…` : clean;
}

function truncateSlackFallbackText(value = '', max = 2800) {
  const clean = text(value).trim();
  const escaped = escapeSlackText(clean);
  if (escaped.length <= max) return escaped;
  const limit = Math.max(0, max - 1);
  let result = '';
  for (const character of clean) {
    const escapedCharacter = escapeSlackText(character);
    if (result.length + escapedCharacter.length > limit) break;
    result += escapedCharacter;
  }
  return `${result}…`;
}

function codeBlockForSlack(value = '', max = 2400) {
  const clean = text(value).replace(/```/g, "'''").trim();
  if (!clean) return '';
  const clipped = clean.length > max ? `${clean.slice(0, Math.max(0, max - 1))}…` : clean;
  return `\`\`\`${clipped}\`\`\``;
}

function formatMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return `${Math.round(number).toLocaleString('ko-KR')}원`;
}

function parseNumber(value, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const raw = text(value).replace(/,/g, '').trim();
  const match = raw.match(/-?\d+(?:\.\d+)?/);
  if (!match) return fallback;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function splitReadableClauses(value = '', limit = 4) {
  const raw = text(value).replace(/\s+/g, ' ').trim();
  if (!raw) return [];
  const normalized = raw
    .replace(/다\. /g, '다.\n')
    .replace(/요\. /g, '요.\n')
    .replace(/입니다\. /g, '입니다.\n')
    .replace(/\. /g, '.\n');
  return normalized
    .split(/\n+|(?<=\])\s+|(?<=\))\s+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, limit);
}

function splitLongMobileLine(value = '', maxLine = 54) {
  let remaining = text(value).trim();
  const chunks = [];
  const separators = [' / ', ' — ', ' - ', ', ', '이며 ', '이고 ', '이나 ', '다만 ', '단 ', ' 결과는 ', ' 기준 ', ' 확인 ', ' 요청 ', ' 필요 '];
  while (remaining.length > maxLine) {
    let splitAt = -1;
    for (const sep of separators) {
      const idx = remaining.lastIndexOf(sep, maxLine);
      if (idx > 18) {
        splitAt = idx + sep.length;
        break;
      }
    }
    if (splitAt < 0) {
      const spaceIdx = remaining.lastIndexOf(' ', maxLine);
      splitAt = spaceIdx > 18 ? spaceIdx + 1 : maxLine;
    }
    chunks.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks.filter(Boolean);
}

function mobileBulletsForSlack(value = '', { limit = 5, maxLine = 54, icon = '•' } = {}) {
  const clauses = splitReadableClauses(value, limit * 2);
  const lines = [];
  for (const clause of clauses) {
    for (const part of splitLongMobileLine(clause, maxLine)) {
      lines.push(`${icon} ${escapeSlackText(part)}`);
      if (lines.length >= limit) break;
    }
    if (lines.length >= limit) break;
  }
  return lines.join('\n\n');
}

function normalizeDatePart(value = '') {
  const raw = text(value).trim();
  let match = raw.match(/Date\((\d{4}),\s*(\d{1,2}),\s*(\d{1,2})/);
  if (match) return `${match[1]}-${String(Number(match[2]) + 1).padStart(2, '0')}-${String(Number(match[3])).padStart(2, '0')}`;
  match = raw.match(/(\d{4})[.\-/]\s*(\d{1,2})[.\-/]\s*(\d{1,2})/);
  if (match) return `${match[1]}-${String(Number(match[2])).padStart(2, '0')}-${String(Number(match[3])).padStart(2, '0')}`;
  return '';
}

function normalizeTimePart(value = '') {
  const raw = text(value).trim();
  let match = raw.match(/Date\(\d{4},\s*\d{1,2},\s*\d{1,2},\s*(\d{1,2}),\s*(\d{1,2})/);
  if (match) return `${String(Number(match[1])).padStart(2, '0')}:${String(Number(match[2])).padStart(2, '0')}`;
  match = raw.match(/(\d{1,2}):(\d{2})/);
  if (match) return `${String(Number(match[1])).padStart(2, '0')}:${match[2]}`;
  return '';
}

function parseLocalDateTime(dateValue = '', timeValue = '') {
  const date = normalizeDatePart(dateValue);
  const time = normalizeTimePart(timeValue) || '00:00';
  if (!date) return null;
  const parts = `${date}T${time}`.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!parts) return null;
  return new Date(Date.UTC(
    Number(parts[1]),
    Number(parts[2]) - 1,
    Number(parts[3]),
    Number(parts[4]),
    Number(parts[5])
  ));
}

export function calcRentalDaysForQuote(startDate, startTime, endDate, endTime) {
  const start = parseLocalDateTime(startDate, startTime);
  const end = parseLocalDateTime(endDate, endTime);
  if (!start || !end || end <= start) return 1;
  const totalHours = (end - start) / (1000 * 60 * 60);
  return Math.max(1, Math.ceil((totalHours - 3) / 24));
}

function longTermDiscountRate(days) {
  const d = Number(days) || 1;
  if (d >= 20) return 50;
  if (d >= 15) return 45;
  if (d >= 10) return 40;
  if (d >= 6) return 35;
  if (d >= 3) return 20;
  if (d >= 2) return 10;
  return 0;
}

function discountRatesForType(discountType = '') {
  const type = text(discountType).trim();
  if (type === '학생') return [{ label: '학생', rate: 30 }];
  if (type === '개인사업자/프리랜서') return [{ label: '개인사업자/프리랜서', rate: 20 }];
  if (type === '단골') return [{ label: '개인사업자/프리랜서 기준', rate: 20 }, { label: '단골', rate: 10 }];
  if (type === '제휴') return [{ label: '개인사업자/프리랜서 기준', rate: 20 }, { label: '제휴', rate: 20 }];
  return [];
}

function calculateVillagePayment(baseAmount, days, discountType = '', referralRate = 0) {
  const base = Math.max(0, Number(baseAmount) || 0);
  const discountRates = [
    ...discountRatesForType(discountType),
    ...(referralRate ? [{ label: '소개할인', rate: referralRate }] : []),
    ...(longTermDiscountRate(days) ? [{ label: '장기', rate: longTermDiscountRate(days) }] : [])
  ];
  const multiplier = discountRates.reduce((acc, item) => acc * Math.max(0, 1 - (item.rate / 100)), 1);
  const discountedAmount = base * multiplier;
  // Avoid floating-point tails (e.g. 50000 * 1.1 = 55000.00000000001)
  // being rounded up by an extra 10원.
  const vatIncludedRaw = discountedAmount * 1.1;
  const finalVatIncluded = Math.ceil((vatIncludedRaw - 1e-6) / 10) * 10;
  return {
    baseAmount: base,
    days: Number(days) || 1,
    discountType: text(discountType).trim() || '일반',
    discountRates,
    ...(referralRate ? { referralRate } : {}),
    discountMultiplier: multiplier,
    discountedAmount,
    finalVatIncluded
  };
}

function discountLabel(payment = {}) {
  if (!Array.isArray(payment.discountRates) || !payment.discountRates.length) return '할인 없음';
  return payment.discountRates.map((item) => `${item.label}${item.rate}%`).join(' × ');
}

function parseGvizTable(textBody = '') {
  const raw = text(textBody);
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('Invalid gviz response');
  const parsed = JSON.parse(raw.slice(start, end + 1));
  const cols = parsed?.table?.cols || [];
  const rows = parsed?.table?.rows || [];
  return rows.map((row) => {
    const out = {};
    (row.c || []).forEach((cell, index) => {
      const key = cols[index]?.label || cols[index]?.id || String(index);
      out[key] = cell?.f ?? cell?.v ?? '';
    });
    return out;
  });
}

async function fetchGvizRows(config = {}, sheet, tq) {
  const fetchImpl = config.fetchImpl || fetch;
  const response = await fetchImpl(buildGvizUrl(sheet, tq), {
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`GViz lookup failed HTTP ${response.status}: ${body.slice(0, 500)}`);
  return parseGvizTable(body);
}

async function fetchGasSearch(config = {}, sheet, col, query, { withHeaders = false } = {}) {
  const data = await fetchReadOnlyJson(buildGasReadUrl(config.gasApiUrl || DEFAULT_GAS_API_URL, config.sheetApiKey || DEFAULT_SHEET_API_KEY, {
    action: 'search',
    sheet,
    col,
    query
  }), {
    fetchImpl: config.fetchImpl || fetch,
    timeoutMs: 30000
  });
  if (withHeaders) {
    if (!Array.isArray(data?.results)) throw new Error('invalid_read_result');
    return {rows:data.results,headers:Array.isArray(data.headers) ? data.headers : []};
  }
  return Array.isArray(data?.results) ? data.results : [];
}

function extractTradeIdsFromFollowUp(row = {}) {
  const combined = followUpCombinedText(row);
  const ids = [];
  for (const match of combined.matchAll(/\b\d{6}-\d{3}\b/g)) {
    const before = combined.slice(Math.max(0, match.index - 3), match.index).toUpperCase();
    if (before === 'RQ-') continue;
    ids.push(match[0]);
  }
  return Array.from(new Set(ids)).slice(0, 4);
}

function shouldCalculateForFollowUp(row = {}) {
  const type = String(row.type || '');
  if (['quote_send', 'tax_invoice', 'contract_document', 'payment_check', 'price_review'].includes(type)) return true;
  return /(계약서|견적서|세금계산|거래명세|결제|금액|정산|서류)/.test(followUpCombinedText(row));
}

export function quoteFailureStage(result) {
  if (['render','revalidate','provider','receipt'].includes(result.stage)) return result.stage;
  if (/quote_journal_|quota|할당량/i.test(result.error || '')) return 'journal';
  return ({DUPLICATE_BLOCKED:'duplicate',QUEUED:'pending',OUTCOME_UNKNOWN:'unknown',BLOCKED:'busy',ERROR:'validation'})[result.status] || 'unverified';
}

function priceQuestion(item) {
  const name = item.name + ' x' + item.qty;
  if (/플로우텍/i.test(name) && /(?:에이스|ace)\s*m/i.test(name)) {
    return name + ' — 최종 삼각대가 셔틀러 플로우텍인가요, 셔틀러 에이스 M인가요?';
  }
  if (/^(?:어퓨[처쳐]\s*)?300D$/i.test(item.name)) return name + ' — 미보유 장비입니다. 실제 대체 모델을 확인해 주세요.';
  return name;
}

// Generated by scripts/quote-catalog-source.mjs. Never use to allocate stock.
function homepageQuoteRule_(name) {
  var key=function(s){return String(s).normalize('NFC').toLowerCase().replace(/\s+/g,'');};
  var rows=[
    ["PYXIS 6K 시네마 풀세트(EF or PL / BRAW·풀프레임)",100000,["PYXIS 6K 시네마 풀세트(EF or PL / BRAW·풀프레임)"]],
    ["인스타360 X5 (+인비져블 셀피스틱)",30000,["인스타 360 X5"]],
    ["울란지 Video Fast (75볼- 셔틀러 플로우텍 스타일)",15000,["울란지 비디오패스트"]],
    ["셔틀러 플로우텍 aktiv8 GS",30000,["셔틀러 플로우텍"]],
    ["JBL 파티박스 스테이지 320 + 마이크 2대",30000,["JBL 파티박스"]],
    ["강풍기",5000,["강풍기"]],
    ["소니 Z-90 캠코더(4K)",50000,["소니 Z90"]],
    ["DJI 무선마이크 (1TX + 2RX 구성)",10000,["DJI 마이크 미니2"]],
    ["소니 BURANO 베이직 세트(뉴클, 무선 제외)",200000,["소니 BURANO 베이직세트"]],
    ["TVLogic LVM-180A",35000,["LVM-180A"]],
    ["삼양 XEEN 렌즈 세트",50000,["삼양 XEEN(14/24/35/50/85)"]],
    ["소니 BURANO 풀세트",250000,["소니 BURANO 풀세트"]],
    ["DJI SDR Transmission (무선송수신기)",20000,["DJI SDR 트랜스미션"]],
    ["DZOFILM CATTA ACE 3 Lens 세트",100000,["DZOFILM 3 Lens 세트"]],
    ["소니 AX43A 캠코더(4K)",30000,["소니 캠 AX-43A"]],
    ["캐논 R6 MARK II + RF 100-500 (또는 100-400)",60000,["캐논 R6 Mark 2 + 100-500","캐논 R6 Mark 2 + EF 100-400mm II (EF-EOS R 어댑터 포함)"]],
    ["홀리랜드 파이로 7",20000,["파이로 7"]],
    ["홀리랜드 파이로 S",30000,["파이로 S"]],
    ["MOVMAX RAZOR ARM",50000,["MOVMAX RAZOR ARM"]],
    ["소니 AX-700 캠코더(4K)",30000,["소니 캠 AX-700"]],
    ["어퓨쳐 스톰 80C",20000,["어퓨쳐 스톰 80C"]],
    ["아마란 F21C",20000,["아마란 F21C"]],
    ["캐논 RF 100-500",30000,["캐논 100-500mm"]],
    ["PDMOVIE LIVE AIR 3 Smart LiDAR",20000,["PD 무비 LIVE AIR3"]],
    ["로닌 RS4 프로",35000,["로닌 RS4 프로"]],
    ["난룩스 Evoke 1200B",50000,["난룩스 이보크 1200B"]],
    ["틸타 뉴클리어스 Nano II",20000,["뉴클-N2"]],
    ["파보튜브II 30XR 2KIT",35000,["파보튜브II 30XR 2KIT"]],
    ["어퓨쳐 600D(최대 광량 600X의 약 1.6배)",30000,["어퓨쳐 600D"]],
    ["아마란 PT4C 4KIT",60000,["아마란 PT4C 4KIT"]],
    ["에코플로우 델타2 맥스(파워뱅크, 2048Wh, 최대 출력 6kW)",60000,["에코플로우 델타2 맥스"]],
    ["아마란 PT4C 2KIT",30000,["아마란 PT4C 2KIT"]],
    ["젠하이져 MKH-416P(붐마이크 세팅) - 렌탈 일시 중지",null,[]],
    ["홀리랜드 솔리드컴 C1 PRO 인터컴 - 6S",70000,["홀리랜드 솔리드컴 6S"]],
    ["쿠크 COOKE SP3 렌즈 세트",200000,["CooKe SP3(25/32/50/75/100)"]],
    ["니시 아테나 프라임 단렌즈 세트",100000,["NISI 아테나 프라임 단렌즈 세트(14/24/35/50/85)"]],
    ["모션나인 카트 M1",20000,["모션나인 카트 M1"]],
    ["홀리랜드 솔리드컴 C1 PRO 인터컴 - 4S",50000,["홀리랜드 솔리드컴 4S"]],
    ["TVLogic VFM-055A",20000,["VFM-055A"]],
    ["셔틀러 비디오 20",35000,["셔틀러 비디오20 II (100볼)"]],
    ["TVLogic F-7HS (신형 7인치 모니터)",30000,["티비로직 F-7HS","TVLogic F-7HS"]],
    ["소니 90mm 매크로 렌즈",20000,["소니 90mm 매크로"]],
    ["라오와 24mm f/14 Probe (PL/E/EF)",30000,["라오와 24mm Probe"]],
    ["Bowers&Wilkins Formation Flex(2조)",50000,["Bowers&Wilkins Formation Flex(2조)"]],
    ["캐논 스피드라이트 430EX III-RT (스트로보)",15000,["캐논 430 EX III-RT"]],
    ["시그마 FF High Speed Prime 렌즈 세트",100000,["시그마 FF 하이스피드 프라임(20/35/50/85)"]],
    ["슬레이트",5000,["슬레이트"]],
    ["NiSi True-Color PL 필터 (4x5.65)",10000,["NiSi TrueColor PL 필터 4\"x5.65\""]],
    ["고릴라포드",5000,["고릴라포드"]],
    ["홀리랜드 마스 4K (1:2 가능, 앱 모니터링 가능)",25000,["마스 4K"]],
    ["라오와 12mm T2.9 Zero-D Cine",35000,["라오와 12mm T2.9 Zero-D Cine"]],
    ["아마란 F22C",35000,["아마란 F22C"]],
    ["모션나인 C-BED",5000,["모션나인 C-BED"]],
    ["KSH17 프롬프터 (100볼 트라이 포함)",60000,["KSH17 프롬프터"]],
    ["아이릭스 150mm CINE 매크로 렌즈",20000,["아이릭스 150mm CINE 매크로"]],
    ["소니 XLR-K3M 외장마이크",10000,["소니 XLR-K3M"]],
    ["고프로 히어로11 블랙 패키지",20000,["고프로 히어로11"]],
    ["미니 삼각대",5000,["미니 삼각대"]],
    ["캐논 100-400mm II(백사투)",30000,["캐논 100-400mm II"]],
    ["오막포+백사투",50000,["캐논 오막포+백사투"]],
    ["탑 클램프",5000,["탑 클램프 M11-095","탑 클램프 MB-55"]],
    ["더블 헤더",5000,["더블헤더"]],
    ["어퓨쳐 LS 60X",20000,["어퓨쳐 LS 60X"]],
    ["에코플로우 델타2 (파워뱅크, 1024Wh, 2시간 내 완충)",50000,["에코플로우 델타2"]],
    ["어퓨쳐 300X 세트 (2세트 5만원)",25000,["어퓨쳐 300X"]],
    ["어퓨쳐 아마란 300C 세트(RGBWW)",20000,["아마란 300C"]],
    ["고프로 히어로10 블랙 패키지",20000,["고프로 히어로10"]],
    ["소니 100-400 GM",30000,["소니 GM 100-400mm"]],
    ["소니 A7S3 바디 세트 (CF-A 메모리, 배터리 포함)",40000,["소니 A7S3 바디세트"]],
    ["소니 FX3 바디 세트 (CF-A 메모리, 배터리 포함)",50000,["소니 FX3 바디세트"]],
    ["맨프로토 MVMX PRO 500(모노포드)",10000,["맨프로토(모노포드)"]],
    ["소니 FX6 바디 세트 (CF-A 메모리, 배터리 포함)",60000,["소니 FX6 바디세트"]],
    ["어퓨쳐 노바 P300C 세트(2세트 6만원)",30000,["어퓨쳐 노바 P300C"]],
    ["핫도그 슬라이더(앱 컨트롤 가능, 최대 길이 120cm)",30000,["핫도그 슬라이더"]],
    ["시네 카트",20000,["시네 카트"]],
    ["메타본즈(PL to E)",10000,["메타본즈 PL(E-PL)"]],
    ["소니 GM 단렌즈 세트 (14·24·35·50·85)",90000,["소니 단렌즈 세트(14/24/35/50/85)"]],
    ["삼양 XEEN CF 렌즈 세트",80000,["삼양 XEEN CF(16/24/35/50/85)"]],
    ["어퓨쳐 600X 프로 세트",35000,["어퓨쳐 600X"]],
    ["어퓨쳐 600C 프로 세트 (RGBWW)",40000,["어퓨쳐 600C"]],
    ["틸타 시네 슬라이더",50000,["틸타 시네 슬라이더"]],
    ["홀리랜드 마스 M1",20000,["마스 M1"]],
    ["RED 코모도 풀세트(EF/PL마운트 중 선택)",100000,["레드 코모도 풀세트"]],
    ["로닌 RS3 프로",30000,["로닌 RS3 프로"]],
    ["파보튜브II 30X 2KIT",30000,["파보튜브II 30X 2KIT"]],
    ["CINE SADDLE",5000,["시네새들"]],
    ["L 플레이트",5000,["L플레이트"]],
    ["모토로라 T82EX 4세트(고성능 무전기)",20000,["모토로라 T82EX 4세트(고성능 무전기)"]],
    ["오토폴",5000,["오토폴"]],
    ["파보튜브II 30X 4KIT",60000,["파보튜브II 30X 4KIT"]],
    ["소니 GM 렌즈 세트(단품 대여 가능)",70000,["소니 GM 렌즈 세트(16-35, 24-70, 70-200)"]],
    ["서튼 ST-V15(100볼)",15000,["서튼비디오 V-15 (100볼)"]],
    ["애플 아이패드(무선 모니터링 가능)",10000,["애플 아이패드(무선 모니터링 가능)"]],
    ["소니 FX9 바디 세트 (XQD 메모리, 배터리 포함)",60000,["소니 FX9 바디세트"]],
    ["캠기어 엘리트 15(100볼)",20000,["캠기어 엘리트15 (100볼)"]],
    ["캠기어 마크4(75볼)",10000,["캠기어 마크4 (75볼)"]],
    ["셔틀러 에이스 CF XL(75볼)",20000,["셔틀러 에이스 CF XL(75볼)"]],
    ["셔틀러 에이스 CF M(75볼)",10000,["셔틀러에이스 M (75볼)"]],
    ["어퓨쳐 Spotlight 마운트(아이리스 제공)",10000,["어퓨처 스팟마운트"]],
    ["무선세트(17인치)",50000,["무선세트(17인치)"]],
    ["무선세트(7인치)",50000,["무선세트(7인치)"]],
    ["하만카돈 Go+Play (100W 출력, 블루투스 스피커, 2대 페어링 가능)",10000,["하만카돈"]],
    ["어퓨쳐 F10 프레넬 렌즈+반도어(600용)",10000,["F10 프레넬 렌즈 + 반도어(600용)"]],
    ["소니 UWP-D21",10000,["소니 UWP-D21"]],
    ["소니 24-70 GM II",25000,["소니 GM 24-70mm II"]],
    ["소니 70-200 GM II",30000,["소니 GM 70-200mm II"]],
    ["어퓨쳐 2X 프레넬 렌즈(300용)",5000,["2X 프레넬 렌즈(300용)"]],
    ["어퓨쳐 파워스테이션",10000,["어퓨쳐 파워스테이션"]],
    ["인터컴 (5세트, 이어셋 포함)",30000,["FT-2400i 인터컴"]],
    ["로닌 RS2 프로",30000,["로닌 RS2 프로"]],
    ["소니 A7S3 풀세트",80000,["소니 A7S3 풀세트"]],
    ["툴콘 TG-1800K (1.8kW, 16kg)",30000,["발전기 툴콘 TG-1800K"]],
    ["애플박스 세트 ​(풀/하프/쿼터/팬케잌)​",5000,["애플박스 풀세트(A/B/C/D)"]],
    ["사다리",5000,["사다리"]],
    ["포그 머신 (용액 포함)",30000,["포그 머신"]],
    ["헤이저 머신 (용액 포함, 지속 분사)",50000,["헤이져 머신"]],
    ["로데 비디오 마이크 프로 +",10000,["로데 비디오마이크 프로"]],
    ["소니 ECM - 673(붐마이크 세팅)",10000,["소니 ECM-673"]],
    ["줌 F6",20000,["줌 F6"]],
    ["줌 H8(핸디 레코더)",20000,["줌 H8"]],
    ["붐마이크 거치대 홀더",5000,["붐마이크 거치대(홀더)"]],
    ["지윤 크레인 3S",30000,["지윤 크레인 3S"]],
    ["숄더리그",10000,["숄더리그"]],
    ["맨프로토 143A (카메라 거치 가능 대형 매직암)",5000,["맨프로토 143A"]],
    ["슈퍼클램프",3000,["슈퍼클램프"]],
    ["홀리랜드 마스 400S 프로 (1:2 가능, 앱 모니터링 가능)",20000,["마스 400S 프로"]],
    ["홀리랜드 마스 400S (앱 모니터링 가능)",20000,["마스 400S"]],
    ["테라덱 볼트 1000XT (1:2 가능)",null,[]],
    ["테라덱 볼트 500LT",25000,["테라덱 볼트 500LT (1:1)","테라덱 볼트 500 LT (1:1)"]],
    ["바식스 아톰 500 (앱 모니터링 가능)",20000,["바식스 아톰 500"]],
    ["5인치 프리뷰 모니터(포트키, TVlogic)",20000,["포트키 BM5","5인치 모니터 BM5","VFM-055A","티비로직 VFM-055A"]],
    ["7인치 프리뷰 모니터(포트키)",20000,["포트키 7인치"]],
    ["스몰HD INDIE7 (케이지 세팅)",25000,["스몰HD 인디7"]],
    ["TVLogic LVM-170A",30000,["LVM-170A"]],
    ["블랙매직 멀티뷰 4HD (4채널 모니터링 어댑터)",null,[]],
    ["틸타 뉴클리어스-M",20000,["뉴클-M"]],
    ["시네로이드 CFL-800 세트",20000,["시네로이드 CFL-800"]],
    ["V마운트 배터리 (개당)",5000,["V마운트 배터리"]],
    ["파보튜브II 6C",5000,["파보튜브 6C"]],
    ["어퓨쳐 B7C 2KIT",20000,["어퓨쳐 B7C 2KIT"]],
    ["어퓨쳐 B7C 8KIT",40000,["어퓨쳐 B7C 8KIT"]],
    ["어퓨쳐 MC4 트래블 KIT",20000,["어퓨쳐 MC4 KIT"]],
    ["C-BOOM (AVENGER D600)",5000,["C Boom AVENGER D600"]],
    ["C스탠드(그립암, 그립헤드 포함)",5000,["C스탠드"]],
    ["콤보 스탠드",5000,["KUPO 콤보 스탠드"]],
    ["스크림 세트(고보)",10000,["스크림세트"]],
    ["석자/넉자 플로피",5000,["석자 플로피","넉자 플로피"]],
    ["소니 FE 28-135 렌즈 (E 마운트)",30000,["소니 G 28-135mm"]],
    ["소니 FE 24-105mm 렌즈 (E 마운트)",20000,["소니 G 24-105mm"]],
    ["시그마 아트 줌렌즈 세트",40000,["시그마 아트 줌렌즈 세트"]],
    ["삼양 VDSLR MK2 세트",50000,["삼양 VDSLR MK2(14/24/35/50/85)"]],
    ["삼양 100mm 매크로 렌즈",10000,["삼양 100mm 매크로"]],
    ["틸타 MB-T12 매트박스 (4x5.65, 3stages)",20000,["틸타 MB-T12"]],
    ["틸타 MB-T16 미라지 매트박스 (4x5.65, 경량형)",15000,["미라지 매트박스(틸타 MB-T16)"]],
    ["매트박스 미니(틸타 or 스몰리그)",7000,["틸타 MB-T15(미니)","스몰리그 매트박스 미니","미니 매트박스"]],
    ["NiSi PL 필터 (4x5.65)",10000,["NiSi PL 필터 4\"x5.65\""]],
    ["티펜 Black Pro-Mist 필터 (4x5.65 or 67-82mm)",15000,["Black Pro-Mist 1/2 사각","Black Pro-Mist 1/4 사각","Black Pro-Mist 1/8 사각","Black Pro-Mist 1/2 원형","Black Pro-Mist 1/4 원형","Black Pro-Mist 1/8 원형"]],
    ["슈나이더 Hollywood Black Magic 필터 (4x5.65 or 67-82mm)",15000,["Hollywood Blackmagic 1/2 사각","Hollywood Blackmagic 1/4 사각","Hollywood Blackmagic 1/8 사각","Hollywood Blackmagic 1/4 원형","Hollywood Blackmagic 1/8 원형"]],
    ["H&Y REVORING (3-1000 ND + CPL 필터)",10000,["H&Y VND-CPL 67-82mm 가변 ND"]],
    ["소니 A7S3 바디 세트 + FE 28-135 렌즈",70000,["소니 A7S3 바디 세트 + FE 28-135 렌즈"]],
    ["소니 A7S3 바디 세트 + 24-70 GM 렌즈",65000,["소니 A7S3 바디 세트 + 24-70 GM 렌즈"]],
    ["소니 FX3 바디 세트 + FE 28-135 렌즈",80000,["소니 FX3 바디 세트 + FE 28-135 렌즈"]],
    ["소니 FX3 바디 세트 + 24-70 GM 렌즈",75000,["소니 FX3 바디 세트 + 24-70 GM 렌즈"]],
    ["소니 FX6 바디 세트 + FE 28-135 렌즈",90000,["소니 FX6 바디 세트 + FE 28-135 렌즈"]],
    ["소니 FX9 바디 세트 + FE 28-135 렌즈",90000,["소니 FX9 바디 세트 + FE 28-135 렌즈"]],
    ["오즈모 포켓3",20000,["DJI 오즈모 포켓3"]],
    ["캐논 R6 MARK II",40000,["캐논 R6 Mark 2"]],
    ["캐논 5D MARK IV(오막포)",30000,["캐논 오막포"]],
    ["소니 FX3 풀세트",90000,["소니 FX3 풀세트"]],
    ["석자/넉자 디퓨젼, 그리드",5000,["석자 그리드","넉자 그리드"]],
    ["반사판",5000,["반사판"]],
    ["IR ND 필터",10000,["NiSi IR ND 사각(0.3)","NiSi IR ND 사각(0.6)","NiSi IR ND 사각(0.9)","VAXIS IRND 원형(0.3)","VAXIS IRND 원형(0.6)","VAXIS IRND 원형(0.9)","VAXIS IRND 원형(1.2)"]],
    ["매슬리니",3000,["매슬리니"]],
    ["H&Y 가변 어댑터링 (필터 어댑터, 67-82mm)",5000,["H&Y 가변 어댑터링 67-82mm"]],
    ["시그마 MC-11 (렌즈 어댑터, EF to E)",5000,["시그마 MC-11 Canon EF-E"]],
    ["클라우드 백업 서비스 (팬싸캠 일괄)",null,[]],
    ["TAKSTAR CM-63 (콘덴서 마이크)",10000,["TAKSTAR CM-63"]],
    ["소니 FX6 풀세트",130000,["소니 FX6 풀세트"]],
    ["틸타 뉴클리어스-N",10000,["틸타 뉴클리어스-N"]],
    ["아템 미니 익스트림 ISO",30000,["아템 미니 익스트림"]],
    ["소니 FX9 풀세트",130000,["소니 FX9 풀세트"]],
    ["BMPCC 6K Pro 풀세트",60000,["포켓 6K 프로 풀세트"]],
    ["오디오 테크니카 ATH-M50X",10000,["헤드폰 ATH-M50X"]],
    ["촬영용 턴테이블 ​(직경 60cm, 하중 80kg)​",20000,["턴테이블(T360-60)"]],
    ["BMPCC 6K 풀세트",50000,["포켓 6K 풀세트"]],
    ["웨건, 테이블, 릴선, 리드선 등 서비스",null,[]],
    ["Synco Xtalk XMax 인터컴 (9구 세트)",70000,["Synco Xtalk XMax 인터컴(9구)"]],
    ["NiSi True Color ND-Vario 가변 ND 필터 (82mm, 1-5 Stop)",10000,["NiSi True Color ND-Vario 가변 ND 필터"]],
    ["홀리랜드 솔리드컴 SE 인터컴 4S",40000,["솔리드컴 SE 4S"]],
    ["홀리랜드 솔리드컴 SE 인터컴 5S",50000,["솔리드컴 SE 5구"]],
    ["홀리랜드 솔리드컴 SE 인터컴 8S",70000,["솔리드컴 SE 8구"]],
    ["OSEE MEGA22S4 (1500nit 쿼드뷰 터치 4분할 필드모니터)",40000,["OSEE MEGA22S4"]],
    ["소니 A7M5 바디 세트 (CF-A 메모리, 배터리 포함)",40000,["소니 A7M5 바디세트"]],
    ["어퓨쳐 스톰 700X 세트",45000,["스톰 700X"]],
    ["클라우드 백업 서비스 (촬영팀 일괄)",null,[]],
    ["레오포토 LY-224C 미스터Y 삼각대 (LH-25R 헤드)",10000,["레오포토 LY-224C 미스터Y 삼각대 (LH-25R 헤드)"]],
    ["소니 16-35 GM (1세대)",25000,["소니 GM 16-35mm"]],
    ["소니 24-70 GM (1세대)",25000,["소니 GM 24-70mm"]],
    ["소니 70-200 GM (1세대)",30000,["소니 GM 70-200mm"]],
    ["석자/넉자 디퓨젼",5000,["석자 그리드","넉자 그리드"]],
    ["석자/넉자 디퓨전",5000,["석자 그리드","넉자 그리드"]],
    ["석자/넉자 디퓨저",5000,["석자 그리드","넉자 그리드"]],
    ["석자/넉자 그리드",5000,["석자 그리드","넉자 그리드"]],
    ["석자/넉자 디퓨전, 그리드",5000,["석자 그리드","넉자 그리드"]]
  ];
  var hits=rows.filter(function(row){return key(row[0])===key(name);});
  return hits.length===1 ? {price:hits[0][1],names:hits[0][2]} : hits.length ? {price:null,names:[]} : null;
}

// Resolve a homepage label for pricing only. A selector can cover several
// SKUs. Check every live price, never choose a physical variant or a quantity.
async function fetchSetMasterPrice(config = {}, name = '', memo = new Map()) {
  const query = text(name).trim();
  const rule = homepageQuoteRule_(query);
  if (!rule) return fetchSingleSetPrice(config, query);
  if (!rule.names.length) return null;
  for (const sku of rule.names) {
    if (!memo.has(sku)) memo.set(sku, fetchSingleSetPrice(config, sku, true));
    const hit = await memo.get(sku);
    if (!hit || hit.name !== sku || hit.price !== rule.price) return null;
  }
  return {name:query, price:rule.price};
}

async function fetchSingleSetPrice(config = {}, name = '', exact = false) {
  const query = text(name).trim();
  if (!query || /(?:\*\s*\d+.*\/|^세트구성품)/.test(query) || (/플로우텍/i.test(query) && /(?:에이스|ace)\s*m/i.test(query))) return null;
  // Column A searches product names only. GAS adds the canonical product
  // for reviewed names. Never accept an arbitrary substring or component.
  const results = await fetchGasSearch(config, '세트마스터', 'A', query);
  const key = value => text(value).normalize('NFC').toLowerCase().replace(/\s+/g, '');
  const rows = results.filter(entry => Array.isArray(entry?.data) && text(entry.data[0]).trim());
  let matches = exact ? rows.filter(({data}) => text(data[0]).trim() === query) : rows.filter(({data,matchedProduct}) =>
    text(data[0]).trim() === query || matchedProduct === text(data[0]).trim());
  if (!exact && !matches.length && rows.length) {
    // Older deployments have no matchedProduct field. Their resolver ignores
    // whitespace, but substring search preserves it. Confirm the same product
    // with a spacing variant which cannot be a literal hit in column A.
    const chars = Array.from(key(query));
    if (chars.length < 2) return null;
    const probe = chars.join('  ');
    const verified = await fetchGasSearch(config, '세트마스터', 'A', probe);
    const names = new Set(verified.map(entry => text(entry?.data?.[0]).trim())
      .filter(value => value && !value.toLowerCase().includes(probe)));
    matches = rows.filter(({data}) => names.has(text(data[0]).trim()));
  }
  const names = new Set(matches.map(entry => text(entry.data[0]).trim()));
  if (names.size !== 1) return null;
  const prices = new Set();
  for (const {data} of matches) {
    const raw = String(data[6] ?? '').trim();
    if (!raw) continue;
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)) return null;
    const price = Number(raw.replace(/,/g, ''));
    if (!Number.isSafeInteger(price)) return null;
    prices.add(price);
  }
  return prices.size === 1 ? {name:[...names][0], price:[...prices][0]} : null;
}

async function fetchVerifiedReferralRate(config, id, phone) {
  if (!text(phone).trim()) return 0;
  const result = await fetchReadOnlyJson(buildGasReadUrl(config.gasApiUrl || DEFAULT_GAS_API_URL,
    config.sheetApiKey || DEFAULT_SHEET_API_KEY, {action:'getVerifiedReferralDiscount', id, phone}),
  {fetchImpl:config.fetchImpl || fetch, timeoutMs:30000});
  if (result?.success !== true || ![0, 5].includes(result.rate)) throw new Error('referral_discount_lookup_failed');
  return result.rate;
}

async function buildContractCalculation(config = {}, tradeId = '') {
  const [contractRows, scheduleRows] = await Promise.all([
    fetchGasSearch(config, '계약마스터', 1, tradeId),
    fetchGasSearch(config, '스케줄상세', 2, tradeId)
  ]);
  const contract = Array.isArray(contractRows?.[0]?.data) ? contractRows[0].data : [];
  const schedule = scheduleRows.map((entry) => Array.isArray(entry?.data) ? entry.data : []).filter((row) => row.length);
  if (!contract.length || !schedule.length) return null;
  const first = schedule.find((row) => row[5] && row[7]) || schedule[0];
  const days = calcRentalDaysForQuote(first[5], first[6], first[7], first[8]);
  const scheduleItems = schedule.map((row) => ({
    parentName: text(row[2]).trim(),
    name: text(row[3] || row[2]).trim(),
    qty: parseNumber(row[4], 1) || 1,
    confirmedFree: row[11] === 0 && /^\[단가확정:무상\]$/m.test(text(row[10])),
    price: parseNumber(row[11], 0)
  }));
  const pricedItems = scheduleItems.filter((item) => item.name && item.price > 0);
  // Existing API versions wrote numeric zero without a note. Only accept
  // those standalone rows if the current master independently confirms zero.
  const unmarked = scheduleItems.filter((item, index) => item.name && !item.confirmedFree
    && (!item.parentName || item.parentName === item.name) && schedule[index][11] === 0
    && !text(schedule[index][10]).includes('[단가확인필요]'));
  for (let offset = 0; offset < unmarked.length; offset += 4) {
    await Promise.all(unmarked.slice(offset, offset + 4).map(async item => {
      const info = await fetchSetMasterPrice(config, item.name).catch(() => null);
      item.confirmedFree = info?.price === 0;
    }));
  }
  const includedItems = scheduleItems.filter(item => item.confirmedFree);
  const pricedParentNames = new Set([...pricedItems, ...includedItems].map((item) => item.parentName).filter(Boolean));
  // An unverified standalone zero must still block a total.
  const unresolvedItems = scheduleItems
    .filter((item) => item.name && !item.confirmedFree && item.price <= 0 && (
      !item.parentName
      || item.parentName === item.name
      || !pricedParentNames.has(item.parentName)
    ))
    .map((item) => ({ name: item.name, qty: item.qty }));
  const baseAmount = pricedItems.reduce((sum, item) => sum + (item.qty * item.price * days), 0);
  if (!baseAmount) return {
    kind: 'contract',
    tradeId,
    customer: text(contract[1]).trim(),
    unresolvedItems,
    error: 'priced_schedule_rows_not_found'
  };
  const referralRate = await fetchVerifiedReferralRate(config, tradeId, contract[2]);
  const payment = calculateVillagePayment(baseAmount, days, contract[10] || '일반', referralRate);
  return {
    kind: 'contract',
    tradeId,
    customer: text(contract[1]).trim(),
    phone: text(contract[2]).trim(),
    status: text(contract[9]).trim(),
    discountType: text(contract[10]).trim() || '일반',
    period: `${normalizeDatePart(first[5])} ${normalizeTimePart(first[6])} ~ ${normalizeDatePart(first[7])} ${normalizeTimePart(first[8])}`.replace(/\s+/g, ' ').trim(),
    pricedItems,
    includedItems,
    unresolvedItems,
    payment
  };
}

async function fetchConfirmRequestRows(config = {}, reqID = '') {
  const tq = `SELECT A,B,C,D,E,F,G,I,J,K,L,M,Q,R WHERE A='${String(reqID).replace(/'/g, "\\'")}'`;
  return fetchGvizRows(config, '확인요청', tq);
}

async function buildConfirmRequestCalculation(config = {}, reqID = '') {
  const rows = await fetchConfirmRequestRows(config, reqID);
  if (!rows.length) return null;
  const first = rows.find((row) => row['반출일'] || row['반납일']) || rows[0];
  if (['반출일','반출시간','반납일','반납시간'].some(key => !text(first[key]).trim())) {
    return { kind: 'confirm_request', reqID, error: 'incomplete_quote_period' };
  }
  const start = parseLocalDateTime(first['반출일'], first['반출시간']);
  const end = parseLocalDateTime(first['반납일'], first['반납시간']);
  if (!start || !end || end <= start) return { kind: 'confirm_request', reqID, error: 'incomplete_quote_period' };
  const days = calcRentalDaysForQuote(first['반출일'], first['반출시간'], first['반납일'], first['반납시간']);
  const items = [];
  const unresolved = [], includedItems = [];
  for (const row of rows) {
    // Q is the authoritative parent-set marker; expanded accessories are not
    // additional billable lines even when they have their own catalog price.
    if (text(row['비고'] ?? row.Q).trim().startsWith('[세트]')) continue;
    const name = text(row['장비or세트명']).trim();
    if (!name) continue;
    const qty = parseNumber(row['수량'], 1) || 1;
    let priceInfo = null;
    try { priceInfo = await fetchSetMasterPrice(config, name); } catch {}
    if (priceInfo?.price === 0) includedItems.push({name,qty,price:0});
    else if (priceInfo?.price > 0) {
      items.push({
        name: priceInfo.name,
        qty,
        price: priceInfo.price,
        result: text(row['결과']).trim(),
        detail: text(row['상세']).trim()
      });
    } else {
      unresolved.push({
        name,
        qty,
        result: text(row['결과']).trim(),
        detail: text(row['상세']).trim()
      });
    }
  }
  const baseAmount = items.reduce((sum, item) => sum + (item.qty * item.price * days), 0);
  let discountType = normalizeCustomerDbDiscountType(first['할인유형']);
  if (text(first['할인유형']).trim() && !discountType) throw new Error('invalid_discount_type');
  if (!discountType) {
    const customer = await lookupCustomerDbDiscountForRequest({
      customerName: text(first['예약자명']).trim(), phone: text(first['연락처']).trim()
    }, config);
    if (customer.ambiguous) throw new Error('ambiguous_customer');
    discountType = customer.discountType || '일반';
  }
  const referralRate = await fetchVerifiedReferralRate(config, reqID, first['연락처']);
  const payment = calculateVillagePayment(baseAmount, days, discountType, referralRate);
  return {
    kind: 'confirm_request',
    reqID,
    customer: text(first['예약자명']).trim(),
    phone: text(first['연락처']).trim(),
    discountType,
    period: `${normalizeDatePart(first['반출일'])} ${normalizeTimePart(first['반출시간'])} ~ ${normalizeDatePart(first['반납일'])} ${normalizeTimePart(first['반납시간'])}`.replace(/\s+/g, ' ').trim(),
    pricedItems: items,
    includedItems,
    unresolvedItems: unresolved,
    payment: baseAmount ? payment : null,
    availabilityLines: rows.map((row) => `${text(row['장비or세트명']).trim()}: ${text(row['결과']).trim()} ${text(row['상세']).trim()}`.trim()).filter(Boolean)
  };
}

function priceVerificationReferenceText(decision = {}) {
  const followUps = Array.isArray(decision?.follow_up_items) ? decision.follow_up_items : [];
  return [
    decision.reason,
    decision.latest_customer_message_cluster,
    decision.reply_decision?.text,
    decision.suggested_reply_draft,
    JSON.stringify(decision.authoritative_sheet_result || {}),
    ...followUps.flatMap((item) => [
      item?.type,
      item?.taskKey || item?.task_key,
      item?.businessKey || item?.business_key,
      item?.title,
      item?.summary,
      item?.recommended_action || item?.recommendedAction,
      ...(Array.isArray(item?.evidence) ? item.evidence : [])
    ])
  ].map(text).join(' ').normalize('NFKC');
}

function requireReadKeys(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !allowed.includes(key))
    || required.some(key => !Object.hasOwn(value, key))) throw new Error('invalid_read_request');
}

function requireReadText(value, limit = 120, allowEmpty = false) {
  if (typeof value !== 'string' || value !== value.trim() || value.length > limit
    || (!allowEmpty && !value) || /[\u0000-\u001f]/.test(value)) throw new Error('invalid_read_request');
  return value;
}

// Only fixed read operations are exposed to native Hermes. Credentials and API
// selection stay in the bridge; the model chooses the business query/quote plan.
async function fetchNativeInventoryContext(config, options = {}) {
  try {
    const data=await fetchReadOnlyJson(buildGasReadUrl(config.gasApiUrl || DEFAULT_GAS_API_URL,config.sheetApiKey || DEFAULT_SHEET_API_KEY,
      {action:'run',func:'getInventoryResolutionContext',args:JSON.stringify([options])}),{fetchImpl:config.fetchImpl || fetch,timeoutMs:30000});
    if(data?.success!==true || data.result?.mode!=='read_only' || !Array.isArray(data.result.equipment) || !Array.isArray(data.result.sets))throw new Error('invalid_inventory_context');
    return data.result;
  } catch {return {mode:'read_only',status:'unavailable',reason:'inventory_context_read_failed'};}
}

// An exact RQ read must fit in the native tool result. Full shop inventory and
// other bookings are not its baseline; targeted catalog reads remain available.
function scopeNativeRequestInventory(inventory) {
  if (inventory.status === 'unavailable') return inventory;
  const withoutBookings = rows => (rows || []).map(({ bookings, ...row }) => row);
  const evaluation = inventory.evaluation;
  return {
    mode: inventory.mode,
    sourceIssues: inventory.sourceIssues || [],
    evaluation: evaluation ? {
      ...evaluation,
      shortages: withoutBookings(evaluation.shortages),
      uncertain: withoutBookings(evaluation.uncertain)
    } : null,
    modelChoices: (inventory.modelChoices || []).map(choice => ({
      ...choice,
      candidates: (choice.candidates || []).map(candidate => ({
        ...candidate,
        shortages: withoutBookings(candidate.shortages),
        uncertainty: withoutBookings(candidate.uncertainty)
      }))
    }))
  };
}

export async function executeVillageReadOnlyLookup(config = {}, request = {}) {
  if (request.kind === 'knowledge') {
    requireReadKeys(request, ['kind', 'question']);
    if (typeof request.question !== 'string' || !request.question.trim() || request.question.length > 4000
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(request.question)) throw new Error('invalid_read_request');
    const reference = await askVillageAi({question:request.question,userRole:'customer'}, config, {fetchImpl:config.fetchImpl});
    return {kind:'knowledge',mode:'reference_only',...reference};
  }
  if (request.kind === 'quote') {
    requireReadKeys(request, ['kind', 'quote']);
    const quote = request.quote;
    let calculation, inventory_context;
    if (quote?.source === 'trade' || quote?.source === 'request') {
      requireReadKeys(quote, ['source', 'id']);
      const pattern = quote.source === 'trade' ? /^\d{6}-\d{3}$/ : /^RQ-\d{6}-\d{3}$/;
      if (!pattern.test(quote.id)) throw new Error('invalid_price_reference');
      calculation = quote.source === 'trade'
        ? await buildContractCalculation(config, quote.id)
        : await buildConfirmRequestCalculation(config, quote.id);
    } else {
      requireReadKeys(quote, ['source','customer_name','phone','discount_type','start_date','start_time','end_date','end_time','items']);
      if (quote.source !== 'catalog') throw new Error('invalid_quote_source');
      requireReadText(quote.customer_name);
      requireReadText(quote.phone, 30, true);
      if (quote.phone && !/^\+?[0-9 -]{7,20}$/.test(quote.phone)) throw new Error('invalid_customer_phone');
      if (!['','학생','개인사업자/프리랜서','단골','제휴','일반'].includes(quote.discount_type)) throw new Error('invalid_discount_type');
      const dates = ['start','end'].map(prefix => {
        const date = quote[prefix + '_date'], time = quote[prefix + '_time'];
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('invalid_quote_period');
        const value = date + 'T' + time + ':00.000Z';
        const parsed = new Date(value);
        if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) throw new Error('invalid_quote_period');
        return parsed.getTime();
      });
      if (dates[1] <= dates[0]) throw new Error('invalid_quote_period');
      if (!Array.isArray(quote.items) || !quote.items.length || quote.items.length > 40) throw new Error('invalid_quote_items');
      for (const item of quote.items) {
        requireReadKeys(item, ['name','quantity']);
        requireReadText(item.name);
        if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 999) throw new Error('invalid_quote_quantity');
      }
      if (new Set(quote.items.map(item => item.name)).size !== quote.items.length) throw new Error('duplicate_quote_item');
      const customer = await lookupCustomerDbDiscountForRequest({customerName:quote.customer_name,phone:quote.phone}, config);
      if (customer.ambiguous) throw new Error('ambiguous_customer');
      inventory_context=await fetchNativeInventoryContext(config,{plan:{items:quote.items,
        start:quote.start_date+'T'+quote.start_time+':00+09:00',end:quote.end_date+'T'+quote.end_time+':00+09:00'}});
      const conversationDiscount = normalizeCustomerDbDiscountType(quote.discount_type);
      const discount = conversationDiscount || customer.discountType || '일반';
      const days = calcRentalDaysForQuote(quote.start_date,quote.start_time,quote.end_date,quote.end_time);
      const pricedItems = [], unresolvedItems = [], includedItems = [];
      const priceMemo = new Map();
      for (let offset = 0; offset < quote.items.length; offset += 4) {
        const batch = quote.items.slice(offset, offset + 4);
        const prices = await Promise.all(batch.map(item => fetchSetMasterPrice(config, item.name, priceMemo)));
        batch.forEach((item, index) => {
          const price = prices[index];
          if (price?.price > 0) pricedItems.push({name:price.name,qty:item.quantity,price:price.price});
          else if (price?.price === 0) includedItems.push({name:item.name,qty:item.quantity,price:0});
          else unresolvedItems.push({name:item.name,qty:item.quantity});
        });
      }
      const baseAmount = pricedItems.reduce((sum,item) => sum + item.qty * item.price * days, 0);
      calculation = {kind:'catalog',customer:quote.customer_name,discountType:discount,
        customerDiscountSource:conversationDiscount ? 'conversation' : (customer.discountType ? 'customer_db' : 'default'),
        pricedItems,includedItems,unresolvedItems,
        payment:unresolvedItems.length ? null : calculateVillagePayment(baseAmount,days,discount)};
    }
    const unresolved = (calculation?.unresolvedItems || []).map(priceQuestion);
    const complete = Boolean(calculation && !calculation.error && calculation.payment
      && !unresolved.length && calculation.payment.finalVatIncluded > 0);
    // Keep the verified amount and its basis before variable-length details.
    // Availability needs only the evaluated plan, not the entire shop catalog.
    return {
      complete,
      totalVatIncluded: complete ? calculation.payment.finalVatIncluded : null,
      reason: complete ? 'authoritative_price_verified' : 'authoritative_price_incomplete',
      ...(complete ? {payment: calculation.payment} : {}),
      unresolved,
      calculations: calculation ? [calculation] : [],
      ...(inventory_context ? {inventory_context: scopeNativeRequestInventory(inventory_context)} : {})
    };
  }
  if (request.kind === 'customer') {
    requireReadKeys(request,['kind','name','phone'],['kind','name']);
    requireReadText(request.name);
    if (request.phone !== undefined) requireReadText(request.phone,30,true);
    return lookupCustomerDbDiscountForRequest({customerName:request.name,phone:request.phone || ''},config);
  }
  requireReadKeys(request,['kind','query']);
  requireReadText(request.query);
  if (request.kind === 'catalog' && request.query === '*') {
    const [catalog,inventory_context] = await Promise.all([
      fetchEquipmentCatalogSnapshot(config, { fetchImpl: config.fetchImpl }),fetchNativeInventoryContext(config)
    ]);
    if (catalog.status !== 'ok') throw new Error(catalog.error || 'catalog_read_failed');
    return {...catalog,inventory_context};
  }
  const lookups = {
    catalog:[['세트마스터','A'],['장비마스터','B']],
    reservations:[['계약마스터','B'],['확인요청','K']],
    request:[['확인요청','A']],
    trade:[['계약마스터','A'],['스케줄상세','B']]
  };
  const targets = lookups[request.kind];
  if (!targets) throw new Error('invalid_read_kind');
  if (request.kind === 'request' && !/^RQ-\d{6}-\d{3}$/.test(request.query)
    || request.kind === 'trade' && !/^\d{6}-\d{3}$/.test(request.query)) throw new Error('invalid_read_id');
  const inventoryContextPromise=request.kind==='request'?fetchNativeInventoryContext(config,{requestId:request.query}):null;
  const sources = await Promise.all(targets.map(async ([sheet,col]) => {
    let {rows,headers} = await fetchGasSearch(config,sheet,col,request.query,{withHeaders:true});
    if (request.kind === 'catalog') {
      const nameHeader = sheet === '장비마스터' ? '장비명' : '세트명';
      const index = headers.findIndex(header => text(header).trim() === nameHeader);
      if (index >= 0 && index < 26 && String.fromCharCode(65+index) !== col) {
        col = String.fromCharCode(65+index);
        ({rows,headers} = await fetchGasSearch(config,sheet,col,request.query,{withHeaders:true}));
      }
    }
    const matched = ['request','trade'].includes(request.kind)
      ? rows.filter(row => text(row?.data?.[col.charCodeAt(0)-65]).trim() === request.query) : rows;
    // The registration contract permits 40 top-level rows and 120 components.
    const limit = request.kind === 'request' ? 160 : 100;
    return {sheet,headers,rows:matched.slice(0,limit),truncated:matched.length>limit};
  }));
  if (!inventoryContextPromise) return { sources };
  const inventory = scopeNativeRequestInventory(await inventoryContextPromise);
  // Keep optional stock diagnostics from pushing the exact rows out of the
  // model's tool response. The rows still include their availability columns.
  const inventory_context = JSON.stringify(inventory).length <= 12_000
    ? inventory
    : { mode: inventory.mode, status: 'details_omitted', reason: 'inventory_detail_limit' };
  return { sources, inventory_context };
}

// A return notice or a thank-you can surface a historical task in the same
// thread. Neither is authorization to deliver an old quote on this event.
export function quoteIsUnrelatedFollowup(decision, snapshot) {
  if (decision.statement_request || !(decision.follow_up_items || []).some(t=>t.type==='quote_send')) return false;
  const cluster=latestCustomerMessageForRag(decision);
  const current=text(snapshot?.navigation?.conversation_evidence?.messages?.at(-1)?.text);
  const message=(cluster || current).normalize('NFKC').trim();
  if (/견적|금액|단가|비용|얼마|서류|보내|송부|요청|수정|변경|재발송|PDF/i.test(message)) return false;
  return /^(?:네[네넵]*[,!.~\s]*)?(?:감사합니다|고맙습니다|감사드려요)/.test(message)
    || /^(?:전체\s*|장비\s*)?반납\s*(?:완료|했습니다|했어요|하였습니다)/.test(message);
}


// A short "최종 견적서" may follow an earlier homepage cart. Do not
// silently drop (or self-approve) a claimed referral across an edit.
export function verifyCartReferral(decision, result, snapshot) {
  if (!result?.complete) return result;
  const history = (snapshot?.navigation?.conversation_evidence?.messages || []).slice(-12);
  if (!history.length) return result;
  const quotes = decision.document_requests?.map(item=>item.price_quote) || [decision.price_quote];
  for(const [index,quote] of quotes.entries()) {
    if(!quote) continue;
    const calc=(result.documents?.[index]?.verification || result).calculations?.[0];
    if(!calc || calc.payment?.referralRate===5) continue;
    const phone=referralCustomerPhone(quote.phone || calc.phone);
    const [start,end]=quote.source==='catalog'
      ? [quote.start_date+' '+quote.start_time,quote.end_date+' '+quote.end_time]
      : String(calc.period || '').split(' ~ ');
    if(!phone || !start || !end) continue;
    for(const message of history) {
      const line=text(message.text).normalize('NFKC');
      if (message.role==='staff' || !/홈페이지\s*대여\s*문의|지난\s*구성\s*재대여/.test(line)
        || !/소개\s*(?:할인\s*)?5\s*%/.test(line) || !line.replace(/\D/g,'').includes(phone)) continue;
      const times=line.match(/20\d\d-\d\d-\d\d \d\d:\d\d/g) || [];
      if(times.length===2 && times[0]<end && start<times[1])
        return {...result,complete:false,totalVatIncluded:null,reason:'requested_referral_discount_unverified'};
    }
  }
  return result;
}


function enforceRequestedReferralDiscount(decision, result) {
  const evidence = (decision.follow_up_items || []).filter(task => task.type === 'quote_send')
    .flatMap(task => (task.evidence || []).filter(item => typeof item === 'string' && item.startsWith('customer_request:')));
  const request = [latestCustomerMessageForRag(decision), ...evidence].join('\n').normalize('NFKC');
  const explicitApplication = /(?:소개\s*할인|추천\s*할인).{0,24}(?:적용|반영|포함|받[은아서]|빼[서주])|(?:적용|반영|포함).{0,16}(?:소개\s*할인|추천\s*할인)/.test(request);
  if (!explicitApplication || !result.complete) return result;
  const sets = result.documents?.map(item => item.verification.calculations) || [result.calculations];
  if (sets.every(calculations => calculations?.some(item => item.payment?.referralRate === 5))) return result;
  return {...result, complete:false, reason:'requested_referral_discount_unverified',totalVatIncluded:null};
}

export async function buildAuthoritativePriceVerification(config = {}, decision = {}) {
  if (replySafetyClass(decision) !== 'sensitive_commitment') {
    return { required: false, complete: true, reason: 'not_numeric_price_commitment' };
  }
  if (decision.document_requests != null) {
    try {
      const plan = await verifyDocumentPlan(decision, quote => executeVillageReadOnlyLookup(config, {kind:'quote', quote}));
      return enforceRequestedReferralDiscount(decision, plan);
    } catch { return {required:true,complete:false,reason:'document_plan_lookup_failed',totalVatIncluded:null}; }
  }
  if (decision.price_quote) {
    try {
      const result = await executeVillageReadOnlyLookup(config, {kind:'quote', quote:decision.price_quote});
      return enforceRequestedReferralDiscount(decision, {required:true, ...result});
    } catch {
      return { required: true, complete: false, reason: 'price_quote_lookup_failed', totalVatIncluded: null };
    }
  }
  const referenceText = priceVerificationReferenceText(decision);
  const tradeIds = extractTradeIdsFromFollowUp({ summary: referenceText });
  const reqIDs = extractConfirmRequestIds(referenceText);
  const references = [
    ...tradeIds.map((id) => ({ kind: 'contract', id })),
    ...reqIDs.map((id) => ({ kind: 'confirm_request', id }))
  ];
  if (references.length !== 1) {
    return {
      required: true,
      complete: false,
      reason: references.length ? 'price_reference_ambiguous' : 'price_reference_missing',
      references,
      calculations: [],
      unresolved: [],
      totalVatIncluded: null
    };
  }

  const calculations = await Promise.all(references.map(async (reference) => {
    try {
      return reference.kind === 'contract'
        ? await buildContractCalculation(config, reference.id)
        : await buildConfirmRequestCalculation(config, reference.id);
    } catch (error) {
      return { kind: reference.kind, [reference.kind === 'contract' ? 'tradeId' : 'reqID']: reference.id, error: error.message };
    }
  }));
  const availableCalculations = calculations.filter(Boolean);
  const payload = buildCalculationPayload(availableCalculations);
  const complete = availableCalculations.length === 1
    && !availableCalculations[0].error
    && Boolean(availableCalculations[0].payment)
    && payload.unresolved.length === 0
    && Number.isFinite(Number(payload.totalVatIncluded))
    && Number(payload.totalVatIncluded) > 0;
  return {
    required: true,
    complete,
    reason: complete ? 'authoritative_price_verified' : 'authoritative_price_incomplete',
    references,
    calculations: payload.calculations,
    unresolved: payload.unresolved,
    totalVatIncluded: payload.totalVatIncluded
  };
}

function formatCalculationLine(calc = {}) {
  if (calc.kind === 'contract') {
    const unresolved = (calc.unresolvedItems || []).map(priceQuestion).join(', ');
    if (calc.error) return `거래 ${calc.tradeId}: 금액 계산 실패(${calc.error})${unresolved ? ` / 미계산 ${unresolved}` : ''}`;
    return `거래 ${calc.tradeId}: 계산 가능 항목 정가 ${formatMoney(calc.payment.baseAmount)} → 할인 후 ${formatMoney(calc.payment.discountedAmount)} → VAT 포함 ${formatMoney(calc.payment.finalVatIncluded)} (${calc.payment.days}일, ${discountLabel(calc.payment)})${unresolved ? ` / 미계산 ${unresolved}` : ''}`;
  }
  if (calc.kind === 'confirm_request') {
    const unresolved = (calc.unresolvedItems || []).map(priceQuestion).join(', ');
    if (!calc.payment) return `RQ ${calc.reqID}: 계산 가능한 단가 없음${unresolved ? ` / 미계산 ${unresolved}` : ''}`;
    return `RQ ${calc.reqID}: 계산 가능 항목 정가 ${formatMoney(calc.payment.baseAmount)} → VAT 포함 ${formatMoney(calc.payment.finalVatIncluded)} (${calc.payment.days}일, ${discountLabel(calc.payment)})${unresolved ? ` / 미계산 ${unresolved}` : ''}`;
  }
  return '';
}

function buildCalculationPayload(calculations = []) {
  const lines = calculations.map(formatCalculationLine).filter(Boolean);
  const unresolved = calculations
    .flatMap((calc) => calc.unresolvedItems || [])
    .map(priceQuestion);
  const totalVatIncluded = calculations.reduce((sum, calc) => sum + (calc.payment?.finalVatIncluded || 0), 0);
  return {
    calculations,
    lines,
    unresolved,
    totalVatIncluded: totalVatIncluded || null
  };
}

export async function enrichFollowUpRowWithOperationalCalculations(config = {}, row = {}) {
  if (!row?.id && !row?.follow_up_key) return row;
  if (!shouldCalculateForFollowUp(row)) return row;
  if (row.payload?.operational_calculation?.lines?.length) return row;

  const tradeIds = extractTradeIdsFromFollowUp(row);
  const reqIDs = extractConfirmRequestIds(followUpCombinedText(row));
  if (!tradeIds.length && !reqIDs.length) return row;

  const calculations = [];
  for (const tradeId of tradeIds.slice(0, 3)) {
    try {
      const calc = await buildContractCalculation(config, tradeId);
      if (calc) calculations.push(calc);
    } catch (error) {
      calculations.push({ kind: 'contract', tradeId, error: error.message });
    }
  }
  for (const reqID of reqIDs.slice(0, 3)) {
    try {
      const calc = await buildConfirmRequestCalculation(config, reqID);
      if (calc) calculations.push(calc);
    } catch (error) {
      calculations.push({ kind: 'confirm_request', reqID, error: error.message });
    }
  }
  if (!calculations.length) return row;

  const calculationPayload = buildCalculationPayload(calculations);
  const calcText = calculationPayload.lines.join('\n');
  const unresolvedText = calculationPayload.unresolved.length
    ? `\n미계산/확인 필요: ${calculationPayload.unresolved.join(', ')}`
    : '';
  const recommended = [
    calcText ? `계산 결과를 기준으로 서류/계약서/견적서 금액을 확인하세요.\n${calcText}${unresolvedText}` : '',
    row.recommended_action
  ].filter(Boolean).join('\n');

  return {
    ...row,
    summary: row.summary,
    recommended_action: recommended || row.recommended_action,
    evidence: Array.from(new Set([
      ...(Array.isArray(row.evidence) ? row.evidence.map(text).filter(Boolean) : []),
      ...calculationPayload.lines
    ])).slice(0, 12),
    payload: {
      ...(row.payload && typeof row.payload === 'object' ? row.payload : {}),
      operational_calculation: calculationPayload
    }
  };
}

function slackTypeLabel(type = '') {
  const labels = {
    customer_inquiry: '카카오톡 문의',
    reply_needed: '답변 필요',
    quote_send: '견적서 발송',
    tax_invoice: '세금계산서/증빙',
    schedule_check: '스케줄 확인',
    reservation_review: '예약 후보 확인',
    price_review: '가격/할인 확인',
    payment_check: '입금/결제 확인',
    contract_document: '계약/서류',
    return_extension: '반납/연장/변경',
    damage_repair: '파손/수리',
    sheet_duplicate_check: '시트 중복 확인',
    completed_log: '처리 완료 기록',
    reservation_review_timeout: '자동처리 시간초과',
    automation_error_review: '자동처리 오류'
  };
  return labels[type] || type || '후속처리';
}

export function routeFollowUpToSlack(row = {}, config = {}) {
  const cardKind = row?.payload?.card_kind;
  if (cardKind === 'follow_up_case') {
    const owner = text(row?.payload?.owner_channel) === 'follow_up' ? 'follow_up' : 'inquiry';
    const channel = owner === 'follow_up' ? config.slackFollowUpChannel : config.slackInquiryChannel;
    if (!text(channel).trim()) throw new Error(`Missing Slack ${owner === 'follow_up' ? 'follow-up' : 'inquiry'} channel`);
    return { route: owner, channel };
  }
  if (config.twoChannelRoutingEnabled === true) {
    if (cardKind === 'follow_up_task') {
      if (!text(config.slackFollowUpChannel).trim()) throw new Error('Missing Slack follow-up channel');
      return { route: 'follow_up', channel: config.slackFollowUpChannel };
    }
    // 2채널 운영에서는 inquiry_case뿐 아니라 card_kind 없는 카드(브리지 실패 카드 등)도
    // 전부 카카오톡문의로 보낸다 — agent 채널은 자동 카드의 목적지가 아니다 (2026-08-08 방침).
    if (!text(config.slackInquiryChannel).trim()) throw new Error('Missing Slack inquiry channel');
    return { route: 'inquiry', channel: config.slackInquiryChannel };
  }
  const route = explicitFollowUpRoute(row);
  const channels = {
    ...DEFAULT_SLACK_CHANNELS,
    ...(config.slackChannels || {})
  };
  return {
    route,
    channel: channels[route] || DEFAULT_SLACK_CHANNELS.schedule
  };
}

function formatSlackCalculationBlock(row = {}) {
  const calc = row.payload?.operational_calculation;
  if (!calc?.lines?.length) return '';
  const lines = [];
  for (const line of calc.lines) {
    const raw = text(line);
    const label = raw.split(':')[0].replace(/^거래\s+/, '거래 ').slice(0, 34);
    const amount = raw.match(/VAT\s*포함\s*([\d,]+원)/)?.[1] || raw.match(/([\d,]+원)/)?.[1] || '';
    const unresolved = raw.match(/미계산\s*([^/]+)/)?.[1]?.trim() || '';
    const compact = [
      label,
      amount,
      unresolved ? `확인 ${unresolved}` : ''
    ].filter(Boolean).join(' · ');
    lines.push(`🧾 ${escapeSlackText(compact || raw.slice(0, 70))}`);
  }
  if (calc.totalVatIncluded) {
    lines.push(`💰 합계 VAT 포함 ${formatMoney(calc.totalVatIncluded)}`);
  }
  return lines.filter(Boolean).slice(0, 4).join('\n').trim();
}

function formatSlackRecommendation(row = {}) {
  const calc = row.payload?.operational_calculation;
  const lines = [];
  if (calc?.lines?.length) {
    lines.push('1. 🧾 계산 금액과 파일 금액 대조');
    if (calc.unresolved?.length) {
      lines.push(`2. 🔎 미계산 항목 확인: ${calc.unresolved.join(', ')}`);
      lines.push('3. 📤 확인된 파일만 고객에게 발송');
    } else {
      lines.push('2. 📤 금액이 맞으면 파일 발송');
      lines.push('3. ✅ 발송 후 완료 처리');
    }
  }
  const original = mobileBulletsForSlack(row.recommended_action, { limit: calc?.lines?.length ? 1 : 3, maxLine: 48, icon: '▫️' });
  if (original) lines.push(original);
  return lines.join('\n\n') || mobileBulletsForSlack(row.recommended_action, { limit: 3, maxLine: 48, icon: '▫️' });
}

function cleanSlackBriefText(value = '') {
  return text(value)
    .replace(/\s+/g, ' ')
    .replace(/^고객[이가은는을\s]*/g, '')
    .replace(/^카카오(?:\s*화면)?[:：]?\s*/g, '')
    .replace(/^확인요청\s*(?:조회|결과)?[:：]?\s*/g, '')
    .replace(/했습니다\.?$/g, '')
    .replace(/합니다\.?$/g, '')
    .trim();
}

function cleanSlackChatText(value = '') {
  return text(value)
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanEvidenceChatBody(value = '') {
  return cleanSlackChatText(value)
    .replace(/^카카오\s*(?:화면|최신)?[:：]?\s*/g, '')
    .replace(/^(?:최신\s*)?고객\s*메시지[:：]?\s*/g, '')
    .replace(/^고객(?:이|은|는)?\s*/g, '')
    .replace(/^직전\s*직원\s*답변[:：]?\s*/g, '')
    .replace(/^직원\s*(?:최신|직전)?\s*답변(?:\s*이후)?[:：]?\s*/g, '')
    .replace(/^[\"'“”‘’]+|[\"'“”‘’]+$/g, '')
    .replace(/\s+오[전후]\s*\d{1,2}:\d{2}$/g, '')
    .trim();
}

function evidenceChatMessages(row = {}) {
  const evidence = Array.isArray(row.evidence) ? row.evidence.map(text).filter(Boolean) : [];
  return evidence.map((item) => {
    const isStaff = /^(?:직전\s*)?직원\s*(?:최신|직전)?\s*답변[:：]|^직전\s*직원\s*답변[:：]|^(?:빌리지|김준영|최재형).{0,20}답변[:：]/.test(item);
    const isCustomer = /최신 고객 메시지|카카오 화면:\s*고객|고객 최종 양식|고객이 예약|고객이 ['"“”]|고객이 .*(?:보냄|공유|요청|문의|전송)/.test(item);
    if (!isStaff && !isCustomer) return null;
    const body = cleanEvidenceChatBody(item);
    if (!body) return null;
    return { sender: isStaff ? '직원' : '고객', message: body };
  }).filter(Boolean).slice(-4);
}

function latestCustomerChatText(row = {}) {
  const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
  const messages = Array.isArray(payload.visible_messages_used) ? payload.visible_messages_used : [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (slackSpeakerLabel(message?.sender) !== '고객') continue;
    const body = cleanSlackChatText(message?.message);
    if (body) return body;
  }
  const evidenceCustomer = evidenceChatMessages(row)
    .reverse()
    .find((message) => slackSpeakerLabel(message?.sender) === '고객');
  return cleanSlackChatText(payload.latest_customer_message_cluster || evidenceCustomer?.message || '');
}

function compactSheetRequestLine(row = {}) {
  const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
  const request = payload.sheet_request && typeof payload.sheet_request === 'object' ? payload.sheet_request : null;
  if (!request) return '';
  const period = [
    request.반출일,
    request.반출시간,
    request.반납일 ? '~' : '',
    request.반납일,
    request.반납시간
  ].map(text).filter(Boolean).join(' ').replace(/\s+~\s+/g, '~').trim();
  const equipment = Array.isArray(request.장비)
    ? request.장비
      .map((item) => {
        const name = text(item?.이름 || item?.name || item?.item);
        if (!name) return '';
        const qty = text(item?.수량 || item?.quantity || item?.qty);
        return `${name}${qty ? ` x${qty}` : ''}`;
      })
      .filter(Boolean)
      .slice(0, 3)
      .join(', ')
    : text(request.장비or세트명 || request.equipment || request.item);
  return [period, equipment].filter(Boolean).join(' · ');
}

function availabilityStatusLabel(status = '') {
  if (status === 'available') return '전체 가용';
  if (status === 'warning') return '확인 필요';
  if (status === 'unavailable') return '불가/가용0';
  return '결과 미확인';
}

function availabilityProblemRank(row = {}) {
  const combined = `${row.result || ''} ${row.detail || ''}`.normalize('NFKC');
  if (/(❌|가용\s*0|가용0|사용\s*중|전량\s*사용|불가)/.test(combined)) return 0;
  if (/(⚠️|❓|부족|겹침|모델\s*선택|확인\s*필요|미등록)/.test(combined)) return 1;
  if (/(✅|가용\s*[1-9]\d*)/.test(combined)) return 2;
  return 3;
}

function formatAvailabilityRowForSlack(row = {}) {
  const name = text(row.equipment || row.name || row.item || '장비명 미확인');
  const qty = text(row.quantity || row.qty);
  const result = text(row.result || '결과 없음');
  const detail = text(row.detail);
  const line = `${name}${qty ? ` x${qty}` : ''}: ${result}${detail ? ` · ${detail}` : ''}`;
  return splitLongMobileLine(line, 68).slice(0, 1).join('');
}

function formatSlackAvailabilityBriefLines(row = {}) {
  const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
  const availability = payload.sheet_availability && typeof payload.sheet_availability === 'object'
    ? payload.sheet_availability
    : null;
  if (!availability) return [];
  const rows = Array.isArray(availability.results) ? availability.results : [];
  const header = [
    availability.reqID ? availability.reqID : 'RQ 미확인',
    availability.duplicate ? '기존 중복' : '',
    availabilityStatusLabel(availability.status)
  ].filter(Boolean).join(' · ');
  const resultLines = rows
    .slice()
    .sort((a, b) => availabilityProblemRank(a) - availabilityProblemRank(b))
    .map(formatAvailabilityRowForSlack)
    .filter(Boolean);
  const visible = resultLines.slice(0, 3);
  if (resultLines.length > visible.length) visible.push(`외 ${resultLines.length - visible.length}개`);
  return [header, ...visible];
}

function compactSheetRequestParts(row = {}) {
  const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
  const request = payload.sheet_request && typeof payload.sheet_request === 'object' ? payload.sheet_request : null;
  const evidence = Array.isArray(row.evidence) ? row.evidence.map(text).filter(Boolean).join('\n') : '';
  let period = '';
  let equipment = '';

  if (request) {
    period = [
      request.반출일,
      request.반출시간,
      request.반납일 ? '~' : '',
      request.반납일,
      request.반납시간
    ].map(text).filter(Boolean).join(' ').replace(/\s+~\s+/g, ' ~ ').trim();
    if (Array.isArray(request.장비)) {
      const items = request.장비
        .map((item) => {
          const name = text(item?.이름 || item?.name || item?.item);
          if (!name) return '';
          const qty = text(item?.수량 || item?.quantity || item?.qty);
          return `${name}${qty ? ` x${qty}` : ''}`;
        })
        .filter(Boolean);
      equipment = [
        items.slice(0, 4).join(', '),
        items.length > 4 ? `외 ${items.length - 4}개` : ''
      ].filter(Boolean).join(', ');
    } else {
      equipment = text(request.장비or세트명 || request.equipment || request.item);
    }
  }

  if (!period) period = evidence.match(/기간:\s*([^\n]+)/)?.[1]?.trim() || '';
  if (!equipment) equipment = evidence.match(/장비:\s*([^\n]+)/)?.[1]?.trim() || '';
  return { period, equipment };
}

function formatSlackEquipmentPeriodBlock(row = {}, { includeEquipment = true } = {}) {
  const { period, equipment } = compactSheetRequestParts(row);
  const lines = [];
  if (includeEquipment && equipment) lines.push(`장비: ${equipment}`);
  if (period) lines.push(`기간: ${period}`);
  return lines.map((line) => truncateSlackText(line, 320)).join('\n');
}

export function buildInquiryCaseRow(decision = {}, job = {}, sourceRows = []) {
  const rows = (Array.isArray(sourceRows) ? sourceRows : []).filter(Boolean);
  const roomKey = text(job.room_key || job.roomKey || job.payload?.roomKey || rows[0]?.room_key).slice(0, 240);
  const customerName = text(
    decision?.customer?.name
    || job.customer_name
    || rows.find((row) => text(row?.customer_name).trim())?.customer_name
  ).slice(0, 120);
  if (!roomKey || !customerName) return null;

  const summaries = rows.map((row) => text(row.summary).trim()).filter(Boolean);
  const actions = rows.map((row) => text(row.recommended_action).trim()).filter(Boolean);
  const drafts = [
    ...rows.map((row) => text(row.suggested_reply_draft).trim()),
    text(decision?.reply_decision?.text).trim(),
    text(decision?.suggested_reply_draft).trim()
  ].filter(Boolean);
  const evidence = rows.flatMap((row) => Array.isArray(row.evidence) ? row.evidence.map(text).filter(Boolean) : []);
  const latestCluster = text(decision.latest_customer_message_cluster || job.previewText || job.preview_text).slice(0, 3000);
  const conversationKey = inquiryConversationKey({ room_key: roomKey, customer_name: customerName });
  const priorityOrder = { urgent: 0, high: 1, normal: 2, low: 3 };
  const priority = rows.reduce((best, row) => (
    (priorityOrder[row.priority] ?? 2) < (priorityOrder[best] ?? 2) ? row.priority : best
  ), 'normal');

  return {
    follow_up_key: conversationKey,
    source: 'kakao_ai_worker',
    job_id: isUuid(text(job.id || job.jobId)) ? text(job.id || job.jobId) : null,
    room_key: roomKey,
    customer_name: customerName,
    type: 'customer_inquiry',
    priority,
    status: 'open',
    title: `${customerName} 카카오톡 문의`,
    summary: latestCluster || summaries[0] || text(decision.reason).slice(0, 3000),
    recommended_action: Array.from(new Set(actions)).slice(0, 3).join('\n'),
    suggested_reply_draft: drafts[0] || '',
    evidence: Array.from(new Set(evidence)).slice(0, 12),
    blocking_reason: null,
    due_hint: rows.map((row) => row.due_hint).find(Boolean) || null,
    decision_classification: text(decision.classification).slice(0, 80),
    decision_confidence: text(decision.confidence).slice(0, 80),
    payload: {
      card_kind: 'inquiry_case',
      case_id: randomUUID(),
      inquiry_conversation_key: conversationKey,
      latest_customer_message_cluster: latestCluster,
      latest_staff_message: text(decision.latest_staff_message).slice(0, 1000),
      business_tags: Array.from(new Set(rows.map((row) => text(row.type)).filter(Boolean))),
      source_follow_up_keys: rows.map((row) => text(row.follow_up_key)).filter(Boolean)
    }
  };
}

export function buildCanonicalFollowUpCases(decision = {}, job = {}, rows = [], options = {}) {
  const sourceRows = (Array.isArray(rows) ? rows : []).filter(Boolean);
  const inquiryBase = buildInquiryCaseRow(decision, job, sourceRows);
  if (!inquiryBase) return [];
  const replyDecision = decision?.reply_decision && typeof decision.reply_decision === 'object'
    ? decision.reply_decision
    : {};
  const replyMode = text(
    replyDecision.replyMode
    || replyDecision.reply_mode
    || decision.reply_intent
  ).trim().toLowerCase().replace(/-/g, '_');
  const explicitReplyRequired = decision.reply_required === true
    || decision.requires_reply === true
    || replyDecision.reply_required === true
    || replyDecision.requiresReply === true
    || replyDecision.requires_reply === true
    || sourceRows.some((row) => (
      row?.reply_required === true
      || row?.requires_reply === true
      || row?.payload?.reply_required === true
      || row?.payload?.requires_reply === true
      || text(row?.type).trim() === 'reply_needed'
    ));
  const requiresReply = ['auto_send', 'draft_only', 'reply_required', 'required'].includes(replyMode)
    || (replyMode !== 'no_reply' && explicitReplyRequired);
  if (!sourceRows.length && !requiresReply
    && replyDecision.shouldCreateTask !== true && replyDecision.should_create_task !== true
    && decision.owner_review_required !== true && decision.ownerReviewRequired !== true) return [];
  const replyIntent = replyMode || (explicitReplyRequired ? 'reply_required' : 'no_reply');
  const coreFacts = Array.from(new Set(sourceRows.flatMap((row) => (
    Array.isArray(row?.evidence) ? row.evidence.map((value) => text(value).trim()).filter(Boolean) : []
  )))).slice(0, 2);
  const p0Source = sourceRows.find((row) => text(row?.payload?.alert_level || row?.payload?.alertLevel).trim() === 'p0');
  const lifecycle = buildFollowUpCaseLifecycle({
    conversationKey: inquiryBase.payload.inquiry_conversation_key,
    requestGroupKey: text(decision.request_group_key || job.payload?.request_group_key),
    rows: sourceRows.map((row) => ({
      ...row,
      payload: {
        ...(row.payload || {}),
        action_family: actionFamilyForFollowUp(row),
        business_object_key: businessObjectKeyForFollowUp(row)
      }
    })),
    requiresReply
  });
  return [{
    ...inquiryBase,
    type: lifecycle.owner_channel === 'follow_up' ? 'follow_up_case' : 'customer_inquiry',
    follow_up_key: lifecycle.case_key,
    payload: {
      ...inquiryBase.payload,
      card_kind: 'follow_up_case',
      ...lifecycle,
      reply_intent: replyIntent,
      auto_reply_sent: options.autoReplySent === true,
      ai_judgment: text(decision.reason || replyDecision.reason || inquiryBase.recommended_action || inquiryBase.summary).slice(0, 1000),
      core_facts: coreFacts,
      ...(p0Source ? {
        alert_level: 'p0',
        alert_reason: text(p0Source.payload?.alert_reason || p0Source.payload?.alertReason).slice(0, 1000)
      } : { alert_level: 'none' })
    }
  }];
}

export async function upsertFollowUpCaseRows(config = {}, rows = []) {
  const table = encodeURIComponent(config.followUpTable || 'ai_follow_up_items');
  const result = { rows: [], inserted: 0, updated: 0 };
  for (const row of Array.isArray(rows) ? rows : []) {
    const inserted = await supabaseFetch(config, `${table}?on_conflict=follow_up_key`, {
      method: 'POST',
      headers: supabaseHeaders(config, 'resolution=ignore-duplicates,return=representation'),
      body: JSON.stringify([row])
    });
    const insertedRow = Array.isArray(inserted) ? inserted[0] : inserted;
    if (insertedRow?.id) {
      result.rows.push(insertedRow);
      result.inserted += 1;
      continue;
    }

    let existingRows = await supabaseFetch(config, [
      `${table}?select=*`,
      `follow_up_key=eq.${encodeURIComponent(row.follow_up_key)}`,
      'limit=1'
    ].join('&'), { headers: supabaseHeaders(config) });
    let existing = Array.isArray(existingRows) ? existingRows[0] : null;
    if (!existing?.id) throw new Error(`atomic follow-up case conflict could not be read: ${row.follow_up_key}`);
    if (['done', 'dismissed'].includes(text(existing.status))) {
      result.rows.push(existing);
      continue;
    }

    let patchedRow = null;
    for (let attempt = 0; attempt < 3 && existing?.id; attempt += 1) {
      const lifecycle = mergeFollowUpCaseLifecycle(existing.payload || {}, row.payload || {}, {
        existingContent: existing,
        incomingContent: row
      });
      const payload = {
        ...lifecycle,
        case_id: existing.payload?.case_id || row.payload?.case_id || randomUUID()
      };
      const patch = { ...row, payload };
      delete patch.id;
      const expectedStateVersion = Number(existing.payload?.state_version || 1);
      const patched = await supabaseFetch(config, [
        `${table}?id=eq.${encodeURIComponent(existing.id)}`,
        `payload->>state_version=eq.${expectedStateVersion}`
      ].join('&'), {
        method: 'PATCH',
        headers: supabaseHeaders(config, 'return=representation'),
        body: JSON.stringify(patch)
      });
      patchedRow = Array.isArray(patched) ? patched[0] : patched;
      if (patchedRow?.id) break;
      existingRows = await supabaseFetch(config, [
        `${table}?select=*`,
        `follow_up_key=eq.${encodeURIComponent(row.follow_up_key)}`,
        'limit=1'
      ].join('&'), { headers: supabaseHeaders(config) });
      existing = Array.isArray(existingRows) ? existingRows[0] : null;
    }
    if (!patchedRow?.id) throw new Error(`follow-up case merge conflict did not converge: ${row.follow_up_key}`);
    result.rows.push(patchedRow);
    result.updated += 1;
  }
  return result;
}

export function splitInquiryAndManualFollowUps(decision = {}, job = {}, rows = []) {
  const sourceRows = (Array.isArray(rows) ? rows : []).filter(Boolean);
  const inquiry = buildInquiryCaseRow(decision, job, sourceRows);
  const tasks = sourceRows.map((row) => {
    const actionFamily = actionFamilyForFollowUp(row);
    if (!actionFamily) return null;
    return {
      ...row,
      payload: {
        ...(row.payload && typeof row.payload === 'object' ? row.payload : {}),
        card_kind: 'follow_up_task',
        requires_human_action: true,
        action_family: actionFamily,
        business_object_key: businessObjectKeyForFollowUp(row)
      }
    };
  }).filter(Boolean);
  return { inquiry, tasks };
}

export async function upsertInquiryCaseRow(config = {}, row = {}) {
  if (!row?.room_key || !row?.customer_name) return { row: null, inserted: false, updated: false };
  const table = encodeURIComponent(config.followUpTable || 'ai_follow_up_items');
  const query = [
    'select=*',
    'type=eq.customer_inquiry',
    `room_key=eq.${encodeURIComponent(row.room_key)}`,
    'status=not.in.(done,dismissed)',
    'order=updated_at.desc',
    'limit=50'
  ].join('&');
  const candidates = await supabaseFetch(config, `${table}?${query}`, {
    headers: supabaseHeaders(config)
  });
  const identity = inquiryConversationKey(row);
  const existing = (Array.isArray(candidates) ? candidates : [])
    .find((candidate) => inquiryConversationKey(candidate) === identity);

  if (existing?.id) {
    const existingPayload = existing.payload && typeof existing.payload === 'object' ? existing.payload : {};
    const incomingPayload = row.payload && typeof row.payload === 'object' ? row.payload : {};
    const patch = {
      ...row,
      follow_up_key: existing.follow_up_key || row.follow_up_key,
      status: 'open',
      payload: {
        ...existingPayload,
        ...incomingPayload,
        case_id: existingPayload.case_id || incomingPayload.case_id || randomUUID(),
        ...(existingPayload.slack_delivery ? { slack_delivery: existingPayload.slack_delivery } : {}),
        ...(existingPayload.critical_delivery ? { critical_delivery: existingPayload.critical_delivery } : {}),
        ...(text(existingPayload.alert_level).trim() === 'p0' ? {
          alert_level: 'p0',
          alert_reason: text(existingPayload.alert_reason).slice(0, 1000)
        } : {})
      }
    };
    delete patch.id;
    const updatedRows = await supabaseFetch(config, `${table}?id=eq.${encodeURIComponent(existing.id)}`, {
      method: 'PATCH',
      headers: supabaseHeaders(config, 'return=representation'),
      body: JSON.stringify(patch)
    });
    return { row: Array.isArray(updatedRows) ? updatedRows[0] : updatedRows, inserted: false, updated: true };
  }

  const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
  const insertRow = {
    ...row,
    payload: { ...payload, case_id: payload.case_id || randomUUID(), card_kind: 'inquiry_case' }
  };
  const insertedRows = await supabaseFetch(config, table, {
    method: 'POST',
    headers: supabaseHeaders(config, 'return=representation'),
    body: JSON.stringify([insertRow])
  });
  return { row: Array.isArray(insertedRows) ? insertedRows[0] : insertedRows, inserted: true, updated: false };
}

export async function upsertManualFollowUpRows(config = {}, rows = [], caseId = '') {
  const table = encodeURIComponent(config.followUpTable || 'ai_follow_up_items');
  const results = [];
  let inserted = 0;
  let updated = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
    const linked = {
      ...row,
      status: 'open',
      payload: { ...payload, card_kind: 'follow_up_task', case_id: caseId }
    };
    const followUpKey = followUpTaskIdentity(linked, caseId);
    if (!followUpKey) continue;
    linked.follow_up_key = followUpKey;
    const existingRows = await supabaseFetch(config, `${table}?select=*&follow_up_key=eq.${encodeURIComponent(followUpKey)}&status=not.in.(done,dismissed)&limit=1`, {
      headers: supabaseHeaders(config)
    });
    const existing = Array.isArray(existingRows) ? existingRows[0] : null;
    if (existing?.id) {
      const existingPayload = existing.payload && typeof existing.payload === 'object' ? existing.payload : {};
      linked.payload = {
        ...existingPayload,
        ...linked.payload,
        ...(existingPayload.slack_delivery ? { slack_delivery: existingPayload.slack_delivery } : {}),
        ...(existingPayload.critical_delivery ? { critical_delivery: existingPayload.critical_delivery } : {}),
        ...(text(existingPayload.alert_level).trim() === 'p0' ? {
          alert_level: 'p0',
          alert_reason: text(existingPayload.alert_reason).slice(0, 1000)
        } : {})
      };
      const patched = await supabaseFetch(config, `${table}?id=eq.${encodeURIComponent(existing.id)}`, {
        method: 'PATCH',
        headers: supabaseHeaders(config, 'return=representation'),
        body: JSON.stringify(linked)
      });
      results.push(Array.isArray(patched) ? patched[0] : patched);
      updated += 1;
    } else {
      const posted = await supabaseFetch(config, table, {
        method: 'POST',
        headers: supabaseHeaders(config, 'return=representation'),
        body: JSON.stringify([linked])
      });
      results.push(Array.isArray(posted) ? posted[0] : posted);
      inserted += 1;
    }
  }
  return { rows: results.filter(Boolean), inserted, updated };
}

function followUpDeliverySlotKey(row = {}) {
  const customer = conversationCustomerKey(row.customer_name || row.customerName);
  const room = normalizeKeyPart(row.room_key || row.roomKey, 120);
  const route = explicitFollowUpRoute(row);
  const type = stableFollowUpType(row);
  if (!customer || customer === 'unknown' || !room || room === 'unknown') return '';
  if (!AI_FOLLOW_UP_ROUTES.has(route) || !type || type === 'unknown') return '';
  return ['delivery', room, customer, route, type].join(':');
}

function followUpAiTopicIdentity(row = {}) {
  const customer = conversationCustomerKey(row.customer_name || row.customerName);
  const room = normalizeKeyPart(row.room_key || row.roomKey, 120);
  const route = explicitFollowUpRoute(row);
  const taskKey = explicitFollowUpTaskKey(row);
  if (!customer || customer === 'unknown') return '';
  if (!AI_FOLLOW_UP_ROUTES.has(route) || !taskKey || taskKey === 'unknown') return '';
  return ['ai-topic', room === 'unknown' ? '' : room, customer, route, taskKey].join(':');
}

function sameFollowUpCardIdentity(left = {}, right = {}) {
  const leftSlot = followUpDeliverySlotKey(left);
  const rightSlot = followUpDeliverySlotKey(right);
  if (leftSlot && leftSlot === rightSlot) return true;
  const leftTopic = followUpAiTopicIdentity(left);
  const rightTopic = followUpAiTopicIdentity(right);
  return Boolean(leftTopic && leftTopic === rightTopic);
}

function conciseSlackActionLine(row = {}) {
  if (isSlackFailureCard(row)) {
    return '카카오에서 고객명과 마지막 요청을 확인하고 처리 여부 결정';
  }
  const calc = row.payload?.operational_calculation;
  if (calc?.unresolved?.length) return `미확인 항목 확인: ${calc.unresolved.slice(0, 2).join(', ')}`;
  if (calc?.lines?.length) return '계산 금액 대조 후 파일 발송';
  const availability = row.payload?.sheet_availability;
  if (availability) {
    if (availability.status === 'available') return '가능 안내 후 예약 진행 여부 확인';
    if (availability.status === 'warning') return '경고/부족 항목 확인 후 대안 또는 추가확인 안내';
    if (availability.status === 'unavailable') return '불가 항목 확인 후 대체 일정/장비 안내';
    const detailed = text(row.recommended_action)
      .replace(/확인요청\s*RQ-\d{6}-\d{3}\s*/gi, '')
      .replace(/\bRQ-\d{6}-\d{3}\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (detailed && !/^가용 결과 확인 후 답변$/.test(detailed)) return truncateSlackText(detailed, 180);
    return 'RQ I/J 결과 재확인 후 안내';
  }
  const type = String(row.type || '');
  if (['quote_send', 'contract_document'].includes(type)) return '서류/파일 확인 후 발송';
  if (type === 'tax_invoice') return '세금계산서 정보 확인 후 발행';
  if (type === 'payment_check') return '입금/결제 상태 확인';
  if (['reservation_review', 'schedule_check', 'sheet_duplicate_check'].includes(type)) return '가용 결과 확인 후 답변';
  if (type === 'price_review') return '가격 계산 후 답변';
  if (type === 'return_extension') return '반납/연장 변경 확인 후 답변';
  if (type === 'damage_repair') return '파손/수리 상태 확인';
  if (type === 'reply_needed') return '짧게 답변';
  return cleanSlackBriefText(row.recommended_action).slice(0, 80);
}

function priorityLabelForSlack(priority = '') {
  if (priority === 'urgent') return '긴급';
  if (priority === 'high') return '중요';
  if (priority === 'normal') return '보통';
  if (priority === 'low') return '낮음';
  return text(priority || '보통');
}

function formatSlackProblemBlock(row = {}) {
  if (isSlackFailureCard(row)) return '카카오 자동 처리가 완료되지 않아 사람 확인이 필요합니다.';
  const availability = row.payload?.sheet_availability;
  if (availability) {
    const lines = [];
    if (availability.duplicate) lines.push('기존 확인요청에서 읽은 가용확인 결과입니다.');
    if (availability.status === 'available') lines.push('요청 일정은 전체 가용으로 확인됐습니다.');
    else if (availability.status === 'warning') lines.push('일부 항목에 겹침/부족/확인 필요가 있습니다.');
    else if (availability.status === 'unavailable') lines.push('불가 또는 가용0 항목이 있습니다.');
    else lines.push('가용확인 결과 판독이 필요합니다.');
    return lines.join('\n');
  }
  const summaryLines = splitReadableClauses(row.summary || row.title, 3)
    .map(cleanSlackBriefText)
    .filter((line) => line && !/^(카카오 화면|확인요청 조회|세트마스터 조회|계약마스터|스케줄상세)/.test(line));
  const lines = [];
  for (const line of summaryLines) {
    if (!lines.some((existing) => existing.includes(line) || line.includes(existing))) {
      lines.push(line);
    }
  }
  return lines.slice(0, 4).map((line) => truncateSlackText(line, 360)).join('\n');
}

function isSlackFailureCard(row = {}) {
  const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
  const technical = `${row.summary || ''} ${row.blocking_reason || ''}`;
  return Boolean(payload.failure_kind)
    || /worker exited|Hermes decision|file:\/\/\/|at async\s|Error:\s/i.test(technical);
}

function safeSlackCustomerName(row = {}) {
  const customer = text(row.customer_name || '').replace(/\s+/g, ' ').trim();
  if (!customer) return '고객명 확인 필요';
  const looksLikeMessage = customer.length > 24
    || /[.!?]/.test(customer)
    || /(감사합니다|접수했습니다|바꿔\s*드리겠습니다|안내\s*드리겠습니다|처리해\s*드렸습니다)/.test(customer);
  return looksLikeMessage ? '고객명 확인 필요' : customer;
}

function formatSlackCardTitle(row = {}, typeLabel = '') {
  const customer = safeSlackCustomerName(row);
  const task = typeLabel || cleanSlackBriefText(row.title || '') || '후속처리';
  return `${customer} · ${task}`.slice(0, 150);
}

function formatSlackBriefSummary(row = {}, { typeLabel = '', priorityLabel = '' } = {}) {
  const availabilityLines = formatSlackAvailabilityBriefLines(row);
  const equipmentPeriod = formatSlackEquipmentPeriodBlock(row, { includeEquipment: availabilityLines.length <= 1 });
  const action = conciseSlackActionLine(row);
  // The task type is already in the card header. Repeating it here makes both
  // the card and the mobile notification harder to scan.
  const statusLines = [
    priorityLabel || priorityLabelForSlack(row.priority),
    availabilityLines[0] || ''
  ].filter(Boolean);
  const detailLines = [
    equipmentPeriod,
    ...availabilityLines.slice(1, 5).map((line) => `결과: ${line}`)
  ].filter(Boolean);
  const sections = [
    statusLines.length ? `⚠️ 현재 상태\n${statusLines.join('\n')}` : '',
    `🧩 처리 내용\n${formatSlackProblemBlock(row) || '내용 확인 필요'}`,
    detailLines.length ? `🎒 장비 / 📅 기간\n${detailLines.join('\n')}` : '',
    action ? `➡️ 내가 할 일\n${truncateSlackText(action, 360)}` : ''
  ];
  return sections.filter(Boolean).join('\n\n');
}

function slackSpeakerLabel(sender = '') {
  const value = text(sender);
  if (/빌리지|김준영|최재형|직원|챗봇|상담원|매니저/.test(value)) return '직원';
  return '고객';
}

function formatSlackRecentChat(row = {}) {
  const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
  const messages = Array.isArray(payload.visible_messages_used)
    ? payload.visible_messages_used
    : [];
  const displayMessages = messages.length ? messages : evidenceChatMessages(row);
  const lines = displayMessages
    .filter((message) => slackSpeakerLabel(message?.sender) === '고객')
    .map((message) => {
      const body = cleanSlackChatText(message?.message).replace(/\n+/g, ' / ');
      if (!body) return '';
      return truncateSlackText(body, 320);
    })
    .filter(Boolean)
    .slice(-1);
  if (lines.length) return lines[0];
  const latest = cleanSlackChatText(payload.latest_customer_message_cluster || '');
  if (latest) return truncateSlackText(latest, 320);
  return '';
}

function slackNotificationAction(row = {}) {
  if (isSlackFailureCard(row)) return '카카오에서 고객명과 마지막 요청을 확인하고 처리 여부 결정';
  if (row.payload?.sheet_availability || row.payload?.operational_calculation) return conciseSlackActionLine(row);
  const explicit = cleanSlackBriefText(row.recommended_action || '');
  return truncateSlackText(explicit || conciseSlackActionLine(row) || '처리 내용 확인', 140);
}

function slackNotificationTypeLabel(type = '') {
  const labels = {
    reply_needed: '답변',
    quote_send: '견적',
    tax_invoice: '세무증빙',
    schedule_check: '일정',
    reservation_review: '예약',
    price_review: '가격',
    payment_check: '결제',
    contract_document: '서류',
    return_extension: '반납변경',
    damage_repair: '파손수리',
    sheet_duplicate_check: '시트확인',
    completed_log: '완료'
  };
  return labels[type] || '확인';
}

function compactSlackNotificationAction(row = {}) {
  const action = slackNotificationAction(row);
  if (isSlackFailureCard(row)) return '고객·요청 확인';
  if (/가용|예약\s*가능|가능\s*여부/.test(action)) return '장비 가용 확인 후 안내';
  if (/입금|결제/.test(action)) return '입금·결제 확인';
  if (/견적/.test(action)) return '견적 확인 후 처리';
  if (/세금계산서|증빙/.test(action)) return '증빙 확인 후 처리';
  if (/반납|연장/.test(action)) return '반납·변경 확인';
  if (/파손|수리/.test(action)) return '파손·수리 확인';
  if (/발송|전송/.test(action)) return '발송 여부 확인';
  return truncateSlackText(action, 18);
}

const MANUAL_ACTION_PRESENTATION = {
  invoice_issue: { label: '세금계산서', fallback: '세금계산서를 발행하세요.' },
  reservation_change: { label: '예약 변경', fallback: '예약 일정 또는 장비를 변경하세요.' },
  payment_reconcile: { label: '입금·결제 확인', fallback: '정산 내역에서 결제를 확인하세요.' },
  inventory_check: { label: '장비 확인', fallback: '재고 또는 호환 여부를 확인하세요.' },
  document_approval: { label: '견적·서류 확인', fallback: '문서 내용과 발송 여부를 확인하세요.' }
};

function taskObjectLabel(row = {}) {
  const rawDeclared = text(row.payload?.business_object_key || row.business_object_key).normalize('NFKC').trim();
  const businessWrapped = /^business:/i.test(rawDeclared);
  const declared = businessWrapped ? rawDeclared.replace(/^business:/i, '') : rawDeclared;
  const declaredObject = declared.match(/^(trade|request|equipment|task):([0-9a-z가-힣._/-]{1,80})$/i);
  if (declaredObject) {
    const [, kind, identifier] = declaredObject;
    const labels = { trade: '', request: '요청 ', equipment: '장비 ', task: '업무 ' };
    return `${labels[kind.toLowerCase()]}${identifier}`;
  }
  if (businessWrapped && /^[0-9a-z가-힣._/-]{1,80}$/i.test(declared)) return `업무 ${declared}`;
  const tradeId = [declared, row.title, row.summary].join(' ').match(/\b\d{6}-\d{3}\b/)?.[0];
  const customer = text(row.customer_name || '').trim() ? safeSlackCustomerName(row) : '';
  return tradeId || customer || '업무 대상 확인';
}

function essentialSlackFacts(row = {}, { exclude = () => false } = {}) {
  const internal = /(?:file:\/\/|[A-Z]:\\|\.mjs:\d+|stack trace|worker exited|Agent 호출|Hermes decision|RQ 내부)/i;
  const candidates = [
    ...(Array.isArray(row.evidence) ? row.evidence : []),
    ...(Array.isArray(row.payload?.operational_calculation?.lines) ? row.payload.operational_calculation.lines : [])
  ];
  return Array.from(new Set(candidates
    .filter((value) => !exclude(value))
    .map((value) => cleanSlackBriefText(value))
    .filter((value) => value && !internal.test(value))))
    .slice(0, 2)
    .map((value) => truncateSlackText(value, 120));
}

export function buildSlackManualTaskMessage(row = {}, options = {}) {
  const route = options.route || routeFollowUpToSlack(row, options.config || {});
  const family = actionFamilyForFollowUp(row);
  const presentation = MANUAL_ACTION_PRESENTATION[family] || { label: '업무 확인', fallback: '업무 내용 확인 필요' };
  const action = truncateSlackText(cleanSlackBriefText(row.recommended_action) || presentation.fallback, 180);
  const facts = essentialSlackFacts(row).slice(0, 2);
  const objectLabel = taskObjectLabel(row);
  const customerLabel = safeSlackCustomerName(row);
  const blocks = [
    { type: 'header', text: { type: 'plain_text', text: truncateSlackPlainText(`${presentation.label} · ${objectLabel}`, 150), emoji: true } },
    {
      type: 'context',
      elements: [{ type: 'mrkdwn', text: `*고객* ${truncateSlackText(customerLabel, 50)}  ·  *대상* ${truncateSlackText(objectLabel, 80)}` }]
    },
    { type: 'section', text: { type: 'mrkdwn', text: `*내가 할 일*\n${action}` } }
  ];
  if (facts.length) {
    blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: facts.join('  ·  ') }] });
  }
  blocks.push({
    type: 'actions',
    elements: [
      { type: 'button', text: { type: 'plain_text', text: '진행중' }, action_id: 'village_followup_status_in_progress', value: String(row.id || '') },
      { type: 'button', text: { type: 'plain_text', text: '완료' }, action_id: 'village_followup_status_done', value: String(row.id || '') },
      { type: 'button', text: { type: 'plain_text', text: '무시' }, style: 'danger', action_id: 'village_followup_status_dismissed', value: String(row.id || '') }
    ]
  });
  return {
    channel: route.channel,
    text: truncateSlackFallbackText(`${presentation.label} · ${objectLabel} 처리 필요`, 40),
    blocks
  };
}

function inquiryLabel(row = {}) {
  const tag = Array.isArray(row.payload?.business_tags)
    ? row.payload.business_tags.map((value) => text(value).trim()).find(Boolean)
    : '';
  return slackTypeLabel(tag || row.decision_classification || row.type || 'customer_inquiry');
}

const INQUIRY_POINTER_TEXT = '카톡 채널 관리자에서 확인하세요';

function autoReplySent(row = {}) {
  return row?.payload?.auto_reply_sent === true;
}

function inquiryPointerLine(row = {}) {
  return `${autoReplySent(row) ? '✅ AI 자동응답 보냄' : '📩 AI 응답 없음'} · ${INQUIRY_POINTER_TEXT}`;
}

function kakaoManagerButton(config = {}, value = '') {
  return {
    type: 'button',
    text: { type: 'plain_text', text: '카톡 관리자 열기' },
    action_id: 'village_followup_open_kakao_manager',
    value,
    url: text(config.kakaoChannelManagerUrl).trim() || DEFAULT_KAKAO_CHANNEL_MANAGER_URL
  };
}

export function buildSlackInquiryMessage(row = {}, options = {}) {
  const route = options.route || routeFollowUpToSlack(row, options.config || {});
  const config = options.config || {};
  const value = String(row.id || '');
  const blocks = [
    { type: 'header', text: { type: 'plain_text', text: truncateSlackPlainText(`${safeSlackCustomerName(row)} · ${inquiryLabel(row)}`, 150), emoji: true } },
    { type: 'context', elements: [{ type: 'mrkdwn', text: inquiryPointerLine(row) }] },
    {
      type: 'actions',
      elements: [
        { type: 'button', text: { type: 'plain_text', text: '확인함' }, action_id: 'village_followup_status_done', value },
        kakaoManagerButton(config, value)
      ]
    }
  ];
  return {
    channel: route.channel,
    text: truncateSlackFallbackText(`${safeSlackCustomerName(row)} · ${inquiryLabel(row)} · ${autoReplySent(row) ? 'AI 응답됨' : '카톡 확인'}`, 40),
    blocks
  };
}

function followUpCaseActionValue(row = {}) {
  return JSON.stringify({ id: String(row.id || ''), state_version: Number(row.payload?.state_version || 0) });
}

function buildInternalActionCaseMessage({ row = {}, channel = '', steps = [], current, currentIndex = -1 } = {}) {
  const hasCurrent = Boolean(current);
  const progress = steps.length
    ? `${hasCurrent ? currentIndex + 1 : steps.length}/${steps.length}`
    : '0/0';
  const lateWork = text(row.payload?.owner_channel) === 'inquiry';
  const action = truncateSlackText(cleanSlackBriefText(current?.action || row.recommended_action) || '현재 후속 업무를 확인하세요.', 700);
  const blocks = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: truncateSlackPlainText(`${lateWork ? '후속업무 발생 · ' : ''}${safeSlackCustomerName(row)} · 내부 처리 ${progress}`, 150),
        emoji: true
      }
    },
    { type: 'section', text: { type: 'mrkdwn', text: `*현재 할 일 (${progress})*\n${action}` } }
  ];
  const facts = essentialSlackFacts(row).slice(0, 2);
  if (facts.length) blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: facts.join('  ·  ') }] });
  blocks.push({
    type: 'actions',
    elements: [
      { type: 'button', text: { type: 'plain_text', text: '진행중' }, action_id: 'village_followup_status_in_progress', value: followUpCaseActionValue(row) },
      { type: 'button', text: { type: 'plain_text', text: '단계 완료' }, style: 'primary', action_id: 'village_followup_step_done', value: followUpCaseActionValue(row) },
      { type: 'button', text: { type: 'plain_text', text: '무시' }, style: 'danger', action_id: 'village_followup_status_dismissed', value: followUpCaseActionValue(row) }
    ]
  });
  return {
    channel,
    text: truncateSlackFallbackText(`${lateWork ? '후속업무 발생 · ' : ''}${safeSlackCustomerName(row)} · 내부 처리 ${progress}`, 40),
    blocks
  };
}

function buildCustomerReplyCaseMessage({ row = {}, channel = '', config = {} } = {}) {
  const value = followUpCaseActionValue(row);
  const blocks = [
    {
      type: 'header',
      text: { type: 'plain_text', text: truncateSlackPlainText(`${safeSlackCustomerName(row)} · 고객 답변`, 150), emoji: true }
    },
    { type: 'context', elements: [{ type: 'mrkdwn', text: inquiryPointerLine(row) }] },
    {
      type: 'actions',
      elements: [
        { type: 'button', text: { type: 'plain_text', text: '확인함' }, action_id: 'village_followup_reply_not_needed', value },
        kakaoManagerButton(config, value)
      ]
    }
  ];
  return {
    channel,
    text: truncateSlackFallbackText(`${safeSlackCustomerName(row)} · 고객 답변 필요`, 40),
    blocks
  };
}

export function buildSlackFollowUpCaseMessage(row = {}, options = {}) {
  const owner = text(row.payload?.owner_channel) === 'follow_up' ? 'follow_up' : 'inquiry';
  const channel = owner === 'follow_up'
    ? text(options.config?.slackFollowUpChannel)
    : text(options.config?.slackInquiryChannel);
  const phase = text(row.payload?.phase);
  if (phase === 'internal_action') {
    const steps = Array.isArray(row.payload?.steps) ? row.payload.steps : [];
    const currentIndex = steps.findIndex((step) => step.status === 'pending');
    const current = steps[currentIndex];
    return buildInternalActionCaseMessage({ row, channel, steps, current, currentIndex });
  }
  return buildCustomerReplyCaseMessage({ row, channel, config: options.config || {} });
}

function buildLegacySlackFollowUpMessage(row = {}, options = {}) {
  const route = options.route || routeFollowUpToSlack(row, options.config || {});
  const typeLabel = slackTypeLabel(row.type);
  const priorityLabel = priorityLabelForSlack(row.priority);
  const title = formatSlackCardTitle(row, typeLabel);
  const failureCard = isSlackFailureCard(row);
  const draft = failureCard ? '' : text(row.suggested_reply_draft || '').trim();
  const calculationBlock = formatSlackCalculationBlock(row);
  const recentChatBlock = formatSlackRecentChat(row);
  const blocks = [
    {
      type: 'header',
      text: { type: 'plain_text', text: title.slice(0, 150), emoji: true }
    }
  ];
  if (row.summary || row.recommended_action || recentChatBlock) {
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `*처리 요약*\n${formatSlackBriefSummary(row, { typeLabel, priorityLabel })}` } });
  }
  if (recentChatBlock) {
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `*💬 고객 요청*\n${recentChatBlock}` } });
  }
  if (calculationBlock) {
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `*🧮 계산*\n${truncateSlackText(calculationBlock, 1200)}` } });
  }
  if (draft) {
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `*💬 답변 초안*\n${codeBlockForSlack(draft, 1800)}` } });
  }
  const actionElements = [
    ...(draft ? [
      { type: 'button', text: { type: 'plain_text', text: '전송' }, style: 'primary', action_id: 'village_followup_send', value: String(row.id || '') },
      { type: 'button', text: { type: 'plain_text', text: '수정 후 전송' }, action_id: 'village_followup_edit_send', value: String(row.id || '') }
    ] : []),
    { type: 'button', text: { type: 'plain_text', text: '진행중' }, action_id: 'village_followup_status_in_progress', value: String(row.id || '') },
    { type: 'button', text: { type: 'plain_text', text: '완료' }, action_id: 'village_followup_status_done', value: String(row.id || '') },
    { type: 'button', text: { type: 'plain_text', text: '무시' }, style: 'danger', action_id: 'village_followup_status_dismissed', value: String(row.id || '') }
  ];
  blocks.push({ type: 'actions', elements: actionElements.slice(0, 5) });
  const fallbackText = truncateSlackText(
    `${safeSlackCustomerName(row)} · ${slackNotificationTypeLabel(row.type)} · ${compactSlackNotificationAction(row)}`,
    40
  );
  return { channel: route.channel, text: fallbackText, blocks };
}

function addConfiguredSlackMentions(message = {}, config = {}) {
  const configured = Array.isArray(config.slackMentionUserIds)
    ? config.slackMentionUserIds
    : String(config.slackMentionUserIds || '').split(/[\s,]+/);
  const userIds = [...new Set(configured
    .map((value) => text(value).trim())
    .filter((value) => /^U[A-Z0-9]+$/.test(value)))];
  if (!userIds.length) return message;

  const mentionText = userIds.map((userId) => `<@${userId}>`).join(' ');
  const blocks = Array.isArray(message.blocks) ? [...message.blocks] : [];
  const insertAt = blocks[0]?.type === 'header' ? 1 : 0;
  blocks.splice(insertAt, 0, { type: 'section', text: { type: 'mrkdwn', text: mentionText } });
  return {
    ...message,
    text: `${mentionText}${message.text ? ` ${message.text}` : ''}`,
    blocks
  };
}

export function isP0FollowUp(row = {}) {
  const payload = row?.payload && typeof row.payload === 'object' ? row.payload : {};
  return text(payload.alert_level || payload.alertLevel).trim() === 'p0';
}

export function isUrgentEquipmentIncidentFollowUp(row = {}) {
  return isP0FollowUp(row);
}

function addUrgentIncidentChannelMention(message = {}, row = {}) {
  if (!isUrgentEquipmentIncidentFollowUp(row)) return message;
  const mentionText = '<!channel>';
  if (text(message.text).includes(mentionText)) return message;
  const blocks = Array.isArray(message.blocks) ? [...message.blocks] : [];
  const insertAt = blocks[0]?.type === 'header' ? 1 : 0;
  blocks.splice(insertAt, 0, {
    type: 'section',
    text: { type: 'mrkdwn', text: `${mentionText} *P0 즉시 확인 필요*` }
  });
  return {
    ...message,
    text: `${mentionText}${message.text ? ` ${message.text}` : ''}`,
    blocks
  };
}

export function buildSlackFollowUpMessage(row = {}, options = {}) {
  const route = options.route || routeFollowUpToSlack(row, options.config || {});
  const cardKind = text(row.payload?.card_kind).trim();
  let message;
  if (cardKind === 'follow_up_case') {
    message = buildSlackFollowUpCaseMessage(row, { ...options, route });
  } else if (cardKind === 'inquiry_case' || route.route === 'inquiry') {
    message = buildSlackInquiryMessage(row, { ...options, route });
  } else if (cardKind === 'follow_up_task' || route.route === 'follow_up') {
    message = buildSlackManualTaskMessage(row, { ...options, route });
  } else {
    message = buildLegacySlackFollowUpMessage(row, { ...options, route });
  }
  return addUrgentIncidentChannelMention(
    addConfiguredSlackMentions(message, options.config || {}),
    row
  );
}

async function slackApi(config = {}, method, payload = {}, { httpMethod = 'POST' } = {}) {
  const token = config.slackBotToken || process.env.SLACK_BOT_TOKEN || '';
  if (!token) throw new Error('Missing SLACK_BOT_TOKEN');
  const fetchImpl = config.slackFetchImpl || config.fetchImpl || fetch;
  const url = new URL(`https://slack.com/api/${method}`);
  const init = {
    method: httpMethod,
    headers: {
      authorization: `Bearer ${token}`
    }
  };
  if (httpMethod === 'GET') {
    for (const [key, value] of Object.entries(payload || {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }
  } else {
    init.headers['content-type'] = 'application/json; charset=utf-8';
    init.body = JSON.stringify(payload || {});
  }
  const response = await fetchImpl(url.toString(), init);
  const bodyText = await response.text();
  let data = null;
  try { data = bodyText ? JSON.parse(bodyText) : {}; } catch { data = { raw: bodyText }; }
  if (!response.ok || data?.ok === false) {
    throw new Error(`Slack ${method} failed: ${response.status} ${data?.error || bodyText.slice(0, 500)}`);
  }
  return data;
}

export async function resolveSlackChannelId(channelNameOrId = '', config = {}) {
  const raw = text(channelNameOrId).trim();
  if (!raw) throw new Error('Slack channel is required');
  if (/^[CGD][A-Z0-9]{6,}$/.test(raw)) return raw;
  const name = raw.replace(/^#/, '');
  if (!config._slackChannelCache) config._slackChannelCache = new Map();
  if (config._slackChannelCache.has(name)) return config._slackChannelCache.get(name);
  const aliasConfig = config.slackChannelAliases || {};
  const candidates = [
    name,
    ...(aliasConfig[name] || [])
  ].filter(Boolean);
  let cursor = '';
  for (let page = 0; page < 10; page += 1) {
    const data = await slackApi(config, 'conversations.list', {
      types: 'public_channel,private_channel',
      limit: 1000,
      cursor
    }, { httpMethod: 'GET' });
    const match = (data.channels || []).find((channel) => (
      candidates.includes(channel?.name) || candidates.includes(channel?.name_normalized)
    ));
    if (match?.id) {
      config._slackChannelCache.set(name, match.id);
      return match.id;
    }
    cursor = data.response_metadata?.next_cursor || '';
    if (!cursor) break;
  }
  throw new Error(`Slack channel not found: ${raw}`);
}

export async function preflightTwoChannelSlackRouting(config = {}) {
  if (config.twoChannelRoutingEnabled !== true) return { ok: true, skipped: true };
  if (config._twoChannelSlackPreflight?.ok === true) return config._twoChannelSlackPreflight;
  const inquiryChannelId = await resolveSlackChannelId(config.slackInquiryChannel, config);
  const followUpChannelId = await resolveSlackChannelId(config.slackFollowUpChannel, config);
  const result = { ok: true, inquiryChannelId, followUpChannelId };
  config._twoChannelSlackPreflight = result;
  return result;
}

async function mergeFollowUpPayload(config, rowId, payloadPatch = {}, extraPatch = {}) {
  if (!rowId) return null;
  const table = encodeURIComponent(config.followUpTable || 'ai_follow_up_items');
  const currentRows = await supabaseFetch(config, `${table}?select=payload&id=eq.${encodeURIComponent(rowId)}&limit=1`, {
    headers: supabaseHeaders(config)
  });
  const current = Array.isArray(currentRows) ? currentRows[0] : null;
  const currentPayload = current?.payload && typeof current.payload === 'object' ? current.payload : {};
  const rows = await supabaseFetch(config, `${table}?id=eq.${encodeURIComponent(rowId)}`, {
    method: 'PATCH',
    headers: supabaseHeaders(config, 'return=representation'),
    body: JSON.stringify({
      ...extraPatch,
      payload: {
        ...currentPayload,
        ...payloadPatch
      }
    })
  });
  return Array.isArray(rows) ? rows[0] : rows;
}

async function mergeFollowUpSlackDelivery(config, rowId, deliveryPatch = {}, extraPatch = {}) {
  if (!rowId) return null;
  const table = encodeURIComponent(config.followUpTable || 'ai_follow_up_items');
  const currentRows = await supabaseFetch(config, `${table}?select=payload&id=eq.${encodeURIComponent(rowId)}&limit=1`, {
    headers: supabaseHeaders(config)
  });
  const current = Array.isArray(currentRows) ? currentRows[0] : null;
  const currentPayload = current?.payload && typeof current.payload === 'object' ? current.payload : {};
  const currentDelivery = currentPayload.slack_delivery && typeof currentPayload.slack_delivery === 'object'
    ? currentPayload.slack_delivery
    : {};
  const rows = await supabaseFetch(config, `${table}?id=eq.${encodeURIComponent(rowId)}`, {
    method: 'PATCH',
    headers: supabaseHeaders(config, 'return=representation'),
    body: JSON.stringify({
      ...extraPatch,
      payload: {
        ...currentPayload,
        slack_delivery: { ...currentDelivery, ...deliveryPatch }
      }
    })
  });
  return Array.isArray(rows) ? rows[0] : rows;
}

export async function claimInitialSlackDelivery({
  row = {},
  channelId = '',
  channelName = '',
  claimId = randomUUID(),
  claimedAt = new Date().toISOString(),
  persist
} = {}) {
  const existingDelivery = row?.payload?.slack_delivery && typeof row.payload.slack_delivery === 'object'
    ? row.payload.slack_delivery
    : {};
  if (existingDelivery.initial_claim_id) {
    return { ok: false, reason: 'initial_delivery_reconciliation_required', row, delivery: existingDelivery };
  }
  const delivery = {
    ...existingDelivery,
    status: 'initial_post_claimed',
    initial_claim_id: String(claimId),
    initial_claimed_at: claimedAt,
    channel_name: channelName || existingDelivery.channel_name || null,
    channel_id: channelId || existingDelivery.channel_id || null,
    reconciliation_required: true,
    reconciliation_stage: 'before_chat_post_message',
    error: null
  };
  const updatedRows = await persist({ row, delivery });
  if (!Array.isArray(updatedRows) || updatedRows.length !== 1) {
    return { ok: false, reason: 'initial_delivery_claim_conflict', row: null, delivery: null };
  }
  return { ok: true, row: updatedRows[0], delivery };
}

async function persistInitialSlackDeliveryClaim(config, row, delivery) {
  const table = encodeURIComponent(config.followUpTable || 'ai_follow_up_items');
  const currentPayload = row?.payload && typeof row.payload === 'object' ? row.payload : {};
  const rows = await supabaseFetch(config, [
    `${table}?id=eq.${encodeURIComponent(row.id)}`,
    'payload->slack_delivery->>initial_claim_id=is.null'
  ].join('&'), {
    method: 'PATCH',
    headers: supabaseHeaders(config, 'return=representation'),
    body: JSON.stringify({ payload: { ...currentPayload, slack_delivery: delivery } })
  });
  return Array.isArray(rows) ? rows : [];
}

async function findSlackThreadParentForRow(config = {}, row = {}, route = {}, channelId = '') {
  if (config.slackThreadFollowUpsEnabled !== true) return null;
  if (isUrgentEquipmentIncidentFollowUp(row)) return null;
  const roomKey = text(row.room_key || row.roomKey || '').trim();
  if (!roomKey || !row?.id || !config.supabaseUrl || !config.serviceRoleKey) return null;
  const table = encodeURIComponent(config.followUpTable || 'ai_follow_up_items');
  const query = [
    'select=id,room_key,customer_name,type,status,payload,created_at,updated_at',
    `room_key=eq.${encodeURIComponent(roomKey)}`,
    `id=neq.${encodeURIComponent(row.id)}`,
    'order=updated_at.desc',
    'limit=30'
  ].join('&');
  const candidates = await supabaseFetch(config, `${table}?${query}`, {
    headers: supabaseHeaders(config)
  });
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (!sameConversationThreadBundle(candidate, row)) continue;
    const delivery = candidate?.payload?.slack_delivery && typeof candidate.payload.slack_delivery === 'object'
      ? candidate.payload.slack_delivery
      : {};
    if (delivery.status !== 'delivered') continue;
    const deliveredChannel = text(delivery.channel_id || '').trim();
    const deliveredName = text(delivery.channel_name || '').trim();
    if (deliveredChannel && channelId && deliveredChannel !== channelId) continue;
    if (!deliveredChannel && deliveredName && route?.channel && deliveredName !== route.channel) continue;
    const threadTs = text(delivery.thread_ts || delivery.message_ts || '').trim();
    if (!threadTs) continue;
    return {
      rowId: candidate.id,
      threadTs,
      channelId: deliveredChannel || channelId,
      channelName: deliveredName || route.channel || ''
    };
  }
  return null;
}

export async function postSlackFollowUpRow(config = {}, row = {}) {
  if (!row?.id) return { skipped: true, reason: 'missing_follow_up_id' };
  if (row.status && ['done', 'dismissed'].includes(row.status)) return { skipped: true, reason: 'closed_follow_up' };
  const enrichedRow = await enrichFollowUpRowWithOperationalCalculations(config, row);
  const route = routeFollowUpToSlack(enrichedRow, config);
  const message = buildSlackFollowUpMessage(enrichedRow, { route, config });

  const existingDelivery = enrichedRow.payload?.slack_delivery || {};
  const existingTs = row.slack_message_ts || existingDelivery.message_ts || existingDelivery.recovery_message_ts;
  const existingChannelId = row.slack_channel_id || existingDelivery.channel_id || existingDelivery.recovery_channel_id;
  if (
    existingTs
    || row.slack_delivery_status === 'delivered'
    || existingDelivery.status === 'delivered'
  ) {
    if (!existingTs) return { skipped: true, reason: 'already_delivered_missing_ts', rowId: row.id };
    const channelId = existingChannelId || await resolveSlackChannelId(existingDelivery.channel_name || route.channel, config);
    const renderedContentHash = renderedMessageHash(message);
    const isInquiryCase = enrichedRow?.payload?.card_kind === 'inquiry_case';
    const latestCustomerCluster = text(enrichedRow?.payload?.latest_customer_message_cluster)
      .normalize('NFKC')
      .replace(/\s+/g, ' ')
      .trim();
    const latestCustomerClusterHash = customerClusterHash(latestCustomerCluster);
    const updatedMessage = await slackApi(config, 'chat.update', {
      channel: channelId,
      ts: existingTs,
      text: message.text,
      blocks: message.blocks,
      unfurl_links: false,
      unfurl_media: false
    });
    const storedCustomerClusterHash = isInquiryCase && latestCustomerClusterHash
      ? latestCustomerClusterHash
      : existingDelivery.last_broadcast_customer_cluster_hash || null;
    let customerUpdateNotified = false;
    const previousBroadcastHash = text(existingDelivery.last_broadcast_customer_cluster_hash || '').trim();
    const previousContentHash = text(existingDelivery.last_rendered_content_hash || '').trim();
    if (
      isInquiryCase
      && latestCustomerClusterHash
      && previousBroadcastHash
      && latestCustomerClusterHash !== previousBroadcastHash
      && renderedContentHash !== previousContentHash
    ) {
      try {
        await slackApi(config, 'chat.postMessage', {
          channel: channelId,
          thread_ts: existingDelivery.thread_ts || existingTs,
          reply_broadcast: true,
          text: `🔔 ${text(enrichedRow.customer_name || row.customer_name || '고객')} 카드가 새 고객 메시지로 갱신되었습니다. 위 카드 내용을 확인해 주세요.`,
          unfurl_links: false,
          unfurl_media: false
        });
        customerUpdateNotified = true;
      } catch (notifyError) {
        void notifyError;
      }
    }
    const updated = await mergeFollowUpPayload(config, row.id, {
      operational_calculation: enrichedRow.payload?.operational_calculation || null,
      slack_delivery: {
        ...existingDelivery,
        status: 'delivered',
        channel_name: existingDelivery.channel_name || route.channel,
        channel_id: updatedMessage.channel || channelId,
        message_ts: updatedMessage.ts || existingTs,
        thread_ts: existingDelivery.thread_ts || existingTs,
        refreshed_at: new Date().toISOString(),
        last_rendered_content_hash: renderedContentHash,
        last_broadcast_customer_cluster_hash: storedCustomerClusterHash,
        update_pending: false,
        update_error: null,
        reconciliation_required: false,
        reconciliation_stage: null,
        error: null
      }
    }, {
      summary: enrichedRow.summary,
      recommended_action: enrichedRow.recommended_action,
      evidence: enrichedRow.evidence
    });
    return { ok: true, updatedSlack: true, customerUpdateNotified, rowId: row.id, route, channelId, ts: updatedMessage.ts || existingTs, updated };
  }

  const channelId = await resolveSlackChannelId(route.channel, config);
  const claim = await claimInitialSlackDelivery({
    row: enrichedRow,
    channelId,
    channelName: route.channel,
    persist: ({ delivery }) => persistInitialSlackDeliveryClaim(config, enrichedRow, delivery)
  });
  if (!claim.ok) {
    return { ok: false, skipped: true, reason: claim.reason, rowId: row.id };
  }
  const claimedRow = claim.row;
  const threadParent = await findSlackThreadParentForRow(config, enrichedRow, route, channelId);
  const postPayload = {
    channel: channelId,
    text: message.text,
    blocks: message.blocks,
    unfurl_links: false,
    unfurl_media: false
  };
  if (threadParent?.threadTs) {
    postPayload.thread_ts = threadParent.threadTs;
    // Broadcast threaded cards to the channel: a new actionable card buried in an
    // old thread is invisible at channel level (2026-08-07 새벽 카드 실종 사건).
    postPayload.reply_broadcast = true;
  }
  let posted;
  try {
    posted = await slackApi(config, 'chat.postMessage', postPayload);
  } catch (error) {
    const recovery = {
      status: 'reconciliation_required',
      reconciliation_required: true,
      reconciliation_stage: 'chat_post_message_ambiguous',
      attempted_at: new Date().toISOString(),
      error: error.message.slice(0, 1000)
    };
    try { await mergeFollowUpSlackDelivery(config, row.id, recovery); } catch {}
    error.slackDeliveryRecovery = recovery;
    throw error;
  }
  const initialCustomerClusterHash = enrichedRow?.payload?.card_kind === 'inquiry_case'
    ? customerClusterHash(enrichedRow?.payload?.latest_customer_message_cluster)
    : '';
  let updated;
  try {
    updated = await mergeFollowUpPayload(config, row.id, {
      slack_delivery: {
        ...(claimedRow.payload?.slack_delivery || claim.delivery),
        status: 'delivered',
        channel_name: route.channel,
        channel_id: posted.channel || channelId,
        message_ts: posted.ts || null,
        thread_ts: threadParent?.threadTs || posted.message?.thread_ts || posted.ts || null,
        is_thread_reply: Boolean(threadParent?.threadTs),
        parent_follow_up_id: threadParent?.rowId || null,
        delivered_at: new Date().toISOString(),
        last_rendered_content_hash: renderedMessageHash(message),
        reconciliation_required: false,
        reconciliation_stage: null,
        ...(initialCustomerClusterHash
          ? { last_broadcast_customer_cluster_hash: initialCustomerClusterHash }
          : {}),
        error: null
      }
    }, {
      summary: enrichedRow.summary,
      recommended_action: enrichedRow.recommended_action,
      evidence: enrichedRow.evidence
    });
  } catch (error) {
    const recovery = {
      status: 'reconciliation_required',
      reconciliation_required: true,
      reconciliation_stage: 'post_succeeded_metadata_failed',
      recovery_channel_id: posted.channel || channelId,
      recovery_message_ts: posted.ts || null,
      recovery_thread_ts: threadParent?.threadTs || posted.message?.thread_ts || posted.ts || null,
      attempted_at: new Date().toISOString(),
      error: error.message.slice(0, 1000)
    };
    try { await mergeFollowUpSlackDelivery(config, row.id, recovery); } catch {}
    error.slackDeliveryRecovery = recovery;
    throw error;
  }
  return { ok: true, rowId: row.id, route, channelId, ts: posted.ts, threadTs: threadParent?.threadTs || posted.message?.thread_ts || posted.ts, updated };
}

export async function deliverSlackFollowUpRows(config = {}, rows = []) {
  if (!config.slackFollowUpEnabled) return { skipped: true, reason: 'disabled', results: [] };
  if (!rows.length) return { skipped: true, reason: 'no_rows', results: [] };
  const deliverableRows = filterAutomationAuditFollowUpRows(rows);
  if (!deliverableRows.length) return { skipped: true, reason: 'automation_audit_rows', results: [] };
  let deliveryConfig = config;
  if (config.twoChannelRoutingEnabled === true) {
    try {
      const preflight = await preflightTwoChannelSlackRouting(config);
      deliveryConfig = {
        ...config,
        slackInquiryChannel: preflight.inquiryChannelId,
        slackFollowUpChannel: preflight.followUpChannelId
      };
    } catch (error) {
      return { skipped: true, reason: 'two_channel_preflight_failed', error: error.message, results: [] };
    }
  }
  const results = [];
  for (const row of deliverableRows) {
    try {
      results.push(await postSlackFollowUpRow(deliveryConfig, row));
    } catch (error) {
      const rowId = row?.id || null;
      results.push({ ok: false, rowId, error: error.message });
      try {
        if (rowId) {
            await mergeFollowUpSlackDelivery(deliveryConfig, rowId, {
              ...(error.slackDeliveryRecovery || {}),
              ...(!error.slackDeliveryRecovery ? { status: 'error' } : {}),
              error: error.message.slice(0, 1000),
              attempted_at: new Date().toISOString()
            });
        }
      } catch {}
    }
  }
  return { skipped: false, results };
}

export function filterFollowUpRowsAgainstClosedHistory(rows = [], historyRows = []) {
  const closed = (Array.isArray(historyRows) ? historyRows : [])
    .filter((row) => ['done', 'dismissed'].includes(row?.status));
  const closedSemantic = new Set(closed.map(buildFollowUpSemanticKey));
  const closedTopics = new Set(closed.map(buildFollowUpTopicKey));
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    if (closedSemantic.has(buildFollowUpSemanticKey(row))) return false;
    if (closedTopics.has(buildFollowUpTopicKey(row))) return false;
    return true;
  });
}

async function filterFollowUpRowsWithClosedHistory(config, rows) {
  const table = encodeURIComponent(config.followUpTable || 'ai_follow_up_items');
  const customerNames = Array.from(new Set(rows.map((row) => normalizeKeyPart(row.customer_name, 80)).filter((value) => value && value !== 'unknown')));
  if (!customerNames.length) return rows;
  const selectFields = 'id,follow_up_key,customer_name,type,status,title,summary,recommended_action,evidence,blocking_reason,created_at,updated_at,completed_at';
  const history = await supabaseFetch(config, `${table}?select=${selectFields}&status=in.(done,dismissed)&order=updated_at.desc&limit=1000`, {
    headers: supabaseHeaders(config)
  });
  const scopedHistory = (Array.isArray(history) ? history : [])
    .filter((row) => customerNames.includes(normalizeKeyPart(row.customer_name, 80)));
  return filterFollowUpRowsAgainstClosedHistory(rows, scopedHistory);
}

async function mergeFollowUpRowsWithActiveHistory(config, rows) {
  if (!rows.length) return { rowsToInsert: [], updatedRows: [] };
  const table = encodeURIComponent(config.followUpTable || 'ai_follow_up_items');
  const customerNames = new Set(rows.map((row) => conversationCustomerKey(row.customer_name)).filter((value) => value && value !== 'unknown'));
  const roomKeys = new Set(rows.map((row) => normalizeKeyPart(row.room_key, 120)).filter((value) => value && value !== 'unknown'));
  if (!roomKeys.size) return { rowsToInsert: rows, updatedRows: [] };

  const activeRows = await supabaseFetch(config, `${table}?select=*&status=not.in.(done,dismissed)&order=updated_at.desc&limit=1000`, {
    headers: supabaseHeaders(config)
  });
  const scopedActiveRows = (Array.isArray(activeRows) ? activeRows : [])
    .filter((row) => roomKeys.has(normalizeKeyPart(row.room_key, 120)))
    .filter((row) => {
      if (!customerNames.size) return true;
      const activeCustomer = conversationCustomerKey(row.customer_name);
      return customerNames.has(activeCustomer);
    });

  const rowsToInsert = [];
  const updatedRows = [];
  const deliveredFirst = scopedActiveRows.slice().sort((a, b) => {
    const aDelivered = a?.payload?.slack_delivery?.status === 'delivered' ? 0 : 1;
    const bDelivered = b?.payload?.slack_delivery?.status === 'delivered' ? 0 : 1;
    return aDelivered - bDelivered;
  });
  const activeById = new Map(deliveredFirst.map((row) => [row.id, row]));

  for (const row of rows) {
    const match = [...activeById.values()].find((active) => sameFollowUpCardIdentity(active, row));
    if (!match?.id) {
      rowsToInsert.push(row);
      continue;
    }

    const merged = mergeFollowUpRowGroup([match, row]);
    const patch = {
      type: merged.type,
      priority: merged.priority,
      status: 'open',
      title: merged.title,
      summary: merged.summary,
      recommended_action: merged.recommended_action,
      suggested_reply_draft: merged.suggested_reply_draft,
      evidence: merged.evidence,
      blocking_reason: merged.blocking_reason || null,
      due_hint: merged.due_hint || null,
      payload: {
        ...merged.payload,
        ...(match.payload?.slack_delivery
          ? { slack_delivery: match.payload.slack_delivery }
          : {})
      }
    };
    const patched = await supabaseFetch(config, `${table}?id=eq.${encodeURIComponent(match.id)}`, {
      method: 'PATCH',
      headers: supabaseHeaders(config, 'return=representation'),
      body: JSON.stringify(patch)
    });
    const updated = Array.isArray(patched) ? patched[0] : patched;
    if (updated) {
      activeById.set(match.id, updated);
      updatedRows.push(updated);
    }
  }
  return { rowsToInsert, updatedRows };
}

export function filterFollowUpRowsAfterAutoReply(rows = [], automationResolution = {}) {
  if (automationResolution?.state !== 'succeeded'
    || automationResolution?.resolutionKind !== 'auto_reply_readback') return rows;
  return rows.filter((row) => row.type !== 'reply_needed');
}

export function mapDecisionToStatusPatch(decision, context = {}) {
  if (decision?.should_write_to_sheet === true && context.sheetResult?.success === true) {
    return { status: 'needs_human_review', error_message: null };
  }
  if (decision?.should_write_to_sheet === true && context.sheetResult?.success === false) {
    const errorMessage = text(context.sheetResult.error).slice(0, 500) || 'GAS rejected sheet write';
    if (context.sheetResult.error_type === 'duplicate_request') {
      return { status: 'ai_skipped_needs_review', error_message: `GAS duplicate skipped: ${errorMessage}` };
    }
    return { status: 'needs_human_review', error_message: `GAS sheet write rejected: ${errorMessage}` };
  }
  if (decision?.should_write_to_sheet === true) {
    return { status: 'ai_decision_ready_no_sheet_write', error_message: 'AI wanted sheet write, but sheet append was not completed' };
  }
  return { status: 'ai_skipped_needs_review', error_message: text(decision?.reason).slice(0, 500) || null };
}

function supabaseHeaders(config, prefer = '') {
  const headers = {
    apikey: config.serviceRoleKey,
    authorization: `Bearer ${config.serviceRoleKey}`,
    'content-type': 'application/json'
  };
  if (prefer) headers.prefer = prefer;
  return headers;
}

export function hermesDecisionTimeoutFromEnv(environment = process.env) {
  const configured = Number(environment.HERMES_WORKER_TIMEOUT_MS || 240000);
  return Number.isFinite(configured) && configured > 0 ? configured : 240000;
}

export function deriveVillageGasInternalKey(serviceRoleSecret) {
  const secret = String(serviceRoleSecret || '').trim();
  if (secret.length < 16) throw new Error('Supabase service role secret is unavailable');
  return createHmac('sha256', secret)
    .update('village-gas-internal-v1', 'utf8')
    .digest('base64url');
}

export function requireConfig() {
  if (process.env.HERMES_HOME) {
    loadEnvFile(path.resolve(process.env.HERMES_HOME, '.env'), HERMES_RAG_ENV_KEYS);
  }
  const supabaseUrl = process.env.SUPABASE_URL || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Load tools/kakao-dom-bridge/.env first.');
  }
  const cutoverConfig = validateWorkOrchestratorV2CutoverConfig(process.env);
  const config = {
    ...buildSlackRoutingConfig(process.env),
    supabaseUrl,
    serviceRoleKey,
    table: process.env.SUPABASE_TABLE || 'ai_processing_events',
    gasApiUrl: process.env.GAS_API_URL || DEFAULT_GAS_API_URL,
    sheetApiKey: deriveVillageGasInternalKey(serviceRoleKey),
    hermesCommand: resolveHermesCommand(process.env.HERMES_WORKER_COMMAND || 'hermes'),
    hermesPythonModule: process.env.HERMES_WORKER_COMMAND_MODE === 'python_module',
    hermesProfile: process.env.HERMES_WORKER_PROFILE || '',
    // WORKER_TIMEOUT_MS belongs to the outer bridge lifecycle. Inheriting its
    // longer timeout here let a single Hermes decision monopolize the serial
    // Kakao worker for more than six minutes on Windows.
    hermesTimeoutMs: hermesDecisionTimeoutFromEnv(process.env),
    hermesMaxTurns: Number(process.env.HERMES_WORKER_MAX_TURNS || '90'),
    hermesSkills: process.env.HERMES_WORKER_SKILLS || 'village-operations,village-confirm-request',
    bridgeUrl: process.env.KAKAO_DOM_BRIDGE_URL || `http://127.0.0.1:${process.env.PORT || 8787}`,
    freshnessPollMs: Math.max(250, Number(process.env.KAKAO_JOB_FRESHNESS_POLL_MS || 1000) || 1000),
    jobLogPath: process.env.KAKAO_JOB_LOG_PATH || path.resolve(__dirname, '../kakao-dom-bridge/queue/jobs.ndjson'),
    ensureKakaoTab: process.env.KAKAO_WORKER_ENSURE_TAB !== '0',
    kakaoChannelManagerUrl: process.env.KAKAO_CHANNEL_MANAGER_URL || DEFAULT_KAKAO_CHANNEL_MANAGER_URL,
    openTargetChat: process.env.KAKAO_WORKER_OPEN_TARGET_CHAT !== '0',
    searchTargetChat: process.env.KAKAO_WORKER_SEARCH_TARGET_CHAT !== '0',
    cuaDriverCommand: resolveCuaDriverCommand(process.env.CUA_DRIVER_COMMAND || 'cua-driver'),
    workerControlMode: normalizeKakaoWorkerControlMode(process.env.KAKAO_WORKER_CONTROL_MODE),
    cuaMinIdleSeconds: Math.max(0, numberFromEnv(process.env.KAKAO_CUA_MIN_IDLE_SECONDS, 0)),
    villageAiUrl: process.env.VILLAGE_AI_URL || '',
    askApiSecret: process.env.ASK_API_SECRET || '',
    villageAiKakaoSkillSecret: process.env.VILLAGE_AI_KAKAO_SKILL_SECRET || '',
    ragTimeoutMs: Number(process.env.VILLAGE_AI_RAG_TIMEOUT_MS || 30000) || 30000,
    brainContextPath: process.env.VILLAGE_BRAIN_CONTEXT_PATH || 'C:\\Village\\VILLAGE_Brain\\Ops\\brain-context-latest.md',
    brainCustomerProfilesPath: process.env.VILLAGE_BRAIN_CUSTOMER_PROFILES_PATH || 'C:\\Village\\VILLAGE_Brain\\Ops\\customer-profiles.jsonl',
    followUpTable: process.env.SUPABASE_FOLLOW_UP_TABLE || 'ai_follow_up_items',
    followUpRowsEnabled: cutoverConfig.legacyWorkRowsEnabled,
    workOrchestratorV2WorkItemsEnabled: cutoverConfig.workItemsEnabled,
    workOrchestratorV2AutoNoticeTtlMinutes: (() => {
      const value = Number(process.env.WORK_ORCHESTRATOR_V2_AUTO_NOTICE_TTL_MINUTES || 180);
      return Number.isFinite(value) ? Math.min(1440, Math.max(30, value)) : 180;
    })(),
    autoSendEnabled: process.env.AI_WORKER_AUTO_SEND === '1',
    verifiedPricingAutoSendEnabled: process.env.AI_WORKER_VERIFIED_PRICING_AUTO_SEND === '1',
    verifiedPricingEnabledAfter: process.env.AI_WORKER_VERIFIED_PRICING_ENABLED_AFTER || '',
    reservationClarificationAutoSendEnabled: process.env.AI_WORKER_RESERVATION_CLARIFICATION_AUTO_SEND === '1',
    reservationRecoveryEnabledAfter: process.env.AI_WORKER_RESERVATION_RECOVERY_ENABLED_AFTER || '',
    pricingOwnerSlackUserId: process.env.AI_WORKER_PRICING_OWNER_SLACK_USER_ID || '',
    statementRecipientAuthorizations: (()=>{try{const value=JSON.parse(process.env.AI_WORKER_STATEMENT_RECIPIENT_AUTHORIZATIONS || '[]');return Array.isArray(value)?value:[];}catch{return [];}})(),
    documentApiBaseUrl: process.env.VILLAGE_DOCUMENT_API_URL || 'https://script.google.com/macros/s/AKfycbwX2V0SqRf23DCwaVojlc5YFXKTfMNLBt68edpGmCx8j0i9hkYdP_bXHKEGIcde2iS5EA/exec',
    documentApiKey: process.env.VILLAGE_DOCUMENT_API_KEY || process.env.VILLAGE_OPS_KEY || '',
    autoSendLogPath: process.env.AI_WORKER_AUTO_SEND_LOG || path.resolve(__dirname, '../kakao-dom-bridge/queue/auto-replies.ndjson'),
    // 응대 교정 원장 — 야간 채굴기(mine-kakao-corrections.mjs)가 사장 수동응대 사례를 적재하고
    // 워커가 매 판단마다 읽는다. Village Brain(사업 참모용)과 의도적으로 분리된 카카오 전용 학습면.
    correctionsPath: process.env.KAKAO_CORRECTIONS_PATH
      || (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Village', 'kakao-corrections', 'corrections-latest.md') : ''),
    autoSendTimeoutMs: Number(process.env.AI_WORKER_AUTO_SEND_TIMEOUT_MS || 20000) || 20000,
    requireAutomationChromeProfile: process.env.KAKAO_REQUIRE_AUTOMATION_CHROME_PROFILE === '1',
    customerDocumentAssetPaths: normalizeKakaoAttachmentPaths(process.env.VILLAGE_CUSTOMER_DOCUMENT_ATTACHMENT_PATHS).length
      ? normalizeKakaoAttachmentPaths(process.env.VILLAGE_CUSTOMER_DOCUMENT_ATTACHMENT_PATHS)
      : defaultCustomerDocumentAssetPaths(),
    slackFollowUpEnabled: cutoverConfig.legacyCardsEnabled,
    slackThreadFollowUpsEnabled: process.env.SLACK_FOLLOW_UP_THREAD_REPLIES !== '0',
    slackBotToken: process.env.SLACK_BOT_TOKEN || '',
    slackMentionUserIds: String(process.env.SLACK_CARD_MENTION_USER_IDS || '').split(/[\s,]+/).filter(Boolean),
    slackChannels: {
      schedule: process.env.SLACK_CHANNEL_SCHEDULE_AGENT || DEFAULT_SLACK_CHANNELS.schedule,
      document: process.env.SLACK_CHANNEL_DOCUMENT_AGENT || DEFAULT_SLACK_CHANNELS.document,
      settlement: process.env.SLACK_CHANNEL_SETTLEMENT_AGENT || DEFAULT_SLACK_CHANNELS.settlement,
      inventory: process.env.SLACK_CHANNEL_INVENTORY_AGENT || DEFAULT_SLACK_CHANNELS.inventory,
      other: process.env.SLACK_CHANNEL_OTHER_AGENT || DEFAULT_SLACK_CHANNELS.other
    }
  };
  return config;
}

async function supabaseFetch(config, pathAndQuery, init = {}) {
  const endpoint = `${config.supabaseUrl.replace(/\/$/, '')}/rest/v1/${pathAndQuery}`;
  const fetchImpl = config.fetchImpl || fetch;
  const response = await fetchImpl(endpoint, init);
  const textBody = await response.text();
  let data = null;
  if (textBody) {
    try { data = JSON.parse(textBody); } catch { data = textBody; }
  }
  if (!response.ok) throw new Error(`Supabase HTTP ${response.status}: ${typeof data === 'string' ? data : JSON.stringify(data)}`);
  return data;
}

export async function fetchNextReadyJob(config) {
  // Skip synthetic smoke-test rows by default. The user's debugging workflow needs
  // reports to distinguish old/synthetic events from the latest real Kakao action.
  const table = encodeURIComponent(config.table);
  const parts = [
    'status=eq.ready_for_ai_worker',
    'room_key=not.eq.supabase-smoke-test',
    'preview_text=not.ilike.*smoke%20test*',
    'order=created_at.desc',
    'limit=1'
  ];
  const rows = await supabaseFetch(config, `${table}?${parts.join('&')}`, { headers: supabaseHeaders(config) });
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

export async function claimJob(config, job) {
  const patch = { status: 'processing_by_ai_worker', claimed_at: new Date().toISOString() };
  const query = `${encodeURIComponent(config.table)}?id=eq.${encodeURIComponent(job.id)}&status=eq.ready_for_ai_worker`;
  const rows = await supabaseFetch(config, query, {
    method: 'PATCH',
    headers: supabaseHeaders(config, 'return=representation'),
    body: JSON.stringify(patch)
  });
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error(`Could not claim job ${job.id}; it may already be claimed.`);
  return rows[0];
}

export async function updateJob(config, jobId, patch) {
  const query = `${encodeURIComponent(config.table)}?id=eq.${encodeURIComponent(jobId)}`;
  const rows = await supabaseFetch(config, query, {
    method: 'PATCH',
    headers: supabaseHeaders(config, 'return=representation'),
    body: JSON.stringify(patch)
  });
  return Array.isArray(rows) ? rows[0] : rows;
}

export async function appendToSheet(config, payload) {
  if (!payload) return null;
  const fetchImpl = config.fetchImpl || fetch;
  let response;
  if (payload.action === 'run' && payload.func === 'insertAndCheckRequest') {
    const url = new URL(config.gasApiUrl);
    url.searchParams.set('key', config.sheetApiKey);
    url.searchParams.set('action', 'run');
    url.searchParams.set('func', 'insertAndCheckRequest');
    url.searchParams.set('args', JSON.stringify(payload.args || {}));
    response = await fetchImpl(url);
  } else {
    response = await fetchImpl(`${config.gasApiUrl}?key=${encodeURIComponent(config.sheetApiKey)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload, key: config.sheetApiKey })
    });
  }
  const textBody = await response.text();
  let data;
  try { data = JSON.parse(textBody); } catch { data = { raw: textBody }; }
  if (!response.ok) throw new Error(`GAS Sheets request failed: ${response.status} ${JSON.stringify(data)}`);
  if (data?.error || data?.success === false) {
    const error = text(data.error || data.message || data.raw || 'GAS Sheets request rejected');
    const errorType = text(data.code || data.error_type).trim() || classifyGasSheetError(error);
    const effectiveRequestId = text(data.effectiveRequestId).trim().toUpperCase();
    const uncertainCutover = errorType === 'pending_request_cutover_uncertain';
    return {
      ...data,
      ...(uncertainCutover ? {partial_success:true,uncertainWrite:true,
        ...(/^RQ-\d{6}-\d{3}$/.test(effectiveRequestId) ? {reqID:effectiveRequestId} : {})} : {}),
      success: false,
      error,
      error_type: errorType,
      recoverable: false,
      status: response.status,
      data,
      request: {
        action: payload.action || null,
        func: payload.func || null,
        args: payload.args || null
      }
    };
  }
  if (payload.action === 'run' && payload.func === 'insertAndCheckRequest') {
    const normalizedResult = {
      ...data,
      success: true,
      duplicate: data?.duplicate === true,
      reqID: extractSheetRequestId(data),
      results: normalizeAvailabilityResultRows(data),
      message: data?.message || null,
      status: response.status,
      request: {
        action: payload.action || null,
        func: payload.func || null,
        args: payload.args || null
      },
      data
    };
    const selections = Array.isArray(payload.setComponentSelections) ? payload.setComponentSelections : [];
    if (!selections.length || normalizedResult.duplicate === true || !normalizedResult.reqID) {
      return normalizedResult;
    }

    const selectionUpdates = [];
    for (const selection of selections) {
      const updateUrl = new URL(config.gasApiUrl);
      updateUrl.searchParams.set('key', config.sheetApiKey);
      updateUrl.searchParams.set('action', 'run');
      updateUrl.searchParams.set('func', 'updateRequestItem');
      updateUrl.searchParams.set('args', JSON.stringify({
        reqID: normalizedResult.reqID,
        장비명: selection.componentItem,
        비고: `[세트]${selection.setItem}`,
        새이름: selection.selectedItem
      }));
      try {
        const updateResponse = await fetchImpl(updateUrl);
        const updateBody = await updateResponse.text();
        let updateData;
        try { updateData = JSON.parse(updateBody); } catch { updateData = { raw: updateBody }; }
        if (!updateResponse.ok || updateData?.error || updateData?.success === false) {
          throw new Error(text(updateData?.error || updateData?.message || updateData?.raw || `HTTP ${updateResponse.status}`));
        }
        selectionUpdates.push({ ...selection, success: true, data: updateData });
      } catch (error) {
        return {
          ...normalizedResult,
          success: false,
          partial_success: true,
          error_type: 'set_component_selection_failed',
          error: `Set component selection failed after request insert: ${error.message}`,
          selectionUpdates: [...selectionUpdates, { ...selection, success: false, error: error.message }]
        };
      }
    }

    try {
      const searchData = await fetchReadOnlyJson(buildGasReadUrl(config.gasApiUrl, config.sheetApiKey, {
        action: 'search',
        sheet: '확인요청',
        col: 'A',
        query: normalizedResult.reqID
      }), { fetchImpl, timeoutMs: 30000 });
      const refreshedRows = (Array.isArray(searchData?.results) ? searchData.results : [])
        .map((entry) => Array.isArray(entry?.data) ? entry.data : [])
        .filter((row) => text(row[0]).trim() === normalizedResult.reqID)
        .map((row) => ({ 장비명: row[5], 수량: row[6], 결과: row[8], 상세: row[9] }));
      return {
        ...normalizedResult,
        results: normalizeAvailabilityResultRows({ results: refreshedRows }),
        selectionUpdates
      };
    } catch (error) {
      return {
        ...normalizedResult,
        success: false,
        partial_success: true,
        error_type: 'set_component_selection_readback_failed',
        error: `Set component selection readback failed after update: ${error.message}`,
        selectionUpdates
      };
    }
  }
  return data;
}

export async function ensureConfirmRequestDiscountApplied(config = {}, sheetResult = null, sheetPayload = null, customerDbLookup = null) {
  const discountType = normalizeCustomerDbDiscountType(sheetPayload?.args?.할인유형)
    || normalizeCustomerDbDiscountType(customerDbLookup?.discountType);
  if (!discountType) return { skipped: true, reason: 'missing_discount_type' };
  if (!sheetResult || sheetResult.success !== true) return { skipped: true, reason: 'sheet_insert_not_successful' };
  if (sheetResult.duplicate === true) return { skipped: true, reason: 'duplicate_request_not_patched' };
  const reqID = extractSheetRequestId(sheetResult);
  if (!reqID) return { skipped: true, reason: 'missing_req_id' };

  const fetchImpl = config.fetchImpl || fetch;
  const searchUrl = buildGasReadUrl(config.gasApiUrl || DEFAULT_GAS_API_URL, config.sheetApiKey || DEFAULT_SHEET_API_KEY, {
    action: 'search',
    sheet: '확인요청',
    col: 'A',
    query: reqID
  });
  const searchData = await fetchReadOnlyJson(searchUrl, { fetchImpl, timeoutMs: 30000 });
  const first = (Array.isArray(searchData?.results) ? searchData.results : [])
    .find((entry) => String(entry?.data?.[0] || '').trim().toUpperCase() === reqID.toUpperCase());
  const row = Number(first?.row || 0);
  if (!row) return { skipped: true, reason: 'req_row_not_found', reqID };
  const current = normalizeCustomerDbDiscountType(first?.data?.[12] || '') || '일반';
  if (current === discountType) return { skipped: true, reason: 'already_applied', reqID, row, discountType };

  const updateUrl = buildGasReadUrl(config.gasApiUrl || DEFAULT_GAS_API_URL, config.sheetApiKey || DEFAULT_SHEET_API_KEY, {
    action: 'update',
    sheet: '확인요청',
    cell: `M${row}`,
    value: discountType
  });
  const updateData = await fetchReadOnlyJson(updateUrl, { fetchImpl, timeoutMs: 30000 });
  if (updateData?.error || updateData?.success === false) {
    throw new Error(`Confirm request discount patch rejected: ${JSON.stringify(updateData).slice(0, 500)}`);
  }
  return { updated: true, reqID, row, before: current, discountType, data: updateData };
}

function classifyGasSheetError(message) {
  const value = text(message);
  if (/중복 요청|이미 예약 등록|duplicate/i.test(value)) return 'duplicate_request';
  if (/NO_CONTACT|연락처.*(필요|없|불가|불가능)|예약 등록.*연락처/i.test(value)) return 'no_contact';
  if (/데이터 확인 규칙|validation|invalid/i.test(value)) return 'sheet_validation';
  return 'gas_rejected';
}

function formatSheetRequestSummary(payload = {}) {
  const args = payload && typeof payload === 'object' && payload.args && typeof payload.args === 'object'
    ? payload.args
    : {};
  const equipment = Array.isArray(args.장비)
    ? args.장비.map((item) => `${text(item.이름).trim()} x${item.수량 || 1}`).filter(Boolean).join(', ')
    : '';
  const period = [args.반출일, args.반출시간, '~', args.반납일, args.반납시간]
    .map((value) => text(value).trim())
    .filter(Boolean)
    .join(' ');
  return [
    args.예약자명 ? `예약자: ${args.예약자명}` : '',
    period ? `기간: ${period}` : '',
    equipment ? `장비: ${equipment}` : ''
  ].filter(Boolean).join('\n');
}

function sheetPayloadCustomerName(sheetPayload = {}) {
  return text(sheetPayload?.args?.예약자명 || sheetPayload?.args?.customer_name || '').trim();
}

function sheetPayloadEquipmentLabel(sheetPayload = {}) {
  const equipment = Array.isArray(sheetPayload?.args?.장비) ? sheetPayload.args.장비 : [];
  return equipment
    .map((item) => {
      const name = text(item?.이름 || item?.name || item?.item).trim();
      if (!name) return '';
      const qty = item?.수량 || item?.quantity || item?.qty || 1;
      return `${name} x${qty}`;
    })
    .filter(Boolean)
    .join(', ');
}

export function extractSheetRequestId(sheetResult = {}) {
  return text(
    sheetResult?.reqID
    || sheetResult?.reqId
    || sheetResult?.requestId
    || sheetResult?.request_id
    || sheetResult?.data?.reqID
    || sheetResult?.data?.reqId
    || sheetResult?.duplicateRequest?.reqID
    || sheetResult?.data?.duplicateRequest?.reqID
    || ''
  ).trim();
}

export function normalizeAvailabilityResultRows(sheetResult = {}) {
  const sourceRows = Array.isArray(sheetResult)
    ? sheetResult
    : Array.isArray(sheetResult?.results)
      ? sheetResult.results
      : Array.isArray(sheetResult?.data?.results)
        ? sheetResult.data.results
        : [];
  return sourceRows
    .map((row = {}) => ({
      equipment: text(row.장비명 || row.equipment || row.equipment_name || row.item || row.name).trim(),
      quantity: text(row.수량 || row.quantity || row.qty).trim(),
      result: text(row.결과 || row.result || row.status).trim(),
      detail: text(row.상세 || row.detail || row.message || row.memo).trim()
    }))
    .filter((row) => row.equipment || row.result || row.detail);
}

export function extractConfirmRequestIds(value = '') {
  const raw = typeof value === 'string' ? value : JSON.stringify(value || {});
  return Array.from(new Set((raw.match(/RQ-\d{6}-\d{3}/gi) || []).map((id) => id.toUpperCase())));
}

export function classifyAvailabilityRows(rows = []) {
  const decisiveRows = rows.filter((row) => {
    const result = text(row.result).trim();
    const detail = text(row.detail).trim();
    const combined = `${result} ${detail}`.normalize('NFKC');
    if (/(?:기본\s*구성|세트\s*동봉품|개별\s*재고\s*미관리)/i.test(combined)) return false;
    if (/^세트$/i.test(result) && !/(?:✅|❌|⚠️|가용\s*\d|사용\s*중|부족|불가)/.test(detail)) return false;
    return Boolean(result);
  });
  if (!decisiveRows.length) return 'unknown';
  const combined = decisiveRows.map((row) => `${row.result} ${row.detail}`).join(' ').normalize('NFKC');
  if (/(❌|가용\s*0|가용0|사용\s*중|전량\s*사용|불가)/.test(combined)) return 'unavailable';
  if (/(⚠️|부족|겹침|모델\s*선택|확인\s*필요)/.test(combined)) return 'warning';
  if (/(❓|미등록)/.test(combined)) return 'unregistered';
  if (decisiveRows.every((row) => /(✅|가용\s*[1-9]\d*)/.test(`${row.result} ${row.detail}`))) return 'available';
  return 'unknown';
}

function formatAvailabilityResultLines(rows = []) {
  return rows
    .map((row) => {
      const name = row.equipment || '장비명 미확인';
      const quantity = row.quantity ? ` x${row.quantity}` : '';
      const result = row.result || '결과 없음';
      const detail = row.detail ? ` - ${row.detail}` : '';
      return `${name}${quantity}: ${result}${detail}`;
    })
    .slice(0, 10);
}

export function buildSheetAvailabilityReport(sheetResult = null, sheetPayload = null) {
  const rows = normalizeAvailabilityResultRows(sheetResult || {});
  const reqID = extractSheetRequestId(sheetResult || {});
  if (!rows.length && !reqID) return null;

  const status = classifyAvailabilityRows(rows);
  const lines = formatAvailabilityResultLines(rows);
  const headline = lines.length ? lines.join(' / ') : '가용확인 결과 없음';
  const reqLabel = reqID ? `확인요청 ${reqID}` : '확인요청';
  const duplicateNote = sheetResult?.duplicate ? '기존 중복 RQ에서 읽은 결과입니다. ' : '';
  const partialFailure = sheetResult?.partial_success === true;
  const partialErrorType = text(sheetResult?.error_type || sheetResult?.receipt_error?.type).trim();
  const partialError = text(sheetResult?.error || sheetResult?.receipt_error?.message || sheetResult?.receipt_error).trim();
  const partialNote = partialFailure
    ? ` 후속 처리 일부 실패${partialErrorType ? `(${partialErrorType})` : ''}${partialError ? `: ${partialError}` : ''}.`
    : '';
  const summary = `${duplicateNote}${reqLabel} 가용확인 결과: ${headline}${partialNote}`;

  let recommendedAction = `${reqLabel} 결과가 비어 있거나 판독되지 않았습니다. 같은 조건으로 가용확인을 다시 실행하거나 시트 I/J열을 확인한 뒤 고객에게 안내하세요.`;
  if (partialFailure) {
    recommendedAction = `${reqLabel} 입력/가용 결과는 생성됐지만 후속 처리 일부가 실패했습니다. 고객에게 가용 가능을 안내하지 말고 실패 항목을 먼저 확인·복구한 뒤 전체 결과를 다시 검토하세요.`;
  } else if (status === 'available') {
    recommendedAction = `${reqLabel} 결과가 가용입니다. 고객에게 가능 안내 후 예약 진행 여부를 확인하세요.`;
  } else if (status === 'warning') {
    recommendedAction = `${reqLabel} 결과에 경고가 있습니다. 상세 결과를 기준으로 부족/겹침/모델 선택 필요 여부를 확인하고, 가능 단정 없이 대안 또는 추가확인을 안내하세요.`;
  } else if (status === 'unavailable') {
    recommendedAction = `${reqLabel} 결과가 가용 불가 또는 가용0입니다. 고객에게 가능하다고 안내하지 말고 대체 일정/대체 장비를 확인하세요.`;
  } else if (status === 'unregistered') {
    recommendedAction = `${reqLabel} 결과가 미등록 장비입니다. 장비마스터/세트마스터의 정확한 장비명으로 보정한 뒤 가용을 재확인하고, 확인 전에는 고객에게 가능하다고 안내하지 마세요.`;
  }

  return {
    reqID,
    status,
    rows,
    lines,
    summary,
    recommendedAction,
    // Facts and safety actions are deterministic; customer-facing prose belongs to Hermes.
    suggestedReplyDraft: '',
    payload: {
      reqID,
      status,
      duplicate: sheetResult?.duplicate === true,
      results: rows,
      partial_success: partialFailure,
      receipt_status: text(sheetResult?.receipt_status).trim() || null,
      error_type: partialErrorType || null,
      error: partialError || null
    }
  };
}

export function buildHermesPostActionPrompt({
  job = {},
  initialDecision = {},
  sheetResult = null,
  sheetPayload = null
} = {}) {
  const report = buildSheetAvailabilityReport(sheetResult, sheetPayload);
  if (!report) throw new Error('A concrete sheet availability result is required for post-action reasoning');
  const compactInitialDecision = {
    classification: initialDecision?.classification,
    confidence: initialDecision?.confidence,
    reason: initialDecision?.reason,
    kill_switch_observed: initialDecision?.kill_switch_observed,
    customer: initialDecision?.customer,
    owner_case: initialDecision?.owner_case,
    safety_checks: initialDecision?.safety_checks,
    visible_messages_used: Array.isArray(initialDecision?.visible_messages_used)
      ? initialDecision.visible_messages_used.slice(-20)
      : [],
    reservation_inquiry: initialDecision?.reservation_inquiry,
    existing_confirm_request_ids: initialDecision?.existing_confirm_request_ids,
    follow_up_items: Array.isArray(initialDecision?.follow_up_items)
      ? initialDecision.follow_up_items.slice(0, 12).map((item) => ({
          type: item?.type,
          route: item?.route || item?.follow_up_route,
          taskKey: item?.taskKey || item?.task_key,
          priority: item?.priority,
          status: item?.status,
          title: item?.title,
          customer_name: item?.customer_name,
          summary: item?.summary,
          recommended_action: item?.recommended_action,
          blocking_reason: item?.blocking_reason,
          due_hint: item?.due_hint
        }))
      : [],
    suggested_human_review_action: initialDecision?.suggested_human_review_action,
    reply_decision: initialDecision?.reply_decision
  };

  return `POST-ACTION HERMES AI REASONING PASS

The first Hermes pass understood the Kakao conversation and the outer worker executed the requested 확인요청 read/write. The authoritative result is now available. Interpret it as an AI agent and produce the final customer reply decision and operational follow-up.

BOUNDARY:
- The outer code may transport, validate, execute, and verify structured decisions. It must not author customer-facing prose or mechanically infer business meaning from keywords.
- You own the semantic interpretation of the complete result rows, the appropriate response, tone, priority, route, and stable taskKey.
- Do not write to Sheets, send Kakao, click UI, or mutate anything in this pass. Set "should_write_to_sheet": false. The outer worker must expose your draft for owner approval and must never auto-send a schedule result.
- Preserve the initial decision's verified customer identity, visible Kakao evidence, sender order, and safety_checks unless the authoritative result directly changes a conclusion.
- Do not claim that a booking is confirmed or completed. A 가용 result proves availability only.
- For every available, warning, unavailable, unknown, contradictory, or incomplete result, choose replyMode="draft_only", safetyClass="no_send", grounding="authoritative_sheet", requiresRag=false, shouldCreateTask=true, and owner_review_required=true. This owner-approval boundary is mandatory even for a short acknowledgement.
- Create a polished customer-ready draft from the exact result rows and keep an explicit schedule follow-up so the owner can review and send it. Never turn a warning or unavailable result into a positive availability claim.
- Use exact equipment names and all result rows. Do not drop an item, merge different items, or substitute a catalog guess.

Return a complete decision object, not a patch. Print FINAL_JSON and exactly one fenced JSON object shaped like this:
{
  "should_write_to_sheet": false,
  "reason": string,
  "confidence": "low" | "medium" | "high",
  "classification": "reservation" | "price" | "faq" | "ignore" | "already_answered" | "unclear",
  "kill_switch_observed": "active" | "paused" | "price_paused" | "not_checked",
  "customer": { "name": string, "source": string, "chat_status": string | null },
  "owner_case": { "caseKey": string, "title": string, "requestSummary": string, "problemSummary": string, "nextActionSummary": string },
  "safety_checks": {
    "kakao_conversation_opened": boolean,
    "did_not_classify_from_preview_only": boolean,
    "latest_customer_message_after_last_staff_reply": boolean
  },
  "visible_messages_used": [{ "sender": string, "message": string, "time": string | null }],
  "follow_up_items": [{
    "type": "reply_needed" | "schedule_check" | "reservation_review" | "sheet_duplicate_check" | "completed_log",
    "route": "schedule" | "other",
    "taskKey": string,
    "priority": "urgent" | "high" | "normal" | "low",
    "status": "open" | "done" | "dismissed",
    "title": string,
    "customer_name": string,
    "summary": string,
    "recommended_action": string,
    "suggested_reply_draft": string,
    "evidence": [string],
    "alertLevel": "p0" | "none",
    "alertReason": string,
    "blocking_reason": string | null,
    "due_hint": "now" | "today" | "tomorrow" | "this_week" | null
  }],
  "sheet_row_candidate": {},
  "owner_review_required": true,
  "suggested_human_review_action": string,
  "suggested_reply_draft": string,
  "reply_decision": {
    "replyMode": "draft_only",
    "text": string,
    "confidence": "high" | "medium" | "low" | "no_match",
    "reason": string,
    "shouldCreateTask": true,
    "safetyClass": "no_send",
    "grounding": "authoritative_sheet",
    "requiresRag": false,
    "attachmentKeys": [],
    "alreadyDelivered": false
  }
}

JOB CONTEXT:
${JSON.stringify(buildCompactJobForPrompt(job), null, 2)}

INITIAL HERMES DECISION:
${JSON.stringify(compactInitialDecision, null, 2)}

EXECUTED SHEET REQUEST:
${JSON.stringify(sheetPayload?.args || null, null, 2)}

AUTHORITATIVE SHEET RESULT:
${JSON.stringify({
    reqID: report.reqID,
    status: report.status,
    duplicate: report.payload.duplicate,
    results: report.rows
  }, null, 2)}

Interpret those facts now. End with FINAL_JSON and one valid JSON object only.`;
}

export function validateAiPostActionDecisionContract(decision = {}, report = {}) {
  const base = validateAiDecisionContract(decision, { requireOwnerCase: true });
  const errors = [...(base.errors || [])];
  if (decision?.should_write_to_sheet !== false) {
    errors.push('post-action should_write_to_sheet must be false');
  }

  const reply = decisionReply(decision);
  const mode = text(reply.replyMode || reply.reply_mode).trim();
  const followUps = Array.isArray(decision?.follow_up_items) ? decision.follow_up_items : [];
  const hasScheduleFollowUp = followUps.some((item) => text(item?.route || item?.follow_up_route).trim() === 'schedule');
  if (mode !== 'draft_only') {
    errors.push('post-action schedule result requires owner review and replyMode=draft_only');
  }
  if (decision?.owner_review_required !== true && decision?.ownerReviewRequired !== true) {
    errors.push('post-action schedule result requires owner review');
  }
  if (reply.shouldCreateTask !== true && reply.should_create_task !== true) {
    errors.push('post-action owner review requires shouldCreateTask=true');
  }
  if (!hasScheduleFollowUp) {
    errors.push('post-action owner review requires an explicit schedule follow-up');
  }
  if (replySafetyClass(decision) !== 'no_send') {
    errors.push('post-action owner review requires safetyClass=no_send');
  }
  if (replyGrounding(decision) !== 'authoritative_sheet') {
    errors.push('post-action owner review requires authoritative_sheet grounding');
  }
  if (replyRequiresRag(decision) !== false) {
    errors.push('post-action owner review requires requiresRag=false');
  }
  return { valid: errors.length === 0, errors };
}

export async function runHermesPostActionDecision({
  config = {},
  job = {},
  initialDecision = {},
  sheetResult = null,
  sheetPayload = null
} = {}, options = {}) {
  const report = buildSheetAvailabilityReport(sheetResult, sheetPayload);
  if (!report) {
    return { skipped: true, reason: 'no_authoritative_sheet_result', decision: initialDecision, report: null };
  }
  const prompt = buildHermesPostActionPrompt({ job, initialDecision, sheetResult, sheetPayload });
  const hermesResult = await runHermesDecision(prompt, config, {
    runHermesImpl: options.runHermesImpl,
    validateDecisionImpl: (candidate) => validateAiPostActionDecisionContract(candidate, report),
    signal: options.signal
  });
  return {
    ...hermesResult,
    skipped: false,
    prompt,
    report,
    decision: {
      ...hermesResult.decision,
      post_action_reconciled: true,
      authoritative_sheet_result: report.payload
    }
  };
}

export function suppressDecisionForUnreconciledSheetResult(decision = {}, report = {}) {
  return {
    ...decision,
    post_action_reconciled: false,
    authoritative_sheet_result: report?.payload || null,
    suggested_reply_draft: '',
    reply_decision: {
      ...decisionReply(decision),
      replyMode: 'no_reply',
      text: '',
      confidence: 'no_match',
      reason: 'Authoritative sheet result arrived but the required post-action Hermes reasoning did not complete.',
      shouldCreateTask: true,
      safetyClass: 'no_send',
      grounding: 'authoritative_sheet',
      requiresRag: false,
      attachmentKeys: [],
      alreadyDelivered: false
    }
  };
}

function mapConfirmRequestSearchDataToSheetResult(data = {}, reqID = '') {
  const matchingRows = (Array.isArray(data?.results) ? data.results : [])
    .map((entry) => Array.isArray(entry?.data) ? entry.data : [])
    .filter((row) => String(row[0] || '').trim().toUpperCase() === reqID);
  const resultRows = matchingRows
    .filter((row) => row[5] || row[8] || row[9])
    .map((row) => ({
      장비명: row[5],
      수량: row[6],
      결과: row[8],
      상세: row[9]
    }));
  const topLevelEquipment = matchingRows
    .filter((row) => text(row[5]).trim())
    .filter((row) => !text(row[16]).trim().startsWith('[세트]'))
    .map((row) => ({
      이름: text(row[5]).trim(),
      수량: Math.max(1, Number.parseInt(text(row[6]).trim(), 10) || 1)
    }));
  const exactReqID = matchingRows.length ? reqID : '';
  const firstRow = matchingRows[0] || [];
  const requestPeriod = matchingRows.length
    ? normalizeConfirmRequestWindowForSheet({
        start_date: text(firstRow[1]).trim(),
        pickup_time: text(firstRow[2]).trim(),
        end_date: text(firstRow[3]).trim(),
        return_time: text(firstRow[4]).trim()
      })
    : null;
  return {
    success: true,
    duplicate: Boolean(exactReqID),
    reqID: exactReqID,
    results: normalizeAvailabilityResultRows(resultRows),
    topLevelEquipment,
    requestPeriod,
    source: 'existing_confirm_request_lookup',
    data
  };
}

function canonicalPendingMutationPlan(rows = [], { nameField = 'name', quantityField = 'quantity' } = {}) {
  const totals = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const name = text(row?.[nameField]).normalize('NFKC').trim();
    const quantity = Number(row?.[quantityField]);
    if (!name || !Number.isInteger(quantity) || quantity <= 0) return null;
    totals.set(name, (totals.get(name) || 0) + quantity);
  }
  if (!totals.size) return null;
  return [...totals.entries()]
    .map(([name, quantity]) => ({ name, quantity }))
    .sort((left, right) => left.name.localeCompare(right.name, 'ko-KR'));
}

function attachStaffConfirmedPendingFence(sheetPayload, decision, existingRequestResult) {
  const mutation = decision?.staff_confirmed_mutation;
  if (mutation?.target_scope !== 'pending_request') return { ok: true, payload: sheetPayload };
  const actualId = text(existingRequestResult?.reqID).trim().toUpperCase();
  const expectedId = text(mutation.request_id).trim().toUpperCase();
  const expectedBefore = canonicalPendingMutationPlan(mutation.expected_before);
  const actualBefore = canonicalPendingMutationPlan(existingRequestResult?.topLevelEquipment, {
    nameField: '이름', quantityField: '수량'
  });
  const expectedPeriod = existingRequestResult?.requestPeriod;
  if (!sheetPayload || !actualId || actualId !== expectedId || !expectedBefore || !actualBefore
    || !sameGatewayDecisionValue(expectedBefore, actualBefore) || !expectedPeriod) {
    return {
      ok: false,
      payload: null,
      error: '직원 확정 변경의 exact RQ baseline을 권위 시트에서 검증하지 못해 입력을 중단했습니다.'
    };
  }
  return {
    ok: true,
    payload: {
      ...sheetPayload,
      args: {
        ...sheetPayload.args,
        staff_confirmed_pending_mutation: {
          ...sheetPayload.args.staff_confirmed_pending_mutation,
          expected_period: {
            start_date: expectedPeriod.start_date,
            start_time: expectedPeriod.pickup_time,
            end_date: expectedPeriod.end_date,
            end_time: expectedPeriod.return_time
          }
        }
      }
    }
  };
}

export function mergeAdditionsOnlySheetPayloadWithExistingRequest(
  sheetPayload,
  decision = {},
  existingRequestResult = null
) {
  if (!sheetPayload || text(sheetPayload?.args?.입력모드).trim() !== 'additions_only') {
    return { ok: true, payload: sheetPayload };
  }
  if (decision?.reservation_inquiry?.already_registered === true) {
    return {
      ok: true,
      payload: {
        ...sheetPayload,
        args: { ...sheetPayload.args, 입력모드: 'full_plan' }
      }
    };
  }

  const expectedIds = new Set(
    (Array.isArray(decision?.existing_confirm_request_ids) ? decision.existing_confirm_request_ids : [])
      .map((value) => text(value).trim().toUpperCase())
      .filter((value) => /^RQ-\d{6}-\d{3}$/.test(value))
  );
  const actualId = text(existingRequestResult?.reqID).trim().toUpperCase();
  const existingItems = Array.isArray(existingRequestResult?.topLevelEquipment)
    ? existingRequestResult.topLevelEquipment
    : [];
  if (!actualId || !expectedIds.has(actualId) || !existingItems.length) {
    return {
      ok: false,
      payload: null,
      error: '기존 확인요청의 전체 장비 목록을 권위 원본에서 읽지 못해 추가 입력을 중단했습니다.'
    };
  }

  const mergedItems = [];
  const indexByName = new Map();
  for (const item of existingItems) {
    const name = text(item?.이름).normalize('NFKC').trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase('ko-KR').replace(/\s+/g, ' ');
    const quantity = Math.max(1, Number.parseInt(item?.수량, 10) || 1);
    if (indexByName.has(key)) {
      mergedItems[indexByName.get(key)].수량 += quantity;
    } else {
      indexByName.set(key, mergedItems.length);
      mergedItems.push({ 이름: name, 수량: quantity });
    }
  }
  for (const item of (Array.isArray(sheetPayload?.args?.장비) ? sheetPayload.args.장비 : [])) {
    const name = text(item?.이름).normalize('NFKC').trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase('ko-KR').replace(/\s+/g, ' ');
    const quantity = Math.max(1, Number.parseInt(item?.수량, 10) || 1);
    if (indexByName.has(key)) {
      mergedItems[indexByName.get(key)].수량 += quantity;
    } else {
      indexByName.set(key, mergedItems.length);
      mergedItems.push({ 이름: name, 수량: quantity });
    }
  }
  if (!mergedItems.length) {
    return { ok: false, payload: null, error: '병합할 확인요청 장비 목록이 비어 있습니다.' };
  }
  return {
    ok: true,
    payload: {
      ...sheetPayload,
      args: {
        ...sheetPayload.args,
        입력모드: 'full_plan',
        장비: mergedItems
      }
    }
  };
}

export async function fetchExistingConfirmRequestResultForDecision(config = {}, decision = {}, followUpRows = []) {
  void followUpRows;
  const reqIDs = Array.from(new Set(
    (Array.isArray(decision?.existing_confirm_request_ids) ? decision.existing_confirm_request_ids : [])
      .map((id) => text(id).trim().toUpperCase())
      .filter((id) => /^RQ-\d{6}-\d{3}$/.test(id))
  ));
  if (!reqIDs.length) return null;

  const fetchImpl = config.fetchImpl || fetch;
  const gasApiUrl = config.gasApiUrl || DEFAULT_GAS_API_URL;
  const sheetApiKey = config.sheetApiKey || DEFAULT_SHEET_API_KEY;
  for (const reqID of reqIDs) {
    const url = buildGasReadUrl(gasApiUrl, sheetApiKey, {
      action: 'search',
      sheet: '확인요청',
      col: 'A',
      query: reqID
    });
    try {
      const data = await fetchReadOnlyJson(url, { fetchImpl, timeoutMs: 30000 });
      const mapped = mapConfirmRequestSearchDataToSheetResult(data, reqID);
      if (mapped.results.length || mapped.reqID) return mapped;
    } catch (error) {
      return {
        success: true,
        duplicate: true,
        reqID,
        results: [],
        source: 'existing_confirm_request_lookup',
        lookup_error: error.message
      };
    }
  }
  return null;
}

function isAvailabilityResultRelevantRow(row = {}) {
  return explicitFollowUpRoute(row) === 'schedule';
}

function buildAvailabilityResultFollowUpRow(decision = {}, job = {}, sheetPayload = null, report) {
  const roomKey = text(job.room_key || job.roomKey || job.payload?.roomKey || '').slice(0, 240);
  const customerName = text(
    sheetPayloadCustomerName(sheetPayload)
    || decision?.customer?.name
    || job.customer_name
    || job.customerName
    || '미확인 고객'
  ).slice(0, 120);
  const equipmentLabel = sheetPayloadEquipmentLabel(sheetPayload);
  const title = `${customerName} ${equipmentLabel || '예약'} 가용 확인 결과`;
  const evidence = [formatSheetRequestSummary(sheetPayload), ...report.lines].filter(Boolean).slice(0, 12);
  return {
    follow_up_key: buildStableFollowUpKey({
      roomKey,
      customerName,
      type: 'reservation_review',
      route: 'schedule',
      title,
      summary: report.summary,
      recommendedAction: report.recommendedAction,
      evidence
    }),
    source: 'kakao_ai_worker',
    job_id: isUuid(job.id || job.jobId) ? (job.id || job.jobId) : null,
    room_key: roomKey,
    customer_name: customerName,
    type: 'reservation_review',
    priority: report.status === 'available' ? 'high' : 'urgent',
    status: 'open',
    title,
    summary: report.summary,
    recommended_action: report.recommendedAction,
    suggested_reply_draft: report.suggestedReplyDraft,
    evidence,
    blocking_reason: report.status === 'available' ? null : report.recommendedAction,
    due_hint: 'now',
    decision_classification: text(decision?.classification || 'reservation'),
    decision_confidence: text(decision?.confidence || 'medium'),
    payload: {
      follow_up_route: 'schedule',
      sheet_availability: report.payload,
      sheet_request: sheetPayload?.args || null
    }
  };
}

export function enrichFollowUpRowsWithSheetAvailability(rows = [], sheetResult = null, sheetPayload = null, decision = {}, job = {}) {
  const report = buildSheetAvailabilityReport(sheetResult, sheetPayload);
  if (!report) return rows;
  const sourceRows = Array.isArray(rows) ? rows : [];
  const aiReconciled = decision?.post_action_reconciled === true;
  if (!sourceRows.length) {
    if (aiReconciled) return [];
    return [buildAvailabilityResultFollowUpRow(decision, job, sheetPayload, report)];
  }
  let enrichedAny = false;
  const enrichedRows = sourceRows.map((row) => {
    if (!isAvailabilityResultRelevantRow(row)) return row;
    enrichedAny = true;
    const evidence = Array.from(new Set([
      ...(Array.isArray(row.evidence) ? row.evidence.map(text).filter(Boolean) : []),
      report.reqID ? `확인요청 ${report.reqID}` : '',
      ...report.lines
    ].filter(Boolean))).slice(0, 12);
    const alreadyHasResult = new RegExp(report.reqID || '가용확인 결과').test(`${row.summary} ${row.recommended_action}`);
    return {
      ...row,
      priority: aiReconciled
        ? row.priority
        : (report.status === 'available' && row.priority !== 'urgent' ? (row.priority || 'high') : 'urgent'),
      summary: aiReconciled || alreadyHasResult
        ? row.summary
        : [row.summary, report.summary].map(text).filter(Boolean).join('\n'),
      recommended_action: aiReconciled ? row.recommended_action : report.recommendedAction,
      // The authoritative result arrived after the original AI turn. Never retain stale
      // prose or synthesize a replacement in code; a post-action Hermes pass owns it.
      suggested_reply_draft: aiReconciled ? row.suggested_reply_draft : '',
      evidence,
      blocking_reason: aiReconciled
        ? row.blocking_reason
        : (report.status === 'available' ? row.blocking_reason : (row.blocking_reason || report.recommendedAction)),
      payload: {
        ...(row.payload && typeof row.payload === 'object' ? row.payload : {}),
        follow_up_route: 'schedule',
        sheet_availability: report.payload
      }
    };
  });
  if (enrichedAny) return enrichedRows;
  if (aiReconciled) return enrichedRows;
  return [...enrichedRows, buildAvailabilityResultFollowUpRow(decision, job, sheetPayload, report)];
}

export function buildSheetFailureFollowUpRows(decision, job = {}, sheetResult = null, sheetPayload = null) {
  if (!sheetResult || sheetResult.success !== false) return [];
  if (sheetResult.error_type === 'duplicate_request') return [];
  const roomKey = text(job.room_key || job.roomKey || job.payload?.roomKey || '').slice(0, 240);
  const customerName = text(
    decision?.customer?.name
    || sheetPayload?.args?.예약자명
    || job.customer_name
    || job.customerName
    || '미확인 고객'
  ).slice(0, 120);
  const error = text(sheetResult.error).slice(0, 1000);
  const requestSummary = formatSheetRequestSummary(sheetPayload);
  const hash = createHash('sha256')
    .update([roomKey, customerName, sheetResult.error_type, error, requestSummary].join('|'))
    .digest('hex')
    .slice(0, 16);
  const isValidation = sheetResult.error_type === 'sheet_validation';
  const isNoContact = sheetResult.error_type === 'no_contact';
  const isPartial = sheetResult.partial_success === true;
  return [{
    follow_up_key: [
      normalizeKeyPart(roomKey, 120),
      normalizeKeyPart(customerName, 80),
      'sheet_write_rejected',
      hash
    ].join(':'),
    source: 'kakao_ai_worker',
    job_id: isUuid(job.id || job.jobId) ? (job.id || job.jobId) : null,
    room_key: roomKey,
    customer_name: customerName,
    type: 'reservation_review',
    priority: isValidation ? 'urgent' : 'high',
    status: 'open',
    title: isNoContact
      ? `${customerName} 연락처 요청 필요`
      : (isPartial ? `${customerName} 확인요청 후속 처리 확인 필요` : `${customerName} 확인요청 시트 입력 확인 필요`),
    summary: isPartial
      ? `확인요청 입력/가용 결과는 생성됐지만 후속 처리 일부가 실패했습니다: ${error}`
      : `GAS가 확인요청 입력을 거절했습니다: ${error}`,
    recommended_action: isPartial
      ? '권위 있는 가용 결과는 증거로 보존하되, 실패한 후속 처리를 먼저 복구하고 전체 상태를 다시 검토할 때까지 고객 안내를 보류하세요.'
      : isNoContact
      ? '확인요청은 연락처 없이도 생성되어야 합니다. 운영 GAS 배포 상태를 확인하고, 고객에게는 등록 전 필요한 연락처를 요청하세요.'
      : '날짜/시간/장비명/드롭다운 값을 확인한 뒤 확인요청을 수동 수정하거나 고객에게 필요한 정보를 다시 확인하세요.',
    suggested_reply_draft: '',
    evidence: [requestSummary, error].filter(Boolean).slice(0, 12),
    blocking_reason: error,
    due_hint: 'now',
    decision_classification: 'sheet_write_rejected',
    decision_confidence: 'blocked',
    payload: {
      follow_up_route: 'schedule',
      sheet_error_type: sheetResult.error_type,
      sheet_error: error,
      sheet_request: sheetPayload?.args || null,
      decision_classification: decision?.classification || null
    }
  }];
}

export function buildHermesArgs(prompt, config = {}) {
  const args = [];
  if (config.hermesProfile) args.push('--profile', config.hermesProfile);
  const configuredMaxTurns = Number(config.hermesMaxTurns || 90);
  const maxTurns = Math.min(90, Math.max(4, Number.isFinite(configuredMaxTurns) ? Math.floor(configuredMaxTurns) : 90));
  args.push('chat', '--yolo', '--max-turns', String(maxTurns), '-Q', '-t', HERMES_WORKER_TOOLSETS);
  const skills = text(config.hermesSkills).trim();
  if (skills) args.push('-s', skills);
  args.push('-q', prompt);
  return args;
}

export function buildKakaoTabAppleScript() {
  return `
on run argv
  set targetUrl to item 1 of argv
  tell application "Google Chrome"
    if (count of windows) = 0 then
      make new window
    end if
    set foundTab to false
    repeat with w from 1 to count of windows
      repeat with t from 1 to count of tabs of window w
        set tabUrl to URL of tab t of window w
        set tabTitle to title of tab t of window w
        set isMainChatList to false
        if (tabUrl contains "business.kakao.com") and (tabUrl contains "/chats") then set isMainChatList to true
        if (tabUrl contains "center-pf.kakao.com") and (tabUrl contains "/chats") then set isMainChatList to true
        if (tabUrl contains "/chats/") then set isMainChatList to false
        if (tabTitle is "카카오비즈니스 파트너센터") then set isMainChatList to true
        if (tabTitle contains " - 빌리지 - 카카오비즈니스") then set isMainChatList to false
        if isMainChatList then
          set active tab index of window w to t
          set index of window w to 1
          set URL of tab t of window w to targetUrl
          set foundTab to true
          exit repeat
        end if
      end repeat
      if foundTab then exit repeat
    end repeat
    if foundTab is false then
      set newWindow to make new window
      set URL of active tab of newWindow to targetUrl
    end if
    activate
    delay 2
    if foundTab then
      return "focused_list"
    else
      return "opened_list"
    end if
  end tell
end run
`.trim();
}

function isKakaoChatListUrl(url = '') {
  return /^https:\/\/(business|center-pf)\.kakao\.com(?:\/space\/[^/]+\/channel)?\/_[^/]+\/chats\/?(?:[?#]|$)/.test(String(url));
}

function isKakaoMainListTarget(target = {}) {
  const targetUrl = String(target.url || '');
  const targetTitle = String(target.title || '');
  const isMainTitle = targetTitle === '카카오비즈니스 파트너센터';
  const isConversationPopup = targetTitle.includes(' - 빌리지 - 카카오비즈니스')
    || /^https:\/\/(business|center-pf)\.kakao\.com(?:\/space\/[^/]+\/channel)?\/_[^/]+\/chats\/\d+(?:[/?#]|$)/.test(targetUrl);
  return target.type === 'page' && !isConversationPopup && (isKakaoChatListUrl(targetUrl) || isMainTitle);
}

export function pickKakaoMainListTarget(targets = []) {
  const candidates = targets.filter(isKakaoMainListTarget);
  return candidates.find((target) => isKakaoChatListUrl(target.url)) || candidates[0] || null;
}

async function devtoolsFetchText(baseUrl, pathname, { method = 'GET', fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const endpoint = `${String(baseUrl).replace(/\/+$/, '')}${pathname}`;
  const response = await fetchImpl(endpoint, {
    method,
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Chrome DevTools HTTP ${response.status}: ${body.slice(0, 500)}`);
  return body;
}

async function devtoolsFetchJson(baseUrl, pathname, options = {}) {
  const body = await devtoolsFetchText(baseUrl, pathname, options);
  return body ? JSON.parse(body) : null;
}

export function timeoutPromise(ms, message) {
  return new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    timer.unref?.();
  });
}

export async function inspectKakaoConversationDraft(target, options = {}) {
  return devtoolsEvaluateOnTarget(target,buildOwnedDraftInspectionExpression(),options);
}

async function devtoolsEvaluateOnTarget(target, expression, {
  timeoutMs = 15000,
  WebSocketImpl = globalThis.WebSocket
} = {}) {
  if (!target?.webSocketDebuggerUrl) throw new Error('DevTools target is missing webSocketDebuggerUrl');
  if (!WebSocketImpl) throw new Error('WebSocket is unavailable for Chrome DevTools fallback');
  const ws = new WebSocketImpl(target.webSocketDebuggerUrl);
  return new Promise((resolve, reject) => {
    const eventTarget = typeof ws.addEventListener === 'function';
    const listen = (name, listener) => eventTarget ? ws.addEventListener(name, listener) : ws.on(name, listener);
    const remove = (name, listener) => eventTarget ? ws.removeEventListener?.(name, listener) : ws.removeListener?.(name, listener);
    let settled = false;
    let sent = false;
    let socketClosed = false;
    let timer;
    const removeTerminalListeners = () => {
      remove('error', onError);
      remove('close', onClose);
    };
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      remove('open', onOpen);
      remove('message', onMessage);
      // Closing an unopened ws-style socket may emit error before close. Keep
      // these two handlers until close so cleanup cannot cause an uncaught error.
      if (socketClosed || ws.readyState === 3) removeTerminalListeners();
      try { ws.close?.(); } catch { removeTerminalListeners(); }
      if (error) reject(error);
      else resolve(value);
    };
    const deadline = (stage) => {
      clearTimeout(timer);
      // An active request must keep the process alive until it has an outcome.
      timer = setTimeout(() => finish(new Error(`Chrome DevTools ${stage} timed out after ${timeoutMs}ms`)), timeoutMs);
    };
    const malformed = () => finish(new Error('Chrome DevTools malformed Runtime.evaluate response'));
    const onMessage = (eventOrData) => {
      if (settled) return;
      let response;
      try { response = JSON.parse(eventTarget ? eventOrData.data : String(eventOrData)); }
      catch { malformed(); return; }
      if (!response || typeof response !== 'object' || Array.isArray(response)) { malformed(); return; }
      if (response.id == null) {
        if (typeof response.method !== 'string') malformed();
        return;
      }
      if (response.id !== 1) return;
      if (response.error && typeof response.error.message === 'string') {
        finish(new Error(`Chrome DevTools Runtime.evaluate failed: ${response.error.message}`));
        return;
      }
      if (response.result?.exceptionDetails && typeof response.result.exceptionDetails === 'object') {
        const detail = response.result.exceptionDetails.exception?.description
          || response.result.exceptionDetails.text
          || JSON.stringify(response.result.exceptionDetails);
        finish(new Error(`Chrome DevTools Runtime.evaluate exception: ${String(detail).slice(0, 800)}`));
        return;
      }
      if (response.error || typeof response.result?.result?.type !== 'string') { malformed(); return; }
      finish(null, response.result.result.value ?? null);
    };
    const onOpen = () => {
      if (settled || sent) return;
      sent = true;
      deadline('Runtime.evaluate');
      try {
        ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
          expression,
          awaitPromise: true,
          returnByValue: true,
          userGesture: true
        } }));
      } catch (error) { finish(error); }
    };
    const onError = (event) => finish(new Error(`Chrome DevTools websocket error: ${event?.error?.message || event?.message || 'connection failed'}`));
    const onClose = () => {
      socketClosed = true;
      if (settled) removeTerminalListeners();
      else finish(new Error('Chrome DevTools websocket closed before Runtime.evaluate completed'));
    };
    listen('open', onOpen);
    listen('message', onMessage);
    listen('error', onError);
    listen('close', onClose);
    deadline('websocket open');
  });
}

async function devtoolsCdpCallOnTarget(target, method, params = {}, {
  timeoutMs = 15000,
  WebSocketImpl = globalThis.WebSocket
} = {}) {
  if (!target?.webSocketDebuggerUrl) throw new Error('DevTools target is missing webSocketDebuggerUrl');
  if (!WebSocketImpl) throw new Error('WebSocket is unavailable for Chrome DevTools fallback');
  const ws = new WebSocketImpl(target.webSocketDebuggerUrl);
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    try { ws.close?.(); } catch {}
  };
  const opened = new Promise((resolve, reject) => {
    if (typeof ws.addEventListener === 'function') {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    } else {
      ws.on('open', resolve);
      ws.on('error', reject);
    }
  });
  try {
    await Promise.race([
      opened,
      timeoutPromise(timeoutMs, `Chrome DevTools websocket open timed out after ${timeoutMs}ms`)
    ]);
    const responsePromise = new Promise((resolve, reject) => {
      const onMessage = (eventOrData) => {
        const payload = typeof eventOrData?.data === 'string' ? eventOrData.data : String(eventOrData);
        const message = JSON.parse(payload);
        if (message.id === 1) resolve(message);
      };
      if (typeof ws.addEventListener === 'function') ws.addEventListener('message', onMessage);
      else ws.on('message', onMessage);
      try {
        ws.send(JSON.stringify({ id: 1, method, params }));
      } catch (error) {
        reject(error);
      }
    });
    const response = await Promise.race([
      responsePromise,
      timeoutPromise(timeoutMs, `Chrome DevTools ${method} timed out after ${timeoutMs}ms`)
    ]);
    if (response.error) throw new Error(`Chrome DevTools ${method} failed: ${response.error.message || JSON.stringify(response.error)}`);
    return response.result ?? {};
  } finally {
    cleanup();
  }
}

function buildKakaoRevealFileInputExpression() {
  return `(${async function kakaoRevealFileInput() {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // Kakao 2026-08-06 deploy: attach controls live behind shadow roots/iframe.
    const deepQueryAll = (selector) => {
      const out = [];
      const visitDoc = (doc) => {
        if (!doc) return;
        const roots = [doc];
        const walk = (node) => {
          for (const el of node.querySelectorAll('*')) {
            if (el.shadowRoot) { roots.push(el.shadowRoot); walk(el.shadowRoot); }
          }
        };
        try { walk(doc); } catch (walkError) { void walkError; }
        for (const root of roots) { try { out.push(...root.querySelectorAll(selector)); } catch (queryError) { void queryError; } }
        for (const frame of doc.querySelectorAll('iframe')) {
          try { if (frame.contentDocument) visitDoc(frame.contentDocument); } catch (frameError) { void frameError; }
        }
      };
      visitDoc(document);
      return out;
    };
    const existing = deepQueryAll('input[type="file"]');
    if (existing.length) return { inputCount: existing.length, clicked: false, window_title: document.title };
    const candidates = deepQueryAll('button, a, label, [role="button"]');
    const uploadButton = candidates.find((element) => {
      const value = [
        element.innerText,
        element.textContent,
        element.getAttribute?.('aria-label'),
        element.getAttribute?.('title'),
        element.getAttribute?.('data-testid'),
        element.className
      ].join(' ').toLowerCase();
      return /(파일|사진|이미지|첨부|photo|image|file|attach|upload)/i.test(value);
    });
    if (!uploadButton) return { inputCount: 0, clicked: false, reason: 'upload_button_not_found', window_title: document.title };
    uploadButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    uploadButton.click?.();
    await sleep(300);
    return {
      inputCount: deepQueryAll('input[type="file"]').length,
      clicked: true,
      window_title: document.title
    };
  }.toString()})()`;
}

function buildKakaoSendPendingAttachmentsExpression(expectedCount = 0) {
  return `(${async function kakaoSendPendingAttachments(count) {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // Kakao 2026-08-06 deploy: attach controls live behind shadow roots/iframe.
    const deepQueryAll = (selector) => {
      const out = [];
      const visitDoc = (doc) => {
        if (!doc) return;
        const roots = [doc];
        const walk = (node) => {
          for (const el of node.querySelectorAll('*')) {
            if (el.shadowRoot) { roots.push(el.shadowRoot); walk(el.shadowRoot); }
          }
        };
        try { walk(doc); } catch (walkError) { void walkError; }
        for (const root of roots) { try { out.push(...root.querySelectorAll(selector)); } catch (queryError) { void queryError; } }
        for (const frame of doc.querySelectorAll('iframe')) {
          try { if (frame.contentDocument) visitDoc(frame.contentDocument); } catch (frameError) { void frameError; }
        }
      };
      visitDoc(document);
      return out;
    };
    const inputs = deepQueryAll('input[type="file"]');
    const selectedFileCount = inputs.reduce((sum, input) => sum + (input.files?.length || 0), 0);
    await sleep(700);
    const buttons = deepQueryAll('button').filter((button) => !button.disabled && button.getAttribute('aria-disabled') !== 'true');
    const sendButton = [...buttons].reverse().find((button) => (button.innerText || button.textContent || '').trim() === '전송')
      || [...buttons].reverse().find((button) => String(button.className || '').includes('btn_submit'));
    if (sendButton) {
      sendButton.click();
      await sleep(1800);
    }
    return {
      selectedFileCount,
      expectedFileCount: count,
      sendClicked: Boolean(sendButton),
      window_title: document.title
    };
  }.toString()})(${JSON.stringify(expectedCount)})`;
}

export function kakaoAttachmentReadback(before, after, files) {
  if (!before?.href || before.href !== after?.href || !Array.isArray(before.messages) || !Array.isArray(after.messages)) return false;
  const names = files.map(file=>path.basename(file).normalize('NFC'));
  if (!names.length || new Set(names).size !== names.length) return false;
  const count = (snapshot, name) => snapshot.messages.filter(message=>{
    const value=String(message.text || '').normalize('NFC').trim();
    // Kakao file cards concatenate the name and metadata without whitespace.
    const fileCard=value.startsWith(name) && /^(?:$|\s|유효기간|용량)/.test(value.slice(name.length));
    const layout=message.layout;
    const rightMargin=layout?.viewport_width-layout?.right;
    // Saved production file cards use a 20px right gutter, even at 420px width.
    // Do not infer ordinary message roles from width or text. For an exact file
    // card only, this narrow right-edge signature can resolve unknown metadata.
    const outgoingFileCard=message.role==='unknown' && /유효기간.*용량/.test(value)
      && Number.isFinite(rightMargin) && rightMargin>=0 && rightMargin<=32
      && Number.isFinite(layout.left) && layout.left>=80 && layout.left>rightMargin+40;
    return fileCard && (message.role==='staff' || outgoingFileCard)
      && !/전송\s*실패|전송\s*중|업로드\s*중|다시\s*전송|failed|uploading/i.test(value);
  }).length;
  return names.every(name=>count(after,name)>count(before,name));
}

export async function attachKakaoFilesViaDevtools(target, attachmentPaths = [], {
  timeoutMs = 20000,
  evaluateImpl = devtoolsEvaluateOnTarget,
  cdpCallImpl = devtoolsCdpCallOnTarget,
  evidenceMaxAttempts = 8,
  evidencePollMs = 500
} = {}) {
  if (!target?.webSocketDebuggerUrl) return { attached: false, reason: 'conversation_target_missing' };
  const files = normalizeKakaoAttachmentPaths(attachmentPaths);
  if (!files.length) return { attached: false, reason: 'no_attachment_paths', files: [] };
  const missing = files.filter((filePath) => !fs.existsSync(filePath));
  if (missing.length) return { attached: false, reason: 'attachment_file_missing', files, missing };

  const readSnapshot = () => evaluateImpl(target, buildKakaoConversationTextExpression(), {timeoutMs});
  let before;
  try { before = await readSnapshot(); } catch { return {attached:false,reason:'attachment_baseline_unavailable',files}; }
  if (!before?.href || !Array.isArray(before.messages)) return {attached:false,reason:'attachment_baseline_unavailable',files};
  const verify = async () => {
    for (let attempt=0; attempt<evidenceMaxAttempts; attempt++) {
      if (attempt && evidencePollMs) await new Promise(resolve=>setTimeout(resolve,evidencePollMs));
      const after = await readSnapshot().catch(()=>null);
      if (kakaoAttachmentReadback(before, after, files)) return {attached:true,readbackConfirmed:true,reason:'new_attachment_messages_verified'};
    }
    return {attached:false,readbackConfirmed:false,reason:'attachment_send_not_verified'};
  };

  let revealResult = null;
  try {
    revealResult = await evaluateImpl(target, buildKakaoRevealFileInputExpression(), { timeoutMs });
  } catch (error) {
    revealResult = { error: error.message.slice(0, 500) };
  }

  const findFileInput = async () => {
      // Prefer DOM.performSearch first: Kakao file inputs often live in shadow roots,
      // and DOM.querySelector can throw "Could not find node with given id" on pierced trees.
      try {
        const search = await cdpCallImpl(target, 'DOM.performSearch', { query: 'input[type="file"]', includeUserAgentShadowDOM: true }, { timeoutMs });
        if (search?.searchId && Number(search?.resultCount || 0) > 0) {
          const results = await cdpCallImpl(target, 'DOM.getSearchResults', { searchId: search.searchId, fromIndex: 0, toIndex: Math.min(5, Number(search.resultCount || 1)) }, { timeoutMs });
          await cdpCallImpl(target, 'DOM.discardSearchResults', { searchId: search.searchId }, { timeoutMs }).catch(() => {});
          const ids = Array.isArray(results?.nodeIds) ? results.nodeIds : [];
          for (const rawId of ids) {
            const nodeId = Number(rawId || 0);
            if (nodeId) return nodeId;
          }
        }
      } catch (searchError) {
        void searchError;
      }
      try {
        const doc = await cdpCallImpl(target, 'DOM.getDocument', { depth: -1, pierce: true }, { timeoutMs });
        const rootNodeId = doc?.root?.nodeId;
        if (!rootNodeId) return 0;
        const query = await cdpCallImpl(target, 'DOM.querySelector', { nodeId: rootNodeId, selector: 'input[type="file"]' }, { timeoutMs });
        if (Number(query?.nodeId || 0)) return Number(query.nodeId);
      } catch (queryError) {
        void queryError;
      }
      return 0;
    };

  let nodeId = await findFileInput();
    if (!nodeId && !revealResult?.clicked) {
      revealResult = await evaluateImpl(target, buildKakaoRevealFileInputExpression(), { timeoutMs }).catch((error) => ({ error: error.message.slice(0, 500) }));
      nodeId = await findFileInput();
    }

    // Fallback: assign File/DataTransfer in-page when CDP cannot resolve a stable nodeId
    // (observed on Kakao Channel Manager conversation windows with shadow-root inputs).
    if (!nodeId) {
      const filePayloads = files.map((filePath) => ({
        name: path.basename(filePath),
        type: String(filePath).toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
        base64: fs.readFileSync(filePath).toString('base64')
      }));
      const assignResult = await evaluateImpl(target, `(() => {
        const payloads = ${JSON.stringify(filePayloads)};
        const inputs = Array.from(document.querySelectorAll('input[type="file"]'));
        if (!inputs.length) {
          const deep = [];
          const walk = (root) => {
            if (!root) return;
            if (root.querySelectorAll) {
              root.querySelectorAll('input[type="file"]').forEach((el) => deep.push(el));
            }
            const tree = root.querySelectorAll ? root.querySelectorAll('*') : [];
            tree.forEach((el) => {
              if (el.shadowRoot) walk(el.shadowRoot);
            });
          };
          walk(document);
          inputs.push(...deep);
        }
        if (!inputs.length) return { ok: false, reason: 'no_file_input_in_page' };
        const dt = new DataTransfer();
        for (const item of payloads) {
          const bin = atob(item.base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          dt.items.add(new File([bytes], item.name, { type: item.type || 'application/octet-stream' }));
        }
        let assigned = 0;
                let usedInputIndex = -1;
                // IMPORTANT: assign to exactly ONE file input. Kakao conversation windows
                // often expose 2+ hidden file inputs; filling all of them double-sends.
                for (let i = 0; i < inputs.length; i++) {
                  const input = inputs[i];
                  try {
                    input.files = dt.files;
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    assigned = 1;
                    usedInputIndex = i;
                    break;
                  } catch (e) {}
                }
                return {
                  ok: assigned > 0,
                  assigned,
                  usedInputIndex,
                  inputCount: inputs.length,
                  fileCount: payloads.length,
                  window_title: document.title
                };
      })()`, { timeoutMs: Math.max(timeoutMs, 60000) }).catch((error) => ({ ok: false, error: error.message.slice(0, 500) }));

      if (!assignResult?.ok) {
        return { attached: false, reason: 'file_input_not_found', files, revealResult, assignResult };
      }

      await new Promise((r) => setTimeout(r, 2500));
      const sendResult = await evaluateImpl(target, buildKakaoSendPendingAttachmentsExpression(files.length), { timeoutMs })
        .catch((error) => ({ sendClicked: false, error: error.message.slice(0, 500) }));
      return {...await verify(),files,fileCount:files.length,inputNodeId:0,revealResult,assignResult,sendResult};
    }

    await cdpCallImpl(target, 'DOM.setFileInputFiles', { nodeId, files }, { timeoutMs });
    const sendResult = await evaluateImpl(target, buildKakaoSendPendingAttachmentsExpression(files.length), { timeoutMs })
      .catch((error) => ({ sendClicked: false, error: error.message.slice(0, 500) }));
    return {...await verify(),files,fileCount:files.length,inputNodeId:nodeId,revealResult,sendResult};
}

async function devtoolsFetchTextWithFallbackMethod(baseUrl, pathname, options = {}) {
  try {
    return await devtoolsFetchText(baseUrl, pathname, { ...options, method: 'PUT' });
  } catch (error) {
    return devtoolsFetchText(baseUrl, pathname, { ...options, method: 'GET' });
  }
}

export async function ensureKakaoChannelManagerTabViaDevtools({
  url = DEFAULT_KAKAO_CHANNEL_MANAGER_URL,
  cdpBaseUrl,
  timeoutMs = 10000,
  fetchImpl = fetch
} = {}) {
  if (!cdpBaseUrl) throw new Error('KAKAO_REMOTE_DEBUGGING_PORT or KAKAO_DEVTOOLS_URL is required');
  const targets = await devtoolsFetchJson(cdpBaseUrl, '/json/list', { fetchImpl, timeoutMs });
  const existing = pickKakaoMainListTarget(Array.isArray(targets) ? targets : []);
  if (existing?.id) {
    return { status: 'ready_list_via_devtools', targetId: existing.id, url: existing.url || '' };
  }

  const newTargetBody = await devtoolsFetchTextWithFallbackMethod(
    cdpBaseUrl,
    `/json/new?${encodeURIComponent(url)}`,
    { fetchImpl, timeoutMs }
  );
  let newTarget = null;
  try { newTarget = newTargetBody ? JSON.parse(newTargetBody) : null; } catch {}
  if (newTarget?.id) {
    await devtoolsFetchTextWithFallbackMethod(cdpBaseUrl, `/json/activate/${encodeURIComponent(newTarget.id)}`, { fetchImpl, timeoutMs }).catch(() => '');
  }
  return { status: 'opened_list_via_devtools', targetId: newTarget?.id || null, url };
}

async function ensureKakaoChannelManagerTabViaAppleScript({ url, timeoutMs, spawnImpl }) {
  if (process.platform !== 'darwin') return { status: 'skipped_non_macos' };
  const child = spawnImpl('osascript', ['-e', buildKakaoTabAppleScript(), url], {
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stdout = '';
  let stderr = '';
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      try { child.kill?.('SIGTERM'); } catch {}
      finish(reject, new Error(`Kakao Channel Manager tab focus timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout?.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr?.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => finish(reject, error));
    child.on('close', (code) => {
      if (code === 0) finish(resolve, { status: stdout.trim() || 'ok' });
      else finish(reject, new Error(`Kakao Channel Manager tab focus failed ${code}: ${stderr || stdout}`));
    });
  });
}

export async function ensureKakaoChannelManagerTab({
  url = DEFAULT_KAKAO_CHANNEL_MANAGER_URL,
  timeoutMs = 10000,
  spawnImpl = spawn,
  fetchImpl = fetch,
  cdpBaseUrl = kakaoDevtoolsBaseUrlFromEnv(),
  allowAppleScriptFallback = process.env.KAKAO_APPLESCRIPT_FALLBACK === '1'
} = {}) {
  if (cdpBaseUrl) {
    try {
      return await ensureKakaoChannelManagerTabViaDevtools({ url, cdpBaseUrl, timeoutMs, fetchImpl });
    } catch (error) {
      if (!allowAppleScriptFallback) {
        throw new Error(
          `Kakao Channel Manager tab focus via Chrome DevTools failed: ${error.message}. ` +
          'Restart with scripts/kakao-automation start so the isolated automation Chrome exposes its DevTools port.'
        );
      }
    }
  }
  return ensureKakaoChannelManagerTabViaAppleScript({ url, timeoutMs, spawnImpl });
}

export function buildCloseKakaoConversationWindowAppleScript() {
  return `
on run argv
  set targetTitle to item 1 of argv
  set customerHint to item 2 of argv
  tell application "Google Chrome"
    repeat with w from 1 to count of windows
      set windowTitle to title of window w
      set isKakaoCustomerPopup to (windowTitle contains " - 빌리지 - 카카오비즈니스")
      set exactMatch to (windowTitle is targetTitle)
      set relaxedMatch to ((customerHint is not "") and (windowTitle contains customerHint))
      if isKakaoCustomerPopup and (exactMatch or relaxedMatch) then
        close window w
        return "closed_conversation_window"
      end if
    end repeat
  end tell
  return "conversation_window_not_found"
end run
`.trim();
}

export async function closeKakaoConversationWindow(windowInfo = {}, {
  timeoutMs = 10000,
  spawnImpl = spawn,
  platform = process.platform,
  cuaDriverCommand = 'cua-driver'
} = {}) {
  if (platform === 'win32') {
    const title = text(windowInfo.title).trim();
    const pid = Number(windowInfo.pid);
    const windowId = Number(windowInfo.window_id);
    if (!title.includes(' - 빌리지 - 카카오비즈니스')) return { status: 'skipped_not_kakao_conversation_window' };
    if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(windowId) || windowId <= 0) {
      return { status: 'skipped_missing_kakao_conversation_window_id' };
    }
    await spawnText(cuaDriverCommand, [
      'call',
      'press_key',
      JSON.stringify({ pid, window_id: windowId, key: 'f4', modifiers: ['alt'] }),
      '--compact'
    ], { timeoutMs, spawnImpl });
    return { status: 'closed_conversation_window' };
  }
  if (platform !== 'darwin') return { status: 'skipped_non_macos' };
  const title = text(windowInfo.title).trim();
  if (!title || !title.includes(' - 빌리지 - 카카오비즈니스')) return { status: 'skipped_not_kakao_conversation_window' };
  const customerHint = title.split(' - 빌리지 - 카카오비즈니스')[0].replace(/^\(\d+\)\s*/, '').trim();
  const child = spawnImpl('osascript', ['-e', buildCloseKakaoConversationWindowAppleScript(), title, customerHint], {
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stdout = '';
  let stderr = '';
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      try { child.kill?.('SIGTERM'); } catch {}
      finish(reject, new Error(`Kakao conversation window close timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout?.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr?.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => finish(reject, error));
    child.on('close', (code) => {
      if (code === 0) finish(resolve, { status: stdout.trim() || 'ok' });
      else finish(reject, new Error(`Kakao conversation window close failed ${code}: ${stderr || stdout}`));
    });
  });
}

function ownedRoomDependencies({ cdpBaseUrl, timeoutMs, fetchImpl, evaluateImpl, cdpCallImpl }) {
  return {
    cdpBaseUrl,
    fetchJson: (base, endpoint) => devtoolsFetchJson(base, endpoint, { fetchImpl, timeoutMs }),
    callCdp: (target, method, params) => cdpCallImpl(target, method, params, { timeoutMs }),
    inspectDraft: (target) => evaluateImpl(target, buildOwnedDraftInspectionExpression(), { timeoutMs })
  };
}

export async function closeKakaoConversationTargetViaDevtools(targetInfo = {}, {
  cdpBaseUrl = kakaoDevtoolsBaseUrlFromEnv(),
  timeoutMs = 10000,
  fetchImpl = fetch,
  evaluateImpl = devtoolsEvaluateOnTarget,
  cdpCallImpl = devtoolsCdpCallOnTarget,
  sharedGatewayIdle = isSharedHermesGatewayIdle
} = {}) {
  if (targetInfo.owned_capture === true) return closeOwnedKakaoRoom(targetInfo, ownedRoomDependencies({ cdpBaseUrl, timeoutMs, fetchImpl, evaluateImpl, cdpCallImpl }));
  if (!targetInfo?.id || !cdpBaseUrl) return { status: 'skipped_missing_devtools_target' };
  if (targetInfo.close_safe === false) {
    return { status: 'skipped_unsafe_main_target', targetId: targetInfo.id };
  }
  if (!sharedGatewayIdle()) return { status: 'skipped_shared_gateway_active_or_unknown', targetId: targetInfo.id };
  const targets = await devtoolsFetchJson(cdpBaseUrl, '/json/list', { fetchImpl, timeoutMs });
  if (!Array.isArray(targets) || !targets.some((target) => target.id !== targetInfo.id && isKakaoMainListTarget(target))) {
    return { status: 'skipped_unsafe_main_target', targetId: targetInfo.id };
  }
  if (!targetInfo.url || !targets.some((target) => target.type === 'page' && target.id === targetInfo.id
    && target.url === targetInfo.url && !isKakaoMainListTarget(target))) {
    return { status: 'skipped_changed_target', targetId: targetInfo.id };
  }
  if (!sharedGatewayIdle()) return { status: 'skipped_shared_gateway_active_or_unknown', targetId: targetInfo.id };
  // Do not retry with stale activity/target evidence after a slow failed close.
  const body = await devtoolsFetchText(cdpBaseUrl, `/json/close/${encodeURIComponent(targetInfo.id)}`, { fetchImpl, timeoutMs });
  return { status: 'closed_conversation_target', targetId: targetInfo.id, body: String(body || '').slice(0, 200) };
}

export async function openKakaoChannelManagerUrl({ url = DEFAULT_KAKAO_CHANNEL_MANAGER_URL, timeoutMs = 10000, execFileImpl = execFile } = {}) {
  if (process.platform !== 'darwin') return { status: 'skipped_non_macos' };
  await execFileText('open', ['-a', 'Google Chrome', url], { timeoutMs, execFileImpl });
  await new Promise((resolve) => setTimeout(resolve, 2000));
  return { status: 'opened_or_focused_list' };
}

function spawnText(command, args, { timeoutMs = 15000, maxBuffer = 5_000_000, spawnImpl = spawn } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
      finish(reject, new Error(`${command} ${args.join(' ')} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString();
      if (stdout.length > maxBuffer) {
        try { child.kill('SIGTERM'); } catch {}
        finish(reject, new Error(`${command} output exceeded ${maxBuffer} bytes`));
      }
    });
    child.stderr?.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => finish(reject, error));
    child.on('close', (code, signal) => {
      if (settled) return;
      if (code === 0) finish(resolve, stdout);
      else finish(reject, new Error(`${command} ${args.join(' ')} failed code=${code ?? signal}: ${stderr || stdout}`));
    });
  });
}

function execFileText(command, args, { timeoutMs = 15000, execFileImpl = execFile } = {}) {
  return new Promise((resolve, reject) => {
    execFileImpl(command, args, { timeout: timeoutMs, maxBuffer: 5_000_000 }, (error, stdout, stderr) => {
      if (error) {
        const detail = [
          `message=${error.message}`,
          error.code !== undefined ? `code=${error.code}` : '',
          error.signal ? `signal=${error.signal}` : '',
          stderr ? `stderr=${String(stderr).slice(0, 1000)}` : '',
          stdout ? `stdout=${String(stdout).slice(0, 1000)}` : ''
        ].filter(Boolean).join(' ');
        reject(new Error(`${command} ${args.join(' ')} failed: ${detail}`));
      } else {
        resolve(String(stdout));
      }
    });
  });
}

export async function getMacUserIdleSeconds({ timeoutMs = 1200, execFileImpl = execFile } = {}) {
  if (process.platform !== 'darwin') return null;
  const stdout = await execFileText('ioreg', ['-c', 'IOHIDSystem'], { timeoutMs, execFileImpl });
  return parseMacHidIdleSeconds(stdout);
}

export async function checkKakaoCuaFallbackAllowed({
  mode = process.env.KAKAO_WORKER_CONTROL_MODE,
  minIdleSeconds = numberFromEnv(process.env.KAKAO_CUA_MIN_IDLE_SECONDS, 0),
  timeoutMs = 1200,
  execFileImpl = execFile
} = {}) {
  const normalizedMode = normalizeKakaoWorkerControlMode(mode);
  if (normalizedMode === 'cua_first') {
    return { allowed: true, mode: normalizedMode, reason: 'cua_first_mode' };
  }
  if (normalizedMode === 'devtools_only') {
    return { allowed: false, mode: normalizedMode, reason: 'cua_disabled_by_control_mode' };
  }
  const minIdle = Math.max(0, numberFromEnv(minIdleSeconds, 0));
  if (minIdle <= 0) {
    return { allowed: true, mode: normalizedMode, reason: 'idle_guard_disabled' };
  }
  try {
    const userIdleSeconds = await getMacUserIdleSeconds({ timeoutMs, execFileImpl });
    if (!Number.isFinite(userIdleSeconds)) {
      return { allowed: false, mode: normalizedMode, reason: 'human_idle_unknown', minIdleSeconds: minIdle };
    }
    if (userIdleSeconds < minIdle) {
      return {
        allowed: false,
        mode: normalizedMode,
        reason: 'human_recently_active',
        userIdleSeconds: Math.round(userIdleSeconds * 10) / 10,
        minIdleSeconds: minIdle
      };
    }
    return {
      allowed: true,
      mode: normalizedMode,
      reason: 'human_idle_guard_passed',
      userIdleSeconds: Math.round(userIdleSeconds * 10) / 10,
      minIdleSeconds: minIdle
    };
  } catch (error) {
    return {
      allowed: false,
      mode: normalizedMode,
      reason: 'human_idle_check_failed',
      minIdleSeconds: minIdle,
      error: error.message.slice(0, 500)
    };
  }
}

function isVillageAutomationChromeWindowTitle(title = '') {
  const value = String(title || '');
  return value.includes('🤖 자동화 크롬');
}

function isVillageStaffChromeWindowTitle(title = '') {
  const value = String(title || '');
  return value.includes('💁🏻 직원용 크롬') || value.includes('직원용 크롬');
}

function isVillageStaffChromeWindowState(state = {}) {
  const value = `${state?.title || ''}\n${state?.window_title || ''}\n${state?.tree_markdown || ''}`;
  return isVillageStaffChromeWindowTitle(value);
}

function isVillageAutomationChromeWindowState(state = {}) {
  const value = `${state?.title || ''}\n${state?.window_title || ''}\n${state?.tree_markdown || ''}`;
  return isVillageAutomationChromeWindowTitle(value);
}

function rankKakaoMainListWindows(windows = []) {
  const candidates = windows.filter((w) => {
    const title = String(w.title || '');
    return String(w.app_name || '').includes('Chrome') &&
      title.includes('카카오비즈니스 파트너센터') &&
      !title.includes(' - 빌리지 - ') &&
      !isVillageStaffChromeWindowTitle(title);
  });
  candidates.sort((a, b) => {
    const aTitle = String(a.title || '');
    const bTitle = String(b.title || '');
    const aScore = (isVillageAutomationChromeWindowTitle(aTitle) ? 100000 : 0) +
      (a.is_on_screen ? 1000 : 0) +
      ((a.bounds?.width || 0) * (a.bounds?.height || 0));
    const bScore = (isVillageAutomationChromeWindowTitle(bTitle) ? 100000 : 0) +
      (b.is_on_screen ? 1000 : 0) +
      ((b.bounds?.width || 0) * (b.bounds?.height || 0));
    return bScore - aScore;
  });
  return candidates;
}

export function pickKakaoMainListWindow(windows = []) {
  return rankKakaoMainListWindows(windows)[0] || null;
}

export function findChatRowElementIndex(treeMarkdown = '', hints = []) {
  const safeHints = hints.map((h) => String(h || '').trim()).filter(Boolean);
  if (!safeHints.length) return null;
  const lines = String(treeMarkdown || '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.includes('AXLink')) continue;
    const block = lines.slice(i, i + 8).join('\n');
    if (!safeHints.some((hint) => block.includes(hint))) continue;
    if (line.includes('채팅') || line.includes('카카오')) continue;
    const match = line.match(/\[(\d+)\]\s+AXLink/);
    if (match) return Number(match[1]);
  }
  return null;
}

export function findKakaoChatSearchInputElementIndex(treeMarkdown = '') {
  const lines = String(treeMarkdown || '').split('\n');
  const inputLinePattern = /\[(\d+)\].*(AXTextField|AXSearchField|AXTextArea)/;
  const isBadInputBlock = (block) => /주소창|address|omnibox|URL|채팅 메시지 입력 폼|메시지 입력|채팅.*입력|내용 입력/i.test(block);
  const isLikelySearchBlock = (block) => /검색|Search|채팅방|친구|고객|이름/i.test(block);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!inputLinePattern.test(line)) continue;
    const block = lines.slice(Math.max(0, i - 6), i + 10).join('\n');
    if (isBadInputBlock(block)) continue;
    if (isLikelySearchBlock(block)) {
      const match = line.match(/\[(\d+)\]/);
      if (match) return Number(match[1]);
    }
  }

  const fallback = lines.find((line) =>
    inputLinePattern.test(line) &&
    /검색|Search/i.test(line) &&
    !/주소창|address|채팅 메시지 입력 폼|메시지 입력|내용 입력/i.test(line)
  );
  const match = fallback?.match(/\[(\d+)\]/);
  return match ? Number(match[1]) : null;
}

function normalizeKakaoChatSearchTerm(value = '') {
  const cleaned = text(value)
    .replace(/\s*-\s*빌리지\s*-\s*카카오비즈니스.*$/i, '')
    .replace(/^\(\d+\)\s*/, '')
    .replace(/^중요\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 2) return '';
  if (/카카오비즈니스|파트너센터|채팅 목록|보낸 메시지 가이드/.test(cleaned)) return '';
  return cleaned.slice(0, 40);
}

function buildKakaoChatSearchTerms(hints = []) {
  const terms = hints
    .map(normalizeKakaoChatSearchTerm)
    .filter(Boolean)
    .sort((a, b) => a.length - b.length);
  return [...new Set(terms)].slice(0, 3);
}

async function typeKakaoChatSearchTerm({ win, searchInputIndex, searchTerm, cuaDriverCommand, timeoutMs, spawnImpl }) {
  await spawnText(cuaDriverCommand, [
    'call', 'press_key', JSON.stringify({ pid: win.pid, window_id: win.window_id, element_index: searchInputIndex, key: 'a', modifiers: ['cmd'] }), '--compact'
  ], { timeoutMs, spawnImpl });
  await spawnText(cuaDriverCommand, [
    'call', 'press_key', JSON.stringify({ pid: win.pid, window_id: win.window_id, element_index: searchInputIndex, key: 'delete' }), '--compact'
  ], { timeoutMs, spawnImpl });
  await spawnText(cuaDriverCommand, [
    'call', 'type_text', JSON.stringify({ pid: win.pid, window_id: win.window_id, element_index: searchInputIndex, text: searchTerm, delay_ms: 5 }), '--compact'
  ], { timeoutMs, spawnImpl });
}

async function findChatRowElementIndexViaSearch({ win, hints, initialTreeMarkdown, cuaDriverCommand, timeoutMs, spawnImpl }) {
  const searchInputIndex = findKakaoChatSearchInputElementIndex(initialTreeMarkdown);
  const searchTerms = buildKakaoChatSearchTerms(hints);
  if (!searchInputIndex || !searchTerms.length) return { elementIndex: null, searchInputIndex, searchTerms, searched: false };

  const tried = [];
  for (const searchTerm of searchTerms) {
    tried.push(searchTerm);
    await typeKakaoChatSearchTerm({ win, searchInputIndex, searchTerm, cuaDriverCommand, timeoutMs, spawnImpl });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const searchStateText = await spawnText(cuaDriverCommand, [
      'call', 'get_window_state', JSON.stringify({ pid: win.pid, window_id: win.window_id, max_elements: 900 }), '--compact'
    ], { timeoutMs, spawnImpl });
    const searchState = JSON.parse(searchStateText);
    const elementIndex = findChatRowElementIndex(searchState.tree_markdown || '', [searchTerm, ...hints]);
    if (elementIndex) return { elementIndex, searchInputIndex, searchTerms, searched: true, searchTerm, tried };
  }
  return { elementIndex: null, searchInputIndex, searchTerms, searched: true, tried };
}

async function captureKakaoConversationEvidenceFromWindow(conversationWindow, hints, { timeoutMs, spawnImpl, cuaDriverCommand } = {}) {
  try {
    const openedState = await getKakaoWindowState({
      win: conversationWindow,
      cuaDriverCommand,
      timeoutMs,
      spawnImpl,
      maxElements: 900
    });
    return extractKakaoConversationEvidence(openedState.tree_markdown || '', {
      title: conversationWindow.title || openedState.title || openedState.window_title || '',
      hints,
      maxItems: 80
    });
  } catch (error) {
    return { source: 'live_kakao_ax_after_navigation', error: error.message.slice(0, 300) };
  }
}

function rankKakaoConversationWindows(windows = [], hints = []) {
  const candidates = windows.filter((w) => {
    const title = String(w.title || '');
    return String(w.app_name || '').includes('Chrome') &&
      title.includes(' - 빌리지 - 카카오비즈니스') &&
      hints.some((hint) => title.includes(hint)) &&
      !isVillageStaffChromeWindowTitle(title);
  });
  candidates.sort((a, b) => {
    const aTitle = String(a.title || '');
    const bTitle = String(b.title || '');
    return Number(isVillageAutomationChromeWindowTitle(bTitle)) - Number(isVillageAutomationChromeWindowTitle(aTitle)) ||
      Number(b.is_on_screen) - Number(a.is_on_screen);
  });
  return candidates;
}

export function pickKakaoConversationWindow(windows = [], hints = []) {
  return rankKakaoConversationWindows(windows, hints)[0] || null;
}

function extractKakaoRoomIds(job = {}) {
  const values = [job?.room_key, job?.roomKey, job?.room_id, job?.roomId]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  return [...new Set(values.flatMap((value) => {
    const direct = value.match(/(?:^|:)\s*(\d+)$/);
    const fromUrl = value.match(/\/chats\/(\d+)(?:[/?#]|$)/);
    return [direct?.[1], fromUrl?.[1]].filter(Boolean);
  }))];
}

export function pickKakaoConversationTarget(targets = [], hints = [], roomIds = []) {
  const safeHints = hints.map((hint) => String(hint || '').trim()).filter(Boolean);
  const safeRoomIds = roomIds.map((value) => String(value || '').trim()).filter(Boolean);
  const candidates = (Array.isArray(targets) ? targets : []).filter((target) => {
    const title = String(target?.title || '');
    const url = String(target?.url || '');
    const roomId = url.match(/\/chats\/(\d+)(?:[/?#]|$)/)?.[1] || '';
    const roomExact = safeRoomIds.includes(roomId);
    return target?.type === 'page' &&
      /^https:\/\/(business|center-pf)\.kakao\.com(?:\/space\/[^/]+\/channel)?\/_[^/]+\/chats\/\d+/.test(url) &&
      (roomExact || (
        title.includes(' - 빌리지 - 카카오비즈니스') &&
        ((!safeRoomIds.length && !safeHints.length) || safeHints.some((hint) => title.includes(hint)))
      ));
  });
  candidates.sort((a, b) => {
    const aTitle = String(a.title || '');
    const bTitle = String(b.title || '');
    const aRoomId = String(a?.url || '').match(/\/chats\/(\d+)(?:[/?#]|$)/)?.[1] || '';
    const bRoomId = String(b?.url || '').match(/\/chats\/(\d+)(?:[/?#]|$)/)?.[1] || '';
    const aRoomExact = safeRoomIds.includes(aRoomId) ? 1 : 0;
    const bRoomExact = safeRoomIds.includes(bRoomId) ? 1 : 0;
    const aExact = safeHints.some((hint) => aTitle.startsWith(`${hint} -`)) ? 1 : 0;
    const bExact = safeHints.some((hint) => bTitle.startsWith(`${hint} -`)) ? 1 : 0;
    return bRoomExact - aRoomExact || bExact - aExact;
  });
  return candidates[0] || null;
}

// 카카오 파트너센터가 알림톡/브랜드메시지 발송 지점마다 채팅창에 렌더링하는 placeholder UI 문장.
// 실제 발화가 아닌데 evidence에 들어가면 '빌리지님의 답장'으로 오염된다 (2026-08-11 사례A 진단:
// 최소 6개 고객 스레드 evidence에 이 문장이 실제 답장처럼 수집돼 있었다). 시각이 붙는 변형이
// 있으므로 정확 일치가 아니라 포함 매치로 거른다.
const KAKAO_UI_PLACEHOLDER_FRAGMENTS = ['알림톡/브랜드메시지는 관리자센터에서 확인할 수 없어요'];

export function isKakaoUiPlaceholderLine(value = '') {
  return KAKAO_UI_PLACEHOLDER_FRAGMENTS.some((fragment) => String(value || '').includes(fragment));
}

export function extractKakaoConversationEvidence(treeMarkdown = '', { title = '', hints = [], maxItems = 80 } = {}) {
  const skipExact = new Set([
    '채팅방 레이어', '친구', '채팅 메시지 입력 폼', '보낸 메시지 가이드', '여기까지 읽었습니다.',
    '사진', '동영상', '파일', '이모티콘', '전송', '상담 완료하기', '채팅방 나가기'
  ]);
  const values = [];
  const regex = /AXStaticText = "([^"]*)"/g;
  let match;
  while ((match = regex.exec(String(treeMarkdown)))) {
    let value = match[1].replace(/\\n/g, ' ').trim();
    if (!value || skipExact.has(value) || isKakaoUiPlaceholderLine(value)) continue;
    if (value.length > 500) value = `${value.slice(0, 500)}…`;
    values.push(value);
  }
  const tail = values.slice(-maxItems);
  const hintMatched = hints.some((hint) => String(title).includes(hint) || tail.some((value) => value.includes(hint)));
  return {
    source: 'live_kakao_ax_after_navigation',
    title,
    hint_matched: hintMatched,
    hints,
    visible_static_text_tail: tail,
    note: 'Live AX text captured after deterministic navigation. It is browser evidence for the AI to inspect, not a deterministic business classification.'
  };
}

export function normalizeKakaoConversationMessages(messages = [], { maxItems = 80 } = {}) {
  const normalized = [];
  const seenIds = new Set();
  for (const candidate of Array.isArray(messages) ? messages : []) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    const role = ['customer', 'staff', 'unknown'].includes(String(candidate.role || '').trim())
      ? String(candidate.role).trim()
      : 'unknown';
    const messageText = String(candidate.text || '')
      .normalize('NFKC')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[\t ]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
      .slice(0, 2_000);
    if (!messageText || isKakaoUiPlaceholderLine(messageText)) continue;
    const order = normalized.length + 1;
    const textHash = createHash('sha256').update(messageText).digest('hex');
    const suppliedId = String(candidate.message_id || candidate.messageId || '').trim();
    let messageId = /^[A-Za-z0-9._:-]{1,160}$/.test(suppliedId)
      ? suppliedId
      : `dom-${order}-${textHash.slice(0, 24)}`;
    if (seenIds.has(messageId)) messageId = `dom-${order}-${textHash.slice(0, 24)}`;
    if (seenIds.has(messageId)) continue;
    seenIds.add(messageId);
    const layout = candidate.layout;
    const observedLayout = layout && ['left', 'right', 'viewport_width'].every(key => Number.isFinite(layout[key]))
      && layout.right > layout.left && layout.viewport_width > 0
      ? {left: layout.left, right: layout.right, viewport_width: layout.viewport_width}
      : null;
    normalized.push({ message_id: messageId, role, order, text: messageText, text_hash: textHash,
      ...(observedLayout ? {layout: observedLayout} : {}) });
    if (normalized.length >= Math.max(1, Math.min(100, Number(maxItems) || 80))) break;
  }
  return normalized;
}

function extractKakaoConversationEvidenceFromText(bodyText = '', { title = '', hints = [], messages = [], roomMemo = '', maxItems = 80, source = 'live_kakao_dom_after_navigation' } = {}) {
  const values = String(bodyText || '')
    .split(/\n+/)
    .map((value) => value.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .filter((value) => !['채팅방 레이어', '친구', '채팅 메시지 입력 폼', '보낸 메시지 가이드', '전송'].includes(value))
    .filter((value) => !isKakaoUiPlaceholderLine(value));
  const tail = values.slice(-maxItems);
  const hintMatched = hints.some((hint) => String(title).includes(hint) || tail.some((value) => value.includes(hint)));
  return {
    source,
    title,
    hint_matched: hintMatched,
    hints,
    visible_static_text_tail: tail,
    messages: normalizeKakaoConversationMessages(messages, { maxItems }),
    ...(roomMemo ? { room_memo: String(roomMemo).normalize('NFKC').trim().slice(0, 1000) } : {}),
    note: 'Live DOM text captured after deterministic DevTools navigation. It is browser evidence for the AI to inspect, not a deterministic business classification.'
  };
}

const KAKAO_CONVERSATION_CHROME_ONLY_LINES = new Set([
  '채팅방', '채팅방 레이어', '친구', '친구아님', '상담상태', '상담중',
  '중요 채팅방 활성화', '메모 내용 미리보기', '사이드 메뉴 열기',
  '채팅 메시지 입력 폼', '보낸 메시지 가이드', '전송', '상담 완료하기', '채팅방 나가기'
]);

export function isUsableKakaoConversationEvidence(evidence = {}) {
  if (evidence?.hint_matched !== true) return false;
  if (!assessKakaoCaptureIntegrity(evidence).ok) return false;
  const hints = Array.isArray(evidence?.hints)
    ? evidence.hints.map((value) => text(value).replace(/\s+/g, ' ').trim()).filter(Boolean)
    : [];
  const rawValues = Array.isArray(evidence?.visible_static_text_tail)
    ? evidence.visible_static_text_tail
    : text(evidence?.visible_static_text_tail).split(/[\n,]+/);
  return rawValues
    .map((value) => text(value).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .some((value) => {
      if (KAKAO_CONVERSATION_CHROME_ONLY_LINES.has(value) || isKakaoUiPlaceholderLine(value)
        || value.startsWith('카카오 고객 메모(')) return false;
      if (hints.some((hint) => value === hint)) return false;
      return true;
    });
}

async function readUsableKakaoConversationEvidence(target, {
  job = {},
  hints = [],
  timeoutMs = 20000,
  evaluateImpl = devtoolsEvaluateOnTarget,
  evidenceMaxAttempts = 40,
  evidencePollMs = 200,
  sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  source = 'live_kakao_dom_after_navigation'
} = {}) {
  const maxAttempts = Math.max(1, Math.min(100, Number(evidenceMaxAttempts) || 1));
  let dom = null;
  let evidence = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    dom = await evaluateImpl(target, buildKakaoConversationTextExpression(), { timeoutMs });
    evidence = extractKakaoConversationEvidenceFromText(dom?.text || '', {
      title: target.title || dom?.title || '',
      hints,
      messages: dom?.messages,
      roomMemo: dom?.room_memo,
      source
    });
    evidence.capture_integrity = assessKakaoCaptureIntegrity(evidence, job);
    if (isUsableKakaoConversationEvidence(evidence)) return { ready: true, dom, evidence, attempts: attempt };
    if (attempt < maxAttempts && evidencePollMs > 0) await sleepImpl(evidencePollMs);
  }
  return { ready: false, dom, evidence, attempts: maxAttempts };
}

async function readKakaoConversationWithRecovery(target, options, { enabled, refreshImpl }) {
  const wake = async () => {
    const url = new URL(target.url);
    if (url.origin !== 'https://business.kakao.com' || !/^\/space\/[A-Za-z0-9_-]+\/channel\/_[A-Za-z0-9_-]+\/chats\/\d{6,24}\/?$/.test(url.pathname)) throw new Error('Exact Kakao conversation target required');
    await options.cdpCallImpl(target, 'Page.setWebLifecycleState', { state: 'active' }, { timeoutMs: options.timeoutMs });
  };
  let first;
  try { first = await readUsableKakaoConversationEvidence(target, options); }
  catch (error) {
    if (!enabled) throw error;
    // A frozen background page cannot answer Runtime.evaluate. Waking scripts
    // does not focus, navigate, close the page or discard any draft.
    await wake();
    first = await readUsableKakaoConversationEvidence(target, options);
  }
  if (first.ready || !enabled || first.evidence?.capture_integrity?.ok !== false) return first;
  const refreshed = await refreshImpl(target, options).catch(() => ({ refreshed: false }));
  if (!refreshed?.refreshed) return first;
  await wake();
  await options.sleepImpl(500);
  try { return await readUsableKakaoConversationEvidence(target, options); }
  catch { return first; }
}

function buildKakaoSearchAndOpenExpression(searchTerms = [], hints = [], { allowSearch = true } = {}) {
  return `(${async function kakaoSearchAndOpen(searchTermsArg, hintsArg, allowSearchArg) {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    // Kakao's 2026-08-06 deploy moved the chat console behind open shadow roots and
    // a same-origin iframe; plain document queries only see the wrapper chrome.
    const collectDocs = () => {
      const docs = [];
      const visitDoc = (doc) => {
        if (!doc) return;
        docs.push(doc);
        for (const frame of doc.querySelectorAll('iframe')) {
          try { if (frame.contentDocument) visitDoc(frame.contentDocument); } catch (frameError) { void frameError; }
        }
      };
      visitDoc(document);
      return docs;
    };
    const allRoots = () => {
      const roots = [];
      for (const doc of collectDocs()) {
        roots.push(doc);
        const walk = (node) => {
          for (const el of node.querySelectorAll('*')) {
            if (el.shadowRoot) { roots.push(el.shadowRoot); walk(el.shadowRoot); }
          }
        };
        try { walk(doc); } catch (walkError) { void walkError; }
      }
      return roots;
    };
    const deepQueryAll = (selector) => {
      const out = [];
      for (const root of allRoots()) { try { out.push(...root.querySelectorAll(selector)); } catch (queryError) { void queryError; } }
      return out;
    };
    const input = deepQueryAll('input[placeholder*="채팅방 이름"], input[name="keyword"], input.tf_g')[0] || null;
    const button = deepQueryAll('button.btn_search, button[type="submit"]')[0] || null;
    const setInputValue = (element, value) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      if (setter) setter.call(element, value);
      else element.value = value;
      element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: value ? 'insertText' : 'deleteContentBackward', data: value || null }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const findRow = (terms) => {
      const safeTerms = terms.map(normalize).filter(Boolean);
      return deepQueryAll('a.link_chat, a, [role="link"]')
        .find((row) => {
          const text = normalize(row.innerText || row.textContent || '');
          return text && safeTerms.some((term) => text.includes(term));
        });
    };
    const ownerKey = '__villageKakaoSearchOwner';
    if (window[ownerKey]) return { ok: false, status: 'chat_search_owned_elsewhere' };
    // An existing filter may belong to an operator. Only an initially unfiltered
    // collector list can be borrowed; do not erase an unowned prior search.
    if (input && String(input.value || '')) return { ok: false, status: 'chat_search_existing_query_preserved' };
    if (!input) return { ok: false, status: 'chat_search_input_not_found' };
    const initialHref = String(location.href);
    const owner = {};
    window[ownerKey] = owner;
    let ownedQuery = '';
    let queryChanged = false;
    const ownsInput = () => window[ownerKey] === owner && String(location.href) === initialHref
      && deepQueryAll('input[placeholder*="채팅방 이름"], input[name="keyword"], input.tf_g')[0] === input
      && String(input.value || '') === ownedQuery;
    const allTerms = [...new Set([...(searchTermsArg || []), ...(hintsArg || [])].map(normalize).filter(Boolean))];
    let usedSearchTerm = null;
    const tried = [];
    let result;
    try {
      let row = findRow(allTerms);
      if (!row) {
        if (!allowSearchArg) return (result = { ok: false, status: 'visible_chat_row_not_found_search_disabled', tried });
        for (const term of (searchTermsArg || [])) {
          if (!ownsInput()) return (result = { ok: false, status: 'chat_search_ownership_changed', tried });
          const cleanTerm = normalize(term);
          if (!cleanTerm) continue;
          tried.push(cleanTerm);
          usedSearchTerm = cleanTerm;
          input.focus();
          ownedQuery = cleanTerm;
          queryChanged = true;
          setInputValue(input, cleanTerm);
          button?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
          await sleep(1200);
          if (!ownsInput()) return (result = { ok: false, status: 'chat_search_ownership_changed', tried });
          row = findRow([cleanTerm, ...(hintsArg || [])]);
          if (row) break;
        }
      }
      if (!row) return (result = { ok: false, status: 'chat_row_not_found_after_devtools_search', tried });
      if (!ownsInput()) return (result = { ok: false, status: 'chat_search_ownership_changed', tried });
      const clickedText = normalize(row.innerText || row.textContent || '').slice(0, 500);
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      row.click();
      await sleep(300);
      return (result = { ok: true, status: 'clicked_chat_row_via_devtools', searchTerm: usedSearchTerm, tried, clickedText });
    } catch (error) {
      return (result = { ok: false, status: 'chat_search_exception', tried, error: String(error?.message || error).slice(0, 300) });
    } finally {
      const restoration = { attempted: queryChanged, restored: !queryChanged, reason: 'query_unchanged', listRows: 0 };
      try {
        if (queryChanged) {
          restoration.reason = 'ownership_changed';
          if (ownsInput()) {
            ownedQuery = '';
            setInputValue(input, '');
            button?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
            restoration.reason = 'list_rows_not_ready';
            for (let attempt = 0; attempt < 10; attempt += 1) {
              await sleep(200);
              if (!ownsInput()) { restoration.reason = 'ownership_changed'; break; }
              restoration.listRows = deepQueryAll('a.link_chat').length;
              if (restoration.listRows > 0) {
                restoration.restored = true;
                restoration.reason = 'unfiltered_list_verified';
                break;
              }
            }
          }
        }
      } catch (error) {
        restoration.restored = false;
        restoration.reason = 'restoration_exception';
        restoration.error = String(error?.message || error).slice(0, 300);
      } finally {
        if (window[ownerKey] === owner) delete window[ownerKey];
      }
      result.collectorRestoration = restoration;
      if (queryChanged && !restoration.restored) {
        result.originalStatus = result.status;
        result.ok = false;
        result.status = 'chat_list_restore_failed';
      }
    }
  }.toString()})(${JSON.stringify(searchTerms)}, ${JSON.stringify(hints)}, ${JSON.stringify(Boolean(allowSearch))})`;
}

export function buildKakaoConversationTextExpression() {
  // Must pierce shadow roots + same-origin iframes (Kakao 2026-08-06 deploy):
  // a plain body.innerText read returns only wrapper chrome labels.
  return `(${function kakaoConversationText() {
    const parts = [];
    const seen = new Set();
    const docs = [];
    const roots = [];
    const pushText = (value) => {
      const clean = String(value || '').trim();
      if (clean && !seen.has(clean)) { seen.add(clean); parts.push(clean); }
    };
    const visitDoc = (doc) => {
      if (!doc) return;
      docs.push(doc);
      roots.push(doc);
      if (doc.body) pushText(doc.body.innerText);
      const walk = (node) => {
        for (const el of node.querySelectorAll('*')) {
          if (el.shadowRoot) {
            roots.push(el.shadowRoot);
            for (const child of el.shadowRoot.children) pushText(child.innerText);
            walk(el.shadowRoot);
          }
        }
      };
      try { walk(doc); } catch (walkError) { void walkError; }
      for (const frame of doc.querySelectorAll('iframe')) {
        try { if (frame.contentDocument) visitDoc(frame.contentDocument); } catch (frameError) { void frameError; }
      }
    };
    visitDoc(document);
    const deepQueryAll = (selector) => {
      const values = [];
      for (const root of roots) {
        try { values.push(...root.querySelectorAll(selector)); } catch (queryError) { void queryError; }
      }
      return values;
    };
    const normalize = (value) => String(value || '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[\t ]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
      .trim();
    const visible = (element) => {
      try {
        const rect = element.getBoundingClientRect();
        const style = element.ownerDocument?.defaultView?.getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style?.display !== 'none' && style?.visibility !== 'hidden';
      } catch { return false; }
    };
    const isChatListRow = (element) => {
      try {
        return Boolean(element.closest('a.link_chat, [class*="list_chat"], [class*="item_info"]'));
      } catch { return false; }
    };
    const structuralSignature = (element) => {
      const values = [];
      let cursor = element;
      for (let depth = 0; cursor && depth < 4; depth += 1, cursor = cursor.parentElement) {
        values.push(
          cursor.className,
          cursor.getAttribute?.('data-direction'),
          cursor.getAttribute?.('data-sender-type'),
          cursor.getAttribute?.('data-message-direction'),
          cursor.getAttribute?.('aria-label')
        );
      }
      return values.map((value) => typeof value === 'string' ? value : '').join(' ').toLowerCase();
    };
    const tokenMatch = (signature, tokens) => tokens.some((token) => (
      new RegExp(`(?:^|[\\s_-])${token}(?:$|[\\s_-])`, 'i').test(signature)
    ));
    const roleFor = (element) => {
      const signature = structuralSignature(element);
      const staff = tokenMatch(signature, ['outgoing', 'outbound', 'sent', 'send', 'mine', 'right', 'staff']);
      const customer = tokenMatch(signature, ['incoming', 'inbound', 'received', 'receive', 'other', 'left', 'customer']);
      return staff === customer ? 'unknown' : staff ? 'staff' : 'customer';
    };
    const textFor = (element) => {
      try {
        const clone = element.cloneNode(true);
        for (const chrome of clone.querySelectorAll('time, .txt_time, .time_info, [data-testid*="time"], textarea, input, button')) {
          chrome.remove();
        }
        return normalize(clone.innerText || clone.textContent || '');
      } catch {
        return normalize(element.innerText || element.textContent || '');
      }
    };
    let candidates = deepQueryAll('[data-message-id], [data-chat-message-id], [class*="wrap_bubble"]');
    if (!candidates.length) candidates = deepQueryAll('.bubble_g, [class*="bubble"]');
    const candidateSeen = new Set();
    const rows = [];
    candidates.forEach((element, domIndex) => {
      if (!element || candidateSeen.has(element) || !visible(element) || isChatListRow(element)) return;
      candidateSeen.add(element);
      const messageText = textFor(element);
      if (!messageText || messageText.length > 2_000) return;
      let rect;
      try { rect = (element.querySelector?.('.bubble_g, [class*="bubble"]') || element).getBoundingClientRect(); } catch { return; }
      const role = roleFor(element);
      const key = `${role}\u0000${Math.round(rect.top)}\u0000${messageText}`;
      if (rows.some((row) => row.key === key)) return;
      rows.push({
        key,
        top: Number(rect.top) || 0,
        left: Number(rect.left) || 0,
        right: Number(rect.right),
        viewportWidth: Number(element.ownerDocument?.documentElement?.clientWidth || element.ownerDocument?.defaultView?.innerWidth || 0),
        domIndex,
        role,
        text: messageText,
        nativeId: String(
          element.getAttribute?.('data-message-id')
          || element.getAttribute?.('data-chat-message-id')
          || element.id
          || ''
        ).trim()
      });
    });
    rows.sort((left, right) => left.top - right.top || left.left - right.left || left.domIndex - right.domIndex);
    const messages = rows.slice(-80).map((row, index) => ({
      message_id: /^[A-Za-z0-9._:-]{1,160}$/.test(row.nativeId) ? row.nativeId : `dom-${index + 1}`,
      role: row.role,
      layout: {left: row.left, right: row.right, viewport_width: row.viewportWidth},
      order: index + 1,
      text: row.text
    }));
    // The room's memo tooltip is populated even while collapsed, so body.innerText
    // omits contact details stored there. Preserve it as bounded reference data,
    // separately from customer/staff messages and their authorization evidence.
    const roomMemos = new Set();
    for (const button of deepQueryAll('button.btn_memo')) {
      if (!visible(button) || isChatListRow(button)) continue;
      const memo = normalize(button.querySelector?.('.txt_tooltip')?.textContent || '')
        .replace(/\s+/g, ' ').slice(0, 1000);
      if (memo) roomMemos.add(memo);
    }
    const roomMemo = [...roomMemos].join('\n').slice(0, 1000);
    if (roomMemo) pushText(`카카오 고객 메모(직원 참고 정보, 대화 메시지 아님): ${roomMemo}`);
    return { title: document.title, href: location.href, text: parts.join('\n'), messages,
      ...(roomMemo ? { room_memo: roomMemo } : {}) };
  }.toString()})()`;
}

export async function openKakaoTargetChatViaDevtools(job, {
  cdpBaseUrl = kakaoDevtoolsBaseUrlFromEnv(),
  timeoutMs = 20000,
  fetchImpl = fetch,
  evaluateImpl = devtoolsEvaluateOnTarget,
  cdpCallImpl = devtoolsCdpCallOnTarget,
  sharedGatewayIdle = isSharedHermesGatewayIdle,
  allowSearch = process.env.KAKAO_WORKER_SEARCH_TARGET_CHAT !== '0',
  evidenceMaxAttempts = 40,
  evidencePollMs = 200,
  sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  refreshStaleConversation = true,
  refreshImpl = refreshKakaoConversationWithoutDraft
} = {}) {
  const hints = extractNavigationHints(job);
  const roomIds = extractKakaoRoomIds(job);
  if (!hints.length) return { status: 'no_navigation_hints' };
  if (!cdpBaseUrl) return { status: 'devtools_unavailable', reason: 'missing_cdp_base_url', hints };
  const targets = await devtoolsFetchJson(cdpBaseUrl, '/json/list', { fetchImpl, timeoutMs });
  const targetList = Array.isArray(targets) ? targets : [];
  const existingConversationTarget = pickKakaoConversationTarget(targetList, hints, roomIds);
  let existingCaptureFailure = null;
  if (existingConversationTarget) {
    const evidenceRead = await readKakaoConversationWithRecovery(existingConversationTarget, {
      job,
      hints,
      timeoutMs,
      evaluateImpl,
      evidenceMaxAttempts,
      evidencePollMs,
      sleepImpl,
      cdpCallImpl,
      source: 'live_kakao_dom_existing_conversation'
    }, { enabled: refreshStaleConversation, refreshImpl });
    const dom = evidenceRead.dom;
    const existingResult = {
      status: evidenceRead.ready ? 'opened_target_chat' : 'conversation_evidence_unavailable',
      already_open: true,
      via_devtools: true,
      evidence_attempts: evidenceRead.attempts,
      hints,
      conversation_target: {
        id: existingConversationTarget.id,
        title: existingConversationTarget.title || dom?.title || '',
        url: existingConversationTarget.url || dom?.href || '',
        webSocketDebuggerUrl: existingConversationTarget.webSocketDebuggerUrl
      },
      conversation_evidence: evidenceRead.evidence
    };
    if (evidenceRead.ready) return existingResult;
    // Do not let a stale operator tab strand an exact room forever.
    // Preserve that tab and use only the existing owned background capture.
    existingCaptureFailure = existingResult;
  }

  const mainTarget = pickKakaoMainListTarget(targetList);
  if (!mainTarget) return existingCaptureFailure || { status: 'main_list_target_not_found', hints };
  if (roomIds.length === 1 && /^\d{6,24}$/.test(roomIds[0])
    && /^https:\/\/business\.kakao\.com\/space\/[^/]+\/channel\/[^/]+\/chats(?:[/?#]|$)/.test(mainTarget.url)) {
    try {
      const captured = await captureOwnedKakaoRoom({
        ...ownedRoomDependencies({ cdpBaseUrl, timeoutMs, fetchImpl, evaluateImpl, cdpCallImpl }),
        mainTarget, knownTargets: targetList, roomId: roomIds[0], sleepImpl,
        readEvidence: target => readUsableKakaoConversationEvidence(target, { job, hints, timeoutMs, evaluateImpl,
          evidenceMaxAttempts, evidencePollMs, sleepImpl, source: 'live_kakao_dom_owned_conversation' })
      });
      return { ...captured, hints };
    } catch (error) {
      return { status: 'owned_capture_evidence_unavailable', via_devtools: true, hints, error: String(error.message).slice(0, 200) };
    }
  }
  if (existingCaptureFailure) return existingCaptureFailure;
  if (!sharedGatewayIdle()) return { status: 'shared_browser_active_or_unknown', hints, via_devtools: true };
  const searchTerms = buildKakaoChatSearchTerms(hints);
  const openResult = await evaluateImpl(mainTarget, buildKakaoSearchAndOpenExpression(searchTerms, hints, { allowSearch }), { timeoutMs });
  if (!openResult?.ok) {
    return {
      status: openResult?.status || 'devtools_search_failed',
      hints,
      via_devtools: true,
      search: {
        searched: Boolean(allowSearch),
        disabled: !allowSearch,
        search_terms: searchTerms,
        tried: openResult?.tried || [],
        collector_restoration: openResult?.collectorRestoration || null
      }
    };
  }
  const targetsAfterOpen = await devtoolsFetchJson(cdpBaseUrl, '/json/list', { fetchImpl, timeoutMs });
  const conversationTarget = pickKakaoConversationTarget(Array.isArray(targetsAfterOpen) ? targetsAfterOpen : [], hints, roomIds);
  if (!conversationTarget) {
    return {
      status: 'conversation_target_not_found_after_devtools_click',
      hints,
      via_devtools: true,
      search: {
        searched: Boolean(allowSearch),
        disabled: !allowSearch,
        search_term: openResult.searchTerm || null,
        search_terms: searchTerms,
        tried: openResult.tried || [],
        collector_restoration: openResult.collectorRestoration || null
      },
      conversation_evidence: {
        source: 'live_kakao_dom_after_navigation',
        hint_matched: false,
        evidence_status: 'insufficient',
        note: 'Clicked the matching chat row through DevTools, but no Kakao customer conversation target was found.'
      }
    };
  }
  const evidenceRead = await readKakaoConversationWithRecovery(conversationTarget, {
    job,
    hints,
    timeoutMs,
    evaluateImpl,
    evidenceMaxAttempts,
    evidencePollMs,
    sleepImpl,
    cdpCallImpl
  }, { enabled: refreshStaleConversation, refreshImpl });
  const dom = evidenceRead.dom;
  return {
    status: evidenceRead.ready ? 'opened_target_chat' : 'conversation_evidence_unavailable',
    via_devtools: true,
    opened_by_devtools_search: true,
    evidence_attempts: evidenceRead.attempts,
    hints,
    conversation_target: {
      id: conversationTarget.id,
      title: conversationTarget.title || dom?.title || '',
      url: conversationTarget.url || dom?.href || '',
      webSocketDebuggerUrl: conversationTarget.webSocketDebuggerUrl,
      close_safe: conversationTarget.id !== mainTarget.id
    },
    search: {
      searched: Boolean(allowSearch),
      disabled: !allowSearch,
      search_term: openResult.searchTerm || null,
      search_terms: searchTerms,
      tried: openResult.tried || [],
      collector_restoration: openResult.collectorRestoration || null
    },
    conversation_evidence: evidenceRead.evidence
  };
}

function canonicalTerminalAcknowledgementText(value = '') {
  return text(value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s,.!~♡♥]+/g, '')
    .trim();
}

export function classifyConservativeTerminalAcknowledgement(job = {}, navigationContext = {}) {
  const events = Array.isArray(job.events) ? job.events : [];
  const reasons = new Set(events.map((event) => String(event?.reason || '')));
  const isLiveEvent = reasons.has('mutation') || reasons.has('top_row_changed');
  if (!isLiveEvent || reasons.has('startup_catchup') || job.replayedFromSupabase === true || job.recoverySource) {
    return { matched: false, reason: 'not_trusted_live_event' };
  }
  const evidence = navigationContext?.conversation_evidence || {};
  if (navigationContext?.status !== 'opened_target_chat' || evidence.hint_matched !== true) {
    return { matched: false, reason: 'conversation_not_verified' };
  }

  const customerName = text(
    job.customerName || job.customer_name || job.senderName || job.sender_name || job.payload?.customerName
  ).replace(/\s+/g, ' ').trim();
  if (!customerName) return { matched: false, reason: 'customer_name_missing' };
  let preview = text(job.previewText || job.preview_text || job.payload?.previewText)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^중요\s+/, '');
  if (!preview.startsWith(customerName)) return { matched: false, reason: 'preview_customer_mismatch' };
  preview = preview.slice(customerName.length)
    .replace(/^\s*\d+\s+/, '')
    .replace(/\s+(?:오전|오후)\s*\d{1,2}:\d{2}\s*$/, '')
    .trim();
  if (!preview || /[?？0-9]/.test(preview) || preview.length > 32) {
    return { matched: false, reason: 'not_terminal_acknowledgement' };
  }

  const canonical = canonicalTerminalAcknowledgementText(preview);
  const allowed = new Set([
    '네', '넵', '넹', '예', '네네',
    '감사합니다', '감사드립니다', '감사해요', '고맙습니다',
    '네감사합니다', '네감사드립니다', '네감사해요', '네고맙습니다',
    '알겠습니다', '네알겠습니다', '확인했습니다', '네확인했습니다'
  ]);
  // 오프라인/전화 해결 보고도 종결 신호다 (2026-08-11 사례B: "직원분께 확인 받았습니다"류를
  // 인식 못 해 재확인 루프 발생). 접미 매치이되 숫자·물음표·길이·운영맥락 가드는 그대로 적용되므로
  // 실질 질문이 섞인 메시지는 여전히 Hermes 판단으로 넘어간다. '감사합니다'류 일반 접미는 오탐
  // 위험(질문+감사 조합)이 커서 추가하지 않는다.
  const resolvedSuffixes = [
    '해결됐습니다', '해결되었습니다', '해결됐어요', '해결되었어요',
    '안내받았습니다', '안내받았어요', '확인받았습니다', '확인받았어요',
    '처리됐습니다', '처리되었습니다', '잘받았습니다', '잘수령했습니다'
  ];
  const isOfflineResolved = resolvedSuffixes.some((suffix) => canonical.endsWith(suffix));
  if (!allowed.has(canonical) && !isOfflineResolved) return { matched: false, reason: 'not_terminal_acknowledgement' };

  const visibleTail = Array.isArray(evidence.visible_static_text_tail) ? evidence.visible_static_text_tail : [];
  const operationalContext = visibleTail.slice(-30).join(' ');
  if (/(?:\bRQ-\d|예약|확정|견적|세금계산서|입금|결제|대여|반납|거래\s*ID|장비|FX\d|A7[A-Z0-9]*|GM\s*\d|\d{1,2}\s*월\s*\d{1,2}\s*일)/i.test(operationalContext)) {
    return { matched: false, reason: 'operational_context_requires_reconciliation' };
  }
  const observedInConversation = visibleTail.some((line) => {
    const visible = canonicalTerminalAcknowledgementText(line);
    return visible === canonical || visible.endsWith(canonical);
  });
  if (!observedInConversation) return { matched: false, reason: 'acknowledgement_not_visible' };
  return { matched: true, reason: 'verified_terminal_customer_acknowledgement' };
}

function currencyAmountsInReply(value = '') {
  return [...text(value).normalize('NFKC').matchAll(/([+-]?[0-9][0-9,]*(?:\.[0-9]+)?)\s*(만)?\s*원/g)]
    .map((match) => parseNumber(match[1], 0) * (match[2] ? 10000 : 1))
    .filter((amount) => Number.isFinite(amount));
}

// Validate the AI's reply plan. Live operator control belongs exclusively to
// maybeAutoSendReply at the effect boundary, for text and document delivery alike.
// Only exact host reconciliation can grant this authority. JSON fields copied
// into a later model result or replayed for another room cannot grant it.
const verifiedRegistrationReplies = new WeakSet();

export function canAutoSendCustomerAnswer(decision = {}, config = {}, context = {}) {
  if (!config.autoSendEnabled && !verifiedPricingConfigured(config, decision)
    && !reservationClarificationConfigured(config, decision)
    && !documentClarificationConfigured(config, decision)) return { allowed: false, reason: 'auto_send_disabled' };
  const typedPriceReply = isTypedPriceReply(decision);
  if (replySafetyClass(decision) === 'staff_confirmed_reservation_acceptance'
    && !verifiedRegistrationReplies.has(decision)) {
    return {allowed:false, reason:'reservation_registration_not_verified'};
  }
  if (!hasIndependentCustomerReply(decision) && (decision?.post_action_reconciled === true
    || (decision?.authoritative_sheet_result && typeof decision.authoritative_sheet_result === 'object'))) {
    return { allowed: false, reason: 'schedule_result_requires_owner_review' };
  }
  if (customerEquipmentIncidentRisk(decision).risk) {
    return { allowed: false, reason: 'customer_equipment_incident_requires_human' };
  }
  const reply = decisionReply(decision);
  const mode = String(reply.replyMode || reply.reply_mode || '').trim();
  const confidence = String(reply.confidence || decision.confidence || '').trim();
  const textValue = text(reply.text || decision.suggested_reply_draft).trim();
  const pendingReply = verifiedRegistrationReplies.has(decision) ? null : pendingReservationReply(decision, textValue);
  const commitmentText = pendingReply?.commitmentText ?? textValue;
  const safetyClass = replySafetyClass(decision);
  const grounding = replyGrounding(decision);
  const requiresRag = replyRequiresRag(decision);
  if (mode !== 'auto_send') return { allowed: false, reason: `replyMode_${mode || 'missing'}` };
  if (confidence !== 'high') return { allowed: false, reason: `confidence_${confidence || 'missing'}` };
  if (!safetyClass) return { allowed: false, reason: 'reply_safety_class_missing' };
  if (!AI_REPLY_SAFETY_CLASSES.has(safetyClass) || safetyClass === 'no_send' || safetyClass === 'document_handoff') {
    return { allowed: false, reason: `reply_safety_class_${safetyClass}_not_auto_sendable` };
  }
  if (!AI_REPLY_GROUNDING_CLASSES.has(grounding) || grounding === 'none') return { allowed: false, reason: 'reply_grounding_missing' };
  if (typeof requiresRag !== 'boolean') return { allowed: false, reason: 'reply_requires_rag_missing' };
  if (safetyClass === 'current_policy_answer' && grounding !== 'current_confirmed_policy') {
    return { allowed: false, reason: 'current_policy_grounding_mismatch' };
  }
  if (safetyClass === 'rag_grounded_answer' && (grounding !== 'retrieved_rag' || requiresRag !== true)) {
    return { allowed: false, reason: 'rag_grounding_mismatch' };
  }
  if (safetyClass === 'authoritative_availability_answer') {
    const authoritativeStatus = text(decision?.authoritative_sheet_result?.status).trim();
    if (grounding !== 'authoritative_sheet'
      || !new Set(['available', 'warning', 'unavailable']).has(authoritativeStatus)
      || requiresRag !== false) {
      return { allowed: false, reason: 'authoritative_availability_grounding_mismatch' };
    }
    if (/(예약|대여)\s*(?:확정|완료)|(?:확정|예약)\s*(?:됐|되었습니다|완료)|환불|파손|분실|[0-9,]+\s*(?:원|만원)|입금|계좌|금액/.test(textValue)) {
      return { allowed: false, reason: 'authoritative_availability_contains_unverified_commitment' };
    }
  }
  if (safetyClass === 'sensitive_commitment' && grounding !== 'authoritative_sheet') {
    return { allowed: false, reason: 'sensitive_commitment_grounding_mismatch' };
  }
  if (!textValue || textValue.length < 5) return { allowed: false, reason: 'reply_text_too_short' };
  if ((pendingReply?.text || textValue).length > 1000) return { allowed: false, reason: 'reply_text_too_long' };
  if (decision?.safety_checks?.kakao_conversation_opened !== true) return { allowed: false, reason: 'conversation_not_opened' };
  if (decision?.safety_checks?.did_not_classify_from_preview_only !== true) return { allowed: false, reason: 'preview_only' };
  if (decision?.safety_checks?.latest_customer_message_after_last_staff_reply !== true) return { allowed: false, reason: 'latest_turn_not_customer' };
  if (decision.owner_review_required === true || decision.ownerReviewRequired === true) return { allowed: false, reason: 'owner_review_required' };
  if (typedPriceReply && /(?:예약|대여|재고|장비)\s*(?:가능|확정|완료)|가능(?:합니다|해요)/.test(textValue)) {
    return { allowed: false, reason: 'price_reply_contains_unverified_availability' };
  }
  const sensitiveCommitmentPattern = /(refund|환불|분실|파손|손상|결제\s*취소|예약\s*확정|재고\s*가능|가능\s*확정|(?:대여|예약)?\s*가능(?:합니다|하세요|하십니다|해요|함)?|확정|[0-9,]+\s*(?:원|만원)|입금|계좌|금액)/i;
  if (sensitiveCommitmentPattern.test(commitmentText)) {
    const explicitSensitiveAllowance = new Set([
      'payment_receipt_ack',
      'authoritative_availability_answer',
      'staff_confirmed_reservation_acceptance',
      'live_quote_link_guidance',
      'current_policy_answer',
      'rag_grounded_answer',
      'sensitive_commitment'
    ]);
    if (!explicitSensitiveAllowance.has(safetyClass)) return { allowed: false, reason: 'sensitive_commitment_text' };
    if (safetyClass === 'sensitive_commitment' && /(예약|대여)\s*(?:확정|완료)|(?:확정|예약)\s*(?:됐|되었습니다|완료)/.test(textValue)) {
      return { allowed: false, reason: 'sensitive_commitment_contains_reservation_confirmation' };
    }
    if (safetyClass === 'payment_receipt_ack' && /(입금|결제).{0,16}(?:확인\s*(?:완료|됐|되었습니다)|완료)|(?:확인\s*(?:완료|됐|되었습니다)|완료).{0,16}(?:입금|결제)/.test(textValue)) {
      return { allowed: false, reason: 'payment_ack_claims_completed_verification' };
    }
    if (safetyClass === 'staff_confirmed_reservation_acceptance' && /(환불|파손|분실|[0-9,]+\s*(?:원|만원)|입금|계좌|금액)/.test(textValue)) {
      return { allowed: false, reason: 'reservation_acceptance_contains_unrelated_commitment' };
    }
    if (safetyClass === 'live_quote_link_guidance' && /(재고\s*가능|대여\s*가능|예약\s*확정|[0-9,]+\s*(?:원|만원)|입금|계좌)/.test(textValue)) {
      return { allowed: false, reason: 'quote_link_guidance_contains_commitment' };
    }
  }
  if (safetyClass === 'sensitive_commitment') {
    const verification = context?.priceVerification;
    if (!verification || typeof verification !== 'object') {
      return { allowed: false, reason: 'authoritative_price_verification_required' };
    }
    if (verification.complete !== true || !Number.isFinite(Number(verification.totalVatIncluded))) {
      return { allowed: false, reason: 'authoritative_price_verification_incomplete' };
    }
    if (verifiedPricingConfigured(config, decision)) {
      const issue = verifiedPricingIssue(verification, decision.document_requests || decision.price_quote);
      if (issue) return { allowed:false, reason:issue };
    }
    const expectedTotal = Number(verification.totalVatIncluded);
    const replyAmounts = currencyAmountsInReply(textValue);
    const documentTotals = Array.isArray(decision.document_requests)
      ? [...new Set(verification.documents.map(item => item.verification.totalVatIncluded))] : [];
    // A multi-period answer may state every verified period separately instead
    // of repeating their sum. Reject any extra unverified monetary amount.
    const documentAmountsMatch = documentTotals.length > 0
      && replyAmounts.every(amount => amount === expectedTotal || documentTotals.includes(amount))
      && (replyAmounts.includes(expectedTotal) || documentTotals.every(amount => replyAmounts.includes(amount)));
    if (expectedTotal <= 0 || (documentTotals.length ? !documentAmountsMatch : !replyAmounts.includes(expectedTotal))) {
      return { allowed: false, reason: 'authoritative_price_total_mismatch' };
    }
  }
  return { allowed: true, reason: safetyClass, text: pendingReply?.text || textValue, replyMode: mode, confidence, safetyClass, grounding };
}

// 직원 개인 이름은 코드에 고정하지 않고 env로 관리한다. 하드코딩 시 신입 직원의
// 수동응대가 학습·판정에서 조용히 누락된다.
const STAFF_SENDER_LABEL_PATTERN = (() => {
  const roles = ['빌리지', '직원', '운영자', '상담원', '매니저', 'village'];
  const names = String(process.env.VILLAGE_STAFF_NAMES || '김준영,최재형')
    .split(/[\s,]+/)
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(${[...roles, ...names].join('|')})`, 'i');
})();

export function isStaffSenderLabel(value = '') {
  return STAFF_SENDER_LABEL_PATTERN.test(text(value));
}

function latestCustomerMessageForRag(decision = {}, job = {}) {
  const cluster = text(decision.latest_customer_message_cluster).trim();
  if (cluster) return cluster;
  const messages = Array.isArray(decision.visible_messages_used) ? decision.visible_messages_used : [];
  const latest = [...messages].reverse().find((message) => text(message?.message) && !isStaffSenderLabel(message?.sender));
  return text(latest?.message || job.preview_text || job.previewText || job.payload?.previewText).trim();
}

// 확정 정책의 내용(요율·시간·산식·검증 패턴)은 코드가 아니라 설정 파일이 소유한다.
// 정책이 바뀌면 current-confirmed-policy.json만 고친다 — 프롬프트와 게이트가 같은
// 소스를 읽으므로 둘이 어긋날 수 없다 (2026-08-19 AI-first 재설계).
const DEFAULT_POLICY_CONFIG_PATH = path.resolve(__dirname, 'current-confirmed-policy.json');
let cachedPolicyConfig;
let policyConfigLoadErrorLogged = false;

export function loadCurrentConfirmedPolicyConfig(configPath = process.env.VILLAGE_POLICY_CONFIG_PATH || DEFAULT_POLICY_CONFIG_PATH) {
  if (cachedPolicyConfig !== undefined && cachedPolicyConfig?.__path === configPath) return cachedPolicyConfig;
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (!Array.isArray(parsed?.topics) || !parsed.topics.length
      || !text(parsed?.prompt?.current_confirmed_policy).trim()
      || !text(parsed?.mutable_policy_trigger?.pattern).trim()) {
      throw new Error('topics/prompt/mutable_policy_trigger가 비어 있음');
    }
    if (parsed.faq_answers !== undefined) {
      if (!Array.isArray(parsed.faq_answers)) throw new Error('faq_answers must be an array');
      const keys = new Set();
      for (const faq of parsed.faq_answers) {
        if (![faq?.key, faq?.question, faq?.question_pattern, faq?.answer, faq?.source].every(value => typeof value === 'string' && value.trim())
          || keys.has(faq.key)) throw new Error('confirmed FAQ needs unique key, question, pattern, answer and source');
        new RegExp(faq.question_pattern, 'i');
        keys.add(faq.key);
      }
    }
    cachedPolicyConfig = { ...parsed, __path: configPath };
  } catch (error) {
    // 정책 파일이 깨지면 옛 내장값으로 조용히 돌지 않는다: 게이트는 정책 주제
    // auto_send를 전면 보류(fail-closed)하고 프롬프트에서 정책 블록이 빠진다.
    if (!policyConfigLoadErrorLogged) {
      console.error(`[current-confirmed-policy] 설정 로드 실패(${configPath}): ${error.message}`);
      policyConfigLoadErrorLogged = true;
    }
    cachedPolicyConfig = null;
  }
  return cachedPolicyConfig;
}

export function resetCurrentConfirmedPolicyConfigCache() {
  cachedPolicyConfig = undefined;
  policyConfigLoadErrorLogged = false;
}

function buildConfirmedFaqPrompt(config) {
  const faqs = config.faq_answers || [];
  if (!faqs.length) return '';
  return '\nCURRENT_CONFIRMED_FAQ (사장 확정 정책과 동일 권한): 단순 반복 문의는 해당 답변 정본을 그대로 사용한다. 여러 FAQ는 빈 줄로 구분한다. 대표 재확인·RAG 대기 없이 classification=faq, replyMode=auto_send, confidence=high, safetyClass=current_policy_answer, grounding=current_confirmed_policy, requiresRag=false. 순수 FAQ만 남았다면 owner_review_required=false, follow_up_items=[]. 실제 예약 변경·발행·수납·분쟁 등 별도 업무가 함께 있으면 해당 업무와 검증을 유지하며 FAQ만으로 완료 처리하지 않는다. 계좌번호·건별 구성품 수량·입금/발송 완료를 추측하지 않는다.\n'
    + faqs.map(faq => `${faq.question} → ${faq.answer}`).join('\n') + '\n';
}

function confirmedFaqReplySupport(config, decision, reply) {
  const normalize = value => text(value).normalize('NFKC').replace(/\s+/g, ' ').trim();
  const question = latestCustomerMessageForRag(decision);
  const faqs = (config.faq_answers || []).map(faq => ({ ...faq, normalizedAnswer: normalize(faq.answer) }));
  let remaining = normalize(reply);
  const selected = [];
  while (remaining) {
    const match = faqs.find(faq => remaining === faq.normalizedAnswer || remaining.startsWith(faq.normalizedAnswer + ' '));
    if (!match) break;
    selected.push(match);
    remaining = remaining.slice(match.normalizedAnswer.length).trim();
  }
  // Only exact, sourced answers may use this path. Extra prose must not smuggle
  // in an unverified completed action or a new policy under a familiar answer.
  if (!selected.length && !faqs.some(faq => normalize(reply).startsWith(faq.normalizedAnswer))) return null;
  const failed = selected.filter(faq => !new RegExp(faq.question_pattern, 'i').test(question)).map(faq => faq.key);
  const allowed = selected.length > 0 && !remaining && !failed.length;
  return { applicable: true, allowed,
    reason: allowed ? 'current_confirmed_policy_match' : 'current_policy_reply_mismatch',
    topics: selected.map(faq => faq.key),
    failedTopics: remaining ? [...failed, 'confirmed_faq_extra_content'] : failed };
}

export function mutablePolicyAutoReplyRisk(decision = {}, replyText = '') {
  const visibleMessages = Array.isArray(decision.visible_messages_used)
    ? decision.visible_messages_used.map((message) => message?.message)
    : [];
  const combined = [
    decision.latest_customer_message_cluster,
    decision.suggested_reply_draft,
    decision.reply_decision?.text,
    replyText,
    ...visibleMessages
  ].map(text).join(' ').normalize('NFKC');
  const policyConfig = loadCurrentConfirmedPolicyConfig();
  if (!policyConfig) return { mutable: true, reason: 'policy_config_unavailable' };
  const trigger = new RegExp(policyConfig.mutable_policy_trigger.pattern, policyConfig.mutable_policy_trigger.flags || '');
  if (trigger.test(combined)) {
    return { mutable: true, reason: 'mutable_policy_terms' };
  }
  return { mutable: false, reason: 'not_mutable_policy' };
}

function hasNearbyPolicyRate(value = '', labelPattern, rate) {
  const input = text(value).normalize('NFKC');
  const label = input.search(labelPattern);
  const rateMatch = input.search(new RegExp(`${rate}\\s*(?:%|퍼센트|프로)`));
  if (label < 0 || rateMatch < 0) return false;
  return Math.abs(label - rateMatch) <= 80;
}

function includesAny(value = '', patterns = []) {
  const input = text(value).normalize('NFKC');
  return patterns.some((pattern) => pattern.test(input));
}

export function currentConfirmedPolicyAutoReplySupport(decision = {}, replyText = '') {
  const visibleMessages = Array.isArray(decision.visible_messages_used)
    ? decision.visible_messages_used.map((message) => message?.message)
    : [];
  const combined = [
    decision.latest_customer_message_cluster,
    decision.suggested_reply_draft,
    decision.reply_decision?.text,
    replyText,
    ...visibleMessages
  ].map(text).join(' ').normalize('NFKC');
  const reply = text(replyText || decision.reply_decision?.text || decision.suggested_reply_draft).normalize('NFKC');
  const policyConfig = loadCurrentConfirmedPolicyConfig();
  if (!policyConfig) {
    return { applicable: false, allowed: false, reason: 'policy_config_unavailable' };
  }
  const faqSupport = confirmedFaqReplySupport(policyConfig, decision, reply);
  if (faqSupport) return faqSupport;
  const referralFaq = (policyConfig.faq_answers || []).find(faq => faq.key === 'referral_discount_faq');
  if (referralFaq && new RegExp(referralFaq.question_pattern, 'i').test(latestCustomerMessageForRag(decision))) {
    return {applicable:true, allowed:false, reason:'current_policy_reply_mismatch',
      topics:[referralFaq.key], failedTopics:[referralFaq.key]};
  }
  const checks = [];
  for (const topic of policyConfig.topics) {
    const trigger = new RegExp(topic.trigger, topic.trigger_flags || '');
    if (!trigger.test(combined)) continue;
    if (topic.trigger_exclude && new RegExp(topic.trigger_exclude, topic.trigger_exclude_flags || '').test(combined)) continue;
    const ok = (topic.accept || []).some((rule) => {
      if (rule.type === 'nearby_rate') return hasNearbyPolicyRate(reply, new RegExp(rule.label), rule.rate);
      if (rule.type === 'reply_match') return new RegExp(rule.pattern, rule.flags || '').test(reply);
      return false;
    });
    checks.push({ topic: topic.key, ok });
  }

  if (!checks.length) {
    const unconfirmedMutable = includesAny(
      combined,
      (policyConfig.unconfirmed_mutable_triggers || []).map((pattern) => new RegExp(pattern))
    );
    return {
      applicable: false,
      allowed: false,
      reason: unconfirmedMutable ? 'policy_not_in_current_confirmed_set_use_rag' : 'not_current_confirmed_policy'
    };
  }

  const failed = checks.filter((check) => !check.ok).map((check) => check.topic);
  return {
    applicable: true,
    allowed: failed.length === 0,
    reason: failed.length ? 'current_policy_reply_mismatch' : 'current_confirmed_policy_match',
    topics: checks.map((check) => check.topic),
    failedTopics: failed
  };
}

export function autoReplyRequiresRagSupport(decision = {}, replyText = '') {
  void replyText;
  const safetyClass = replySafetyClass(decision);
  const requiresRag = replyRequiresRag(decision);
  if (!safetyClass) return { required: true, reason: 'reply_safety_class_missing' };
  if (safetyClass === 'current_policy_answer') return { required: true, reason: 'current_policy_answer' };
  if (safetyClass === 'rag_grounded_answer' || requiresRag === true) {
    return { required: true, reason: safetyClass === 'rag_grounded_answer' ? 'rag_grounded_answer' : 'ai_requires_rag' };
  }
  if (requiresRag !== false) return { required: true, reason: 'reply_requires_rag_missing' };
  return { required: false, reason: safetyClass };
}

export function buildAutoReplyRagQuestion({ decision = {}, job = {}, replyText = '' } = {}) {
  const customer = text(decision?.customer?.name || decision?.customer_name || job.customer_name || '').trim();
  const latestCustomer = latestCustomerMessageForRag(decision, job);
  const mutablePolicy = mutablePolicyAutoReplyRisk(decision, replyText);
  const visibleMessages = Array.isArray(decision.visible_messages_used)
    ? decision.visible_messages_used.slice(-6).map((message) => {
        const sender = text(message?.sender || 'unknown').slice(0, 40);
        const body = text(message?.message).replace(/\s+/g, ' ').slice(0, 240);
        return body ? `${sender}: ${body}` : '';
      }).filter(Boolean).join('\n')
    : '';
  return [
    '빌리지 카카오 자동응답 검증용 RAG 질문입니다.',
    '현재 재고/예약 가능 여부/스케줄 확정은 판단하지 말고, 과거 빌리지 대화/문서는 정책/절차/말투 예시로 확인해 주세요.',
    mutablePolicy.mutable ? text(loadCurrentConfirmedPolicyConfig()?.prompt?.rag_conflict_note) : '',
    customer ? `고객명: ${customer}` : '',
    `분류: ${text(decision.classification || 'unknown')}`,
    latestCustomer ? `최신 고객 메시지: ${latestCustomer}` : '',
    visibleMessages ? `최근 카카오 맥락:\n${visibleMessages}` : '',
    replyText ? `AI가 보내려는 답변 초안: ${replyText}` : '',
    '위 답변이 빌리지 정책/절차/말투와 맞는지, 더 빌리지답게 조정할 포인트가 있는지 짧게 알려주세요.'
  ].filter(Boolean).join('\n');
}

export async function evaluateAutoReplyRagSupport({ config = {}, decision = {}, job = {}, replyText = '', askImpl = askVillageAi } = {}) {
  const requirement = autoReplyRequiresRagSupport(decision, replyText);
  if (!requirement.required) return { required: false, allowed: true, reason: requirement.reason };
  const currentPolicy = requirement.reason === 'current_policy_answer'
    ? currentConfirmedPolicyAutoReplySupport(decision, replyText)
    : null;
  if (currentPolicy?.applicable) {
    return {
      required: true,
      allowed: currentPolicy.allowed,
      reason: currentPolicy.allowed ? 'current_confirmed_policy_match' : 'current_policy_mismatch_requires_review',
      requirement,
      currentPolicy
    };
  }
  if (requirement.reason === 'current_policy_answer') {
    return {
      required: true,
      allowed: false,
      reason: 'current_policy_not_authoritatively_verified',
      requirement,
      currentPolicy
    };
  }
  if (!config.villageAiUrl) return { required: true, allowed: false, reason: 'rag_not_configured', requirement };
  const question = buildAutoReplyRagQuestion({ decision, job, replyText });
  try {
    const result = await askImpl({ question, userRole: 'customer' }, config, { timeoutMs: config.ragTimeoutMs });
    const confidence = String(result.confidence || '').toLowerCase();
    const knowledgeSource = String(result.knowledgeSource || '').toLowerCase();
    const allowed = !result.error
      && confidence === 'high'
      && knowledgeSource === 'retrieved'
      && result.ownerReview !== true
      && Boolean(text(result.text));
    return {
      required: true,
      allowed,
      reason: allowed ? 'rag_high_confidence_retrieved' : 'rag_not_strong_enough_for_auto_send',
      requirement,
      question: question.slice(0, 1200),
      text: text(result.text).slice(0, 1600),
      confidence: result.confidence || null,
      ownerReview: result.ownerReview ?? null,
      knowledgeSource: result.knowledgeSource || null,
      usedSources: Array.isArray(result.usedSources) ? result.usedSources.slice(0, 5) : [],
      topSimilarity: result.topSimilarity ?? null,
      logId: result.logId || null,
      error: result.error || null
    };
  } catch (error) {
    return {
      required: true,
      allowed: false,
      reason: 'rag_lookup_error',
      requirement,
      question: question.slice(0, 1200),
      error: error.message.slice(0, 500)
    };
  }
}

export function findKakaoMessageInputElementIndex(treeMarkdown = '') {
  const lines = String(treeMarkdown).split('\n');
  const formLabelIndex = lines.findIndex((line) => /채팅 메시지 입력 폼|메시지 입력|채팅.*입력/.test(line));
  if (formLabelIndex >= 0) {
    const nearbyInput = lines
      .slice(formLabelIndex, formLabelIndex + 30)
      .find((line) => /\[(\d+)\]/.test(line) && /AXTextArea|AXTextField/.test(line) && !/주소창|검색창|address/i.test(line));
    const nearbyMatch = nearbyInput?.match(/\[(\d+)\]/);
    if (nearbyMatch) return Number(nearbyMatch[1]);
  }
  const preferred = lines.find((line) => /\[(\d+)\]/.test(line) && /AXTextArea|AXTextField/.test(line) && /채팅|메시지|입력|내용/.test(line) && !/주소창|검색창|address/i.test(line));
  const fallback = preferred || lines.find((line) => /\[(\d+)\]/.test(line) && /AXTextArea|AXTextField/.test(line) && !/주소창|검색창|address/i.test(line));
  const match = fallback?.match(/\[(\d+)\]/);
  return match ? Number(match[1]) : null;
}

export function findKakaoSendButtonElementIndex(treeMarkdown = '') {
  const line = String(treeMarkdown).split('\n')
    .find((item) => /\[(\d+)\]\s+AXButton/.test(item) && /전송/.test(item));
  const match = line?.match(/\[(\d+)\]/);
  return match ? Number(match[1]) : null;
}

function normalizeVerificationText(value = '') {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

export function autoReplyTextHash(value = '') {
  const normalized = normalizeVerificationText(value);
  if (!normalized) return null;
  return createHash('sha256').update(normalized).digest('hex');
}

export function buildAutoReplyReadbackReceipt({
  sourceEventKey,
  replyText,
  observedReplyHash,
  confirmedAt
} = {}) {
  const source = canonicalSourceEventKey(sourceEventKey);
  const expectedReplyHash = autoReplyTextHash(replyText);
  if (!expectedReplyHash || observedReplyHash !== expectedReplyHash) return null;
  const confirmation = new Date(confirmedAt);
  if (Number.isNaN(confirmation.getTime())) return null;
  return {
    id: `reply-readback-${createHash('sha256')
      .update(`village-auto-reply-readback:${source}:${expectedReplyHash}`)
      .digest('hex')}`,
    confirmedAt: confirmation.toISOString()
  };
}

export function kakaoConversationContainsMessage(treeMarkdown = '', message = '') {
  const expected = normalizeVerificationText(message);
  if (!expected) return false;
  const values = [];
  const regex = /AXStaticText = "([^"]*)"/g;
  let match;
  while ((match = regex.exec(String(treeMarkdown)))) values.push(normalizeVerificationText(match[1].replace(/\\n/g, ' ')));
  return values.some((value) => value === expected || value.includes(expected));
}

function buildKakaoSendMessageExpression(textToSend = '') {
  return `(${async function kakaoSendMessage(message) {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // Kakao's 2026-08-06 deploy: compose box/buttons/conversation live behind open
    // shadow roots and a same-origin iframe. Plain document queries broke every send.
    const collectDocs = () => {
      const docs = [];
      const visitDoc = (doc) => {
        if (!doc) return;
        docs.push(doc);
        for (const frame of doc.querySelectorAll('iframe')) {
          try { if (frame.contentDocument) visitDoc(frame.contentDocument); } catch (frameError) { void frameError; }
        }
      };
      visitDoc(document);
      return docs;
    };
    const allRoots = () => {
      const roots = [];
      for (const doc of collectDocs()) {
        roots.push(doc);
        const walk = (node) => {
          for (const el of node.querySelectorAll('*')) {
            if (el.shadowRoot) { roots.push(el.shadowRoot); walk(el.shadowRoot); }
          }
        };
        try { walk(doc); } catch (walkError) { void walkError; }
      }
      return roots;
    };
    const deepQueryAll = (selector) => {
      const out = [];
      for (const root of allRoots()) { try { out.push(...root.querySelectorAll(selector)); } catch (queryError) { void queryError; } }
      return out;
    };
    const deepText = () => {
      const parts = [];
      for (const doc of collectDocs()) { if (doc.body && doc.body.innerText) parts.push(doc.body.innerText); }
      for (const root of allRoots()) {
        if (root.host && root.children) {
          for (const child of root.children) { if (child.innerText) parts.push(child.innerText); }
        }
      }
      return parts.join(' ');
    };
    const textarea = deepQueryAll('textarea[placeholder*="메시지"]')[0]
      || deepQueryAll('textarea.tf_g')[0]
      || deepQueryAll('textarea')[0];
    if (!textarea) return { sent: false, reason: 'message_input_not_found', window_title: document.title };
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) setter.call(textarea, message);
    else textarea.value = message;
    textarea.focus();
    textarea.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: message }));
    textarea.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(150);
    const buttons = deepQueryAll('button');
    const sendButton = buttons.find((button) => (button.innerText || button.textContent || '').trim() === '전송')
      || buttons.find((button) => String(button.className || '').includes('btn_submit'));
    if (!sendButton) return { sent: false, reason: 'send_button_not_found', window_title: document.title };
    sendButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    sendButton.click();
    await sleep(1200);
    const bodyText = deepText();
    const sent = bodyText.replace(/\s+/g, ' ').includes(String(message).replace(/\s+/g, ' ').trim());
    return {
      sent,
      reason: sent ? 'sent_via_devtools_verified' : 'send_not_verified_in_conversation',
      window_title: document.title
    };
  }.toString()})(${JSON.stringify(textToSend)})`;
}

export async function sendKakaoMessageViaDevtools(textToSend, navigationContext = {}, {
  timeoutMs = 20000,
  evaluateImpl = devtoolsEvaluateOnTarget,
  cdpCallImpl = devtoolsCdpCallOnTarget,
  attachmentPaths = []
} = {}) {
  const target = navigationContext?.conversation_target;
  if (!target?.webSocketDebuggerUrl) return { sent: false, reason: 'conversation_target_missing' };
  const files = normalizeKakaoAttachmentPaths(attachmentPaths);
  const textValue = text(textToSend).trim();
  const result = textValue
    ? await evaluateImpl(target, buildKakaoSendMessageExpression(textValue), { timeoutMs })
    : { sent: true, reason: 'text_skipped', window_title: target.title || '' };
  const textSent = Boolean(result?.sent);
  let attachmentResult = null;
  if (textSent && files.length) {
    attachmentResult = await attachKakaoFilesViaDevtools(target, files, { timeoutMs, evaluateImpl, cdpCallImpl });
  } else if (files.length) {
    attachmentResult = { attached: false, reason: 'text_send_failed_attachments_skipped', files };
  }
  const attachmentOk = !files.length || attachmentResult?.attached === true;
  const sent = textSent && attachmentOk;
  return {
    sent,
    reason: sent
      ? (files.length ? 'sent_via_devtools_verified_with_attachments' : (result?.reason || 'devtools_send_unknown'))
      : (attachmentResult?.reason || result?.reason || 'devtools_send_unknown'),
    window_title: result?.window_title || target.title || '',
    via_devtools: true,
    ...(sent && textValue ? {
      readback_confirmed: true,
      observed_reply_hash: autoReplyTextHash(textValue)
    } : {}),
    ...(files.length ? { attachments: attachmentResult } : {})
  };
}

export function buildActivateGoogleChromeWindowAppleScript() {
  return `
on run argv
  set targetTitle to ""
  if (count of argv) > 0 then set targetTitle to item 1 of argv
  tell application "Google Chrome"
    activate
    if targetTitle is not equal to "" then
      repeat with w in windows
        try
          set tabTitle to title of active tab of w
          if tabTitle contains targetTitle or targetTitle contains tabTitle then
            set index of w to 1
            exit repeat
          end if
        end try
      end repeat
    end if
  end tell
end run
`.trim();
}

async function activateGoogleChromeForCua({ timeoutMs = 5000, spawnImpl = spawn, windowTitle = '' } = {}) {
  if (process.platform !== 'darwin') return { status: 'skipped_non_macos' };
  try {
    await spawnText('osascript', ['-e', buildActivateGoogleChromeWindowAppleScript(), windowTitle || ''], { timeoutMs, spawnImpl });
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { status: 'activated_chrome', windowTitle: windowTitle || '' };
  } catch (error) {
    return { status: 'activation_failed_non_fatal', windowTitle: windowTitle || '', error: error.message.slice(0, 300) };
  }
}

function isCuaFrontmostDisabledError(error) {
  const message = String(error?.message || error || '');
  return message.includes('AXEnabled = false') || message.includes('not frontmost') || message.includes('silent no-op');
}

async function getKakaoWindowState({ win, cuaDriverCommand, timeoutMs, spawnImpl, maxElements = 900 }) {
  const stateText = await spawnText(cuaDriverCommand, [
    'call', 'get_window_state', JSON.stringify({ pid: win.pid, window_id: win.window_id, max_elements: maxElements }), '--compact'
  ], { timeoutMs, spawnImpl, maxBuffer: 3_000_000 });
  return JSON.parse(stateText);
}

async function clickKakaoSendButton({ win, sendButtonIndex, cuaDriverCommand, timeoutMs, spawnImpl }) {
  try {
    await spawnText(cuaDriverCommand, [
      'call', 'click', JSON.stringify({ pid: win.pid, window_id: win.window_id, element_index: sendButtonIndex }), '--compact'
    ], { timeoutMs, spawnImpl });
    return { clicked: true, sendButtonIndex };
  } catch (error) {
    if (!isCuaFrontmostDisabledError(error)) throw error;
    await activateGoogleChromeForCua({ timeoutMs: Math.min(timeoutMs, 5000), spawnImpl, windowTitle: win.title || '' });
    const retryState = await getKakaoWindowState({ win, cuaDriverCommand, timeoutMs, spawnImpl, maxElements: 900 });
    const retrySendButtonIndex = findKakaoSendButtonElementIndex(retryState.tree_markdown || '') || sendButtonIndex;
    try {
      await spawnText(cuaDriverCommand, [
        'call', 'click', JSON.stringify({ pid: win.pid, window_id: win.window_id, element_index: retrySendButtonIndex }), '--compact'
      ], { timeoutMs, spawnImpl });
      return { clicked: true, sendButtonIndex: retrySendButtonIndex, retriedAfterFrontmostActivation: true };
    } catch (retryError) {
      if (!isCuaFrontmostDisabledError(retryError)) throw retryError;
      return { clicked: false, sendButtonIndex: retrySendButtonIndex, retriedAfterFrontmostActivation: true, disabledAfterRetry: true };
    }
  }
}

async function listCuaWindows({ cuaDriverCommand, timeoutMs, spawnImpl }) {
  const windowsText = await spawnText(cuaDriverCommand, ['call', 'list_windows', '--compact'], {
    timeoutMs,
    spawnImpl,
    maxBuffer: 3_000_000
  });
  return JSON.parse(windowsText).windows || [];
}

async function verifyKakaoAutomationCuaWindow(win, { cuaDriverCommand, timeoutMs, spawnImpl, maxElements = 700 } = {}) {
  if (!win?.pid || !win?.window_id) return { ok: false, reason: 'missing_window' };
  try {
    const state = await getKakaoWindowState({ win, cuaDriverCommand, timeoutMs, spawnImpl, maxElements });
    if (isVillageStaffChromeWindowState(state)) {
      return { ok: false, reason: 'staff_chrome_profile_rejected', win, state };
    }
    return {
      ok: true,
      win,
      state,
      automationProfileVerified: isVillageAutomationChromeWindowState(state)
    };
  } catch (error) {
    return { ok: false, reason: 'window_state_unavailable', error: error.message.slice(0, 500), win };
  }
}

async function pickVerifiedKakaoAutomationCuaWindow(candidates = [], options = {}) {
  let fallback = null;
  const rejected = [];
  for (const win of candidates) {
    const verified = await verifyKakaoAutomationCuaWindow(win, options);
    if (!verified.ok) {
      rejected.push({ window_id: win?.window_id, pid: win?.pid, title: win?.title || '', reason: verified.reason });
      continue;
    }
    if (verified.automationProfileVerified) return { ...verified, rejected };
    if (!fallback) fallback = verified;
  }
  return fallback ? { ...fallback, rejected } : { ok: false, reason: 'no_non_staff_kakao_window', rejected };
}

function pickMacOpenPanelWindow(windows = [], chromePid) {
  return windows.find((w) => w?.pid === chromePid && /^(열기|Open)$/.test(text(w.title).trim()))
    || windows.find((w) => /^(열기|Open)$/.test(text(w.title).trim()))
    || windows.find((w) => /Open and Save Panel/i.test(text(w.app_name || w.app)));
}

async function openKakaoFileChooserViaCua({ win, cuaDriverCommand, timeoutMs, spawnImpl }) {
  const bounds = win.bounds || {};
  const x = Math.max(18, Math.min(34, Number(bounds.width || 380) - 24));
  const y = Math.max(20, Number(bounds.height || 816) - 29);
  await spawnText(cuaDriverCommand, [
    'call', 'click', JSON.stringify({ pid: win.pid, window_id: win.window_id, x, y }), '--compact'
  ], { timeoutMs, spawnImpl });
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 350 : 500));
    const windows = await listCuaWindows({ cuaDriverCommand, timeoutMs, spawnImpl });
    const panel = pickMacOpenPanelWindow(windows, win.pid);
    if (panel?.pid && panel?.window_id) return { panel, clickPoint: { x, y } };
  }
  return { panel: null, clickPoint: { x, y }, reason: 'open_panel_not_found' };
}

async function chooseFileInMacOpenPanelViaCua({ panel, filePath, cuaDriverCommand, timeoutMs, spawnImpl }) {
  await spawnText(cuaDriverCommand, [
    'call', 'hotkey', JSON.stringify({ pid: panel.pid, window_id: panel.window_id, keys: ['cmd', 'shift', 'g'] }), '--compact'
  ], { timeoutMs, spawnImpl });
  await new Promise((resolve) => setTimeout(resolve, 300));
  await spawnText(cuaDriverCommand, [
    'call', 'type_text', JSON.stringify({ pid: panel.pid, window_id: panel.window_id, text: filePath, delay_ms: 0 }), '--compact'
  ], { timeoutMs, spawnImpl });
  await spawnText(cuaDriverCommand, [
    'call', 'press_key', JSON.stringify({ pid: panel.pid, window_id: panel.window_id, key: 'return' }), '--compact'
  ], { timeoutMs, spawnImpl });
  await new Promise((resolve) => setTimeout(resolve, 500));
  await spawnText(cuaDriverCommand, [
    'call', 'press_key', JSON.stringify({ pid: panel.pid, window_id: panel.window_id, key: 'return' }), '--compact'
  ], { timeoutMs, spawnImpl });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  return { selected: true, filePath };
}

async function attachSingleKakaoFileViaCua({ win, filePath, cuaDriverCommand, timeoutMs, spawnImpl }) {
  const chooser = await openKakaoFileChooserViaCua({ win, cuaDriverCommand, timeoutMs, spawnImpl });
  if (!chooser.panel) return { attached: false, reason: chooser.reason || 'open_panel_not_found', filePath, clickPoint: chooser.clickPoint };
  await chooseFileInMacOpenPanelViaCua({ panel: chooser.panel, filePath, cuaDriverCommand, timeoutMs, spawnImpl });
  await activateGoogleChromeForCua({ timeoutMs: Math.min(timeoutMs, 5000), spawnImpl, windowTitle: win.title || '' });
  const readyState = await getKakaoWindowState({ win, cuaDriverCommand, timeoutMs, spawnImpl, maxElements: 900 });
  const sendButtonIndex = findKakaoSendButtonElementIndex(readyState.tree_markdown || '');
  let clickResult = null;
  if (sendButtonIndex) {
    clickResult = await clickKakaoSendButton({ win, sendButtonIndex, cuaDriverCommand, timeoutMs, spawnImpl });
  } else {
    await spawnText(cuaDriverCommand, [
      'call', 'press_key', JSON.stringify({ pid: win.pid, window_id: win.window_id, key: 'return' }), '--compact'
    ], { timeoutMs, spawnImpl });
  }
  await new Promise((resolve) => setTimeout(resolve, 1600));
  return {
    attached: Boolean(sendButtonIndex ? clickResult?.clicked !== false : true),
    reason: sendButtonIndex ? 'file_selected_and_send_clicked_via_cua' : 'file_selected_return_pressed_via_cua',
    filePath,
    panel: { pid: chooser.panel.pid, window_id: chooser.panel.window_id, title: chooser.panel.title || '' },
    sendButtonIndex: sendButtonIndex || null,
    clickPoint: chooser.clickPoint
  };
}

async function attachKakaoFilesViaCua(win, attachmentPaths = [], { cuaDriverCommand, timeoutMs, spawnImpl }) {
  const files = normalizeKakaoAttachmentPaths(attachmentPaths);
  if (!files.length) return { attached: false, reason: 'no_attachment_paths', files: [] };
  const missing = files.filter((filePath) => !fs.existsSync(filePath));
  if (missing.length) return { attached: false, reason: 'attachment_file_missing', files, missing };
  if (!win?.pid || !win?.window_id) return { attached: false, reason: 'conversation_window_missing', files };
  const results = [];
  for (const filePath of files) {
    const result = await attachSingleKakaoFileViaCua({ win, filePath, cuaDriverCommand, timeoutMs, spawnImpl });
    results.push(result);
    if (!result.attached) break;
  }
  const attached = results.length === files.length && results.every((result) => result.attached);
  return {
    attached,
    reason: attached ? 'files_selected_and_send_clicked_via_cua' : (results.find((result) => !result.attached)?.reason || 'attachment_send_not_verified'),
    files,
    fileCount: files.length,
    results
  };
}

export async function sendKakaoMessageViaChrome(textToSend, navigationContext = {}, {
  timeoutMs = 20000,
  spawnImpl = spawn,
  cuaDriverCommand = 'cua-driver',
  evaluateImpl = devtoolsEvaluateOnTarget,
  cdpCallImpl = devtoolsCdpCallOnTarget,
  attachmentPaths = [],
  requireAutomationChromeProfile = process.env.KAKAO_REQUIRE_AUTOMATION_CHROME_PROFILE === '1',
  controlMode = process.env.KAKAO_WORKER_CONTROL_MODE,
  cuaMinIdleSeconds = numberFromEnv(process.env.KAKAO_CUA_MIN_IDLE_SECONDS, 0),
  execFileImpl = execFile
} = {}) {
  const files = normalizeKakaoAttachmentPaths(attachmentPaths);
  if (navigationContext?.conversation_target?.webSocketDebuggerUrl) {
    return sendKakaoMessageViaDevtools(textToSend, navigationContext, { timeoutMs, evaluateImpl, cdpCallImpl, attachmentPaths: files });
  }
  const win = navigationContext?.conversation_window;
  if (!win?.pid || !win?.window_id) {
    return { sent: false, reason: 'conversation_window_missing' };
  }
  if (!cuaDriverCommand) return { sent: false, reason: 'cua_driver_unavailable' };
  const cuaPermission = await checkKakaoCuaFallbackAllowed({
    mode: controlMode,
    minIdleSeconds: cuaMinIdleSeconds,
    timeoutMs: Math.min(timeoutMs, 1200),
    execFileImpl
  });
  if (!cuaPermission.allowed) {
    return { sent: false, reason: 'cua_send_skipped_to_avoid_human_focus_conflict', cuaPermission };
  }
  await activateGoogleChromeForCua({ timeoutMs: Math.min(timeoutMs, 5000), spawnImpl, windowTitle: win.title || '' });
  const state = await getKakaoWindowState({ win, cuaDriverCommand, timeoutMs, spawnImpl, maxElements: 700 });
  if (requireAutomationChromeProfile && !String(state.tree_markdown || '').includes('🤖 자동화 크롬')) {
    return { sent: false, reason: 'automation_chrome_profile_required', window_title: win.title || state.title || '', required_profile: '🤖 자동화 크롬' };
  }
  const elementIndex = findKakaoMessageInputElementIndex(state.tree_markdown || '');
  if (!elementIndex) return { sent: false, reason: 'message_input_not_found', window_title: win.title || state.title || '' };
  await spawnText(cuaDriverCommand, [
    'call', 'type_text', JSON.stringify({ pid: win.pid, window_id: win.window_id, element_index: elementIndex, text: textToSend, delay_ms: 5 }), '--compact'
  ], { timeoutMs, spawnImpl });
  await activateGoogleChromeForCua({ timeoutMs: Math.min(timeoutMs, 5000), spawnImpl, windowTitle: win.title || state.title || '' });
  const readyState = await getKakaoWindowState({ win, cuaDriverCommand, timeoutMs, spawnImpl, maxElements: 900 });
  const sendButtonIndex = findKakaoSendButtonElementIndex(readyState.tree_markdown || '');
  let clickResult = null;
  if (sendButtonIndex) {
    clickResult = await clickKakaoSendButton({ win, sendButtonIndex, cuaDriverCommand, timeoutMs, spawnImpl });
  }
  if (!sendButtonIndex || clickResult?.disabledAfterRetry) {
    await spawnText(cuaDriverCommand, [
      'call', 'press_key', JSON.stringify({ pid: win.pid, window_id: win.window_id, element_index: elementIndex, key: 'return' }), '--compact'
    ], { timeoutMs, spawnImpl });
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await activateGoogleChromeForCua({ timeoutMs: Math.min(timeoutMs, 5000), spawnImpl, windowTitle: win.title || readyState.title || state.title || '' });
  const verifyState = await getKakaoWindowState({ win, cuaDriverCommand, timeoutMs, spawnImpl, maxElements: 900 });
  if (!kakaoConversationContainsMessage(verifyState.tree_markdown || '', textToSend)) {
    return {
      sent: false,
      reason: 'send_not_verified_in_conversation',
      window_title: win.title || verifyState.title || state.title || '',
      element_index: elementIndex,
      send_button_index: clickResult?.sendButtonIndex || sendButtonIndex || null,
      retried_after_frontmost_activation: Boolean(clickResult?.retriedAfterFrontmostActivation)
    };
  }
  let attachmentResult = null;
  if (files.length) {
    attachmentResult = await attachKakaoFilesViaCua(win, files, { cuaDriverCommand, timeoutMs, spawnImpl });
    if (!attachmentResult.attached) {
      return {
        sent: false,
        reason: attachmentResult.reason || 'attachment_send_not_verified',
        window_title: win.title || verifyState.title || state.title || '',
        element_index: elementIndex,
        send_button_index: clickResult?.sendButtonIndex || sendButtonIndex || null,
        retried_after_frontmost_activation: Boolean(clickResult?.retriedAfterFrontmostActivation),
        attachments: attachmentResult
      };
    }
  }
  return {
    sent: true,
    reason: files.length ? 'sent_via_chrome_verified_with_cua_attachments' : 'sent_via_chrome_verified',
    window_title: win.title || verifyState.title || state.title || '',
    element_index: elementIndex,
    send_button_index: clickResult?.sendButtonIndex || sendButtonIndex || null,
    retried_after_frontmost_activation: Boolean(clickResult?.retriedAfterFrontmostActivation),
    readback_confirmed: true,
    observed_reply_hash: autoReplyTextHash(textToSend),
    ...(files.length ? { attachments: attachmentResult } : {})
  };
}

function logAutoReply(config, entry) {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
  fs.mkdirSync(path.dirname(config.autoSendLogPath), { recursive: true });
  fs.appendFileSync(config.autoSendLogPath, `${line}\n`);
}

export function normalizeAutoReplyText(value = '') {
  return text(value).replace(/\s+/g, ' ').trim();
}

export function buildAutoReplyDedupeKey({ decision = {}, job = {}, replyText = '' } = {}) {
  const stableRoomKey = normalizeAutoReplyText(job.room_key || job.roomKey || job.payload?.roomKey || '');
  const customer = normalizeAutoReplyText(decision?.customer?.name || decision?.customer_name || '');
  const customerEvidence = Array.isArray(decision?.visible_messages_used)
    ? [...decision.visible_messages_used].reverse().find((item) => String(item?.sender || '').includes(customer) || !String(item?.sender || '').includes('빌리지'))
    : null;
  const customerMessage = normalizeAutoReplyText(customerEvidence?.message || job.preview_text || job.previewText || job.payload?.previewText || '');
  const reply = normalizeAutoReplyText(replyText || decision?.reply_decision?.text || decision?.suggested_reply_draft || '');
  return [stableRoomKey || customer, customerMessage, reply].filter(Boolean).join('|').slice(0, 500);
}

// 이 방/고객에게 봇이 최근 실제 발송한 메시지 목록을 프롬프트 블록으로 만든다.
// 목적 (2026-08-11 사례A/B 진단): (1) 화면의 빌리지측 버블 중 이 목록에 없는 것 = 사장(사람)의
// 수동 응대임을 모델이 판별할 수 있게 하고, (2) 봇이 이미 보낸 질문/안내를 반복 발송하지 않게
// 자기 발송 이력을 자각시킨다. 실패는 조용히 빈 문자열로 강등 — 프롬프트 빌드를 막지 않는다.
export function buildRecentBotSendsPromptText(config, job = {}, { limit = 5, windowMs = 7 * 24 * 60 * 60 * 1000, now = new Date(), maxLines = 3000 } = {}) {
  try {
    if (!config?.autoSendLogPath || !fs.existsSync(config.autoSendLogPath)) return '';
    const roomKey = normalizeAutoReplyText(job.room_key || job.roomKey || job.payload?.roomKey || '');
    const customer = normalizeAutoReplyText(
      job.customerName || job.customer_name || job.senderName || job.sender_name || job.payload?.customerName || ''
    );
    if (!roomKey && !customer) return '';
    const lines = fs.readFileSync(config.autoSendLogPath, 'utf8').trim().split('\n').filter(Boolean).slice(-maxLines);
    const sends = [];
    for (const line of lines) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (entry?.result?.sent !== true) continue;
      const sentAt = new Date(entry.at);
      if (!Number.isFinite(sentAt.getTime()) || now.getTime() - sentAt.getTime() > windowMs) continue;
      const entryRoom = normalizeAutoReplyText(String(entry.dedupeKey || '').split('|')[0] || '');
      const entryCustomer = normalizeAutoReplyText(entry.customer || '');
      // dedupeKey 첫 세그먼트는 방 키가 없던 발송에선 고객 이름이 들어간다.
      // 양쪽 방 키를 아는 발송은 방 키 일치를 요구해 동명이인 발송이 다른 방의
      // RECENT_BOT_SENDS로 새어 들어가는 것을 막고, 이름 폴백은 방 키가 없던
      // 발송에만 허용한다.
      const entryRoomIsFallbackName = Boolean(entryRoom && entryCustomer && entryRoom === entryCustomer);
      const matched = (roomKey && entryRoom && !entryRoomIsFallbackName)
        ? entryRoom === roomKey
        : Boolean(customer && entryCustomer && entryCustomer === customer);
      if (!matched) continue;
      const sentText = normalizeAutoReplyText(entry?.result?.text || '');
      if (!sentText) continue;
      sends.push(`- [${entry.at}] ${sentText.slice(0, 200)}`);
    }
    if (!sends.length) return '';
    return `\nRECENT_BOT_SENDS (자동응대 봇이 이 방/고객에게 최근 7일 내 실제 발송한 메시지, 최신이 마지막):\n${sends.slice(-limit).join('\n')}\n`;
  } catch {
    return '';
  }
}

// 응대 교정 원장(사장 수동응대 사례) 프롬프트 블록. 원장 파일은 야간 채굴기가 쓰고 사장이
// 직접 편집/삭제할 수 있는 마크다운이다. 최신 사례가 파일 앞쪽이므로 앞에서 자른다.
// Village Brain과 분리된 카카오 전용이며 advisory가 아니라 응대 방식 지시로 주입된다.
export function buildCorrectionsPromptText(config, { maxChars = 1500 } = {}) {
  try {
    const filePath = config?.correctionsPath;
    if (!filePath || !fs.existsSync(filePath)) return '';
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return '';
    const clipped = raw.length > maxChars ? `${raw.slice(0, maxChars)}…` : raw;
    return `\nVILLAGE_CORRECTIONS (사장/직원 수동응대에서 채굴한 교정 원장 — 처리 방식·판단·사실관계와 함께 실제 직원의 자연스러운 문장 길이·호칭·표현을 배워라. 무례함은 복제하지 말고, 일반적인 AI 친절 문구를 덧붙이지 마라. 사실/가격/정책 충돌 시 CURRENT_CONFIRMED_POLICY와 시트가 우선):\n${clipped}\n`;
  } catch {
    return '';
  }
}

// 방(또는 고객) + 답장 문구만의 보조 중복키. buildAutoReplyDedupeKey는 '최신 고객 메시지'를
// 포함하므로 고객이 아무 새 말(다른 주제·종결 인사)을 하면 키가 바뀌어 동일 문구 재발송을 못
// 막는다 (2026-08-11 사례B 재확인 루프). 이 키는 고객 발화와 무관하게 같은 방에 같은 문구가
// 반복 발송되는 것을 장시간 창으로 차단하기 위한 것.
export function buildRoomReplyDedupeKey({ decision = {}, job = {}, replyText = '' } = {}) {
  const stableRoomKey = normalizeAutoReplyText(job.room_key || job.roomKey || job.payload?.roomKey || '');
  const customer = normalizeAutoReplyText(decision?.customer?.name || decision?.customer_name || '');
  const reply = normalizeAutoReplyText(replyText || decision?.reply_decision?.text || decision?.suggested_reply_draft || '');
  if (!reply) return '';
  return [stableRoomKey || customer, reply].filter(Boolean).join('|').slice(0, 500);
}

export function hasRecentSentAutoReply(config, dedupeKey, { now = new Date(), windowMs = 30 * 60 * 1000, keyField = 'dedupeKey', maxLines = 3000 } = {}) {
  if (!dedupeKey || !config?.autoSendLogPath || !fs.existsSync(config.autoSendLogPath)) return false;
  // 기존 slice(-300)은 게이트 차단 로그까지 같은 파일에 쌓여 바쁜 날 발송 기록이 창 밖으로
  // 밀렸다 — 시간 창이 유효하려면 꼬리를 충분히 봐야 한다.
  const lines = fs.readFileSync(config.autoSendLogPath, 'utf8').trim().split('\n').filter(Boolean).slice(-maxLines);
  for (const line of lines) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry?.result?.sent !== true) continue;
    if (entry?.[keyField] !== dedupeKey) continue;
    const sentAt = new Date(entry.at);
    if (Number.isFinite(sentAt.getTime()) && now.getTime() - sentAt.getTime() <= windowMs) return true;
  }
  return false;
}

function parseKakaoPreviewClockMinutes(value = '') {
  const matches = Array.from(String(value || '').matchAll(/(오전|오후)\s*(\d{1,2}):(\d{2})/g));
  const match = matches[matches.length - 1];
  if (!match) return null;
  let hour = Number(match[2]);
  const minute = Number(match[3]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  if (match[1] === '오전') {
    if (hour === 12) hour = 0;
  } else if (hour !== 12) {
    hour += 12;
  }
  return (hour * 60) + minute;
}

function kstClockParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    hourCycle: 'h23',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).formatToParts(now);
  const get = (type) => Number(parts.find((part) => part.type === type)?.value || 0);
  return {
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute')
  };
}

function kstClockMinutes(now = new Date()) {
  const parts = kstClockParts(now);
  return (parts.hour * 60) + parts.minute;
}

function minutesSinceKakaoPreviewClock(value = '', now = new Date()) {
  const previewMinutes = parseKakaoPreviewClockMinutes(value);
  if (previewMinutes === null) return null;
  let diff = kstClockMinutes(now) - previewMinutes;
  if (diff < -1) diff += 1440;
  return diff;
}

function parseKakaoKoreanMonthDayLabels(value = '') {
  // Only the trailing list timestamp describes message age. Rental dates in
  // the customer's preview are business content, including future dates.
  const matches = [...text(value).matchAll(/(\d{1,2})월\s*(\d{1,2})일(?:\s+(?:오전|오후)\s*\d{1,2}:\d{2})?\s*$/g)];
  return matches.map((match) => ({
    month: Number(match[1]),
    day: Number(match[2]),
    index: match.index ?? -1,
    text: match[0]
  })).filter((label) => Number.isFinite(label.month) && Number.isFinite(label.day));
}

function hasNonCurrentKakaoDateLabel(value = '', now = new Date()) {
  const labels = parseKakaoKoreanMonthDayLabels(value);
  if (!labels.length) return false;
  const current = kstClockParts(now);
  return labels.some((label) => label.month !== current.month || label.day !== current.day);
}

function dayOfYearForMonthDay(month, day, year) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (!Number.isFinite(date.getTime())) return null;
  return Math.floor((date.getTime() - Date.UTC(year, 0, 1)) / 86400000) + 1;
}

function hasStaleKakaoDateLabel(value = '', now = new Date()) {
  const labels = parseKakaoKoreanMonthDayLabels(value);
  if (!labels.length) return false;
  const current = kstClockParts(now);
  const year = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric' }).format(now));
  const currentOrdinal = dayOfYearForMonthDay(current.month, current.day, year);
  if (!currentOrdinal) return hasNonCurrentKakaoDateLabel(value, now);
  return labels.some((label) => {
    const labelOrdinal = dayOfYearForMonthDay(label.month, label.day, year);
    if (!labelOrdinal) return false;
    const diffDays = labelOrdinal - currentOrdinal;
    // Past Kakao list date labels are stale. Far-future labels around Jan/Dec are
    // normally previous-year history, not future rental dates.
    return diffDays < 0 || diffDays > 180;
  });
}

function parseIsoDate(value) {
  const raw = text(value).trim();
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date : null;
}

function freshestJobEventDate(job = {}, events = []) {
  const candidates = [
    job.lastEventAt,
    job.detectedAt,
    job.detected_at,
    job.receivedAt,
    job.firstEventAt,
    job.payload?.lastEventAt,
    job.payload?.detectedAt,
    job.payload?.receivedAt,
    job.payload?.firstEventAt,
    ...events.flatMap((event) => [event?.lastEventAt, event?.detectedAt, event?.receivedAt, event?.firstEventAt, event?.raw?.detectedAt, event?.raw?.receivedAt])
  ].map(parseIsoDate).filter(Boolean);
  if (!candidates.length) return null;
  return candidates.sort((a, b) => b.getTime() - a.getTime())[0];
}

export function isAutoSendEligibleLiveJob(job = {}, { now = new Date(), liveWindowMinutes = 20, eventFreshnessMinutes = 60 } = {}) {
  const replayedFromSupabase = job.replayedFromSupabase === true
    || job.payload?.replayedFromSupabase === true
    || job.recoverySource === 'supabase_recovery_sweeper'
    || job.payload?.recoverySource === 'supabase_recovery_sweeper';
  if (replayedFromSupabase) return { eligible: false, reason: 'supabase_recovery_never_auto_sends' };
  const preview = text(job.preview_text || job.previewText || job.payload?.previewText || '');
  const events = Array.isArray(job.events) ? job.events : (Array.isArray(job.payload?.events) ? job.payload.events : []);
  const reasons = events.map((event) => String(event?.reason || '')).filter(Boolean);
  const unreadCounts = [
    Number(job.unread_count ?? job.unreadCount ?? job.payload?.unreadCount ?? 0),
    ...events.map((event) => Number(event?.unread_count ?? event?.unreadCount ?? event?.raw?.unreadCount ?? event?.raw?.unread_count ?? 0))
  ];
  const hasUnread = unreadCounts.some((count) => Number.isFinite(count) && count > 0);
  if (reasons.includes('startup_catchup')) return { eligible: false, reason: 'startup_catchup_never_auto_sends' };
  const hasTopRowChanged = reasons.includes('top_row_changed');
  const hasUnreadBackstop = reasons.includes('top_rows_backstop') && hasUnread;
  if (!hasTopRowChanged && !hasUnreadBackstop) return { eligible: false, reason: 'not_top_row_live_event' };
  const eventDate = freshestJobEventDate(job, events);
  const eventAgeMinutes = eventDate ? ((now.getTime() - eventDate.getTime()) / 60000) : null;
  const referenceNow = eventDate && eventAgeMinutes >= -1 && eventAgeMinutes <= eventFreshnessMinutes ? eventDate : now;
  const ageMinutes = minutesSinceKakaoPreviewClock(preview, referenceNow);
  if (ageMinutes !== null) {
    if (ageMinutes < -1 || ageMinutes > liveWindowMinutes) return { eligible: false, reason: 'top_row_time_outside_live_window' };
    if (hasStaleKakaoDateLabel(preview, referenceNow)) return { eligible: false, reason: 'preview_has_old_date' };
    return { eligible: true, reason: hasUnread ? 'top_row_unread' : 'top_row_live_time_format' };
  }
  if (/\d{4}\.\d{1,2}\.\d{1,2}\s*$/.test(preview)) return { eligible: false, reason: 'preview_has_absolute_date' };
  if (hasNonCurrentKakaoDateLabel(preview, referenceNow)) return { eligible: false, reason: 'preview_has_old_date' };
  if (hasUnread) return { eligible: true, reason: 'top_row_unread' };
  if (parseKakaoKoreanMonthDayLabels(preview).length) return { eligible: true, reason: 'top_row_current_date_label' };
  return { eligible: false, reason: 'preview_not_live_time_format' };
}

function canResumeVerifiedDocument({config,decision,job,dependencies,liveGate}) {
  // A restart must not discard an outstanding document or its needed question.
  // The broad historical-reply hold stays in place. Only the host's fresh,
  // unchanged room readback can authorize this narrow document path; AI output
  // cannot supply it. Price, recipient, policy, dedupe and delivery checks below
  // still run normally.
  if (!['startup_catchup_never_auto_sends','supabase_recovery_never_auto_sends',
    'top_row_time_outside_live_window'].includes(liveGate.reason)
    || !(verifiedPricingConfigured(config,decision) || documentClarificationConfigured(config,decision))
    || !verifiedPricingFreshJob(config,job)
    || !(pricingDocumentRequested(decision) || documentClarificationConfigured(config,decision)) || decision.reply_decision?.replyMode !== 'auto_send'
    || decision.reply_decision.alreadyDelivered===true || decision.reply_decision.attachmentKeys?.length
    || typeof dependencies.assertFreshBeforeSend !== 'function') return false;
  const snapshot=dependencies.revalidatedSnapshot;
  const age=Date.now()-Date.parse(snapshot?.capturedAt || '');
  const evidence=snapshot?.navigation?.conversation_evidence;
  const last = evidence?.messages?.at(-1);
  const interpreted = decision.conversation_turns?.at(-1);
  const customerTurn = last?.role === 'customer' || (last?.role === 'unknown'
    && decision.safety_checks?.latest_customer_message_after_last_staff_reply === true
    && ((interpreted?.speaker_type === 'customer' && interpreted.message === last.text)
      || decision.document_clarification?.customer_message_ids?.includes(last.message_id)));
  return snapshot?.schema==='kakao-room-snapshot/v1'
    && snapshot.jobId===(job.jobId || job.id)
    && snapshot.roomKey===(job.roomKey || job.room_key)
    && snapshot.roomRevision===Number(job.roomRevision || job.room_revision)
    && Number.isFinite(age) && age>=-1000 && age<=60000
    && evidence?.hint_matched===true && evidence?.capture_integrity?.ok===true
    && customerTurn;
}

export async function maybeAutoSendReply({ config, decision, job, navigationContext, dependencies = {} }) {
  const liveGate = isAutoSendEligibleLiveJob(job);
  if (!liveGate.eligible && !canResumeVerifiedDocument({config,decision,job,dependencies,liveGate})) {
    const result = { attempted: false, sent: false, gate: { allowed: false, reason: liveGate.reason } };
    logAutoReply(config, { jobId: job.id || job.jobId || null, result, customer: decision?.customer?.name || '', classification: decision?.classification || '', preview: job.preview_text || job.previewText || '' });
    return result;
  }
  if (verifiedPricingConfigured(config, decision) && !verifiedPricingFreshJob(config, job)) {
    return {attempted:false,sent:false,gate:{allowed:false,reason:'pricing_before_activation_cutoff'}};
  }
  if (documentClarificationConfigured(config, decision) && !verifiedPricingFreshJob(config, job)) {
    return {attempted:false,sent:false,gate:{allowed:false,reason:'document_clarification_before_activation_cutoff'}};
  }
  if (reservationClarificationConfigured(config, decision) && !freshReservationJob(config, job)) {
    return {attempted:false,sent:false,gate:{allowed:false,reason:'clarification_before_activation_cutoff'}};
  }
  if (!documentClarificationConfigured(config, decision) && quoteNeedsSeparateVerification(decision)) {
    const result = { attempted: false, sent: false, gate: { allowed: false, reason: 'quote_scope_requires_separate_verification' } };
    logAutoReply(config, { jobId: job.id || job.jobId || null, result, customer: decision?.customer?.name || '', classification: decision?.classification || '' });
    return result;
  }
  const documentGate = canAutoSendCustomerDocumentAssets(decision, config);
  let priceVerification = null;
  let gate;
  if (documentGate.allowed) {
    gate = documentGate;
  } else {
    const preliminaryGate = canAutoSendCustomerAnswer(decision, config);
    if (preliminaryGate.reason === 'authoritative_price_verification_required') {
      priceVerification = await (dependencies.buildAuthoritativePriceVerification || buildAuthoritativePriceVerification)(config, decision);
      priceVerification = verifyCartReferral(decision,priceVerification,dependencies.revalidatedSnapshot);
      if(quoteIsUnrelatedFollowup(decision,dependencies.revalidatedSnapshot)) {
        priceVerification={...priceVerification,complete:false,totalVatIncluded:null,reason:'unrelated_quote_followup'};
      }
      gate = canAutoSendCustomerAnswer(decision, config, { priceVerification });
    } else {
      gate = preliminaryGate;
    }
  }
  if (!gate.allowed) {
    const result = { attempted: false, sent: false, gate, ...(priceVerification ? { priceVerification } : {}) };
    logAutoReply(config, { jobId: job.id || job.jobId || null, result, customer: decision?.customer?.name || '', classification: decision?.classification || '' });
    return result;
  }
  if(decision.statement_request && !gate.text.includes(decision.statement_request.trade_id))gate={...gate,text:`거래 ${decision.statement_request.trade_id}\n${gate.text}`};
  // A price-only answer must not suppress a subsequently requested document.
  // Different bookings with equal prices also need independent delivery keys.
  const documentScope = verifiedPricingConfigured(config,decision) && pricingDocumentRequested(decision)
    ? '|document:' + createHash('sha256').update(JSON.stringify({documents:decision.document_requests,quote:decision.price_quote,
      statement:decision.statement_request || null,calculations:priceVerification?.calculations})).digest('hex') : '';
  const dedupeKey = buildAutoReplyDedupeKey({ decision, job, replyText: gate.text }) + documentScope;
  if (hasRecentSentAutoReply(config, dedupeKey)) {
    const result = { attempted: false, sent: false, gate: { allowed: false, reason: 'duplicate_recent_auto_reply' } };
    logAutoReply(config, { jobId: job.id || job.jobId || null, result, customer: decision?.customer?.name || '', classification: decision?.classification || '', dedupeKey });
    return result;
  }
  const roomReplyKey = buildRoomReplyDedupeKey({ decision, job, replyText: gate.text }) + documentScope;
  if (roomReplyKey && hasRecentSentAutoReply(config, roomReplyKey, { windowMs: 24 * 60 * 60 * 1000, keyField: 'roomReplyKey' })) {
    const result = { attempted: false, sent: false, gate: { allowed: false, reason: 'duplicate_room_reply_text_24h' } };
    logAutoReply(config, { jobId: job.id || job.jobId || null, result, customer: decision?.customer?.name || '', classification: decision?.classification || '', dedupeKey, roomReplyKey });
    return result;
  }
  const ragSupport = await evaluateAutoReplyRagSupport({ config, decision, job, replyText: gate.text });
  if (ragSupport.required && !ragSupport.allowed) {
    const result = {
      attempted: false,
      sent: false,
      gate: { allowed: false, reason: ragSupport.reason },
      ragSupport
    };
    logAutoReply(config, {
      jobId: job.id || job.jobId || null,
      result,
      customer: decision?.customer?.name || '',
      classification: decision?.classification || '',
      evidence: decision?.visible_messages_used || [],
      dedupeKey,
      ragSupport
    });
    return result;
  }
  const executionPolicy = await readCustomerReplyExecutionPolicy(config);
  const executionGate = canExecuteCustomerReply(decision, executionPolicy);
  if (!executionGate.allowed) {
    const result = { attempted: false, sent: false, gate: executionGate, executionPolicy };
    logAutoReply(config, { jobId: job.id || job.jobId || null, result, customer: decision?.customer?.name || '', classification: decision?.classification || '' });
    return result;
  }
  // Reads above may span a newer room event. The caller owns the room revision.
  await dependencies.assertFreshBeforeSend?.();
  let pricingDocumentReceipt = null;
  let pricingDocumentReceipts = [];
  if (verifiedPricingConfigured(config, decision) && pricingDocumentRequested(decision)) {
    try {
      const options = {config, decision, verification:priceVerification, job,
        assertFresh:async () => {
          const policyGate = canExecuteCustomerReply(decision, await readCustomerReplyExecutionPolicy(config));
          if (!policyGate.allowed) throw new Error(policyGate.reason);
          await dependencies.assertFreshBeforeSend?.();
        }, fetchImpl:config.fetchImpl || fetch};
      if (decision.document_requests) {
        pricingDocumentReceipts = await (dependencies.sendAutomaticPricingDocuments || sendAutomaticPricingDocuments)(options);
        pricingDocumentReceipt = {schema:'village-auto-pricing-document-receipt/v1',documentType:'batch',
          totalVatIncluded:priceVerification.totalVatIncluded,deliveryConfirmed:pricingDocumentReceipts.every(item => item.deliveryConfirmed === true)};
        gate = {...gate,attachmentPaths:pricingDocumentReceipts.flatMap(item => item.attachmentPaths || [])};
      } else pricingDocumentReceipt = await (dependencies.sendAutomaticPricingDocument || sendAutomaticPricingDocument)(options);
      if(pricingDocumentReceipt.documentType==='statement')gate={...gate,attachmentPaths:pricingDocumentReceipt.attachmentPaths};
    } catch (error) {
      const failure = {attempted:false,sent:false,text:gate.text,priceVerification,verifiedPricing:true,
        pricingDocumentReceipts:error.pricingDocumentReceipts || [],
        pricingDocumentFailure:{schema:'village-auto-pricing-document-receipt/v1',documentType:decision.document_requests?'batch':decision.statement_request?'statement':'quote',
          operationId:error.operationId || null,status:error.result?.status === 'QUEUED'?'queued':'unconfirmed',occurredAt:new Date().toISOString(),error:error.message,
          ...(error.result ? {stage:quoteFailureStage(error.result)} : {})},
        gate:{allowed:false,reason:decision.statement_request && /^[a-z_]{1,100}$/.test(error.message)?error.message:'quote_delivery_not_confirmed'}};
      logAutoReply(config,{jobId:job.id || job.jobId,result:failure,dedupeKey,roomReplyKey});
      return failure;
    }
  }
  if (pricingDocumentReceipt) {
    const latestPolicy = await readCustomerReplyExecutionPolicy(config);
    const latestGate = canExecuteCustomerReply(decision, latestPolicy);
    if (!latestGate.allowed) return {attempted:false,sent:false,pricingDocumentReceipt,pricingDocumentReceipts,priceVerification,verifiedPricing:true,gate:latestGate};
    try { await dependencies.assertFreshBeforeSend?.(); }
    catch { return {attempted:false,sent:false,pricingDocumentReceipt,pricingDocumentReceipts,priceVerification,verifiedPricing:true,
      gate:{allowed:false,reason:'superseded_after_quote_delivery'}}; }
  }
  let sendResult;
  try {
    const sendMessage = dependencies.sendKakaoMessage || sendKakaoMessageViaChrome;
    const send = () => sendMessage(gate.text, navigationContext, {
      timeoutMs: config.autoSendTimeoutMs,
      cuaDriverCommand: config.cuaDriverCommand,
      attachmentPaths: gate.attachmentPaths || [],
      requireAutomationChromeProfile: config.requireAutomationChromeProfile,
      controlMode: config.workerControlMode,
      cuaMinIdleSeconds: config.cuaMinIdleSeconds
    });
    const statements = pricingDocumentReceipts.filter(item => item.documentType === 'statement');
    sendResult = statements.length ? await deliverStatementsOnce({config,receipts:statements,replyText:gate.text,send})
      : pricingDocumentReceipt?.documentType === 'statement'
        ? await deliverStatementOnce({config,receipt:pricingDocumentReceipt,replyText:gate.text,send}) : await send();
  } catch (error) {
    sendResult = { sent: false, reason: 'send_error', error: error.message.slice(0, 500) };
  }
  let readbackReceipt = null;
  if (sendResult.sent === true && sendResult.readback_confirmed === true) {
    try {
      const clock = typeof dependencies.now === 'function' ? dependencies.now() : new Date();
      readbackReceipt = buildAutoReplyReadbackReceipt({
        sourceEventKey: job.sourceEventKey || job.eventHash || job.jobId || job.id,
        replyText: gate.text,
        observedReplyHash: sendResult.observed_reply_hash,
        confirmedAt: clock
      });
    } catch {
      readbackReceipt = null;
    }
  }
  if(pricingDocumentReceipt?.documentType==='statement' && readbackReceipt && sendResult.attachments?.attached===true && sendResult.attachments?.readbackConfirmed===true)pricingDocumentReceipt={...pricingDocumentReceipt,
    status:'sent',deliveryConfirmed:true,deliveryChannel:'kakao_attachment',occurredAt:new Date().toISOString()};
  if (pricingDocumentReceipts.length) {
    if (readbackReceipt && sendResult.attachments?.attached === true && sendResult.attachments?.readbackConfirmed === true) {
      pricingDocumentReceipts = pricingDocumentReceipts.map(item => item.documentType === 'statement'
        ? {...item,deliveryConfirmed:true,deliveryChannel:'kakao_attachment',status:'sent',occurredAt:new Date().toISOString()} : item);
    }
    pricingDocumentReceipt = {...pricingDocumentReceipt,deliveryConfirmed:pricingDocumentReceipts.every(item => item.deliveryConfirmed === true)};
  }
  const result = {
    attempted: true,
    sent: Boolean(sendResult.sent),
    gate,
    sendResult,
    ...(readbackReceipt ? { readbackReceipt } : {}),
    text: gate.text,
    executionPolicy,
    ragSupport,
    ...(priceVerification ? { priceVerification } : {}),
    ...(verifiedPricingConfigured(config, decision) ? {verifiedPricing:true} : {}),
    ...(pricingDocumentReceipt ? { pricingDocumentReceipt } : {}),
    ...(pricingDocumentReceipts.length ? {pricingDocumentReceipts} : {})
  };
  logAutoReply(config, { jobId: job.id || job.jobId || null, result, customer: decision?.customer?.name || '', classification: decision?.classification || '', evidence: decision?.visible_messages_used || [], dedupeKey, roomReplyKey, ragSupport });
  return result;
}

function isKakaoNavigationSafetyStop(result) {
  return [
    'chat_search_owned_elsewhere', 'chat_search_existing_query_preserved',
    'chat_search_ownership_changed', 'chat_list_restore_failed', 'shared_browser_active_or_unknown', 'owned_capture_evidence_unavailable'
  ].includes(result?.status);
}

export async function openKakaoTargetChatFromList(job, {
  timeoutMs = 20000,
  spawnImpl = spawn,
  cuaDriverCommand = 'cua-driver',
  cdpBaseUrl = kakaoDevtoolsBaseUrlFromEnv(),
  fetchImpl = fetch,
  evaluateImpl = devtoolsEvaluateOnTarget,
  sharedGatewayIdle = isSharedHermesGatewayIdle,
  controlMode = process.env.KAKAO_WORKER_CONTROL_MODE,
  cuaMinIdleSeconds = numberFromEnv(process.env.KAKAO_CUA_MIN_IDLE_SECONDS, 0),
  execFileImpl = execFile,
  allowSearch = process.env.KAKAO_WORKER_SEARCH_TARGET_CHAT !== '0',
  preferDevtools = normalizeKakaoWorkerControlMode(controlMode) !== 'cua_first'
} = {}) {
  const hints = extractNavigationHints(job);
  if (!hints.length) return { status: 'no_navigation_hints' };
  let devtoolsFirst = null;
  if (preferDevtools) {
    devtoolsFirst = await openKakaoTargetChatViaDevtools(job, { timeoutMs, cdpBaseUrl, fetchImpl, evaluateImpl, allowSearch, sharedGatewayIdle }).catch((error) => ({
      status: 'devtools_first_failed',
      error: error.message.slice(0, 500)
    }));
    if (devtoolsFirst?.status === 'opened_target_chat') return devtoolsFirst;
    if (isKakaoNavigationSafetyStop(devtoolsFirst)) return devtoolsFirst;
    if (!cuaDriverCommand) return { status: 'cua_driver_unavailable', hints, devtoolsFirst };
  }
  if (!cuaDriverCommand) return { status: 'cua_driver_unavailable', hints };
  const cuaPermission = await checkKakaoCuaFallbackAllowed({
    mode: controlMode,
    minIdleSeconds: cuaMinIdleSeconds,
    timeoutMs: Math.min(timeoutMs, 1200),
    execFileImpl
  });
  if (!cuaPermission.allowed) {
    return { status: 'cua_fallback_skipped_to_avoid_human_focus_conflict', hints, devtoolsFirst, cuaPermission };
  }
  const windowsText = await spawnText(cuaDriverCommand, ['call', 'list_windows', '--compact'], { timeoutMs, spawnImpl });
  const windows = JSON.parse(windowsText).windows || [];
  const existingConversationCandidates = rankKakaoConversationWindows(windows, hints);
  const visibleExistingConversationCandidates = existingConversationCandidates.filter((w) => w.is_on_screen !== false);
  const offscreenExistingConversationWindow = existingConversationCandidates.find((w) => w.is_on_screen === false) || null;
  const verifiedConversation = await pickVerifiedKakaoAutomationCuaWindow(visibleExistingConversationCandidates, {
    cuaDriverCommand,
    timeoutMs,
    spawnImpl,
    maxElements: 700
  });
  const existingConversationWindow = verifiedConversation.ok ? verifiedConversation.win : null;
  if (existingConversationWindow) {
    const conversationEvidence = extractKakaoConversationEvidence(verifiedConversation.state?.tree_markdown || '', {
      title: existingConversationWindow.title || verifiedConversation.state?.title || verifiedConversation.state?.window_title || '',
      hints,
      maxItems: 80
    });
    return {
      status: 'opened_target_chat',
      already_open: true,
      hints,
      pid: existingConversationWindow.pid,
      window_id: existingConversationWindow.window_id,
      conversation_window: { pid: existingConversationWindow.pid, window_id: existingConversationWindow.window_id, title: existingConversationWindow.title || '' },
      element_index: null,
      conversation_evidence: conversationEvidence
    };
  }
  if (offscreenExistingConversationWindow) {
    const devtoolsExisting = await openKakaoTargetChatViaDevtools(job, { timeoutMs, cdpBaseUrl, fetchImpl, evaluateImpl, allowSearch, sharedGatewayIdle }).catch(() => null);
    if (devtoolsExisting?.status === 'opened_target_chat') return devtoolsExisting;
    if (isKakaoNavigationSafetyStop(devtoolsExisting)) return devtoolsExisting;
  }
  const verifiedMain = await pickVerifiedKakaoAutomationCuaWindow(rankKakaoMainListWindows(windows), {
    cuaDriverCommand,
    timeoutMs,
    spawnImpl,
    maxElements: 700
  });
  const win = verifiedMain.ok ? verifiedMain.win : null;
  if (!win) {
    return openKakaoTargetChatViaDevtools(job, { timeoutMs, cdpBaseUrl, fetchImpl, evaluateImpl, allowSearch, sharedGatewayIdle }).catch((error) => ({
      status: 'main_list_window_not_found',
      hints,
      rejected_cua_windows: verifiedMain.rejected || [],
      devtoolsFallbackError: error.message.slice(0, 500)
    }));
  }
  const state = verifiedMain.state;
  let elementIndex = findChatRowElementIndex(state.tree_markdown || '', hints);
  let searchResult = null;
  if (!elementIndex && allowSearch) {
    searchResult = await findChatRowElementIndexViaSearch({
      win,
      hints,
      initialTreeMarkdown: state.tree_markdown || '',
      cuaDriverCommand,
      timeoutMs,
      spawnImpl
    });
    elementIndex = searchResult.elementIndex;
  } else if (!elementIndex) {
    searchResult = { searched: false, disabled: true, reason: 'search_disabled' };
  }
  if (!elementIndex) {
    const devtoolsFallback = await openKakaoTargetChatViaDevtools(job, { timeoutMs, cdpBaseUrl, fetchImpl, evaluateImpl, allowSearch }).catch((error) => ({
      status: 'devtools_fallback_failed',
      error: error.message.slice(0, 500)
    }));
    if (devtoolsFallback?.status === 'opened_target_chat') return devtoolsFallback;
    return {
      status: 'chat_row_not_found',
      hints,
      window_id: win.window_id,
      pid: win.pid,
      search: searchResult
        ? {
            searched: Boolean(searchResult.searched),
            disabled: Boolean(searchResult.disabled),
            search_input_found: Boolean(searchResult.searchInputIndex),
            reason: searchResult.reason || undefined,
            tried: searchResult.tried || [],
            search_terms: searchResult.searchTerms || []
          }
        : null,
      devtoolsFallback
    };
  }
  await spawnText(cuaDriverCommand, [
    'call', 'click', JSON.stringify({ pid: win.pid, window_id: win.window_id, element_index: elementIndex }), '--compact'
  ], { timeoutMs, spawnImpl });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  let conversationEvidence = null;
  let conversationWindow = null;
  try {
    const windowsAfterClickText = await spawnText(cuaDriverCommand, ['call', 'list_windows', '--compact'], { timeoutMs, spawnImpl });
    const windowsAfterClick = JSON.parse(windowsAfterClickText).windows || [];
    const verifiedAfterClick = await pickVerifiedKakaoAutomationCuaWindow(rankKakaoConversationWindows(windowsAfterClick, hints), {
      cuaDriverCommand,
      timeoutMs,
      spawnImpl,
      maxElements: 900
    });
    conversationWindow = verifiedAfterClick.ok ? verifiedAfterClick.win : null;
    if (!conversationWindow) {
      return {
        status: 'conversation_window_not_found_after_click',
        hints,
        pid: win.pid,
        window_id: win.window_id,
        conversation_window: null,
        element_index: elementIndex,
        rejected_cua_windows: verifiedAfterClick.rejected || [],
        conversation_evidence: {
          source: 'live_kakao_ax_after_navigation',
          hint_matched: false,
          evidence_status: 'insufficient',
          note: 'Clicked the matching chat row, but no individual Kakao customer conversation popup was found. AI must not classify this job as verified from the conversation screen.'
        }
      };
    }
    conversationEvidence = extractKakaoConversationEvidence(verifiedAfterClick.state?.tree_markdown || '', {
      title: conversationWindow.title || verifiedAfterClick.state?.title || verifiedAfterClick.state?.window_title || '',
      hints,
      maxItems: 80
    });
  } catch (error) {
    conversationEvidence = { source: 'live_kakao_ax_after_navigation', error: error.message.slice(0, 300) };
  }
  return {
    status: 'opened_target_chat',
    hints,
    pid: win.pid,
    window_id: win.window_id,
    conversation_window: conversationWindow ? { pid: conversationWindow.pid, window_id: conversationWindow.window_id, title: conversationWindow.title || '' } : null,
    element_index: elementIndex,
    search: searchResult
      ? {
          searched: Boolean(searchResult.searched),
          disabled: Boolean(searchResult.disabled),
          search_input_found: Boolean(searchResult.searchInputIndex),
          search_term: searchResult.searchTerm || null,
          reason: searchResult.reason || undefined,
          tried: searchResult.tried || [],
          search_terms: searchResult.searchTerms || []
        }
      : null,
    conversation_evidence: conversationEvidence
  };
}

export function shouldDetachHermesProcess(platform = process.platform) {
  return platform !== 'win32';
}

export function terminateChildTree(child, signal = 'SIGTERM', options = {}) {
  if (!child?.pid) return;
  const platform = options.platform || process.platform;
  const spawnSyncImpl = options.spawnSyncImpl || spawnSync;
  const processKillImpl = options.processKillImpl || process.kill.bind(process);
  if (platform === 'win32') {
    try {
      const result = spawnSyncImpl('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      });
      if (!result?.error && result?.status === 0) return;
    } catch {}
    try { child.kill(signal); } catch {}
    return;
  }
  try {
    processKillImpl(-child.pid, signal);
  } catch {
    try { child.kill(signal); } catch {}
  }
}

export function runHermes(prompt, config, options = {}) {
  const spawnImpl = options.spawnImpl || spawn;
  const killTree = options.killTree || ((pid) => terminateChildTree({ pid }, 'SIGTERM'));
  const acceptOutput = typeof options.acceptOutput === 'function' ? options.acceptOutput : null;
  const baseEnv = options.baseEnv || process.env;
  const timeoutMs = Number(config.hermesTimeoutMs || 180000);
  return new Promise((resolve, reject) => {
    const hermesArgs = buildHermesArgs(prompt, config);
    const platform = options.platform || process.platform;
    const useWindowsStdinTransport = platform === 'win32' && config.hermesPythonModule === true;
    const queryIndex = hermesArgs.lastIndexOf('-q');
    const stdinPayload = useWindowsStdinTransport
      ? { argv: hermesArgs.slice(0, queryIndex), query: prompt }
      : null;
    const commandArgs = useWindowsStdinTransport
      ? [path.resolve(__dirname, 'hermes-stdin-runner.py')]
      : (config.hermesPythonModule ? ['-m', 'hermes_cli.main', ...hermesArgs] : hermesArgs);
    const child = spawnImpl(config.hermesCommand, commandArgs, {
      stdio: [useWindowsStdinTransport ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      cwd: path.resolve(__dirname, '../..'),
      // On Windows the bridge must be able to terminate the complete worker
      // tree. A detached Hermes recovery pass survives the outer timeout and
      // accumulates as an orphaned Python process, delaying every later job.
      detached: shouldDetachHermesProcess(options.platform),
      env: {
        ...baseEnv,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8'
      }
    });
    if (useWindowsStdinTransport) {
      child.stdin?.on?.('error', () => {});
      child.stdin?.end(JSON.stringify(stdinPayload));
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abortHandler);
      fn(value);
    };
    const timer = setTimeout(() => {
      const message = `Hermes subprocess timed out after ${timeoutMs}ms`;
      finish(reject, new Error(message));
      try { killTree(child.pid); } catch {}
    }, timeoutMs);
    const abortHandler = () => {
      const reason = options.signal?.reason instanceof Error
        ? options.signal.reason
        : new Error(String(options.signal?.reason || 'superseded_by_newer_room_event'));
      finish(reject, reason);
      try { killTree(child.pid); } catch {}
    };
    options.signal?.addEventListener('abort', abortHandler, { once: true });
    if (options.signal?.aborted) abortHandler();
    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString();
      if (!acceptOutput || settled) return;
      let accepted = false;
      try { accepted = acceptOutput(stdout) === true; } catch {}
      if (!accepted) return;
      finish(resolve, stdout);
      try { killTree(child.pid); } catch {}
    });
    child.stderr?.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => finish(reject, error));
    child.on('close', (code, signal) => {
      if (code === 0) finish(resolve, stdout);
      else if (!settled) finish(reject, new Error(`Hermes exited ${code ?? signal}: ${stderr || stdout}`));
    });
  });
}

export function buildHermesFinalJsonRecoveryPrompt(originalPrompt, context = {}) {
  const validationErrors = Array.isArray(context.validationErrors) ? context.validationErrors : [];
  const priorDecision = context.priorDecision && typeof context.priorDecision === 'object'
    ? JSON.stringify(context.priorDecision, null, 2)
    : '';
  const validationContext = validationErrors.length
    ? `\nPRIOR DECISION CONTRACT VALIDATION ERRORS:\n${validationErrors.map((error) => `- ${error}`).join('\n')}\n`
    : '';
  const render = (decisionContext = '') => `RECOVERY PASS: the prior attempt did not produce valid FINAL_JSON.

- Do the full reasoning required by the original task; do not guess or use a reduced mechanical shortcut.
- Reuse already available evidence and make any additional read-only checks needed for a grounded decision.
- When a prior decision is present, preserve all valid fields and repair only the listed contract errors unless new evidence directly contradicts them. Do not repeat completed lookups.
- Return FINAL_JSON even when a tool or API failed. Encode the gap in confidence, reason, and follow-up fields.
- Do not substitute an apology, progress report, or plain-text explanation for the required JSON object.
- Do not write to Sheets or send Kakao from this Hermes pass; the outer worker owns approved mutations.
${validationContext}${decisionContext}${validationErrors.length ? '\nRepair the semantic decision yourself from the original evidence. Do not let outer code infer, default, merge, or rewrite business meaning.\n' : ''}

ORIGINAL FULL TASK:
${String(originalPrompt || '')}

END ORIGINAL FULL TASK.
RECOVERY OUTPUT OVERRIDE: Regardless of any earlier wording or failure, finish with FINAL_JSON and one valid JSON object only.`;
  const priorContext = priorDecision ? `\nPRIOR DECISION:\n${priorDecision}\n` : '';
  return render(priorContext);
}

function hermesDecisionFailureKind(error, output = '') {
  const message = String(error?.message || '');
  if (/timed out|timeout/i.test(message)) return 'timeout';
  if (/exited|spawn|ENOENT/i.test(message)) return 'process_error';
  if (String(output || '').includes('OpenAI-compatible API call')) return 'api_error_output';
  return 'invalid_output';
}

export function describeHermesDecisionFailure(error, output = '') {
  const message = String(error?.message || '');
  const renderedOutput = String(output || '');
  const rawErrorCode = String(error?.code || '').trim();
  const errorCode = /^[A-Z0-9_]{2,32}$/.test(rawErrorCode) ? rawErrorCode : '';
  const exitMatch = message.match(/Hermes exited\s+(-?\d+)/i);
  const statusMatch = message.match(/(?:HTTP(?:\s+status)?|status(?:\s+code)?)\s*[:=]?\s*([45]\d\d)\b/i)
    || message.match(/\b(401|403|408|409|429|500|502|503|504)\b/);
  const signals = [];
  if (/rate[ _-]*limit|too many requests|\b429\b/i.test(message)) signals.push('rate_limited');
  if (/no inference provider configured|provider[^\r\n]{0,80}(?:missing|unavailable|not configured)/i.test(message)) signals.push('provider_unavailable');
  if (/authentication|unauthori[sz]ed|invalid[^\r\n]{0,40}(?:api|token|credential)|\b401\b/i.test(message)) signals.push('authentication_failed');
  if (/access denied|permission denied|forbidden|\b403\b/i.test(message)) signals.push('permission_denied');
  if (/context[^\r\n]{0,40}(?:limit|length|window)|too many tokens/i.test(message)) signals.push('context_limit');
  if (/connection|network|ECONN|ENET|DNS/i.test(message)) signals.push('network_error');
  if (['EINVAL', 'E2BIG', 'ENAMETOOLONG'].includes(errorCode)) signals.push('spawn_invalid_argument');
  if (renderedOutput.includes('OpenAI-compatible API call')) signals.push('api_error_output');
  const validationErrors = Array.isArray(error?.validationErrors)
    ? error.validationErrors.slice(0, 3).map((entry) => String(entry).slice(0, 200))
    : [];
  return {
    kind: hermesDecisionFailureKind(error, renderedOutput),
    ...(errorCode ? { errorCode } : {}),
    ...(exitMatch ? { exitCode: Number(exitMatch[1]) } : {}),
    ...(statusMatch ? { httpStatus: Number(statusMatch[1]) } : {}),
    signals: [...new Set(signals)],
    outputChars: renderedOutput.length,
    hasFinalJson: renderedOutput.includes('FINAL_JSON'),
    ...(validationErrors.length ? { validationErrors } : {})
  };
}

export async function runHermesDecision(prompt, config, options = {}) {
  const runHermesImpl = options.runHermesImpl || runHermes;
  const validateDecisionImpl = options.validateDecisionImpl || validateAiDecisionContract;
  const nowImpl = options.nowImpl || Date.now;
  const configuredTimeout = Number(config.hermesTimeoutMs || 240000);
  const totalTimeout = Number.isFinite(configuredTimeout) && configuredTimeout > 0
    ? configuredTimeout
    : 240000;
  const usableTimeout = Math.max(60000, totalTimeout - 30000);
  const reservedRecoveryTimeout = Math.min(120000, Math.max(45000, Math.floor(usableTimeout * 0.28)));
  const firstTimeout = Math.max(30000, usableTimeout - reservedRecoveryTimeout);
  const startedAt = nowImpl();
  const acceptValidDecisionOutput = (output) => {
    const decision = extractJsonObject(output);
    return validateDecisionImpl(decision)?.valid === true;
  };

  let firstOutput = '';
  let firstError = null;
  let firstDecision = null;
  let firstValidationErrors = [];
  try {
    firstOutput = await runHermesImpl(prompt, { ...config, hermesTimeoutMs: firstTimeout }, { acceptOutput: acceptValidDecisionOutput, signal: options.signal });
    firstDecision = extractJsonObject(firstOutput);
    const validation = validateDecisionImpl(firstDecision);
    if (!validation?.valid) {
      firstValidationErrors = Array.isArray(validation?.errors) ? validation.errors : ['decision contract validation failed'];
      const error = new Error(`Hermes decision contract validation failed: ${firstValidationErrors.join('; ')}`);
      error.validationErrors = firstValidationErrors;
      throw error;
    }
    return { decision: firstDecision, hermesOutput: firstOutput, attempts: 1, recovered: false };
  } catch (error) {
    firstError = error;
  }

  if (/superseded_by_newer_room_event/.test(String(firstError?.message || firstError || ''))) {
    throw firstError;
  }

  const elapsedAfterFirst = Math.max(0, Number(nowImpl()) - Number(startedAt));
  const recoveryTimeout = Math.floor(usableTimeout - elapsedAfterFirst);
  if (recoveryTimeout < 45000) {
    const firstDiagnostic = {
      ...describeHermesDecisionFailure(firstError, firstOutput),
      validationErrorCount: firstValidationErrors.length
    };
    throw new Error(`Hermes decision left insufficient recovery budget; durable bridge recovery required diagnostics=${JSON.stringify({ first: firstDiagnostic, elapsedMs: elapsedAfterFirst })}`);
  }

  const recoveryPrompt = buildHermesFinalJsonRecoveryPrompt(prompt, {
    validationErrors: firstValidationErrors,
    priorDecision: firstDecision
  });
  const configuredRecoveryTurns = Number(config.hermesMaxTurns || 12);
  const recoveryMaxTurns = Math.min(6, Math.max(4,
    Number.isFinite(configuredRecoveryTurns) ? Math.floor(configuredRecoveryTurns) : 12));
  let recoveryOutput = '';
  try {
    recoveryOutput = await runHermesImpl(recoveryPrompt, {
      ...config,
      hermesTimeoutMs: recoveryTimeout,
      hermesMaxTurns: recoveryMaxTurns
    }, { acceptOutput: acceptValidDecisionOutput, signal: options.signal });
    const decision = extractJsonObject(recoveryOutput);
    const validation = validateDecisionImpl(decision);
    if (!validation?.valid) {
      throw new Error(`Hermes decision contract validation failed: ${(validation?.errors || []).join('; ')}`);
    }
    return { decision, hermesOutput: recoveryOutput, attempts: 2, recovered: true };
  } catch (recoveryError) {
    const firstKind = hermesDecisionFailureKind(firstError, firstOutput);
    const recoveryKind = hermesDecisionFailureKind(recoveryError, recoveryOutput);
    const diagnostics = {
      first: {
        ...describeHermesDecisionFailure(firstError, firstOutput),
        validationErrorCount: firstValidationErrors.length
      },
      recovery: describeHermesDecisionFailure(recoveryError, recoveryOutput),
      elapsedBeforeRecoveryMs: elapsedAfterFirst,
      recoveryTimeoutMs: recoveryTimeout
    };
    throw new Error(`Hermes decision failed after 2 attempts (${firstKind}; ${recoveryKind}) diagnostics=${JSON.stringify(diagnostics)}`);
  }
}

export function createWorkerTimingRecorder(now = Date.now) {
  const startedAt = now();
  let stageStartedAt = startedAt;
  const stages = {};
  return {
    mark(name) {
      const current = now();
      stages[`${name}Ms`] = current - stageStartedAt;
      stageStartedAt = current;
    },
    snapshot() {
      return { ...stages, totalMs: now() - startedAt };
    }
  };
}

export async function isJobSupersededByJobLog({
  jobLogPath = '',
  roomKey = '',
  jobId = '',
  detectedAt = '',
  maxBytes = 1024 * 1024
} = {}) {
  const baseTime = Date.parse(String(detectedAt || ''));
  if (!jobLogPath || !roomKey || !jobId || !Number.isFinite(baseTime)) return false;
  let handle;
  try {
    handle = await fs.promises.open(jobLogPath, 'r');
    const stat = await handle.stat();
    const length = Math.min(Number(maxBytes) || 1024 * 1024, stat.size);
    if (!length) return false;
    const start = Math.max(0, stat.size - length);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, start);
    const lines = buffer.toString('utf8').split(/\r?\n/);
    if (start > 0) lines.shift();
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index].trim();
      if (!line) continue;
      let candidate;
      try { candidate = JSON.parse(line); } catch { continue; }
      if (String(candidate.roomKey || '') !== String(roomKey)) continue;
      const candidateTime = Date.parse(String(candidate.detectedAt || candidate.lastEventAt || ''));
      if (!Number.isFinite(candidateTime) || candidateTime <= baseTime) continue;
      if (String(candidate.jobId || '') && String(candidate.jobId) !== String(jobId)) return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => {});
  }
}

export function createJobFreshnessGuard({
  bridgeUrl = '',
  roomKey = '',
  roomRevision = 0,
  jobLogPath = '',
  jobId = '',
  detectedAt = '',
  pollIntervalMs = 1000,
  fetchImpl = fetch,
  signal = null
} = {}) {
  const controller = new AbortController();
  const propagateExternalAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(signal?.reason || new Error('kakao_worker_aborted'));
    }
  };
  if (signal?.aborted) propagateExternalAbort();
  else signal?.addEventListener('abort', propagateExternalAbort, { once: true });
  const bridgeEnabled = Boolean(String(bridgeUrl || '').trim() && String(roomKey || '').trim() && Number(roomRevision) > 0);
  const logEnabled = Boolean(String(jobLogPath || '').trim() && String(roomKey || '').trim() && String(jobId || '').trim() && detectedAt);
  const enabled = bridgeEnabled || logEnabled;
  let checking = false;
  const checkNow = async () => {
    if (!enabled || checking || controller.signal.aborted) return { skipped: !enabled };
    checking = true;
    try {
      let result = null;
      if (bridgeEnabled) {
        try {
          const endpoint = new URL('/worker/freshness', bridgeUrl);
          endpoint.searchParams.set('roomKey', String(roomKey));
          endpoint.searchParams.set('revision', String(Number(roomRevision)));
          const response = await fetchImpl(endpoint.toString());
          if (response?.ok) result = await response.json();
        } catch {}
      }
      if (result?.superseded !== true && logEnabled) {
        const superseded = await isJobSupersededByJobLog({ jobLogPath, roomKey, jobId, detectedAt });
        if (superseded) result = { ok: true, superseded: true, source: 'job_log' };
      }
      if (result?.superseded === true && !controller.signal.aborted) {
        controller.abort(new Error(`superseded_by_newer_room_event:${Number(result.latestRevision || 0)}`));
      }
      return result || { ok: true, superseded: false };
    } catch (error) {
      return { ok: false, error: String(error?.message || error).slice(0, 300) };
    } finally {
      checking = false;
    }
  };
  const timer = enabled
    ? setInterval(() => { void checkNow(); }, Math.max(250, Number(pollIntervalMs || 1000)))
    : null;
  timer?.unref?.();
  return {
    signal: controller.signal,
    checkNow,
    throwIfSuperseded() {
      if (controller.signal.aborted) throw controller.signal.reason;
    },
    stop() {
      if (timer) clearInterval(timer);
      signal?.removeEventListener('abort', propagateExternalAbort);
    }
  };
}

export function createWorkerHandoffPhaseReporter({
  config = {},
  job = {},
  pid = process.pid,
  now = () => new Date()
} = {}) {
  const jobId = text(job.jobId || job.id).trim();
  const safeJobId = jobId.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 160);
  const queueDir = path.dirname(path.resolve(config.jobLogPath || path.resolve(__dirname, '../kakao-dom-bridge/queue/jobs.ndjson')));
  const stateDir = path.join(queueDir, 'worker-phases');
  const statePath = safeJobId ? path.join(stateDir, `${safeJobId}.json`) : '';
  const report = (phase) => {
    if (!statePath) return null;
    const payload = {
      schema: 'kakao-worker-handoff-phase/v1',
      jobId,
      workerPid: Number(pid),
      phase: text(phase).trim(),
      recordedAt: now().toISOString()
    };
    const tempPath = `${statePath}.${Number(pid)}.${randomUUID()}.tmp`;
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      fs.writeFileSync(tempPath, `${JSON.stringify(payload)}\n`, 'utf8');
      fs.renameSync(tempPath, statePath);
      return payload;
    } catch {
      return null;
    } finally {
      try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch {}
    }
  };
  report.statePath = statePath;
  return report;
}

function deepFreezeSnapshot(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreezeSnapshot(child);
  return Object.freeze(value);
}

function canonicalSnapshotJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalSnapshotJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalSnapshotJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function createImmutableKakaoRoomSnapshot({ job = {}, navigationContext = {}, capturedAt = new Date().toISOString() } = {}) {
  const evidence = navigationContext?.conversation_evidence || {};
  const navigation = {
    status: text(navigationContext?.status).trim(),
    reason: text(navigationContext?.reason).trim(),
    via_devtools: navigationContext?.via_devtools === true,
    already_open: navigationContext?.already_open === true,
    opened_by_devtools_search: navigationContext?.opened_by_devtools_search === true,
    search: navigationContext?.search && typeof navigationContext.search === 'object'
      ? {
          attempted: navigationContext.search.attempted === true,
          status: text(navigationContext.search.status).trim(),
          reason: text(navigationContext.search.reason).trim()
        }
      : null,
    conversation_evidence: {
      source: text(evidence.source).trim(),
      title: text(evidence.title).trim(),
      hint_matched: evidence.hint_matched === true,
      ...(evidence.capture_integrity ? { capture_integrity: { ...evidence.capture_integrity } } : {}),
      hints: Array.isArray(evidence.hints) ? evidence.hints.map((value) => text(value).trim()).filter(Boolean).slice(0, 20) : [],
      visible_static_text_tail: text(evidence.visible_static_text_tail).slice(-20_000),
      messages: normalizeKakaoConversationMessages(evidence.messages, { maxItems: 80 }),
      ...(text(evidence.room_memo).trim() ? { room_memo: text(evidence.room_memo).normalize('NFKC').trim().slice(0, 1000) } : {}),
      note: text(evidence.note).trim().slice(0, 500)
    }
  };
  const roomKey = text(job.roomKey || job.room_key).trim();
  const roomRevision = Number(job.roomRevision || job.room_revision || 0);
  const hashPayload = {
    roomKey,
    roomRevision,
    title: navigation.conversation_evidence.title,
    hintMatched: navigation.conversation_evidence.hint_matched,
    visibleText: navigation.conversation_evidence.visible_static_text_tail,
    messages: navigation.conversation_evidence.messages,
    ...(navigation.conversation_evidence.room_memo ? { roomMemo: navigation.conversation_evidence.room_memo } : {})
  };
  const snapshot = {
    schema: 'kakao-room-snapshot/v1',
    jobId: text(job.jobId || job.id).trim(),
    roomKey,
    roomRevision,
    capturedAt: text(capturedAt).trim(),
    evidenceHash: createHash('sha256').update(canonicalSnapshotJson(hashPayload)).digest('hex'),
    navigation
  };
  return deepFreezeSnapshot(snapshot);
}

async function closeCapturedKakaoNavigation(config, navigationContext) {
  if (navigationContext?.conversation_window) {
    return closeKakaoConversationWindow(navigationContext.conversation_window, { cuaDriverCommand: config.cuaDriverCommand });
  }
  if (navigationContext?.opened_by_devtools_search && navigationContext?.conversation_target?.id) {
    return closeKakaoConversationTargetViaDevtools(navigationContext.conversation_target);
  }
  return { skipped: true, reason: 'no_owned_conversation_handle' };
}

export async function captureKakaoRoomSnapshot({ config, job, dryRun = false } = {}) {
  let navigationContext = null;
  let kakaoTabEnsureResult = null;
  let closeResult = null;
  const result = {};
  try {
    if (!dryRun && config.ensureKakaoTab) {
      try {
        kakaoTabEnsureResult = await ensureKakaoChannelManagerTab({ url: config.kakaoChannelManagerUrl });
      } catch (error) {
        kakaoTabEnsureResult = {
          status: 'tab_ensure_failed_nonfatal',
          error: error.message.slice(0, 500)
        };
        console.warn(`[ai-worker] Kakao tab ensure failed; continuing with deterministic navigation: ${kakaoTabEnsureResult.error}`);
      }
      if (config.openTargetChat) {
        navigationContext = await openKakaoTargetChatFromList(job, {
          cuaDriverCommand: config.cuaDriverCommand,
          controlMode: config.workerControlMode,
          cuaMinIdleSeconds: config.cuaMinIdleSeconds,
          allowSearch: config.searchTargetChat
        }).catch((error) => ({
          status: 'navigation_failed',
          reason: error.message.slice(0, 500)
        }));
        if (kakaoTabEnsureResult?.status === 'tab_ensure_failed_nonfatal') {
          navigationContext = { ...navigationContext, tab_ensure: kakaoTabEnsureResult };
        }
      }
    }
    const terminalAcknowledgement = classifyConservativeTerminalAcknowledgement(job, navigationContext);
    const snapshot = createImmutableKakaoRoomSnapshot({ job, navigationContext });
    Object.assign(result, { snapshot, terminalAcknowledgement, kakaoTabEnsureResult, closeResult });
    return result;
  } finally {
    if (!dryRun && navigationContext) {
      try {
        closeResult = await closeCapturedKakaoNavigation(config, navigationContext);
      } catch (error) {
        closeResult = { status: 'cleanup_failed', error: error.message.slice(0, 500) };
      }
      result.closeResult = closeResult;
    }
  }
}

function isGatewayIsoTimestamp(value = '') {
  const raw = text(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(raw)) return false;
  const parsed = new Date(raw);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString() === raw;
}

function boundedGatewayText(value = '', maxChars = 0) {
  const raw = text(value);
  return maxChars > 0 && raw.length > maxChars ? `${raw.slice(0, Math.max(0, maxChars - 1))}…` : raw;
}

function boundedGatewayStringList(values, { maxItems = 20, maxChars = 160 } = {}) {
  return Array.isArray(values)
    ? values.map((value) => boundedGatewayText(value, maxChars)).filter(Boolean).slice(0, maxItems)
    : [];
}

function buildGatewayLookupEvidence(lookupContext = {}) {
  const equipmentCatalog = lookupContext.equipment_catalog && typeof lookupContext.equipment_catalog === 'object'
    ? lookupContext.equipment_catalog
    : null;
  return {
    generated_at: boundedGatewayText(lookupContext.generated_at, 64).trim(),
    kill_switch: {
      status: text(lookupContext.kill_switch?.status || 'not_checked').trim() || 'not_checked',
      error: lookupContext.kill_switch?.error == null ? null : boundedGatewayText(lookupContext.kill_switch.error, 500)
    },
    lookup_policy: {
      mode: boundedGatewayText(lookupContext.lookup_policy?.mode || 'read_only', 80),
      allowed_methods: boundedGatewayStringList(lookupContext.lookup_policy?.allowed_methods, { maxItems: 8, maxChars: 16 }),
      forbidden_actions: boundedGatewayStringList(lookupContext.lookup_policy?.forbidden_actions, { maxItems: 20, maxChars: 80 })
    },
    equipment_catalog: equipmentCatalog
      ? {
          status: boundedGatewayText(equipmentCatalog.status, 40),
          source_sheets: boundedGatewayStringList(equipmentCatalog.source_sheets, { maxItems: 4, maxChars: 80 }),
          exact_names: boundedGatewayStringList(equipmentCatalog.exact_names, { maxItems: 1000, maxChars: 200 }),
          error: equipmentCatalog.error == null ? null : boundedGatewayText(equipmentCatalog.error, 500)
        }
      : null,
    lookup_tool: lookupContext.lookup_tool
      ? {
          command: boundedGatewayText(lookupContext.lookup_tool.command, 500),
          stdin_schema: {
            queries: [{
              domain: boundedGatewayText(lookupContext.lookup_tool.stdin_schema?.queries?.[0]?.domain, 160),
              query: boundedGatewayText(lookupContext.lookup_tool.stdin_schema?.queries?.[0]?.query, 500),
              column: boundedGatewayText(lookupContext.lookup_tool.stdin_schema?.queries?.[0]?.column, 160)
            }]
          },
          domains: boundedGatewayStringList(lookupContext.lookup_tool.domains, { maxItems: 12, maxChars: 80 }),
          max_queries: Number.isFinite(Number(lookupContext.lookup_tool.max_queries)) ? Number(lookupContext.lookup_tool.max_queries) : 0,
          behavior: boundedGatewayText(lookupContext.lookup_tool.behavior, 1_000)
        }
      : null
  };
}

function buildBoundedGatewayTerminalAck(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    matched: value.matched === true,
    reason: boundedGatewayText(value.reason, 160)
  };
}

const MAX_KAKAO_GATEWAY_RESPONSE_BYTES = 1_048_576;
// `{"event":{...seven fields...,"lease_id":"<UUID>"}}` adds exactly 60
// compact-JSON bytes around the durable event emitted by this builder.
const KAKAO_GATEWAY_CLAIM_ENVELOPE_BYTES = 60;
const MAX_KAKAO_GATEWAY_EVENT_BYTES = (
  MAX_KAKAO_GATEWAY_RESPONSE_BYTES - KAKAO_GATEWAY_CLAIM_ENVELOPE_BYTES
);

function assertBoundedGatewayEvent(event) {
  let serialized;
  try {
    // The plugin accepts a Python json.dumps(..., ensure_ascii=True) body. Pretty
    // formatting is intentionally conservative for its default comma/colon spaces.
    serialized = JSON.stringify(event, null, 1).replace(/[\u0080-\uFFFF]/g, (character) => (
      `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
    ));
  } catch {
    throw new Error('Gateway event must be JSON serializable');
  }
  if (Buffer.byteLength(serialized, 'utf8') > MAX_KAKAO_GATEWAY_EVENT_BYTES) {
    throw new Error(
      `Gateway event plus claim envelope exceeds ${MAX_KAKAO_GATEWAY_RESPONSE_BYTES} byte limit`
    );
  }
}

function buildBoundedGatewayRaw({ job = {}, snapshot, lookupEvidence, ragContext, brainContext, recentBotSends, corrections, terminalAcknowledgement }) {
  const compactJob = buildCompactJobForPrompt(job);
  return {
    job: {
      id: boundedGatewayText(compactJob.id, 160),
      source: boundedGatewayText(compactJob.source, 160),
      status: boundedGatewayText(compactJob.status, 160),
      room_key: boundedGatewayText(compactJob.room_key, 320),
      event_hash: boundedGatewayText(compactJob.event_hash, 320),
      preview_text: boundedGatewayText(compactJob.preview_text, 4_000),
      navigation_hints: Array.isArray(compactJob.navigation_hints)
        ? compactJob.navigation_hints.map((value) => boundedGatewayText(value, 160)).slice(0, 4)
        : [],
      unread_count: Number.isFinite(Number(compactJob.unread_count)) ? Number(compactJob.unread_count) : null,
      detected_at: boundedGatewayText(compactJob.detected_at, 64)
    },
    snapshot: {
      schema: snapshot.schema,
      job_id: boundedGatewayText(snapshot.jobId, 160),
      room_key: boundedGatewayText(snapshot.roomKey, 320),
      room_revision: Number(snapshot.roomRevision),
      captured_at: boundedGatewayText(snapshot.capturedAt, 64),
      evidence_hash: boundedGatewayText(snapshot.evidenceHash, 128),
      navigation: {
        status: boundedGatewayText(snapshot.navigation?.status, 160),
        reason: boundedGatewayText(snapshot.navigation?.reason, 500),
        via_devtools: snapshot.navigation?.via_devtools === true,
        already_open: snapshot.navigation?.already_open === true,
        opened_by_devtools_search: snapshot.navigation?.opened_by_devtools_search === true,
        search: snapshot.navigation?.search
          ? {
              attempted: snapshot.navigation.search.attempted === true,
              status: boundedGatewayText(snapshot.navigation.search.status, 160),
              reason: boundedGatewayText(snapshot.navigation.search.reason, 500)
            }
          : null,
        conversation_evidence: {
          source: boundedGatewayText(snapshot.navigation?.conversation_evidence?.source, 160),
          title: boundedGatewayText(snapshot.navigation?.conversation_evidence?.title, 500),
          hint_matched: snapshot.navigation?.conversation_evidence?.hint_matched === true,
          hints: Array.isArray(snapshot.navigation?.conversation_evidence?.hints)
            ? snapshot.navigation.conversation_evidence.hints.map((value) => boundedGatewayText(value, 160)).slice(0, 20)
            : [],
          visible_static_text_tail: boundedGatewayText(snapshot.navigation?.conversation_evidence?.visible_static_text_tail, 16_000),
          ...(snapshot.navigation?.conversation_evidence?.room_memo ? { room_memo: snapshot.navigation.conversation_evidence.room_memo } : {}),
          messages: Array.isArray(snapshot.navigation?.conversation_evidence?.messages)
            ? snapshot.navigation.conversation_evidence.messages.slice(-80).map((message) => ({
                message_id: boundedGatewayText(message?.message_id, 160),
                role: ['customer', 'staff', 'unknown'].includes(message?.role) ? message.role : 'unknown',
                order: Number(message?.order),
                text: boundedGatewayText(message?.text, 2_000),
                text_hash: boundedGatewayText(message?.text_hash, 64),
                ...(message?.layout ? {layout: message.layout} : {})
              }))
            : [],
          note: boundedGatewayText(snapshot.navigation?.conversation_evidence?.note, 500)
        }
      }
    },
    evidence: {
      lookup: lookupEvidence,
      rag: {
        enabled: ragContext?.enabled === true,
        unavailable_reason: boundedGatewayText(ragContext?.unavailable_reason, 500)
      },
      brain: {
        enabled: brainContext?.enabled === true,
        context_path: boundedGatewayText(brainContext?.contextPath, 500),
        customer_profiles_path: boundedGatewayText(brainContext?.customerProfilesPath, 500)
      },
      recent_bot_sends: boundedGatewayText(recentBotSends, 4_000),
      corrections: boundedGatewayText(corrections, 2_000),
      terminal_ack_hint: buildBoundedGatewayTerminalAck(terminalAcknowledgement)
    }
  };
}

export async function buildKakaoGatewayTurn({ config = {}, job = {}, capture, dependencies = {}, signal = null, freshnessGuard: suppliedFreshnessGuard = null } = {}) {
  const snapshot = capture?.snapshot;
  if (!snapshot || snapshot.schema !== 'kakao-room-snapshot/v1') throw new Error('immutable Kakao room snapshot is required');
  const jobId = text(job.jobId || job.id).trim();
  const roomKey = text(job.roomKey || job.room_key).trim();
  const roomRevision = Number(job.roomRevision ?? job.room_revision);
  const detectedAt = text(job.detectedAt || job.detected_at || job.lastEventAt || snapshot.capturedAt).trim();
  if (!jobId) throw new Error('Gateway turn job_id is required');
  if (!roomKey) throw new Error('Gateway turn room_key is required');
  if (!Number.isInteger(roomRevision) || roomRevision <= 0) throw new Error('Gateway turn room_revision must be positive');
  if (!isGatewayIsoTimestamp(detectedAt)) throw new Error('Gateway turn detected_at must be an ISO timestamp');
  if (jobId !== text(snapshot.jobId).trim()) throw new Error('Gateway turn job_id must exactly match immutable snapshot');
  if (roomKey !== text(snapshot.roomKey).trim()) throw new Error('Gateway turn room_key must exactly match immutable snapshot');
  if (roomRevision !== Number(snapshot.roomRevision)) throw new Error('Gateway turn room_revision must exactly match immutable snapshot');
  if (signal?.aborted) throw signal.reason || new Error('Gateway turn aborted');
  if (!isUsableKakaoConversationEvidence(snapshot.navigation?.conversation_evidence)
    || !assessKakaoCaptureIntegrity(snapshot.navigation?.conversation_evidence, job).ok) {
    const error = new Error('Kakao conversation evidence is unavailable after bounded DOM wait');
    error.code = 'kakao_conversation_evidence_unavailable';
    throw error;
  }

  const ownsFreshnessGuard = !suppliedFreshnessGuard;
  const freshnessGuard = suppliedFreshnessGuard || createJobFreshnessGuard({
    bridgeUrl: config.bridgeUrl,
    roomKey,
    roomRevision,
    jobLogPath: config.jobLogPath,
    jobId,
    detectedAt,
    pollIntervalMs: config.freshnessPollMs,
    fetchImpl: dependencies.fetchImpl || config.fetchImpl || fetch,
    signal
  });
  try {
    freshnessGuard.throwIfSuperseded();
    const lookupContext = await (dependencies.buildReadOnlyLookupContext || buildReadOnlyLookupContext)(config, job, {
      fetchImpl: dependencies.fetchImpl || config.fetchImpl || fetch
    });
    const ragContext = (dependencies.buildReadOnlyRagContext || buildReadOnlyRagContext)(config);
    const brainContext = (dependencies.buildBrainContext || buildBrainContext)(config);
    let ownerCaseContext = { status: 'unavailable', cases: [] };
    if (config.workOrchestratorV2WorkItemsEnabled === true) {
      try {
        const loadOwnerCaseContext = dependencies.loadOwnerCaseContext || (async (input) => {
          const store = workOrchestratorV2Store({ config, dependencies });
          return store.listOwnerCaseContext(input);
        });
        ownerCaseContext = compactOwnerCaseContext(await loadOwnerCaseContext({ roomKey, limit: 20 }));
      } catch {
        ownerCaseContext = { status: 'unavailable', cases: [] };
      }
    }
    await freshnessGuard.checkNow();
    freshnessGuard.throwIfSuperseded();
    const recentBotSends = (dependencies.buildRecentBotSendsPromptText || buildRecentBotSendsPromptText)(config, job);
    const corrections = (dependencies.buildCorrectionsPromptText || buildCorrectionsPromptText)(config);
    const basePrompt = text((dependencies.buildHermesPrompt || buildHermesPrompt)(job, {
      gasApiUrl: config.gasApiUrl,
      lookupContext,
      navigationContext: snapshot.navigation,
      ragContext,
      brainContext,
      ownerCaseContext,
      recentBotSends,
      corrections,
      terminalAckHint: capture?.terminalAcknowledgement,
      gatewayConfirmationToolAvailable: dependencies.gatewayConfirmationToolAvailable !== false
    })).trim();
    if (!basePrompt) throw new Error('Gateway turn prompt is required');
    // The native adapter consumes event.prompt, not event.raw.snapshot.
    const prompt = `${basePrompt}\n\nTRUSTED CURRENT ROOM SNAPSHOT:\n${JSON.stringify({
      job_id: snapshot.jobId,
      room_key: snapshot.roomKey,
      room_revision: snapshot.roomRevision,
      conversation_revision: snapshot.roomRevision,
      conversation_evidence_hash: snapshot.evidenceHash
    }, null, 2)}\nCopy these server-provided coordinates and evidence hash exactly; do not calculate or guess them. Select customer_message_ids (and staff_message_ids when required) and verbatim texts from BROWSER NAVIGATION RESULT in DOM order. Every writing decision, including each batch child, must keep inquiry_disposition. Never remove disposition or source evidence to bypass a rejected request.\n`;
    const lookupEvidence = buildGatewayLookupEvidence(lookupContext);
    const raw = buildBoundedGatewayRaw({
      job,
      snapshot,
      lookupEvidence,
      ragContext,
      brainContext,
      recentBotSends,
      corrections,
      terminalAcknowledgement: capture?.terminalAcknowledgement || null
    });
    const event = {
      schema: 'village-kakao-gateway-event/v1',
      job_id: jobId,
      room_key: roomKey,
      room_revision: roomRevision,
      prompt,
      detected_at: detectedAt,
      raw
    };
    assertBoundedGatewayEvent(event);
    return {
      event,
      internal: {
        snapshot,
        lookupContext,
        ragContext,
        brainContext,
        ownerCaseContext,
        recentBotSends,
        corrections,
        terminalAcknowledgement: capture?.terminalAcknowledgement || null
      }
    };
  } finally {
    if (ownsFreshnessGuard) freshnessGuard.stop();
  }
}

function confirmationRequestOperationError(code, message) {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  return error;
}

function confirmationReceiptError(type, message, extra = {}) {
  return {
    type: text(type).trim() || 'confirmation_failed',
    message: text(message).trim().slice(0, 1000) || 'Confirmation request failed',
    ...extra
  };
}

function authoritativePrimarySheetEvidence(sheetResult, sheetPayload) {
  if (!sheetResult || typeof sheetResult !== 'object' || Array.isArray(sheetResult)) return null;
  const reqID = extractSheetRequestId(sheetResult);
  const rows = normalizeAvailabilityResultRows(sheetResult);
  const hasWriteEvidence = sheetResult.success === true
    || sheetResult.partial_success === true
    || Boolean(reqID)
    || rows.length > 0;
  if (!hasWriteEvidence) return null;
  if (sheetResult.success === true) return sheetResult;
  return {
    ...sheetResult,
    executed_payload: sheetPayload
      ? {
          action: sheetPayload.action || null,
          func: sheetPayload.func || null,
          args: sheetPayload.args || null,
          setComponentSelections: Array.isArray(sheetPayload.setComponentSelections)
            ? sheetPayload.setComponentSelections
            : []
        }
      : null
  };
}

export async function executeVillageConfirmationRequest({
  config = {},
  job = {},
  roomRevision = job.roomRevision ?? job.room_revision,
  decision = {},
  dependencies = {},
  signal = null
} = {}) {
  const jobId = text(job.jobId || job.job_id || job.id).trim();
  const roomKey = text(job.roomKey || job.room_key).trim();
  const jobRevision = Number(job.roomRevision ?? job.room_revision);
  const requestedRevision = Number(roomRevision);
  if (!jobId) throw confirmationRequestOperationError('invalid_confirmation_request', 'job_id is required');
  if (!roomKey) throw confirmationRequestOperationError('invalid_confirmation_request', 'room_key is required');
  if (typeof roomRevision !== 'number' || !Number.isInteger(requestedRevision) || requestedRevision <= 0) {
    throw confirmationRequestOperationError('invalid_confirmation_request', 'room_revision must be a positive integer');
  }
  if (!Number.isInteger(jobRevision) || jobRevision !== requestedRevision) {
    throw confirmationRequestOperationError('stale_room_revision', 'requested room revision does not match the job');
  }

  const uuid = dependencies.randomUUID || randomUUID;
  const now = dependencies.now || (() => new Date());
  const receiptId = text(uuid()).trim();
  if (!receiptId) throw confirmationRequestOperationError('invalid_confirmation_receipt', 'receipt_id generation failed');
  const createdAtValue = now();
  const createdAt = (createdAtValue instanceof Date ? createdAtValue : new Date(createdAtValue)).toISOString();
  const buildReceipt = ({ status, authoritativeSheetResult = null, availabilityReport = [], error = null }) => ({
    schema: 'village-confirmation-receipt/v1',
    receipt_id: receiptId,
    job_id: jobId,
    room_key: roomKey,
    room_revision: requestedRevision,
    status,
    availability_report: Array.isArray(availabilityReport) ? availabilityReport : [],
    authoritative_sheet_result: authoritativeSheetResult,
    created_at: createdAt,
    error
  });

  if (Object.hasOwn(decision, 'confirmation_requests')) {
    let catalogPromise;
    const catalog = () => catalogPromise ||= Promise.resolve((dependencies.fetchEquipmentCatalogSnapshot || fetchEquipmentCatalogSnapshot)(config, {fetchImpl: config.fetchImpl || fetch}));
    return executeConfirmationBatch({
      decision,
      validateDecision: child => validateVillageConfirmationExecutionDecision(child, {
        roomRevision: requestedRevision,
        ...((child.customer_requested_pending_revision || child.inquiry_disposition === 'independent_rental') ? {roomSnapshot: dependencies.roomSnapshot || null} : {})
      }),
      preflightDecision: async child => child.should_write_to_sheet === true
        ? resolveEquipmentCatalogDecision(child, await catalog()) : {ok:true,decision:child},
      executeDecision: async child => {
        let executionState = null;
        const receipt = await executeVillageConfirmationRequest({config,job,roomRevision,decision:child,signal,
          dependencies:{...dependencies,fetchEquipmentCatalogSnapshot:catalog,onExecutionState:state=>{executionState=state;}}
        });
        return {receipt,executionState};
      },
      buildReceipt, signal,
      assertCurrent: async () => {
        dependencies.freshnessGuard?.throwIfSuperseded();
        await dependencies.assertCurrentClaim?.();
      },
      onExecutionState: dependencies.onExecutionState || (()=>{})
    });
  }

  const existingRecordGateErrors = existingRecordWriteGateErrors(decision, {
    roomRevision: requestedRevision,
    ...((decision.customer_requested_pending_revision || decision.inquiry_disposition === 'independent_rental')
      ? { roomSnapshot: dependencies.roomSnapshot || null } : {})
  });
  if (existingRecordGateErrors.length) {
    return buildReceipt({
      status: 'failed',
      error: confirmationReceiptError('invalid_decision', 'AI decision contract validation failed', {
        validation_errors: existingRecordGateErrors
      })
    });
  }

  const validation = (dependencies.validateAiDecisionContract || validateVillageConfirmationExecutionDecision)(decision, {
    roomRevision: requestedRevision,
    ...((decision.customer_requested_pending_revision || decision.inquiry_disposition === 'independent_rental')
      ? { roomSnapshot: dependencies.roomSnapshot || null } : {})
  });
  if (!validation?.valid) {
    return buildReceipt({
      status: 'failed',
      error: confirmationReceiptError('invalid_decision', 'AI decision contract validation failed', {
        validation_errors: Array.isArray(validation?.errors) ? validation.errors.slice(0, 20).map((entry) => text(entry).slice(0, 300)) : []
      })
    });
  }

  const freshnessGuard = dependencies.freshnessGuard || createJobFreshnessGuard({
    bridgeUrl: config.bridgeUrl,
    roomKey,
    roomRevision: requestedRevision,
    jobLogPath: config.jobLogPath,
    jobId,
    detectedAt: job.detectedAt || job.detected_at || job.lastEventAt || '',
    pollIntervalMs: config.freshnessPollMs,
    fetchImpl: config.fetchImpl || fetch,
    signal
  });
  const ownsFreshnessGuard = !dependencies.freshnessGuard;
  const appendImpl = dependencies.appendToSheet || appendToSheet;
  const fetchExistingImpl = dependencies.fetchExistingConfirmRequestResultForDecision || fetchExistingConfirmRequestResultForDecision;
  const enrichDiscountImpl = dependencies.enrichSheetPayloadWithCustomerDbDiscount || enrichSheetPayloadWithCustomerDbDiscount;
  const ensureDiscountImpl = dependencies.ensureConfirmRequestDiscountApplied || ensureConfirmRequestDiscountApplied;
  const fetchEquipmentCatalogImpl = dependencies.fetchEquipmentCatalogSnapshot || fetchEquipmentCatalogSnapshot;
  const assertCurrentClaim = typeof dependencies.assertCurrentClaim === 'function'
    ? dependencies.assertCurrentClaim
    : async () => {};
  const notifyExecutionState = typeof dependencies.onExecutionState === 'function'
    ? dependencies.onExecutionState
    : () => {};

  let executedDecision = decision;
  let sheetPayload = null;
  let sheetResult = null;
  let existingRequestResult = null;
  let customerDbDiscountLookup = null;
  let discountPatchResult = null;
  let availabilityReport = null;
  let postPrimaryError = null;
  let discountPatchError = null;
  try {
    freshnessGuard.throwIfSuperseded();
    if (executedDecision.should_write_to_sheet === true) {
      const catalogSnapshot = await fetchEquipmentCatalogImpl(config, { fetchImpl: config.fetchImpl || fetch });
      const catalogResolution = resolveEquipmentCatalogDecision(executedDecision, catalogSnapshot);
      if (!catalogResolution.ok) {
        return buildReceipt({
          status: 'failed',
          error: confirmationReceiptError(
            'equipment_catalog_verification_failed',
            catalogResolution.error || 'Equipment catalog verification failed'
          )
        });
      }
      executedDecision = catalogResolution.decision;
    }
    sheetPayload = buildSheetAppendPayload(executedDecision, { apiKey: config.sheetApiKey });
    if (text(executedDecision?.sheet_row_candidate?.equipment_write_mode).trim() === 'replace_full_plan') {
      const expectedIds = new Set(
        (Array.isArray(executedDecision?.existing_confirm_request_ids)
          ? executedDecision.existing_confirm_request_ids
          : [])
          .map((value) => text(value).trim().toUpperCase())
          .filter((value) => /^RQ-\d{6}-\d{3}$/.test(value))
      );
      let verifiedExistingRequest = null;
      try {
        verifiedExistingRequest = await fetchExistingImpl(config, executedDecision, []);
      } catch (error) {
        verifiedExistingRequest = {
          lookup_error: text(error?.message || error).slice(0, 500) || 'existing request lookup failed'
        };
      }
      const actualId = text(verifiedExistingRequest?.reqID).trim().toUpperCase();
      if (!actualId || !expectedIds.has(actualId)) {
        sheetResult = {
          success: false,
          error: '기존 확인요청을 권위 시트에서 정확히 검증하지 못해 교체 입력을 중단했습니다.',
          error_type: 'existing_confirm_request_replacement_verification_failed',
          recoverable: false
        };
        sheetPayload = null;
      } else {
        existingRequestResult = verifiedExistingRequest;
      }
    }
    if (sheetPayload?.args?.입력모드 === 'additions_only') {
      let existingRequestForMerge = null;
      if (executedDecision?.reservation_inquiry?.already_registered !== true) {
        existingRequestForMerge = await fetchExistingImpl(config, executedDecision, []);
        existingRequestResult = existingRequestForMerge;
      }
      const merged = mergeAdditionsOnlySheetPayloadWithExistingRequest(sheetPayload, executedDecision, existingRequestForMerge);
      if (!merged.ok) {
        sheetResult = {
          success: false,
          error: merged.error,
          error_type: 'existing_confirm_request_merge_failed',
          recoverable: false
        };
      }
      sheetPayload = merged.payload;
    }

    if (executedDecision?.staff_confirmed_mutation?.target_scope === 'pending_request' && sheetPayload) {
      const fenced = attachStaffConfirmedPendingFence(sheetPayload, executedDecision, existingRequestResult);
      if (!fenced.ok) {
        sheetResult = {
          success: false,
          error: fenced.error,
          error_type: 'staff_confirmed_pending_baseline_verification_failed',
          recoverable: false
        };
      }
      sheetPayload = fenced.payload;
    }

    if (executedDecision.should_write_to_sheet === true && !sheetPayload && !sheetResult) {
      sheetResult = {
        success: false,
        error: 'Validated decision did not produce a safe confirmation-request payload',
        error_type: 'invalid_sheet_payload',
        recoverable: false
      };
    }

    if (sheetPayload) {
      try {
        const enriched = executedDecision.customer_requested_pending_revision
          ? {payload: sheetPayload, lookup: null}
          : await enrichDiscountImpl(config, sheetPayload);
        sheetPayload = enriched.payload;
        customerDbDiscountLookup = enriched.lookup;
        const resolvedDiscount = normalizeCustomerDbDiscountType(sheetPayload?.args?.할인유형);
        if (resolvedDiscount) {
          executedDecision = {
            ...executedDecision,
            sheet_row_candidate: {
              ...(executedDecision.sheet_row_candidate || {}),
              discount_type: resolvedDiscount
            }
          };
        }
      } catch (error) {
        customerDbDiscountLookup = { matched: false, error: text(error?.message || error).slice(0, 500) };
      }

      await freshnessGuard.checkNow();
      freshnessGuard.throwIfSuperseded();
      await assertCurrentClaim();
      try {
        sheetResult = await appendImpl(config, sheetPayload);
      } catch (error) {
        sheetResult = {
          success: false,
          error: text(error?.message || error).slice(0, 1000) || 'GAS request failed',
          error_type: 'gas_request_failed',
          recoverable: false
        };
      }
      if (!sheetResult || typeof sheetResult !== 'object' || Array.isArray(sheetResult)) {
        sheetResult = {
          success: false,
          error: 'GAS confirmation request returned no structured result',
          error_type: 'invalid_gas_response',
          recoverable: false
        };
      }

      if (customerDbDiscountLookup?.discountType && sheetResult?.success === true && sheetResult?.alreadyRegistered !== true) {
        try {
          await freshnessGuard.checkNow();
          freshnessGuard.throwIfSuperseded();
          await assertCurrentClaim();
        } catch (error) {
          const message = text(error?.message || error).slice(0, 1000) || 'Freshness changed after the primary confirmation write';
          postPrimaryError = confirmationReceiptError('stale_after_primary_write', message);
          discountPatchResult = { updated: false, skipped: true, reason: 'stale_after_primary_write', error: message };
        }
        if (!postPrimaryError) {
          try {
            discountPatchResult = await ensureDiscountImpl(config, sheetResult, sheetPayload, customerDbDiscountLookup);
            if (discountPatchResult?.error) {
              discountPatchError = confirmationReceiptError('discount_patch_failed', discountPatchResult.error);
            } else {
              const skipReason = text(discountPatchResult?.reason).trim();
              const acceptedSkip = skipReason === 'already_applied'
                || (skipReason === 'duplicate_request_not_patched' && sheetResult?.duplicate === true);
              if (discountPatchResult?.updated !== true && !acceptedSkip) {
                discountPatchError = confirmationReceiptError(
                  'discount_patch_failed',
                  `Discount patch was not applied: ${skipReason || 'missing_patch_result'}`
                );
              }
            }
          } catch (error) {
            const message = text(error?.message || error).slice(0, 1000) || 'Discount patch failed';
            discountPatchResult = { updated: false, error: message };
            discountPatchError = confirmationReceiptError('discount_patch_failed', message);
          }
        }
      }
    }

    if (!sheetResult) {
      existingRequestResult = await fetchExistingImpl(config, executedDecision, []);
    }
    const primarySheetEvidence = authoritativePrimarySheetEvidence(sheetResult, sheetPayload);
    const authoritativeSheetResult = primarySheetEvidence || existingRequestResult;
    availabilityReport = buildSheetAvailabilityReport(authoritativeSheetResult, sheetPayload);
    const operationState = {
      decision: executedDecision,
      sheetResult,
      sheetPayload,
      customerDbDiscountLookup,
      discountPatchResult,
      existingRequestResult,
      authoritativeSheetResult,
      availabilityReport,
      postPrimaryError,
      discountPatchError
    };
    notifyExecutionState(operationState);
    if (postPrimaryError || discountPatchError) {
      return buildReceipt({
        status: 'partial_success',
        authoritativeSheetResult: authoritativeSheetResult || null,
        availabilityReport: availabilityReport?.rows || [],
        error: postPrimaryError || discountPatchError
      });
    }
    if (sheetResult?.success === false) {
      return buildReceipt({
        status: authoritativeSheetResult ? 'partial_success' : 'failed',
        authoritativeSheetResult: authoritativeSheetResult || null,
        availabilityReport: availabilityReport?.rows || [],
        error: confirmationReceiptError(sheetResult.error_type || 'gas_rejected', sheetResult.error || 'GAS rejected confirmation request')
      });
    }
    return buildReceipt({
      status: authoritativeSheetResult ? 'ok' : 'no_action',
      authoritativeSheetResult: authoritativeSheetResult || null,
      availabilityReport: availabilityReport?.rows || [],
      error: null
    });
  } finally {
    if (ownsFreshnessGuard) freshnessGuard.stop();
  }
}

function canonicalGatewayDecisionValue(value) {
  if (Array.isArray(value)) return value.map(canonicalGatewayDecisionValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalGatewayDecisionValue(value[key])]));
  }
  return value;
}

function sameGatewayDecisionValue(left, right) {
  return JSON.stringify(canonicalGatewayDecisionValue(left)) === JSON.stringify(canonicalGatewayDecisionValue(right));
}

function isSealedInputProjection(input, sealed) {
  if (input == null) return true;
  if (typeof input !== 'object' || Array.isArray(input)) return false;
  return Object.entries(input).every(([key, value]) =>
    ['commit_result', 'execution_result'].includes(key)
      || Object.hasOwn(sealed, key) && sameGatewayDecisionValue(value, sealed[key]));
}

function validGatewayReceiptTimestamp(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value));
}

function exactTrustedConfirmationReceipt(receipt, { jobId, roomKey, roomRevision }) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return false;
  if (receipt.schema !== 'village-confirmation-receipt/v1') return false;
  if (!text(receipt.receipt_id).trim() || !text(receipt.status).trim()) return false;
  if (receipt.job_id !== jobId || receipt.room_key !== roomKey || receipt.room_revision !== roomRevision) return false;
  if (!Array.isArray(receipt.availability_report)) return false;
  if (!(receipt.authoritative_sheet_result === null
    || (receipt.authoritative_sheet_result && typeof receipt.authoritative_sheet_result === 'object' && !Array.isArray(receipt.authoritative_sheet_result)))) return false;
  if (!validGatewayReceiptTimestamp(receipt.created_at)) return false;
  if (!(receipt.error === null || typeof receipt.error === 'string'
    || (receipt.error && typeof receipt.error === 'object' && !Array.isArray(receipt.error)))) return false;
  return true;
}

function exactTrustedDocumentReceipt(receipt, { jobId, roomKey, roomRevision }) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return false;
  if (receipt.schema !== 'village-document-receipt/v1') return false;
  if (!text(receipt.receipt_id).trim() || !text(receipt.status).trim()) return false;
  if (receipt.job_id !== jobId || receipt.room_key !== roomKey || receipt.room_revision !== roomRevision) return false;
  if (receipt.document_type !== 'quote' || !/^\d{6}-\d{3}$/.test(text(receipt.trade_id).trim())) return false;
  if (!['vat_included', 'supply_only'].includes(text(receipt.tax_mode).trim())) return false;
  if (!(receipt.authoritative_document_result === null
    || (receipt.authoritative_document_result && typeof receipt.authoritative_document_result === 'object'
      && !Array.isArray(receipt.authoritative_document_result)))) return false;
  if (!validGatewayReceiptTimestamp(receipt.created_at)) return false;
  return receipt.error === null || typeof receipt.error === 'string'
    || (receipt.error && typeof receipt.error === 'object' && !Array.isArray(receipt.error));
}

function exactTrustedRegisteredReservationChangeReceipt(receipt, { jobId, roomKey, roomRevision }) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return false;
  if (receipt.schema !== 'village-registered-reservation-change-receipt/v1') return false;
  if (!text(receipt.receipt_id).trim()
    || !text(receipt.lease_id).trim()
    || !/^[a-f0-9]{64}$/i.test(text(receipt.request_digest).trim())
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text(receipt.operation_id).trim())) return false;
  if (receipt.job_id !== jobId || receipt.room_key !== roomKey || receipt.room_revision !== roomRevision) return false;
  if (receipt.target_scope !== 'registered_trade' || !/^\d{6}-\d{3}$/.test(text(receipt.trade_id).trim())) return false;
  if (!['external_supply_allocation', 'equipment_add', 'equipment_remove', 'equipment_replace', 'equipment_quantity_change', 'date_time_change', 'equipment_and_date_change', 'reservation_cancel']
    .includes(text(receipt.mutation_kind).trim())) return false;
  if (!['ok', 'blocked', 'failed', 'partial_success'].includes(text(receipt.status).trim())) return false;
  if (!Array.isArray(receipt.applied_stages)
    || receipt.applied_stages.some((stage) => !text(stage).trim())) return false;
  if (!(receipt.attempted_stage === null || text(receipt.attempted_stage).trim())) return false;
  if (receipt.customer_reply !== 'no_reply' || !validGatewayReceiptTimestamp(receipt.created_at)) return false;
  const authoritativeResult = receipt.authoritative_result;
  if (!(authoritativeResult === null
    || (authoritativeResult && typeof authoritativeResult === 'object' && !Array.isArray(authoritativeResult)))) return false;
  const validError = receipt.error === null || typeof receipt.error === 'string'
    || (receipt.error && typeof receipt.error === 'object' && !Array.isArray(receipt.error));
  if (!validError) return false;
  if (receipt.status === 'ok') return authoritativeResult !== null && receipt.error === null;
  return receipt.error !== null;
}

function exactTrustedConfirmedReservationCommitReceipt(receipt, { jobId, roomKey, roomRevision }) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return false;
  if (receipt.schema !== 'village-confirmed-reservation-commit-receipt/v1') return false;
  if (!text(receipt.receipt_id).trim()
    || !text(receipt.lease_id).trim()
    || !/^[a-f0-9]{64}$/i.test(text(receipt.request_digest).trim())
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text(receipt.operation_id).trim())) return false;
  if (receipt.job_id !== jobId || receipt.room_key !== roomKey || receipt.room_revision !== roomRevision) return false;
  if (receipt.target_scope !== 'pending_request'
    || !(receipt.request_id === null
      || /^RQ-\d{6}-\d{3}$/.test(text(receipt.request_id).trim().toUpperCase()))) return false;
  if (!['ok', 'blocked', 'failed', 'partial_success'].includes(text(receipt.status).trim())) return false;
  if (!Array.isArray(receipt.applied_stages)
    || receipt.applied_stages.some((stage) => !text(stage).trim())) return false;
  if (!(receipt.attempted_stage === null || text(receipt.attempted_stage).trim())) return false;
  if (receipt.customer_reply !== 'no_reply' || !validGatewayReceiptTimestamp(receipt.created_at)) return false;
  if (!receipt.authorized_registration || typeof receipt.authorized_registration !== 'object'
    || Array.isArray(receipt.authorized_registration)) return false;
  const authoritativeResult = receipt.authoritative_result;
  if (!(authoritativeResult === null
    || (authoritativeResult && typeof authoritativeResult === 'object' && !Array.isArray(authoritativeResult)))) return false;
  const validError = receipt.error === null || typeof receipt.error === 'string'
    || (receipt.error && typeof receipt.error === 'object' && !Array.isArray(receipt.error));
  if (!validError) return false;
  if (receipt.status === 'ok') {
    return authoritativeResult !== null
      && receipt.error === null
      && /^RQ-\d{6}-\d{3}$/.test(text(receipt.effective_request_id).trim().toUpperCase())
      && /^\d{6}-\d{3}$/.test(text(receipt.trade_id).trim())
      && (receipt.request_id !== null || receipt.applied_stages.includes('pending_request_bootstrap'));
  }
  return receipt.error !== null;
}

function trustedAuthorizedRegisteredMutation(receipt, { roomRevision }) {
  const mutation = receipt?.authorized_mutation;
  if (!mutation || typeof mutation !== 'object' || Array.isArray(mutation)) return null;
  const validation = validateStaffConfirmedMutation(mutation, { roomRevision });
  if (!validation.valid
    || mutation.target_scope !== 'registered_trade'
    || mutation.trade_id !== receipt.trade_id
    || mutation.kind !== receipt.mutation_kind) return null;
  const digest = registeredReservationChangeRequestDigest({
    schema: 'village-registered-reservation-change-request/v1',
    job_id: receipt.job_id,
    room_key: receipt.room_key,
    room_revision: receipt.room_revision,
    lease_id: receipt.lease_id,
    mutation
  });
  if (digest !== text(receipt.request_digest).trim().toLowerCase()) return null;
  return mutation;
}

function trustedAuthorizedConfirmedRegistration(receipt, { roomRevision }) {
  const registration = receipt?.authorized_registration;
  if (!registration || typeof registration !== 'object' || Array.isArray(registration)) return null;
  const validation = validateStaffConfirmedRegistration(registration, { roomRevision });
  if (!validation.valid
    || registration.target_scope !== 'pending_request'
    || text(registration.request_id).trim().toUpperCase() !== text(receipt.request_id).trim().toUpperCase()) return null;
  const digest = confirmedReservationCommitRequestDigest({
    schema: 'village-confirmed-reservation-commit-request/v1',
    job_id: receipt.job_id,
    room_key: receipt.room_key,
    room_revision: receipt.room_revision,
    lease_id: receipt.lease_id,
    registration
  });
  if (digest !== text(receipt.request_digest).trim().toLowerCase()) return null;
  return registration;
}

function registeredMutationDeltaQuantities(rows) {
  const quantities = {};
  for (const row of Array.isArray(rows) ? rows : []) {
    const name = text(row?.name).trim();
    const quantity = Number(row?.quantity);
    if (!name || !Number.isInteger(quantity) || quantity <= 0) return null;
    quantities[name] = (quantities[name] || 0) + quantity;
  }
  return quantities;
}

function registeredAuthoritativeSnapshot(value, { tradeId, requireLedger }) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const contract = value.contract;
  const schedule = value.schedule;
  const ledger = value.ledger;
  if (!contract || typeof contract !== 'object' || Array.isArray(contract)
    || !schedule || typeof schedule !== 'object' || Array.isArray(schedule)
    || (requireLedger && (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)))) return null;
  const period = {
    startDate: text(contract.startDate).trim(),
    startTime: text(contract.startTime).trim(),
    endDate: text(contract.endDate).trim(),
    endTime: text(contract.endTime).trim()
  };
  const periodKey = `${period.startDate}|${period.startTime}|${period.endDate}|${period.endTime}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(period.startDate)
    || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(period.startTime)
    || !/^\d{4}-\d{2}-\d{2}$/.test(period.endDate)
    || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(period.endTime)
    || !Array.isArray(schedule.periods)
    || !sameGatewayDecisionValue(schedule.periods, [periodKey])
    || !Array.isArray(schedule.rows)) return null;
  const rows = [];
  const rowsById = new Map();
  const calculatedTopLevel = {};
  for (const raw of schedule.rows) {
    const row = {
      scheduleId: text(raw?.scheduleId).trim(),
      setName: text(raw?.setName).trim(),
      name: text(raw?.name).trim(),
      qty: Number(raw?.qty),
      isComponent: raw?.isComponent
    };
    const match = /^(\d{6}-\d{3})-\d{2,}$/.exec(row.scheduleId);
    const derivedIsComponent = Boolean(row.setName) && row.setName !== row.name;
    if (!match || match[1] !== tradeId || rowsById.has(row.scheduleId)
      || !row.name || !Number.isInteger(row.qty) || row.qty <= 0
      || typeof row.isComponent !== 'boolean' || row.isComponent !== derivedIsComponent) return null;
    rows.push(row);
    rowsById.set(row.scheduleId, row);
    if (!row.isComponent) calculatedTopLevel[row.name] = (calculatedTopLevel[row.name] || 0) + row.qty;
  }
  const topLevel = schedule.topLevelQuantities;
  if (!topLevel || typeof topLevel !== 'object' || Array.isArray(topLevel)) return null;
  const normalizedTopLevel = {};
  for (const [name, rawQuantity] of Object.entries(topLevel)) {
    const quantity = Number(rawQuantity);
    if (!text(name).trim() || !Number.isInteger(quantity) || quantity <= 0) return null;
    normalizedTopLevel[name] = quantity;
  }
  if (!sameGatewayDecisionValue(normalizedTopLevel, calculatedTopLevel)) return null;
  return { contract: period, rows, rowsById, topLevel: normalizedTopLevel };
}

function sameRegisteredScheduleRow(left, right) {
  return left?.scheduleId === right?.scheduleId
    && left?.setName === right?.setName
    && left?.name === right?.name
    && left?.qty === right?.qty
    && left?.isComponent === right?.isComponent;
}

function exactRegisteredMutationAuthoritativeReadback(receipt, mutation) {
  const authoritative = receipt?.authoritative_result;
  if (mutation?.kind === 'external_supply_allocation') return exactExternalSupplyReadback(authoritative,mutation);
  if (mutation?.kind === 'reservation_cancel') return exactRegisteredCancellationReadback(authoritative, mutation);
  const before = registeredAuthoritativeSnapshot(authoritative?.before, {
    tradeId: text(mutation?.trade_id).trim(), requireLedger: false
  });
  const after = registeredAuthoritativeSnapshot(authoritative?.after, {
    tradeId: text(mutation?.trade_id).trim(), requireLedger: true
  });
  if (!before || !after) return false;
  if (!Object.hasOwn(mutation || {}, 'request_id')) {
    if (Object.hasOwn(authoritative || {}, 'requestFinalization')) return false;
  } else {
    const finalization = authoritative?.requestFinalization;
    if (!finalization || typeof finalization !== 'object' || Array.isArray(finalization)
      || text(finalization.requestId).trim().toUpperCase() !== text(mutation?.request_id).trim().toUpperCase()
      || text(finalization.tradeId).trim() !== text(mutation?.trade_id).trim()
      || text(finalization.status).trim() !== '등록완료(기존거래 보강)') return false;
  }
  const expectedPeriod = {
    startDate: mutation?.expected_period?.start_date,
    startTime: mutation?.expected_period?.start_time,
    endDate: mutation?.expected_period?.end_date,
    endTime: mutation?.expected_period?.end_time
  };
  const desiredPeriod = mutation?.date_change === null
    ? expectedPeriod
    : {
        startDate: mutation?.date_change?.new_start_date,
        startTime: mutation?.date_change?.new_start_time,
        endDate: mutation?.date_change?.new_end_date,
        endTime: mutation?.date_change?.new_end_time
      };
  if (!sameGatewayDecisionValue(before.contract, expectedPeriod)
    || !sameGatewayDecisionValue(after.contract, desiredPeriod)) return false;

  const removedIds = new Set();
  const coveredByHeader = new Set();
  for (const expected of mutation.expected_before) {
    const scheduleId = text(expected?.schedule_id).trim();
    const current = before.rowsById.get(scheduleId);
    if (!current || current.name !== text(expected?.name).trim()
      || current.qty !== Number(expected?.quantity)) return false;
    const targetIndex = before.rows.indexOf(current);
    removedIds.add(scheduleId);
    if (!current.isComponent) {
      const setKey = current.setName || current.name;
      for (let index = targetIndex + 1; index < before.rows.length; index += 1) {
        const following = before.rows[index];
        if (!following.isComponent || following.setName !== setKey) break;
        removedIds.add(following.scheduleId);
        coveredByHeader.add(following.scheduleId);
      }
    }
  }

  if (Array.isArray(mutation?.desired_after) && mutation.desired_after.length > 0) {
    const componentRewriteRequested = (mutation.expected_before || []).some((expected) => {
      const current = before.rowsById.get(text(expected?.schedule_id).trim());
      return current?.isComponent === true && !coveredByHeader.has(current.scheduleId);
    });
    if (componentRewriteRequested) {
      if (mutation.kind !== 'equipment_replace' || mutation.date_change !== null ||
        mutation.expected_before.length !== 1 || mutation.desired_after.length !== 1) return false;
      const expected = mutation.expected_before[0], desired = mutation.desired_after[0];
      const current = before.rowsById.get(text(expected.schedule_id).trim());
      if (!current || !current.isComponent || current.name !== text(expected.name).trim() ||
        current.qty !== expected.quantity || current.qty !== desired.quantity ||
        current.name === text(desired.name).trim() || current.setName === text(desired.name).trim()) return false;
      let parentIndex = before.rows.indexOf(current) - 1;
      while (parentIndex >= 0 && before.rows[parentIndex].isComponent && before.rows[parentIndex].setName === current.setName) parentIndex--;
      const parent = before.rows[parentIndex];
      if (!parent || parent.isComponent || parent.name !== current.setName || parent.setName !== current.setName ||
        before.rows.length !== after.rows.length || !sameGatewayDecisionValue(before.topLevel, after.topLevel)) return false;
      return before.rows.every((row, index) => sameRegisteredScheduleRow(
        row.scheduleId === current.scheduleId ? { ...row, name: text(desired.name).trim() } : row,
        after.rows[index]
      ));
    }
  }

  const additionDelta = registeredMutationDeltaQuantities(mutation?.desired_after);
  if (!additionDelta) return false;
  const projectedTopLevel = { ...before.topLevel };
  for (const scheduleId of removedIds) {
    const row = before.rowsById.get(scheduleId);
    if (row.isComponent) continue;
    const remaining = (projectedTopLevel[row.name] || 0) - row.qty;
    if (remaining < 0) return false;
    if (remaining === 0) delete projectedTopLevel[row.name];
    else projectedTopLevel[row.name] = remaining;
  }
  for (const [name, quantity] of Object.entries(additionDelta)) {
    projectedTopLevel[name] = (projectedTopLevel[name] || 0) + quantity;
  }
  if (!sameGatewayDecisionValue(after.topLevel, projectedTopLevel)) return false;

  for (const row of before.rows) {
    const finalRow = after.rowsById.get(row.scheduleId);
    if (removedIds.has(row.scheduleId)) {
      if (finalRow) return false;
    } else if (!sameRegisteredScheduleRow(row, finalRow)) {
      return false;
    }
  }
  const addedNames = new Set(Object.keys(additionDelta));
  let activeAddedSetName = '';
  for (const row of after.rows) {
    if (before.rowsById.has(row.scheduleId)) {
      activeAddedSetName = '';
      continue;
    }
    if (!row.isComponent) {
      if (!addedNames.has(row.name)) return false;
      activeAddedSetName = row.setName === row.name ? row.name : '';
    } else if (!activeAddedSetName || row.setName !== activeAddedSetName) {
      return false;
    }
  }
  return true;
}

function exactPendingMutationAuthoritativeReadback(receipt, decision) {
  const mutation = decision?.staff_confirmed_mutation;
  const authoritative = receipt?.authoritative_sheet_result;
  const evidence = authoritative?.staff_confirmed_pending_mutation;
  if (!mutation || mutation.target_scope !== 'pending_request'
    || !authoritative || authoritative.success !== true
    || !evidence || evidence.target_scope !== 'pending_request') return false;
  const requestId = text(mutation.request_id).trim().toUpperCase();
  if (text(evidence.target_request_id).trim().toUpperCase() !== requestId
    || text(evidence.replacement_request_id).trim().toUpperCase() !== text(authoritative.reqID).trim().toUpperCase()
    || !/^RQ-\d{6}-\d{3}$/.test(text(evidence.replacement_request_id).trim().toUpperCase())) return false;
  const replacedIds = Array.isArray(authoritative.replacedReqIDs)
    ? authoritative.replacedReqIDs.map((value) => text(value).trim().toUpperCase())
    : [];
  if (!sameGatewayDecisionValue(replacedIds, [requestId])) return false;
  const expectedBefore = canonicalPendingMutationPlan(mutation.expected_before);
  const readExpectedBefore = canonicalPendingMutationPlan(evidence.expected_before);
  if (!expectedBefore || !readExpectedBefore || !sameGatewayDecisionValue(expectedBefore, readExpectedBefore)) return false;
  const expectedPeriod = evidence.expected_period;
  if (!expectedPeriod || !normalizeConfirmRequestWindowForSheet({
    start_date: expectedPeriod.start_date,
    pickup_time: expectedPeriod.start_time,
    end_date: expectedPeriod.end_date,
    return_time: expectedPeriod.end_time
  })) return false;
  const desiredDelta = canonicalPendingMutationPlan(mutation.desired_after);
  let expectedFinal = desiredDelta;
  if (text(decision?.sheet_row_candidate?.equipment_write_mode).trim() === 'additions_only') {
    expectedFinal = canonicalPendingMutationPlan([...(mutation.expected_before || []), ...(mutation.desired_after || [])]);
  }
  const readFinal = canonicalPendingMutationPlan(evidence.final_plan);
  if (!expectedFinal || !readFinal || !sameGatewayDecisionValue(expectedFinal, readFinal)) return false;
  const desiredPeriod = normalizeConfirmRequestWindowForSheet(decision.sheet_row_candidate || {});
  return Boolean(desiredPeriod) && sameGatewayDecisionValue(evidence.final_period, {
    start_date: desiredPeriod.start_date,
    start_time: desiredPeriod.pickup_time,
    end_date: desiredPeriod.end_date,
    end_time: desiredPeriod.return_time
  });
}

function exactCustomerPendingRevisionReadback(receipt, decision) {
  const revision = decision?.customer_requested_pending_revision;
  const authoritative = receipt?.authoritative_sheet_result;
  const evidence = authoritative?.customer_requested_pending_revision;
  if (!revision || revision.target_scope !== 'pending_request' || !evidence
    || evidence.target_scope !== 'pending_request' || authoritative?.success !== true
    || authoritative?.alreadyRegistered === true || authoritative?.staff_confirmed_pending_mutation) return false;
  const replacementId = text(authoritative.reqID).trim();
  if (!/^RQ-\d{6}-\d{3}$/.test(replacementId) || replacementId === revision.request_id
    || evidence.target_request_id !== revision.request_id || evidence.replacement_request_id !== replacementId
    || !sameGatewayDecisionValue(authoritative.replacedReqIDs, [revision.request_id])) return false;
  const expected = canonicalPendingMutationPlan(revision.expected_before);
  const actualExpected = canonicalPendingMutationPlan(evidence.expected_before);
  const desired = canonicalPendingMutationPlan(decision?.sheet_row_candidate?.equipment, {nameField:'item', quantityField:'quantity'});
  const actualFinal = canonicalPendingMutationPlan(evidence.final_plan);
  const desiredPeriod = normalizeConfirmRequestWindowForSheet(decision.sheet_row_candidate || {});
  return Boolean(expected && actualExpected && desired && actualFinal && desiredPeriod)
    && sameGatewayDecisionValue(expected, actualExpected)
    && sameGatewayDecisionValue(revision.expected_period, evidence.expected_period)
    && sameGatewayDecisionValue(desired, actualFinal)
    && sameGatewayDecisionValue(evidence.final_period, {start_date:desiredPeriod.start_date,
      start_time:desiredPeriod.pickup_time,end_date:desiredPeriod.end_date,end_time:desiredPeriod.return_time});
}

function exactRegisteredInquiryReconciliation(receipt, decision) {
  const authoritative = receipt?.authoritative_sheet_result;
  if (authoritative?.success !== true || authoritative.alreadyRegistered !== true
    || !/^\d{6}-\d{3}$/.test(text(authoritative.matchedRegisteredTradeId).trim())
    || extractSheetRequestId(authoritative) || decision?.inquiry_disposition === 'independent_rental') return false;
  const planned = canonicalPendingMutationPlan(decision?.sheet_row_candidate?.equipment, {nameField:'item',quantityField:'quantity'});
  const row = decision?.sheet_row_candidate || {};
  const requestedPeriod = normalizeConfirmRequestWindowForSheet(row) || partialConfirmRequestWindowForSheet(row);
  if (!planned || !requestedPeriod?.start_date) return false;
  // appendToSheet normalizes public result rows; retain the original GAS rows for periods.
  const rows = Array.isArray(authoritative?.data?.results) ? authoritative.data.results : authoritative.results;
  if (!Array.isArray(rows)) return false;
  const totals = new Map();
  for (const item of rows) {
    const name = text(item?.장비명 || item?.equipment).normalize('NFKC').trim();
    const quantity = Number(item?.수량 ?? item?.quantity);
    const p = item?.period;
    const actual = p && normalizeConfirmRequestWindowForSheet({start_date:p.start_date,pickup_time:p.start_time,end_date:p.end_date,return_time:p.end_time});
    if (!name || !Number.isSafeInteger(quantity) || quantity < 1 || !actual) continue;
    if (Object.keys(requestedPeriod).some(key => requestedPeriod[key] && requestedPeriod[key] !== actual[key])) continue;
    totals.set(name, (totals.get(name) || 0) + quantity);
  }
  return planned.every(item => (totals.get(item.name) || 0) >= item.quantity);
}

function forceRegisteredInquiryReconciliationSuccess(decision, receipt) {
  const followUps = (Array.isArray(decision.follow_up_items) ? decision.follow_up_items : [])
    .filter(item => text(item?.route || item?.follow_up_route).trim() !== 'schedule');
  const remainingWork = followUps.some(item => item?.status !== 'done');
  return {
    ...decision, inquiry_disposition:'already_applied', should_write_to_sheet:false,
    reservation_inquiry:{...(decision.reservation_inquiry || {}),already_registered:true},
    existing_confirm_request_ids:[], owner_review_required:remainingWork, post_action_reconciled:true,
    registered_reconciliation_readback:receipt.authoritative_sheet_result,
    authoritative_sheet_result:receipt.authoritative_sheet_result, trusted_confirmation_receipt:receipt,
    follow_up_items:followUps, suggested_reply_draft:'',
    reply_decision:{...decisionReply(decision),replyMode:'no_reply',text:'',confidence:'high',
      reason:'요청 장비·수량과 기간은 기존 등록 거래에서 확인되었습니다.',
      shouldCreateTask:remainingWork,safetyClass:'no_send',grounding:'authoritative_sheet',requiresRag:false,attachmentKeys:[]}
  };
}

function isTypedPriceReply(decision = {}) {
  return (Boolean(decision.price_quote) || Array.isArray(decision.document_requests)) && replySafetyClass(decision) === 'sensitive_commitment'
    && replyGrounding(decision) === 'authoritative_sheet';
}

// The topic of the conversation and its outstanding work do not define the
// authority needed by a separate reply. Each answer retains its own price,
// current-policy, or retrieved-knowledge verification at the send boundary.
function hasIndependentCustomerReply(decision = {}) {
  const reply = decisionReply(decision);
  if ((reply.replyMode || reply.reply_mode) !== 'auto_send' || !text(reply.text).trim()
    || (reply.confidence || decision.confidence) !== 'high' || replyAlreadyDelivered(decision) === true
    || replyAttachmentKeys(decision).length || decision.owner_review_required === true || decision.ownerReviewRequired === true) return false;
  const safety = replySafetyClass(decision);
  const grounding = replyGrounding(decision);
  return (isTypedPriceReply(decision) && replyRequiresRag(decision) === false)
    || (safety === 'staff_confirmed_reservation_acceptance' && verifiedRegistrationReplies.has(decision)
      && grounding === 'staff_confirmation' && replyRequiresRag(decision) === false)
    || (safety === 'simple_ack' && grounding === 'visible_conversation' && replyRequiresRag(decision) === false)
    // Asking for missing intake details is not a claim that a schedule write ran.
    // The ordinary send gate still rejects unverified commitments in the text.
    || (['contact_request', 'reservation_intake_ack'].includes(safety)
      && ['visible_conversation', 'authoritative_sheet'].includes(grounding) && replyRequiresRag(decision) === false)
    || (safety === 'current_policy_answer' && grounding === 'current_confirmed_policy' && replyRequiresRag(decision) === false)
    || (safety === 'rag_grounded_answer' && grounding === 'retrieved_rag' && replyRequiresRag(decision) === true);
}

function gatewayDecisionHasStructuredScheduleClaim(decision = {}) {
  const classification = text(decision?.classification).trim();
  const reservationAuthorityClaim = classification === 'reservation' && !hasIndependentCustomerReply(decision)
    && (replySafetyClass(decision) === 'sensitive_commitment' || replyGrounding(decision) === 'authoritative_sheet');
  return decision?.should_write_to_sheet === true
    || (decision?.staff_confirmed_mutation && typeof decision.staff_confirmed_mutation === 'object')
    || (decision?.staff_confirmed_registration && typeof decision.staff_confirmed_registration === 'object')
    || decision?.post_action_reconciled === true
    || (decision?.authoritative_sheet_result && typeof decision.authoritative_sheet_result === 'object')
    || replySafetyClass(decision) === 'authoritative_availability_answer'
    || reservationAuthorityClaim;
}

function gatewayDecisionHasStructuredDocumentClaim(decision = {}, config = {}) {
  // A pending document task is not proof that a separate answer claims delivery.
  // Independent answers still pass their own fresh price/policy/RAG send checks.
  const reply = decision.reply_decision || {};
  if (documentClarificationConfigured(config, decision)) return false;
  // This is a request for the host to send, not evidence of an earlier send.
  // The host must verify the current price and actual provider delivery before
  // emitting this answer, including when its text mentions the quotation.
  if (verifiedPricingConfigured(config,decision) && reply.replyMode === 'auto_send'
    && reply.alreadyDelivered !== true && !(reply.attachmentKeys || []).length
    && pricingDocumentRequested(decision)) return false;
  const independentAnswer = ['sensitive_commitment', 'current_policy_answer', 'rag_grounded_answer'].includes(replySafetyClass(decision))
    && (replySafetyClass(decision) !== 'sensitive_commitment' || isTypedPriceReply(decision))
    && reply.alreadyDelivered !== true && !(reply.attachmentKeys || []).length
    && !/(견적서|pdf|서류|첨부|발송|전송|보냈|보내드|sent|attached|delivered)/i.test(text(reply.text));
  if (independentAnswer) return false;
  return (Array.isArray(decision?.follow_up_items) ? decision.follow_up_items : []).some((item) => (
    text(item?.route || item?.follow_up_route).trim() === 'document'
    && text(item?.type).trim() === 'quote_send'
  ));
}

function stripAgentSuppliedReceiptFields(decision = {}) {
  const {
    trusted_tool_receipts: _trustedToolReceipts,
    trustedToolReceipts: _camelTrustedToolReceipts,
    tool_receipts: _toolReceipts,
    toolReceipts: _camelToolReceipts,
    confirmation_receipt: _confirmationReceipt,
    confirmationReceipt: _camelConfirmationReceipt,
    trusted_confirmation_receipt: _trustedConfirmationReceipt,
    document_receipt: _documentReceipt,
    trusted_document_receipt: _trustedDocumentReceipt,
    registered_reservation_change_receipt: _registeredReservationChangeReceipt,
    trusted_registered_reservation_change_receipt: _trustedRegisteredReservationChangeReceipt,
    confirmed_reservation_commit_receipt: _confirmedReservationCommitReceipt,
    trusted_confirmed_reservation_commit_receipt: _trustedConfirmedReservationCommitReceipt,
    confirmed_registration_readback: _confirmedRegistrationReadback,
    confirmed_registration_readbacks: _confirmedRegistrationReadbacks,
    registered_mutation_review: _registeredMutationReview,
    registered_mutation_readback: _registeredMutationReadback,
    customer_pending_revision_readback: _customerPendingRevisionReadback,
    registered_reconciliation_readback: _registeredReconciliationReadback,
    authoritative_registered_result: _authoritativeRegisteredResult,
    ...withoutReceipts
  } = decision;
  return withoutReceipts;
}

function registeredMutationOwnerReviewItem({ decision = {}, job = {}, receipt = null, reason }) {
  const mutation = decision?.staff_confirmed_mutation || {};
  const customerName = text(
    decision?.customer?.name
    || decision?.sheet_row_candidate?.customer_name
    || job?.customer_name
    || job?.customerName
    || '미확인 고객'
  ).slice(0, 120);
  const jobId = text(job?.jobId || job?.job_id || job?.id).trim();
  const tradeId = text(mutation?.trade_id || receipt?.trade_id).trim();
  return {
    type: 'reservation_review',
    route: 'schedule',
    taskKey: `registered-mutation-review:${tradeId || jobId || 'unknown'}`,
    priority: 'urgent',
    status: 'open',
    customer_name: customerName,
    title: `${customerName} 등록예약 변경 즉시 확인 필요`,
    summary: text(reason).trim().slice(0, 1000) || '등록예약 변경 결과를 권위 있는 원장과 대조할 수 없습니다.',
    recommended_action: `거래 ${tradeId || '미확인'}의 계약마스터·스케줄상세 readback과 적용 단계를 직접 확인하고, 고객에게는 확인 전 성공 안내를 보내지 마세요.`,
    suggested_reply_draft: '',
    evidence: [
      tradeId ? `trade_id: ${tradeId}` : '',
      receipt?.receipt_id ? `receipt_id: ${receipt.receipt_id}` : '',
      receipt?.status ? `receipt_status: ${receipt.status}` : '',
      receipt?.attempted_stage ? `attempted_stage: ${receipt.attempted_stage}` : ''
    ].filter(Boolean),
    requiresHumanAction: true,
    actionFamily: 'reservation_change',
    businessKey: tradeId ? `trade:${tradeId}` : `job:${jobId || 'unknown'}`,
    blocking_reason: text(receipt?.error?.message || receipt?.error || reason).slice(0, 1000) || null,
    due_hint: 'now',
    alertLevel: 'p0',
    alertReason: '등록예약 변경의 적용 결과가 실패·부분 적용·모순 상태여서 즉시 원장 확인이 필요합니다.'
  };
}

function forceRegisteredMutationOwnerReview(decision = {}, { job, receipt = null, reason } = {}) {
  const mutation = decision?.staff_confirmed_mutation && typeof decision.staff_confirmed_mutation === 'object'
    ? decision.staff_confirmed_mutation
    : null;
  return {
    ...decision,
    classification: 'reservation',
    should_write_to_sheet: false,
    owner_review_required: true,
    post_action_reconciled: false,
    safety_checks: {
      ...(decision?.safety_checks && typeof decision.safety_checks === 'object' ? decision.safety_checks : {}),
      latest_customer_message_after_last_staff_reply: true,
      no_auto_reply_sent: true
    },
    follow_up_items: [registeredMutationOwnerReviewItem({ decision, job, receipt, reason })],
    suggested_reply_draft: '',
    registered_mutation_review: {
      trade_id: text(mutation?.trade_id || receipt?.trade_id).trim() || null,
      mutation_kind: text(mutation?.kind || receipt?.mutation_kind).trim() || null,
      expected_before: Array.isArray(mutation?.expected_before) ? mutation.expected_before : [],
      desired_after: Array.isArray(mutation?.desired_after) ? mutation.desired_after : [],
      date_change: mutation?.date_change ?? null,
      applied_stages: Array.isArray(receipt?.applied_stages) ? receipt.applied_stages : [],
      attempted_stage: receipt?.attempted_stage ?? null,
      authoritative_result: receipt?.authoritative_result ?? null,
      error: receipt?.error ?? null
    },
    ...(receipt ? { trusted_registered_reservation_change_receipt: receipt } : {}),
    reply_decision: {
      ...decisionReply(decision),
      replyMode: 'draft_only',
      text: '',
      confidence: 'low',
      reason: text(reason).trim().slice(0, 1000) || 'Registered mutation requires owner review.',
      shouldCreateTask: true,
      safetyClass: 'no_send',
      grounding: receipt ? 'authoritative_sheet' : 'none',
      requiresRag: false,
      attachmentKeys: [],
      alreadyDelivered: false
    }
  };
}

function registeredMutationInventoryFollowUps(decision = {}, receipt = {}) {
  const warnings = Array.isArray(receipt.authoritative_result?.inventoryWarnings)
    ? receipt.authoritative_result.inventoryWarnings : [];
  const tradeId = text(receipt.trade_id).trim();
  const taskKey = `registered-supply-review:${tradeId}`;
  const followUps = Array.isArray(decision.follow_up_items) ? decision.follow_up_items : [];
  const evidenceFor = item => Array.isArray(item?.evidence) ? item.evidence.filter(value => typeof value === 'string') : [];
  const openReviews = followUps.filter(item => tradeId
    && text(item?.route || item?.follow_up_route).trim() === 'inventory'
    && text(item?.status).trim() === 'open' && text(item?.type).trim() !== 'completed_log'
    && (item?.requiresHumanAction ?? item?.requires_human_action) === true
    && text(item?.actionFamily || item?.action_family).trim() === 'inventory_check'
    && text(item?.businessKey || item?.business_key).trim() === `trade:${tradeId}`
    && text(item?.taskKey || item?.task_key).trim()
    && (!text(item?.taskKey || item?.task_key).trim().startsWith('registered-supply-review:')
      || text(item?.taskKey || item?.task_key).trim() === taskKey));
  const completedReviews = followUps.filter(item => tradeId
    && text(item?.type).trim() === 'completed_log' && text(item?.status).trim() === 'done'
    && text(item?.route || item?.follow_up_route).trim() === 'inventory'
    && text(item?.taskKey || item?.task_key).trim() === taskKey
    && (item?.requiresHumanAction ?? item?.requires_human_action) === false
    && text(item?.actionFamily || item?.action_family).trim() === 'none'
    && ['', `trade:${tradeId}`].includes(text(item?.businessKey || item?.business_key).trim())
    && text(item?.summary).trim() && !text(item?.blocking_reason || item?.blockingReason).trim());
  const reviewedMissingMaster = warning => {
    // Only this native warning shape is reviewable here. Shortages/model choices/unknown
    // warning fields always retain reporting; equipment-name heuristics grant no exemption.
    if (!warning || typeof warning !== 'object' || Array.isArray(warning)
      || Object.keys(warning).some(key => !['stage', 'equipment', 'message'].includes(key))) return false;
    const equipment = text(warning.equipment).trim(), message = text(warning.message).trim();
    if (!equipment || message !== `${equipment} 미등록, 가용확인 제외`) return false;
    return completedReviews.some(item => {
      const evidence = evidenceFor(item), summary = text(item.summary).trim();
      if (!evidence.includes(message)) return false;
      return evidence.some(entry => {
        const prefix = 'inventory_review_basis: ';
        if (!entry.startsWith(prefix)) return false;
        try {
          const basis = JSON.parse(entry.slice(prefix.length));
          if (!basis || typeof basis !== 'object' || Array.isArray(basis)
            || basis.warning !== message || !['set_manifest', 'equipment_master'].includes(basis.source)) return false;
          const fields = [basis.record, basis.finding, basis.resolution];
          return fields.every(value => typeof value === 'string' && value.trim() && summary.includes(value.trim()))
            && ![equipment, message].includes(basis.finding.trim())
            && ![equipment, message, basis.finding.trim()].includes(basis.resolution.trim());
        } catch { return false; }
      });
    });
  };
  const customer = text(decision.customer?.name || decision.sheet_row_candidate?.customer_name || '고객');
  const unreviewed = warnings.filter(warning => !reviewedMissingMaster(warning));
  const warningDetail = warning => text(warning?.message || warning?.equipment || warning).trim();
  const details = [...new Set(unreviewed.map(warningDetail).filter(Boolean))]
    .filter(detail => !openReviews.some(item => evidenceFor(item).includes(detail)));
  if (!details.length && !unreviewed.some(warning => !warningDetail(warning))) return openReviews;
  const fallback = {
    type: 'reservation_review', route: 'inventory', taskKey,
    priority: 'high', status: 'open', customer_name: customer,
    title: `${customer} 예약 반영 후 재고 확인`,
    summary: `승인된 요청은 거래 ${tradeId}에 반영했습니다. ${details.join(' / ')}`.slice(0, 2000),
    recommended_action: '카톡 원문·세트 구성·현재 장비마스터를 대조해 실제 부족분과 필요한 모델 선택을 확인하세요. 세트에 포함된 일반 구성품을 별도 부족으로 보고하지 말고, 실제 부족분은 외부 조달 또는 대체 장비를 확보한 뒤 필요한 변경을 고객에게 안내하세요.',
    suggested_reply_draft: '', evidence: details,
    requiresHumanAction: true, actionFamily: 'inventory_check', businessKey: `trade:${tradeId}`,
    due_hint: 'now', alertLevel: 'none'
  };
  const existingIndex = openReviews.findIndex(item => text(item.taskKey || item.task_key).trim() === taskKey);
  if (existingIndex < 0) return openReviews.concat(fallback);
  return openReviews.map((item, index) => index !== existingIndex ? item : {
    ...item,
    summary: [text(item.summary).trim(), fallback.summary].filter(Boolean).join('\n'),
    recommended_action: [text(item.recommended_action || item.recommendedAction).trim(), fallback.recommended_action].filter(Boolean).join('\n'),
    evidence: [...new Set([...evidenceFor(item), ...details])]
  });
}

function forceRegisteredMutationSuccess(decision = {}, receipt) {
  const inventoryFollowUps = receipt.mutation_kind==='external_supply_allocation'
    ? (Array.isArray(decision.follow_up_items)?decision.follow_up_items:[]).filter(item=>text(item?.status).trim()==='open' && text(item?.type).trim()!=='completed_log')
    : registeredMutationInventoryFollowUps(decision, receipt);
  return {
    ...decision,
    should_write_to_sheet: false,
    owner_review_required: inventoryFollowUps.length > 0,
    post_action_reconciled: true,
    safety_checks: {
      ...(decision?.safety_checks && typeof decision.safety_checks === 'object' ? decision.safety_checks : {}),
      no_auto_reply_sent: true
    },
    follow_up_items: (Array.isArray(decision?.follow_up_items) ? decision.follow_up_items : [])
      .filter((item) => text(item?.type).trim() === 'completed_log' && text(item?.status).trim() === 'done').concat(inventoryFollowUps),
    suggested_reply_draft: '',
    registered_mutation_readback: receipt.authoritative_result,
    trusted_registered_reservation_change_receipt: receipt,
    reply_decision: {
      ...decisionReply(decision),
      replyMode: 'no_reply',
      text: '',
      confidence: 'high',
      reason: '직원 확정 변경이 권위 있는 원장 readback으로 검증되어 중복 고객 답장을 보내지 않습니다.',
      shouldCreateTask: inventoryFollowUps.length > 0,
      safetyClass: 'no_send',
      grounding: 'authoritative_sheet',
      requiresRag: false,
      attachmentKeys: [],
      alreadyDelivered: true
    }
  };
}

function forcePendingMutationSuccess(decision = {}, receipt) {
  return {
    ...decision,
    should_write_to_sheet: false,
    owner_review_required: false,
    post_action_reconciled: true,
    safety_checks: {
      ...(decision?.safety_checks && typeof decision.safety_checks === 'object' ? decision.safety_checks : {}),
      no_auto_reply_sent: true
    },
    follow_up_items: (Array.isArray(decision?.follow_up_items) ? decision.follow_up_items : [])
      .filter((item) => text(item?.type).trim() === 'completed_log' && text(item?.status).trim() === 'done'),
    suggested_reply_draft: '',
    authoritative_sheet_result: receipt.authoritative_sheet_result,
    pending_mutation_readback: receipt.authoritative_sheet_result.staff_confirmed_pending_mutation,
    trusted_confirmation_receipt: receipt,
    reply_decision: {
      ...decisionReply(decision),
      replyMode: 'no_reply',
      text: '',
      confidence: 'high',
      reason: '직원 확정 pending RQ 변경이 exact receipt와 권위 readback으로 검증되어 중복 답장을 보내지 않습니다.',
      shouldCreateTask: false,
      safetyClass: 'no_send',
      grounding: 'authoritative_sheet',
      requiresRag: false,
      attachmentKeys: [],
      alreadyDelivered: true
    }
  };
}

function canonicalConfirmedRegistrationComponents(values) {
  if (!Array.isArray(values)) return null;
  const seen = new Set();
  const normalized = [];
  for (const entry of values) {
    const setItem = text(entry?.set_item).trim();
    const componentItem = text(entry?.component_item).trim();
    const quantity = Number(entry?.quantity);
    const key = `${setItem}\u0000${componentItem}`;
    if (!setItem || !componentItem || !Number.isSafeInteger(quantity) || quantity < 1 || seen.has(key)) {
      return null;
    }
    seen.add(key);
    normalized.push({ set_item: setItem, component_item: componentItem, quantity });
  }
  return normalized.sort((left, right) => (
    left.set_item.localeCompare(right.set_item) || left.component_item.localeCompare(right.component_item)
  ));
}

function projectedConfirmedRegistrationComponents(registration) {
  const baseline = canonicalConfirmedRegistrationComponents(registration?.expected_set_components);
  if (!baseline) return null;
  const selections = Array.isArray(registration?.set_component_selections)
    ? registration.set_component_selections : null;
  if (!selections) return null;
  const projected = baseline.map((entry) => ({ ...entry }));
  for (const selection of selections) {
    const index = projected.findIndex((entry) => (
      entry.set_item === text(selection?.set_item).trim()
        && entry.component_item === text(selection?.component_item).trim()
    ));
    if (registration?.request_id !== null && index < 0) return null;
    if (index >= 0) projected[index].component_item = text(selection?.selected_item).trim();
  }
  return canonicalConfirmedRegistrationComponents(projected);
}

function exactConfirmedRegistrationRequestReadback(result, registration) {
  const request = result?.authoritative?.request;
  const effectiveRequestId = text(result?.effective_request_id).trim().toUpperCase();
  const tradeId = text(result?.trade_id).trim();
  if (!request || typeof request !== 'object' || Array.isArray(request)
    || text(request.reqID).trim().toUpperCase() !== effectiveRequestId
    || !Array.isArray(request.tradeIds)
    || !request.tradeIds.map((value) => text(value).trim()).includes(tradeId)) return false;
  const requestPlan = canonicalPendingMutationPlan(request.topLevelEquipItems, {
    nameField: 'name', quantityField: 'qty'
  });
  const desiredPlan = canonicalPendingMutationPlan(registration?.desired_after);
  if (!requestPlan || !desiredPlan || !sameGatewayDecisionValue(requestPlan, desiredPlan)) return false;
  const desiredPeriod = registration?.desired_period;
  if (text(request.startDate).trim() !== text(desiredPeriod?.start_date).trim()
    || text(request.startTime).trim() !== text(desiredPeriod?.start_time).trim()
    || text(request.endDate).trim() !== text(desiredPeriod?.end_date).trim()
    || text(request.endTime).trim() !== text(desiredPeriod?.end_time).trim()) return false;
  const requestComponents = canonicalConfirmedRegistrationComponents(request.setComponentItems);
  const finalComponents = canonicalConfirmedRegistrationComponents(result?.final_set_components);
  if (!requestComponents || !finalComponents
    || !sameGatewayDecisionValue(requestComponents, finalComponents)) return false;
  if (registration?.request_id === null) {
    const candidate = registration?.pending_request_candidate;
    const phoneKey = (value) => text(value).replace(/\D/g, '');
    const expectedPhone = phoneKey(candidate?.phone);
    const observedPhone = phoneKey(request.phone);
    // Numeric Sheet cells can omit exactly the national leading zero.
    // Keep all remaining digits exact; never compare only a phone suffix.
    const phoneMatches = observedPhone === expectedPhone
      || (/^0\d{8,10}$/.test(expectedPhone) && observedPhone === expectedPhone.slice(1));
    if (!candidate || text(request.name).normalize('NFKC').trim() !== text(candidate.customer_name).normalize('NFKC').trim()
      || !phoneMatches
      || text(request.discount).normalize('NFKC').trim() !== text(candidate.discount_type).normalize('NFKC').trim()
      || text(request.memo).normalize('NFKC').trim() !== text(candidate.memo).normalize('NFKC').trim()
      || text(request.extraRequest).normalize('NFKC').trim() !== text(candidate.extra_request).normalize('NFKC').trim()) {
      return false;
    }
  }
  return true;
}

function exactConfirmedRegistrationAuthoritativeReadback(receipt, registration) {
  const result = receipt?.authoritative_result;
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || result.schema !== 'village-confirmed-reservation-commit-result/v1'
    || result.success !== true || result.status !== 'ok'
    || typeof result.customerNotificationAttempted !== 'boolean'
    || typeof result.customerNotificationSent !== 'boolean'
    || (result.customerNotificationSent && !result.customerNotificationAttempted)) return false;
  const requestId = text(registration?.request_id).trim().toUpperCase();
  const effectiveRequestId = text(result.effective_request_id).trim().toUpperCase();
  const tradeId = text(result.trade_id).trim();
  if (text(result.request_id).trim().toUpperCase() !== requestId
    || text(receipt?.request_id).trim().toUpperCase() !== requestId
    || text(receipt?.effective_request_id).trim().toUpperCase() !== effectiveRequestId
    || text(receipt?.trade_id).trim() !== tradeId
    || !/^RQ-\d{6}-\d{3}$/.test(effectiveRequestId)
    || !/^\d{6}-\d{3}$/.test(tradeId)) return false;
  const finalPlan = canonicalPendingMutationPlan(result.final_plan);
  const desiredPlan = canonicalPendingMutationPlan(registration?.desired_after);
  if (!finalPlan || !desiredPlan || !sameGatewayDecisionValue(finalPlan, desiredPlan)) return false;
  const finalPeriod = normalizeConfirmRequestWindowForSheet({
    start_date: result?.final_period?.start_date,
    pickup_time: result?.final_period?.start_time,
    end_date: result?.final_period?.end_date,
    return_time: result?.final_period?.end_time
  });
  const desiredPeriod = normalizeConfirmRequestWindowForSheet({
    start_date: registration?.desired_period?.start_date,
    pickup_time: registration?.desired_period?.start_time,
    end_date: registration?.desired_period?.end_date,
    return_time: registration?.desired_period?.end_time
  });
  if (!finalPeriod || !desiredPeriod || !sameGatewayDecisionValue(finalPeriod, desiredPeriod)) return false;
  const authoritativeRequest = result?.authoritative?.request;
  const authoritativeRegistered = result?.authoritative?.registered_trade;
  if (!authoritativeRequest || typeof authoritativeRequest !== 'object' || Array.isArray(authoritativeRequest)
    || !authoritativeRegistered || typeof authoritativeRegistered !== 'object' || Array.isArray(authoritativeRegistered)
    || text(authoritativeRequest.reqID).trim().toUpperCase() !== effectiveRequestId
    || !Array.isArray(authoritativeRequest.tradeIds)
    || !authoritativeRequest.tradeIds.map((value) => text(value).trim()).includes(tradeId)) return false;
  if (!exactConfirmedRegistrationRequestReadback(result, registration)) return false;
  const finalComponents = canonicalConfirmedRegistrationComponents(result.final_set_components);
  const scheduleRows = authoritativeRegistered?.schedule?.rows;
  if (!finalComponents || !Array.isArray(scheduleRows)) return false;
  const authoritativeComponents = canonicalConfirmedRegistrationComponents(scheduleRows
    .filter((row) => row?.isComponent === true)
    .map((row) => ({
      set_item: row?.setName,
      component_item: row?.name,
      quantity: row?.qty
    })));
  if (!authoritativeComponents || !sameGatewayDecisionValue(finalComponents, authoritativeComponents)) return false;
  if (registration?.request_id === null) {
    for (const selection of registration.set_component_selections || []) {
      if (!finalComponents.some((entry) => (
        entry.set_item === text(selection?.set_item).trim()
          && entry.component_item === text(selection?.selected_item).trim()
      ))) return false;
    }
  } else {
    const expectedPlan = canonicalPendingMutationPlan(registration?.expected_before);
    const desiredPlan = canonicalPendingMutationPlan(registration?.desired_after);
    if (!expectedPlan || !desiredPlan) return false;
    if (sameGatewayDecisionValue(expectedPlan, desiredPlan)) {
      const projectedComponents = projectedConfirmedRegistrationComponents(registration);
      if (!projectedComponents || !sameGatewayDecisionValue(finalComponents, projectedComponents)) return false;
    } else {
      for (const selection of registration.set_component_selections || []) {
        if (!finalComponents.some((entry) => (
          entry.set_item === text(selection?.set_item).trim()
            && entry.component_item === text(selection?.selected_item).trim()
        ))) return false;
      }
    }
  }
  const replacedIds = Array.isArray(result.replaced_request_ids)
    ? result.replaced_request_ids.map((value) => text(value).trim().toUpperCase())
    : null;
  if (!replacedIds || replacedIds.some((value) => !/^RQ-\d{6}-\d{3}$/.test(value))) return false;
  if (registration?.request_id === null) {
    return replacedIds.length === 0
      && Array.isArray(receipt?.applied_stages)
      && receipt.applied_stages.includes('pending_request_bootstrap');
  }
  if (effectiveRequestId === requestId) return replacedIds.length === 0;
  return sameGatewayDecisionValue(replacedIds, [requestId]);
}

function forceConfirmedRegistrationSuccess(decision = {}, receipt) {
  const followUps = (Array.isArray(decision?.follow_up_items) ? decision.follow_up_items : [])
    .filter(item => text(item?.type).trim() === 'completed_log' && text(item?.status).trim() === 'done'
      || item?.requiresHumanAction === true && ['document', 'inventory'].includes(text(item?.route).trim())
      && !['done', 'completed', 'resolved', 'cancelled', 'dismissed'].includes(text(item?.status).trim()));
  const reconciled = {
    ...decision,
    should_write_to_sheet: false,
    owner_review_required: false,
    post_action_reconciled: true,
    safety_checks: {
      ...(decision?.safety_checks && typeof decision.safety_checks === 'object' ? decision.safety_checks : {}),
      no_auto_reply_sent: true
    },
    follow_up_items: followUps,
    suggested_reply_draft: '',
    confirmed_registration_readback: receipt.authoritative_result,
    trusted_confirmed_reservation_commit_receipt: receipt,
    reply_decision: {
      ...decisionReply(decision),
      // Registration completion is not delivery of a later customer's answer.
      // Preserve Hermes' reply decision; normal grounding, freshness and dedupe
      // checks still decide whether that answer may actually be sent.
      shouldCreateTask: followUps.some(item => item.requiresHumanAction === true)
    }
  };
  verifiedRegistrationReplies.add(reconciled);
  return reconciled;
}

function confirmedRegistrationGroup(receipts, roomRevision) {
  if (receipts.length < 2 || !independentConfirmedRegistrationTargets(
    receipts.map(receipt => confirmedRegistrationTarget(receipt.authorized_registration)))) return null;
  if (new Set(receipts.map(receipt => receipt.lease_id)).size !== 1 || !receipts[0].lease_id
    || ['receipt_id', 'operation_id', 'request_digest'].some(field =>
      receipts.some(receipt => !receipt[field]) || new Set(receipts.map(receipt => receipt[field])).size !== receipts.length)) return null;
  const reports = receipts.map(receipt => {
    const registration = trustedAuthorizedConfirmedRegistration(receipt, { roomRevision });
    if (!registration) return null;
    const ok = receipt.status === 'ok' && receipt.error === null
      && exactConfirmedRegistrationAuthoritativeReadback(receipt,registration);
    return { receipt, registration, ok };
  });
  if (reports.some(report => !report) || reports.slice(0, -1).some(report => !report.ok)) return null;
  const successful = reports.filter(report => report.ok).map(report => report.receipt);
  if (['trade_id', 'effective_request_id'].some(field =>
    new Set(successful.map(receipt => receipt[field])).size !== successful.length)) return null;
  return reports;
}

function reconcileConfirmedRegistrationGroup(decision, group, job, parsedDecisionValid) {
  const final = group.at(-1);
  const complete = final.ok;
  const validDecision = parsedDecisionValid ? decision : {};
  const registered = new Set(group.filter(report => report.ok)
    .flatMap(({ receipt }) => [receipt.trade_id, receipt.effective_request_id, receipt.request_id].filter(Boolean)));
  const remaining = (validDecision.follow_up_items || []).filter(item => item.requiresHumanAction === true
    && !['done', 'completed', 'resolved', 'cancelled', 'dismissed'].includes(item.status)
    && (item.route !== 'schedule' || !registered.has(item.businessKey || item.business_key)));
  if (!complete) {
    const { start_date, start_time, end_date, end_time } = final.registration.desired_period;
    const scope = `${start_date} ${start_time} ~ ${end_date} ${end_time}`;
    const review = gatewayReviewFollowUpItem({ decision: validDecision, job, schedule: true, receipt: final.receipt,
      reason: `별도 대여 ${scope}의 등록을 원장으로 확인하지 못했습니다. 앞서 확인된 거래는 유지하고 이 기간만 확인하세요.` });
    remaining.push({
      ...review,
      taskKey: `${review.taskKey}:${final.receipt.operation_id}`,
      businessKey: final.receipt.effective_request_id || final.registration.request_id || `${review.businessKey}:${scope}`
    });
  }
  const lastVerified = complete ? final : group.at(-2);
  const reconciled = {
    ...forceConfirmedRegistrationSuccess(validDecision, lastVerified.receipt),
    staff_confirmed_registration: final.registration,
    confirmed_registration_readbacks: group.map(({ receipt, registration, ok }) => ({
      trade_id: receipt.trade_id, request_id: receipt.effective_request_id, period: registration.desired_period,
      status: ok ? 'ok' : receipt.status === 'ok' ? 'readback_mismatch' : receipt.status
    })),
    owner_review_required: !complete || remaining.some(item => item.route === 'schedule'),
    post_action_reconciled: complete,
    follow_up_items: remaining,
    reply_decision: !complete || !parsedDecisionValid || !hasIndependentCustomerReply(decision)
      ? { replyMode: 'no_reply', text: '', confidence: 'high', safetyClass: 'no_send', grounding: 'authoritative_sheet',
        requiresRag: false, shouldCreateTask: remaining.length > 0 }
      : { ...decisionReply(decision), shouldCreateTask: remaining.length > 0 }
  };
  if (complete) verifiedRegistrationReplies.add(reconciled);
  return reconciled;
}

function gatewayReviewFollowUpItem({ decision = {}, job = {}, schedule = false, reason, receipt = null }) {
  const customerName = text(
    decision?.customer?.name
    || decision?.sheet_row_candidate?.customer_name
    || job?.customer_name
    || job?.customerName
    || '미확인 고객'
  ).slice(0, 120);
  const jobId = text(job?.jobId || job?.job_id || job?.id).trim();
  const receiptId = text(receipt?.receipt_id).trim();
  const status = text(receipt?.status).trim();
  const route = schedule ? 'schedule' : 'other';
  return {
    type: schedule ? 'schedule_check' : 'reply_needed',
    route,
    taskKey: `gateway:${route}:${jobId || 'unknown'}`,
    requiresHumanAction: true,
    actionFamily: schedule ? 'reservation_change' : 'none',
    businessKey: `gateway:${text(job.roomKey || job.room_key).trim() || jobId || 'unknown'}`,
    priority: schedule || status === 'failed' ? 'high' : 'normal',
    status: 'open',
    customer_name: customerName,
    title: schedule ? `${customerName} 스케줄 결과 사장 확인 필요` : `${customerName} Hermes 결과 확인 필요`,
    summary: text(reason).trim().slice(0, 1000) || 'Gateway 결과를 자동 적용할 수 없어 사람 확인이 필요합니다.',
    recommended_action: schedule
      ? '실패 단계와 최신 확인요청·계약·스케줄을 대조해 미완료 작업을 처리하세요. 적용된 작업은 재실행하지 마세요.'
      : '최신 카카오 대화와 Hermes 결과를 직접 확인한 뒤 답변 여부를 결정하세요.',
    suggested_reply_draft: text(decision?.suggested_reply_draft || decisionReply(decision).text).slice(0, 1000),
    evidence: [receiptId ? `receipt_id: ${receiptId}` : '', status ? `receipt_status: ${status}` : '', jobId ? `job_id: ${jobId}` : ''].filter(Boolean),
    blocking_reason: text(receipt?.error?.message || receipt?.error || reason).slice(0, 1000) || null,
    due_hint: 'now',
    alertLevel: 'none'
  };
}

function forceGatewayOwnerReviewDecision(decision = {}, { job, schedule, reason, receipt = null, authoritativeSheetResult = undefined, preserveIndependentReply = false } = {}) {
  const originalFollowUps = (Array.isArray(decision?.follow_up_items) ? decision.follow_up_items : []).map((item) => {
    if (!receipt || !item || typeof item !== 'object' || Array.isArray(item)) return item;
    const {
      authoritative_sheet_result: _agentAuthority,
      confirmation_receipt: _agentReceipt,
      trusted_confirmation_receipt: _agentTrustedReceipt,
      trusted_tool_receipts: _agentTrustedReceipts,
      ...withoutAgentAuthority
    } = item;
    return { ...withoutAgentAuthority, evidence: [] };
  });
  const hasScheduleFollowUp = originalFollowUps.some((item) => text(item?.route || item?.follow_up_route).trim() === 'schedule');
  const followUpItems = schedule && hasScheduleFollowUp
    ? originalFollowUps
    : [...originalFollowUps, gatewayReviewFollowUpItem({ decision, job, schedule, reason, receipt })];
  const {
    trusted_tool_receipts: _ignoredTrustedReceipts,
    tool_receipts: _ignoredToolReceipts,
    confirmation_receipt: _ignoredConfirmationReceipt,
    authoritative_sheet_result: _ignoredFinalAuthority,
    ...safeBase
  } = decision && typeof decision === 'object' && !Array.isArray(decision) ? decision : {};
  return {
    ...safeBase,
    classification: text(safeBase.classification).trim() || (schedule ? 'reservation' : 'human_review'),
    confidence: text(safeBase.confidence).trim() || 'low',
    should_write_to_sheet: false,
    owner_review_required: !preserveIndependentReply,
    safety_checks: {
      ...(safeBase.safety_checks && typeof safeBase.safety_checks === 'object' ? safeBase.safety_checks : {}),
      latest_customer_message_after_last_staff_reply:
        typeof safeBase?.safety_checks?.latest_customer_message_after_last_staff_reply === 'boolean'
          ? safeBase.safety_checks.latest_customer_message_after_last_staff_reply
          : true
    },
    follow_up_items: followUpItems,
    suggested_reply_draft: text(safeBase.suggested_reply_draft || decisionReply(safeBase).text),
    ...(authoritativeSheetResult !== undefined ? { authoritative_sheet_result: authoritativeSheetResult } : {}),
    reply_decision: preserveIndependentReply ? decisionReply(safeBase) : {
      ...decisionReply(safeBase),
      replyMode: 'draft_only',
      text: text(decisionReply(safeBase).text || safeBase.suggested_reply_draft),
      confidence: text(decisionReply(safeBase).confidence || safeBase.confidence).trim() || 'low',
      reason: text(reason).trim().slice(0, 1000) || 'Gateway safety gate requires owner review.',
      shouldCreateTask: true,
      safetyClass: 'no_send',
      grounding: schedule && receipt ? 'authoritative_sheet' : 'none',
      requiresRag: false,
      attachmentKeys: [],
      alreadyDelivered: false
    }
  };
}

function sheetResultFromTrustedReceipt(receipt) {
  if (!receipt) return null;
  const authoritative = receipt.authoritative_sheet_result;
  const incomplete = receipt.status === 'partial_success' || receipt.status === 'failed' || receipt.error !== null;
  if (authoritative && incomplete) {
    const receiptErrorType = text(receipt?.error?.type || (receipt.status === 'failed' ? 'confirmation_failed' : 'confirmation_partial')).trim();
    const receiptError = text(receipt?.error?.message || receipt.error || `confirmation receipt status: ${receipt.status}`).slice(0, 1000);
    return {
      ...authoritative,
      success: false,
      authoritative_success: authoritative.success === true,
      partial_success: receipt.status === 'partial_success',
      receipt_status: receipt.status,
      receipt_error: receipt.error,
      error_type: receiptErrorType,
      error: receiptError,
      results: Array.isArray(authoritative.results) ? authoritative.results : receipt.availability_report
    };
  }
  if (authoritative) return authoritative;
  if (incomplete) {
    return {
      success: false,
      error_type: text(receipt?.error?.type || 'confirmation_failed').trim() || 'confirmation_failed',
      error: text(receipt?.error?.message || receipt.error || `confirmation receipt status: ${receipt.status}`).slice(0, 1000),
      recoverable: false
    };
  }
  if (receipt.availability_report.length) {
    return { success: true, results: receipt.availability_report, source: 'trusted_confirmation_receipt' };
  }
  return null;
}

// Referral authorization is checked against original chat bubbles, never the
// model's copy of a message or its claimed sender.
function referralBubbleSide(message) {
  const {left,right,viewport_width:width} = message?.layout || {};
  if (message?.role === 'staff' || message?.role === 'customer') return message.role;
  if (![left,right,width].every(Number.isFinite) || width < 250) return null;
  if (right >= width-36 && left > width*0.5) return 'staff';
  if (left >= 0 && left <= 80 && right < width-38) return 'customer';
  return null;
}

const referralApprovalText = /소개\s*할인.{0,20}(?:적용\s*(?:해\s*)?(?:드리|하겠|할게)|반영\s*(?:해\s*)?(?:드리|하겠|할게))/;
const referralQuoteText = /견적(?:서)?[^.!?\n]{0,28}(?:보내|부탁|요청|받을|재발행)|(?:수정|재발행|재발송)[^.!?\n]{0,12}견적서/;

export function approvedReferralQuotePlan(decision, snapshot) {
  const plan = decision?.referral_quote_revision;
  const quote = decision?.price_quote;
  const evidence = snapshot?.navigation?.conversation_evidence;
  if (!plan || !quote || decision.document_requests != null || decision.statement_request != null
    || decisionReply(decision).alreadyDelivered===true || replyAttachmentKeys(decision).length
    || !['trade','request'].includes(quote.source)
    || !(quote.source === 'trade' ? /^\d{6}-\d{3}$/ : /^RQ-\d{6}-\d{3}$/).test(quote.id)
    || !evidence?.hint_matched || evidence.capture_integrity?.ok !== true
    || !/^live_kakao_dom/.test(evidence.source || '')) return null;
  const name = text(plan.referrer_name).normalize('NFKC').trim();
  if (!/^[가-힣]{2,8}$/.test(name)) return null;
  const messages = evidence.messages || [];
  const approvalAt = messages.findIndex(item => item.message_id === plan.staff_approval_message_id);
  const nameAt = messages.findIndex(item => item.message_id === plan.referrer_message_id);
  const requestAt = messages.findIndex(item => item.message_id === plan.quote_request_message_id);
  const staff = messages[approvalAt], named = messages[nameAt], request = messages[requestAt];
  if (nameAt < 0 || nameAt >= approvalAt || requestAt < 0
    || referralBubbleSide(staff) !== 'staff' || referralBubbleSide(named) !== 'customer'
    || referralBubbleSide(request) !== 'customer' || referralBubbleSide(messages.at(-1)) !== 'customer'
    || !referralApprovalText.test(staff.text) || /(?:확인되면|확인 후|불가|취소|미적용|안\s*됩니다|어렵)/.test(staff.text)
    || !referralQuoteText.test(request.text)) return null;
  const namedText = text(named.text).normalize('NFKC');
  const shortName = namedText.match(/^([가-힣]{2,8}?)\s*(?:님\s*)?(?:입니다|이요|이에요|이예요|예요)?[.!\s]*$/)?.[1];
  const askedForName = messages.slice(Math.max(0,nameAt-5),nameAt).some(item =>
    referralBubbleSide(item)==='staff' && /소개(?:자|해.{0,10}분).{0,18}(?:성함|이름)/.test(item.text));
  if (!(shortName===name && askedForName) && !(namedText.includes(name) && /소개|추천/.test(namedText))) return null;
  if (messages.slice(approvalAt+1).some(item => {
    const side = referralBubbleSide(item);
    return side === 'staff' ? /소개\s*할인|(?:수정|변경).{0,8}견적서.*(?:보냈|발송했|첨부했)/.test(item.text)
      : side === 'customer' && /(?:소개자|추천인).{0,18}(?:변경|정정|아니)|(?:할인|견적).{0,12}(?:빼|필요\s*없|취소)/.test(item.text);
  })) return null;
  return {quote:{source:quote.source,id:quote.id}, referrerName:name,staffApproval:staff.text};
}

function referralCustomerPhone(value) {
  let digits = String(value || '').replace(/\D/g,'');
  if (/^821[016789]\d{7,8}$/.test(digits)) digits='0'+digits.slice(2);
  if (/^1[016789]\d{7,8}$/.test(digits)) digits='0'+digits;
  return /^01[016789]\d{7,8}$/.test(digits) ? digits : '';
}

function referralQuotePeriodMatches(value, period) {
  const dates = [...String(value).matchAll(/(?:(20\d{2})[-./]\s*)?(\d{1,2})\s*[월./-]\s*(\d{1,2})(?:일)?\s*(오전|오후)?\s*(\d{1,2})\s*(?::\s*(\d{2})|시(?:\s*(\d{1,2})분)?)/g)];
  const parts = String(period).split(' ~ ');
  if (dates.length!==2 || parts.length!==2) return false;
  return dates.every(([,year,month,day,meridiem,hour,clockMinute,koreanMinute],i) => {
    const [date,time]=parts[i].split(' ');
    const h=Number(hour);
    const localHour=meridiem==='오후' && h<12 ? h+12 : meridiem==='오전' && h===12 ? 0 : h;
    return (!year || year===date?.slice(0,4)) && date?.slice(5)===`${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`
      && time===`${String(localHour).padStart(2,'0')}:${String(clockMinute||koreanMinute||0).padStart(2,'0')}`;
  });
}

function referralQuoteCustomerMatches(snapshot, calculation) {
  const name=text(calculation.customer).normalize('NFKC').trim();
  const phone=referralCustomerPhone(calculation.phone);
  return name.length>=2 && phone && snapshot.navigation.conversation_evidence.messages.some(item =>
    referralBubbleSide(item)==='customer' && text(item.text).normalize('NFKC').includes(name)
    && referralQuotePeriodMatches(item.text,calculation.period)
    && (text(item.text).match(/(?:\+?82\s*[-.]?\s*1|01)[016789][ -]?\d{3,4}[ -]?\d{4}/g)||[]).some(value=>referralCustomerPhone(value)===phone));
}

export async function applyApprovedReferralQuote({config,job,decision,plan,snapshot,assertFresh,
  readQuote=executeVillageReadOnlyLookup, lookupCustomer=lookupCustomerDbDiscountForRequest,
  wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
  const fetchImpl=config.fetchImpl || fetch;
  const read=()=>readQuote(config,{kind:'quote',quote:plan.quote});
  let verification=await read();
  let calculation=verification.calculations?.[0];
  if (verification.complete!==true || !calculation || !referralQuoteCustomerMatches(snapshot,calculation)
    || verifiedPricingIssue(verification,plan.quote)) throw Error('referral_quote_booking_not_verified');
  if (!calculation.payment.referralRate) {
    const matches=await lookupCustomer({customerName:plan.referrerName},config).catch(()=>null);
    const phones=[...new Set((matches?.matches||[]).filter(row=>row.name===plan.referrerName)
      .map(row=>referralCustomerPhone(row.phone)).filter(Boolean))];
    const knownPhone=!matches?.ambiguous && phones.length===1 ? phones[0] : '';
    const referredPhone=referralCustomerPhone(calculation.phone);
    if (knownPhone && knownPhone===referredPhone) throw Error('same_referral_customer');
    await assertFresh();
    let response;
    try {
      response=await fetchImpl(config.gasApiUrl || DEFAULT_GAS_API_URL,{method:'POST',headers:{'Content-Type':'text/plain'},
        body:JSON.stringify({action:'applyVerifiedReferralDiscount',key:config.sheetApiKey,verified:true,
          firstBookingId:plan.quote.id,referredPhone,referrerName:plan.referrerName,...(knownPhone?{referrerPhone:knownPhone}:{})}),
        signal:AbortSignal.timeout(25000)}).then(result=>result.json());
    } catch { /* A lost response is reconciled via the exact booking below. */ }
    verification=await read();
    calculation=verification.calculations?.[0];
    if (calculation?.payment?.referralRate!==5 && response?.error) throw Error('referral_record_rejected: '+text(response.error).slice(0,160));
  }
  if (verification.complete!==true || verifiedPricingIssue(verification,plan.quote)
    || calculation?.payment?.referralRate!==5 || !referralQuoteCustomerMatches(snapshot,calculation)) throw Error('referral_rate_not_verified');
  const total=verification.totalVatIncluded;
  const updated={...decision,price_quote:plan.quote,customer:{...(decision.customer||{}),name:calculation.customer},
    suggested_reply_draft:'',
    safety_checks:{...decision.safety_checks,latest_customer_message_after_last_staff_reply:true},
    reply_decision:{...decisionReply(decision),replyMode:'auto_send',confidence:'high',grounding:'authoritative_sheet',
      safetyClass:'sensitive_commitment',requiresRag:false,alreadyDelivered:false,attachmentKeys:[],
      text:`소개할인 5%를 반영한 수정 견적 금액은 부가세 포함 ${total.toLocaleString('ko-KR')}원입니다.`}};
  if (plan.quote.source==='trade') {
    const body=automaticQuoteRequest({decision:updated,verification,job});
    const deadline=Date.now()+45000;
    for (let attempt=0;attempt<15;attempt++) {
      await assertFresh();
      const remaining=deadline-Date.now();
      if (remaining<=0) throw Error('referral_contract_readback_pending');
      const check=await fetchImpl(config.documentApiBaseUrl,{method:'POST',headers:{'Content-Type':'text/plain'},
        body:JSON.stringify({...body,key:config.documentApiKey,automaticPricingDryRun:true}),signal:AbortSignal.timeout(Math.min(15000,remaining))})
        .then(result=>result.json());
      if (check.status==='VERIFIED' && check.dryRun===true && check.deliveryConfirmed===false && check.totalVatIncluded===total) return updated;
      if (!/장부 금액 불일치/.test(text(check.error)) || attempt===14) throw Error('referral_document_readback_failed: '+text(check.error).slice(0,160));
      await wait(2000);
    }
  }
  return updated;
}

export async function prepareKakaoGatewayDecision({
  config = {},
  job = {},
  turn,
  finalText = '',
  trustedToolReceipts = [],
  dependencies = {}
} = {}) {
  void config;
  void dependencies;
  const event = turn?.event;
  const internal = turn?.internal;
  const snapshot = internal?.snapshot;
  const jobId = text(job.jobId || job.job_id || job.id).trim();
  const roomKey = text(job.roomKey || job.room_key).trim();
  const roomRevision = Number(job.roomRevision ?? job.room_revision);
  const safetyFailures = [];
  let decision = null;
  let replyExecutionIntent = { requested: false };

  const exactTurn = event?.schema === 'village-kakao-gateway-event/v1'
    && snapshot?.schema === 'kakao-room-snapshot/v1'
    && jobId && roomKey && Number.isInteger(roomRevision) && roomRevision > 0
    && event.job_id === jobId && event.room_key === roomKey && event.room_revision === roomRevision
    && snapshot.jobId === jobId && snapshot.roomKey === roomKey && snapshot.roomRevision === roomRevision;
  if (!exactTurn) safetyFailures.push('stale_gateway_turn');
  if (exactTurn) trustedToolReceipts = effectiveRegisteredOperationReceipts(trustedToolReceipts,
    (receipt) => exactTrustedRegisteredReservationChangeReceipt(receipt, { jobId, roomKey, roomRevision }));

  if (exactTurn) {
    try {
      decision = extractJsonObject(finalText);
      replyExecutionIntent = {
        requested: (decisionReply(decision).replyMode || decisionReply(decision).reply_mode) === 'auto_send'
      };
    } catch {
      safetyFailures.push('malformed_gateway_final');
    }
  }
  if (decision) {
    // A native tool has already performed this exact turn's intake. FINAL is a
    // post-action report, never a second write request, even when it repeats true.
    const receiptsForIntake = Array.isArray(trustedToolReceipts) ? trustedToolReceipts : [];
    if (receiptsForIntake.length === 1
      && exactTrustedConfirmationReceipt(receiptsForIntake[0], {jobId,roomKey,roomRevision})
      && receiptsForIntake[0].status === 'ok' && receiptsForIntake[0].error === null
      && receiptsForIntake[0].authoritative_sheet_result?.success === true
      && !decision.staff_confirmed_mutation && !decision.customer_requested_pending_revision
      && !decision.confirmation_requests) {
      decision.should_write_to_sheet = false;
    }
    // FINAL may echo a tool result inside its input object. Results are never
    // authority: recover only the exact server-sealed input, with one exact receipt.
    const receipts = Array.isArray(trustedToolReceipts) ? trustedToolReceipts : [];
    if (receipts.length === 1) {
      const receipt = receipts[0];
      for (const [field, exactReceipt, authorizedInput] of [
        ['staff_confirmed_registration', exactTrustedConfirmedReservationCommitReceipt, trustedAuthorizedConfirmedRegistration],
        ['staff_confirmed_mutation', exactTrustedRegisteredReservationChangeReceipt, trustedAuthorizedRegisteredMutation]
      ]) {
        const input = decision[field];
        if (!input || typeof input !== 'object' || !exactReceipt(receipt, { jobId, roomKey, roomRevision })) continue;
        const sealed = authorizedInput(receipt, { roomRevision });
        const { commit_result: _commitResult, execution_result: _executionResult, ...withoutResult } = input;
        if (sealed && sameGatewayDecisionValue(withoutResult, sealed)) decision[field] = sealed;
      }
    }
    // A final no-write statement may describe a completed customer inquiry revision.
    // Validate its execution intent only against this turn's trusted receipt; the exact
    // target and before/after state are checked again below before accepting success.
    const customerRevisionReceipt = decision.customer_requested_pending_revision &&
      (Array.isArray(trustedToolReceipts) ? trustedToolReceipts : []).find(receipt =>
        exactTrustedConfirmationReceipt(receipt, {jobId,roomKey,roomRevision}) &&
        receipt.authoritative_sheet_result?.customer_requested_pending_revision);
    const validationDecision = customerRevisionReceipt && decision.should_write_to_sheet === false
      ? {...decision,should_write_to_sheet:true} : decision;
    // FINAL describes the post-write request. Only an exact durable before/after
    // receipt can translate that replacement ID back to the pre-write validator.
    if (validationDecision !== decision && customerRevisionReceipt.status === 'ok'
      && customerRevisionReceipt.error === null && exactCustomerPendingRevisionReadback(customerRevisionReceipt, decision)
      && sameGatewayDecisionValue(decision.existing_confirm_request_ids,
        [customerRevisionReceipt.authoritative_sheet_result.reqID])) {
      validationDecision.existing_confirm_request_ids = [decision.customer_requested_pending_revision.request_id];
    }
    const validation = validateAiDecisionContract(validationDecision, {
      roomRevision,
      roomSnapshot:snapshot
    });
    if (!validation.valid) safetyFailures.push('invalid_gateway_decision');
    if (decision.staff_confirmed_mutation && typeof decision.staff_confirmed_mutation === 'object') {
      const mutationValidation = validateStaffConfirmedMutation(decision.staff_confirmed_mutation, { roomRevision });
      if (!mutationValidation.valid) {
        safetyFailures.push('invalid_staff_confirmed_mutation');
        safetyFailures.push('invalid_gateway_decision');
      }
    }
    if (decision.staff_confirmed_registration && typeof decision.staff_confirmed_registration === 'object') {
      const registrationValidation = validateStaffConfirmedRegistration(
        decision.staff_confirmed_registration,
        { roomRevision }
      );
      if (!registrationValidation.valid) {
        safetyFailures.push('invalid_staff_confirmed_registration');
        safetyFailures.push('invalid_gateway_decision');
      }
    }
    decision = stripAgentSuppliedReceiptFields(decision);
    if (Object.hasOwn(decision, 'owner_case')) {
      decision.owner_case_context_status = internal?.ownerCaseContext?.status === 'available'
        ? 'available'
        : 'unavailable';
    }
  }

  const receiptCoordinates = { jobId, roomKey, roomRevision };
  const suppliedReceipts = Array.isArray(trustedToolReceipts) ? trustedToolReceipts : [];
  const exactConfirmationReceipts = exactTurn
    ? suppliedReceipts.filter((receipt) => exactTrustedConfirmationReceipt(receipt, receiptCoordinates))
    : [];
  const exactDocumentReceipts = exactTurn
    ? suppliedReceipts.filter((receipt) => exactTrustedDocumentReceipt(receipt, receiptCoordinates))
    : [];
  const exactRegisteredChangeReceipts = exactTurn
    ? suppliedReceipts.filter((receipt) => exactTrustedRegisteredReservationChangeReceipt(receipt, receiptCoordinates))
    : [];
  const exactConfirmedRegistrationReceipts = exactTurn
    ? suppliedReceipts.filter((receipt) => exactTrustedConfirmedReservationCommitReceipt(receipt, receiptCoordinates))
    : [];
  const exactReceipts = [
    ...exactConfirmationReceipts,
    ...exactDocumentReceipts,
    ...exactRegisteredChangeReceipts,
    ...exactConfirmedRegistrationReceipts
  ];
  if (suppliedReceipts.length !== exactReceipts.length) safetyFailures.push('invalid_trusted_receipt');
  const confirmationStage = exactConfirmationReceipts[0];
  const registeredStage = exactRegisteredChangeReceipts[0];
  const linkedRegisteredChange = suppliedReceipts.length === 2 && exactReceipts.length === 2
    && exactConfirmationReceipts.length === 1 && exactRegisteredChangeReceipts.length === 1
    && confirmationStage.status === 'ok' && confirmationStage.error === null
    && confirmationStage.authoritative_sheet_result?.success === true
    && extractSheetRequestId(confirmationStage.authoritative_sheet_result) === registeredStage.authorized_mutation?.request_id
    && (!confirmationStage.authoritative_sheet_result?.matchedRegisteredTradeId
      || confirmationStage.authoritative_sheet_result.matchedRegisteredTradeId === registeredStage.trade_id)
    && Boolean(confirmationStage.lease_id) && confirmationStage.lease_id === registeredStage.lease_id
    && Boolean(confirmationStage.operation_id) && Boolean(registeredStage.operation_id)
    && confirmationStage.operation_id !== registeredStage.operation_id
    && Date.parse(confirmationStage.created_at) <= Date.parse(registeredStage.created_at);
  const registrationGroup = suppliedReceipts.length === exactConfirmedRegistrationReceipts.length
    ? confirmedRegistrationGroup(exactConfirmedRegistrationReceipts, roomRevision) : null;
  if (!registrationGroup && !linkedRegisteredChange && exactReceipts.length > 1
    && exactReceipts.some((receipt) => !sameGatewayDecisionValue(receipt, exactReceipts[0]))) {
    safetyFailures.push('conflicting_trusted_receipts');
  }
  const trustedConfirmationReceipt = exactConfirmationReceipts[0] || null;
  const trustedDocumentReceipt = exactDocumentReceipts[0] || null;
  const trustedRegisteredChangeReceipt = exactRegisteredChangeReceipts[0] || null;
  const trustedConfirmedRegistrationReceipt = exactConfirmedRegistrationReceipts[0] || null;
  const trustedToolReceipt = registrationGroup?.at(-1).receipt || trustedConfirmedRegistrationReceipt
    || trustedRegisteredChangeReceipt || trustedConfirmationReceipt || trustedDocumentReceipt;
  const confirmedRegistrationReceiptSetValid = Boolean(trustedConfirmedRegistrationReceipt)
    && suppliedReceipts.length === 1
    && exactReceipts.length === 1
    && !safetyFailures.includes('invalid_trusted_receipt')
    && !safetyFailures.includes('conflicting_trusted_receipts');
  const authorizedRegistrationPresent = Boolean(trustedConfirmedRegistrationReceipt)
    && Object.hasOwn(trustedConfirmedRegistrationReceipt, 'authorized_registration');
  const authorizedConfirmedRegistration = confirmedRegistrationReceiptSetValid && authorizedRegistrationPresent
    ? trustedAuthorizedConfirmedRegistration(trustedConfirmedRegistrationReceipt, { roomRevision })
    : null;
  const registeredReceiptSetValid = Boolean(trustedRegisteredChangeReceipt)
    && ((suppliedReceipts.length === 1 && exactReceipts.length === 1) || linkedRegisteredChange)
    && !safetyFailures.includes('invalid_trusted_receipt')
    && !safetyFailures.includes('conflicting_trusted_receipts');
  const authorizedMutationPresent = Boolean(trustedRegisteredChangeReceipt)
    && Object.hasOwn(trustedRegisteredChangeReceipt, 'authorized_mutation');
  const authorizedRegisteredMutation = registeredReceiptSetValid && authorizedMutationPresent
    ? trustedAuthorizedRegisteredMutation(trustedRegisteredChangeReceipt, { roomRevision })
    : null;
  const modelMutation = decision?.staff_confirmed_mutation;
  const modelMutationValid = validateStaffConfirmedMutation(modelMutation, { roomRevision }).valid;
  if (!modelMutationValid && authorizedRegisteredMutation) {
    decision = { staff_confirmed_mutation: authorizedRegisteredMutation };
    for (const failure of ['malformed_gateway_final', 'invalid_gateway_decision', 'invalid_staff_confirmed_mutation']) {
      let index = safetyFailures.indexOf(failure);
      while (index >= 0) {
        safetyFailures.splice(index, 1);
        index = safetyFailures.indexOf(failure);
      }
    }
  }
  const modelRegistration = decision?.staff_confirmed_registration;
  if (!validateStaffConfirmedRegistration(modelRegistration, { roomRevision }).valid && authorizedConfirmedRegistration
    && isSealedInputProjection(modelRegistration, authorizedConfirmedRegistration)) {
    const completed = { ...decision, staff_confirmed_registration: authorizedConfirmedRegistration };
    // FINAL can report the exact completed RQ rather than its pre-commit intake.
    // Validate only a temporary intake view; never turn this into another write.
    const exactPostCommitReport = trustedConfirmedRegistrationReceipt.status === 'ok'
      && trustedConfirmedRegistrationReceipt.error === null
      && completed.should_write_to_sheet === false
      && completed.reservation_inquiry?.already_registered === true
      && sameGatewayDecisionValue(completed.existing_confirm_request_ids,
        [trustedConfirmedRegistrationReceipt.effective_request_id])
      && exactConfirmedRegistrationAuthoritativeReadback(trustedConfirmedRegistrationReceipt, authorizedConfirmedRegistration);
    const validationView = exactPostCommitReport ? {...completed,
      reservation_inquiry:{...completed.reservation_inquiry,already_registered:false},
      existing_confirm_request_ids:authorizedConfirmedRegistration.request_id === null
        ? [] : [authorizedConfirmedRegistration.request_id]} : completed;
    decision = validateAiDecisionContract(validationView, {roomRevision}).valid ? completed
      : { staff_confirmed_registration: authorizedConfirmedRegistration,
      reply_decision: {replyMode:'no_reply',text:'',safetyClass:'no_send',grounding:'staff_confirmation',
        confidence:'high',reason:'durable_registration_readback',requiresRag:false,shouldCreateTask:false} };
    for (const failure of ['malformed_gateway_final', 'invalid_gateway_decision', 'invalid_staff_confirmed_registration']) {
      let index = safetyFailures.indexOf(failure);
      while (index >= 0) {
        safetyFailures.splice(index, 1);
        index = safetyFailures.indexOf(failure);
      }
    }
  }
  const structuredConfirmedRegistration = decision?.staff_confirmed_registration?.target_scope === 'pending_request';
  const structuredRegisteredMutation = decision?.staff_confirmed_mutation?.target_scope === 'registered_trade';
  const structuredPendingMutation = decision?.staff_confirmed_mutation?.target_scope === 'pending_request';
  const structuredCustomerRevision = Boolean(decision?.customer_requested_pending_revision);
  const hasConfirmationBatchReceipt = trustedConfirmationReceipt?.authoritative_sheet_result?.batch === true;
  const structuredScheduleClaim = decision ? gatewayDecisionHasStructuredScheduleClaim(decision) : false;
  const parsedDecisionValid = decision && !safetyFailures.includes('invalid_gateway_decision');
  const originalReferralDecision=decision;
  const referralPlan=exactTurn && parsedDecisionValid && config.verifiedPricingAutoSendEnabled===true
    && verifiedPricingFreshJob(config,job) ? approvedReferralQuotePlan(decision,snapshot) : null;
  const structuredDocumentClaim = decision && !referralPlan ? gatewayDecisionHasStructuredDocumentClaim(decision,config) : false;

  let sheetResult = null;
  let sheetPayload = null;
  let reason = '';
  if (registrationGroup) {
    decision = reconcileConfirmedRegistrationGroup(decision, registrationGroup, job, parsedDecisionValid);
    if (!decision.post_action_reconciled) safetyFailures.push('confirmed_registration_group_incomplete');
    if (decision.reply_decision.replyMode === 'no_reply') replyExecutionIntent = { requested: false };
  } else if (hasConfirmationBatchReceipt) {
    const exactReceiptSet = suppliedReceipts.length === 1 && exactConfirmationReceipts.length === 1 &&
      !safetyFailures.includes('invalid_trusted_receipt') && !safetyFailures.includes('conflicting_trusted_receipts');
    const batch = reconcileConfirmationBatchReceipt({receipt:trustedConfirmationReceipt,decision,job,
      validateChildReadback:(childReceipt, authorized) => {
        if (!exactReceiptSet || !validateAiDecisionContract(authorized, {roomRevision,
          ...((authorized.customer_requested_pending_revision || authorized.inquiry_disposition === 'independent_rental')
            ? {roomSnapshot:snapshot} : {})}).valid) return false;
        if (authorized.customer_requested_pending_revision) return exactCustomerPendingRevisionReadback(childReceipt, authorized);
        if (authorized.staff_confirmed_mutation?.target_scope === 'pending_request') return exactPendingMutationAuthoritativeReadback(childReceipt, authorized);
        if (childReceipt.authoritative_sheet_result?.alreadyRegistered === true) return exactRegisteredInquiryReconciliation(childReceipt, authorized);
        return childReceipt.authoritative_sheet_result?.success === true &&
          /^RQ-\d{6}-\d{3}$/.test(extractSheetRequestId(childReceipt.authoritative_sheet_result));
      }});
    decision = batch.decision;
    sheetResult = batch.sheetResult;
    reason = batch.reason;
    safetyFailures.push(...batch.errors);
    if (!exactReceiptSet) safetyFailures.push('confirmation_batch_receipt_set_invalid');
    if (batch.valid && exactReceiptSet) {
      // Authorized child decisions and their durable results survive an omitted or
      // malformed final envelope. Never reconstruct another write from that envelope.
      for (const failure of ['malformed_gateway_final','invalid_gateway_decision']) {
        let index = safetyFailures.indexOf(failure);
        while (index >= 0) { safetyFailures.splice(index,1); index = safetyFailures.indexOf(failure); }
      }
    }
  } else if (structuredConfirmedRegistration) {
    const registration = decision.staff_confirmed_registration;
    if (!parsedDecisionValid) {
      reason = '직원 확정 예약등록의 typed 결정이 현재 방/리비전 계약을 충족하지 못했습니다.';
      decision = forceGatewayOwnerReviewDecision(decision || {}, {
        job, schedule: true, reason, receipt: trustedConfirmedRegistrationReceipt
      });
    } else if (!trustedConfirmedRegistrationReceipt) {
      safetyFailures.push('confirmed_registration_without_trusted_receipt');
      reason = '직원 확정 예약등록 결정이 있지만 채널에 영속화된 commit receipt가 없습니다.';
      decision = forceGatewayOwnerReviewDecision(decision || {}, { job, schedule: true, reason });
    } else if (!confirmedRegistrationReceiptSetValid) {
      safetyFailures.push('confirmed_registration_receipt_set_invalid');
      reason = '예약등록을 확정할 수 있는 durable receipt가 정확히 하나로 확정되지 않았습니다.';
      decision = forceGatewayOwnerReviewDecision(decision || {}, {
        job, schedule: true, reason, receipt: trustedConfirmedRegistrationReceipt
      });
    } else if (authorizedRegistrationPresent
      && (!authorizedConfirmedRegistration
        || !sameGatewayDecisionValue(authorizedConfirmedRegistration, registration))) {
      safetyFailures.push('trusted_confirmed_registration_authorization_contradiction');
      reason = '서버가 봉인한 예약등록 승인 객체가 유효하지 않거나 최종 typed 결정과 일치하지 않습니다.';
      decision = forceGatewayOwnerReviewDecision(decision || {}, {
        job, schedule: true, reason, receipt: trustedConfirmedRegistrationReceipt
      });
    } else if (trustedConfirmedRegistrationReceipt.status === 'ok'
      && trustedConfirmedRegistrationReceipt.error === null
      && exactConfirmedRegistrationAuthoritativeReadback(trustedConfirmedRegistrationReceipt, registration)) {
      decision = forceConfirmedRegistrationSuccess(decision, trustedConfirmedRegistrationReceipt);
    } else {
      if (trustedConfirmedRegistrationReceipt.status === 'ok') {
        safetyFailures.push('trusted_confirmed_registration_readback_contradiction');
        reason = '예약등록 receipt는 성공이지만 exact 요청·전체 장비·기간·거래 readback이 typed 결정과 일치하지 않습니다.';
      } else {
        safetyFailures.push('trusted_confirmed_registration_failed');
        reason = '직원 확정 예약등록이 차단·실패·부분 적용되어 사람 확인이 필요합니다.';
      }
      decision = forceGatewayOwnerReviewDecision(decision || {}, {
        job, schedule: true, reason, receipt: trustedConfirmedRegistrationReceipt
      });
      decision.trusted_confirmed_reservation_commit_receipt = trustedConfirmedRegistrationReceipt;
    }
  } else if (trustedConfirmedRegistrationReceipt) {
    if (authorizedRegistrationPresent && !authorizedConfirmedRegistration) {
      safetyFailures.push('trusted_confirmed_registration_authorization_invalid');
    }
    safetyFailures.push('trusted_confirmed_registration_decision_contradiction');
    reason = '영속화된 예약등록 receipt와 일치하는 final typed 승인 결정이 없습니다.';
    decision = forceGatewayOwnerReviewDecision(decision || {}, {
      job, schedule: true, reason, receipt: trustedConfirmedRegistrationReceipt
    });
    decision.trusted_confirmed_reservation_commit_receipt = trustedConfirmedRegistrationReceipt;
  } else if (structuredRegisteredMutation) {
    const mutation = decision.staff_confirmed_mutation;
    if (!parsedDecisionValid) {
      reason = '직원 확정 등록예약 변경의 typed 결정이 현재 방/리비전 계약을 충족하지 못했습니다.';
      decision = forceRegisteredMutationOwnerReview(decision || {}, {
        job, receipt: trustedRegisteredChangeReceipt, reason
      });
    } else if (!trustedRegisteredChangeReceipt) {
      safetyFailures.push('registered_change_without_trusted_receipt');
      reason = '직원 확정 등록예약 변경이 있지만 채널에 영속화된 registered-change receipt가 없습니다.';
      decision = forceRegisteredMutationOwnerReview(decision || {}, { job, reason });
    } else if (!registeredReceiptSetValid) {
      safetyFailures.push('registered_change_receipt_set_invalid');
      reason = '등록예약 변경을 확정할 수 있는 durable receipt가 정확히 하나로 확정되지 않았습니다.';
      decision = forceRegisteredMutationOwnerReview(decision || {}, {
        job, receipt: trustedRegisteredChangeReceipt, reason
      });
    } else if (authorizedMutationPresent
      && (!authorizedRegisteredMutation
        || !sameGatewayDecisionValue(authorizedRegisteredMutation, mutation))) {
      safetyFailures.push('trusted_registered_change_authorization_contradiction');
      reason = '서버가 봉인한 등록예약 변경 mutation이 유효하지 않거나 최종 typed 결정과 일치하지 않습니다.';
      decision = forceRegisteredMutationOwnerReview(decision || {}, {
        job, receipt: trustedRegisteredChangeReceipt, reason
      });
    } else if (trustedRegisteredChangeReceipt.trade_id !== mutation.trade_id
      || trustedRegisteredChangeReceipt.mutation_kind !== mutation.kind) {
      safetyFailures.push('trusted_registered_change_decision_contradiction');
      reason = '영속화된 등록예약 변경 receipt의 거래 또는 변경 종류가 최종 typed 결정과 일치하지 않습니다.';
      decision = forceRegisteredMutationOwnerReview(decision || {}, {
        job, receipt: trustedRegisteredChangeReceipt, reason
      });
    } else if (trustedRegisteredChangeReceipt.status === 'ok'
      && exactRegisteredMutationAuthoritativeReadback(trustedRegisteredChangeReceipt, mutation)) {
      decision = forceRegisteredMutationSuccess(decision, trustedRegisteredChangeReceipt);
    } else {
      if (trustedRegisteredChangeReceipt.status === 'ok') {
        safetyFailures.push('trusted_registered_change_readback_contradiction');
        reason = '등록예약 변경 receipt는 성공이지만 권위 있는 readback이 typed desired-after 상태와 일치하지 않습니다.';
      } else {
        safetyFailures.push('trusted_registered_change_failed');
        reason = '등록예약 변경이 차단·실패·부분 적용되어 즉시 사장 확인이 필요합니다.';
      }
      decision = forceRegisteredMutationOwnerReview(decision || {}, {
        job, receipt: trustedRegisteredChangeReceipt, reason
      });
    }
  } else if (trustedRegisteredChangeReceipt) {
    if (authorizedMutationPresent && !authorizedRegisteredMutation) {
      safetyFailures.push('trusted_registered_change_authorization_invalid');
    }
    safetyFailures.push('trusted_registered_change_decision_contradiction');
    reason = '영속화된 등록예약 변경 receipt와 일치하는 final typed mutation이 없습니다.';
    decision = forceRegisteredMutationOwnerReview(decision || {}, {
      job, receipt: trustedRegisteredChangeReceipt, reason
    });
  } else if (structuredPendingMutation) {
    if (!parsedDecisionValid) {
      reason = '직원 확정 pending RQ typed 결정이 현재 방/리비전 계약을 충족하지 못했습니다.';
      decision = forceGatewayOwnerReviewDecision(decision || {}, { job, schedule: true, reason });
    } else if (exactConfirmationReceipts.length > 1
      || exactReceipts.length > 1
      || safetyFailures.includes('invalid_trusted_receipt')
      || safetyFailures.includes('conflicting_trusted_receipts')) {
      safetyFailures.push('pending_change_receipt_set_invalid');
      reason = '직원 확정 pending RQ 변경을 확정할 수 있는 exact confirmation receipt가 단 하나로 확정되지 않았습니다.';
      decision = forceGatewayOwnerReviewDecision(decision || {}, { job, schedule: true, reason });
    } else if (!trustedConfirmationReceipt) {
      safetyFailures.push('pending_change_without_trusted_receipt');
      reason = '직원 확정 pending RQ 변경이 있지만 채널에 영속화된 confirmation receipt가 없습니다.';
      decision = forceGatewayOwnerReviewDecision(decision || {}, { job, schedule: true, reason });
    } else if (trustedConfirmationReceipt.status === 'ok'
      && trustedConfirmationReceipt.error === null
      && exactPendingMutationAuthoritativeReadback(trustedConfirmationReceipt, decision)) {
      decision = forcePendingMutationSuccess(decision, trustedConfirmationReceipt);
    } else {
      sheetResult = sheetResultFromTrustedReceipt(trustedConfirmationReceipt);
      if (trustedConfirmationReceipt.status === 'ok') {
        safetyFailures.push('trusted_pending_change_readback_contradiction');
        reason = '직원 확정 pending RQ receipt는 성공이지만 exact request/plan/readback이 typed 결정과 일치하지 않습니다.';
      } else {
        safetyFailures.push('trusted_pending_change_failed');
        reason = '직원 확정 pending RQ 변경이 실패 또는 부분 실패하여 사장 확인이 필요합니다.';
      }
      decision = forceGatewayOwnerReviewDecision(decision || {}, {
        job, schedule: true, reason, receipt: trustedConfirmationReceipt,
        authoritativeSheetResult: trustedConfirmationReceipt.authoritative_sheet_result
      });
      decision.trusted_confirmation_receipt = trustedConfirmationReceipt;
    }
  } else if (structuredCustomerRevision) {
    sheetResult = sheetResultFromTrustedReceipt(trustedConfirmationReceipt);
    const exactReceiptSet = suppliedReceipts.length === 1 && exactConfirmationReceipts.length === 1 &&
      !safetyFailures.includes('invalid_trusted_receipt') && !safetyFailures.includes('conflicting_trusted_receipts');
    const reconciled = parsedDecisionValid && exactReceiptSet && trustedConfirmationReceipt.status === 'ok' &&
      trustedConfirmationReceipt.error === null && exactCustomerPendingRevisionReadback(trustedConfirmationReceipt, decision);
    if (!reconciled) safetyFailures.push(trustedConfirmationReceipt?.status === 'ok'
      ? 'trusted_customer_revision_readback_contradiction' : 'trusted_customer_revision_failed');
    reason = reconciled
      ? '고객 요청에 따라 기존 문의를 교체했고 최종 장비·기간을 확인했습니다. 대기 문의의 가용 결과를 검토하세요.'
      : '고객 문의 수정의 정확한 교체 대상·결과를 검증하지 못해 현재 문의 상태 확인이 필요합니다. 변경을 재실행하지 마세요.';
    decision = forceGatewayOwnerReviewDecision(decision || {}, {job,schedule:true,reason,receipt:trustedConfirmationReceipt,
      authoritativeSheetResult:trustedConfirmationReceipt?.authoritative_sheet_result,
      preserveIndependentReply:reconciled && safetyFailures.length === 0 && hasIndependentCustomerReply(decision)});
    decision.post_action_reconciled = reconciled;
    if (reconciled) decision.customer_pending_revision_readback = trustedConfirmationReceipt.authoritative_sheet_result.customer_requested_pending_revision;
    if (trustedConfirmationReceipt) decision.trusted_confirmation_receipt = trustedConfirmationReceipt;
  } else if (trustedConfirmationReceipt?.authoritative_sheet_result?.alreadyRegistered === true) {
    sheetResult = sheetResultFromTrustedReceipt(trustedConfirmationReceipt);
    const reconciled = parsedDecisionValid && suppliedReceipts.length === 1 && exactConfirmationReceipts.length === 1 &&
      !safetyFailures.includes('invalid_trusted_receipt') && !safetyFailures.includes('conflicting_trusted_receipts') &&
      trustedConfirmationReceipt.status === 'ok' && trustedConfirmationReceipt.error === null &&
      exactRegisteredInquiryReconciliation(trustedConfirmationReceipt, decision);
    if (reconciled) {
      decision = forceRegisteredInquiryReconciliationSuccess(decision, trustedConfirmationReceipt);
    } else {
      safetyFailures.push('trusted_registered_reconciliation_contradiction');
      reason = '기존 등록 거래 재확인 결과가 현재 요청 장비·수량·기간과 일치하지 않습니다. 신규 문의 생성 없이 등록 상태를 확인하세요.';
      decision = forceGatewayOwnerReviewDecision(decision || {}, {job,schedule:true,reason,receipt:trustedConfirmationReceipt,
        authoritativeSheetResult:trustedConfirmationReceipt.authoritative_sheet_result});
      decision.post_action_reconciled = false;
    }
  } else if (trustedConfirmationReceipt) {
    sheetResult = sheetResultFromTrustedReceipt(trustedConfirmationReceipt);
    const receiptFailed = trustedConfirmationReceipt.status === 'failed' || trustedConfirmationReceipt.error !== null;
    const report = buildSheetAvailabilityReport(sheetResult, null);
    const independentReply = parsedDecisionValid && hasIndependentCustomerReply(decision);
    const postActionValidation = independentReply ? {valid:true,errors:[]} : parsedDecisionValid
      ? validateAiPostActionDecisionContract(decision, report || {})
      : { valid: false, errors: ['invalid base decision'] };
    const finalAuthority = decision?.authoritative_sheet_result;
    if (!postActionValidation.valid
      || (finalAuthority && !sameGatewayDecisionValue(finalAuthority, trustedConfirmationReceipt.authoritative_sheet_result))) {
      safetyFailures.push('trusted_receipt_decision_contradiction');
    }
    if (receiptFailed) safetyFailures.push('trusted_confirmation_failed');
    reason = receiptFailed
      ? '권위 있는 확인요청 작업이 실패 또는 부분 실패하여 사장 확인이 필요합니다.'
      : '권위 있는 확인요청 결과는 사장 확인 후에만 고객에게 안내할 수 있습니다.';
    // Review applies to the schedule result; it does not veto an independently
    // grounded answer. Its own authoritative verification still runs before send.
    const preserveIndependentReply = !receiptFailed && independentReply && exactTurn && safetyFailures.length === 0;
    decision = forceGatewayOwnerReviewDecision(decision || {}, {
      job, schedule: true, reason, receipt: trustedConfirmationReceipt,
      authoritativeSheetResult: trustedConfirmationReceipt.authoritative_sheet_result, preserveIndependentReply
    });
    decision.post_action_reconciled = !receiptFailed && !safetyFailures.includes('trusted_receipt_decision_contradiction');
    decision.trusted_confirmation_receipt = trustedConfirmationReceipt;
  } else if (trustedDocumentReceipt) {
    const authoritativeDocumentResult = trustedDocumentReceipt.authoritative_document_result;
    const receiptFailed = trustedDocumentReceipt.status !== 'ok' || trustedDocumentReceipt.error !== null
      || !authoritativeDocumentResult
      || authoritativeDocumentResult.status !== 'OK'
      || text(authoritativeDocumentResult.tradeID).trim() !== text(trustedDocumentReceipt.trade_id).trim()
      || text(authoritativeDocumentResult.taxMode).trim() !== text(trustedDocumentReceipt.tax_mode).trim()
      || !text(authoritativeDocumentResult.pdfUrl).trim();
    if (receiptFailed) {
      safetyFailures.push('trusted_document_failed');
      reason = '권위 있는 견적서 발송 작업이 실패하여 사장 확인이 필요합니다.';
      decision = forceGatewayOwnerReviewDecision(decision || {}, {
        job, schedule: false, reason, receipt: trustedDocumentReceipt
      });
    } else {
      decision = {
        ...decision,
        owner_review_required: false,
        follow_up_items: (Array.isArray(decision?.follow_up_items) ? decision.follow_up_items : [])
          .filter((item) => !(text(item?.route || item?.follow_up_route).trim() === 'document'
            && text(item?.type).trim() === 'quote_send')),
        trusted_document_receipt: trustedDocumentReceipt
      };
    }
  } else if (structuredScheduleClaim) {
    safetyFailures.push('authoritative_claim_without_trusted_receipt');
    reason = '구조화된 스케줄 주장이 있지만 채널에 영속화된 권위 있는 확인요청 receipt가 없습니다.';
    decision = forceGatewayOwnerReviewDecision(decision || {}, { job, schedule: true, reason });
  } else if (structuredDocumentClaim) {
    safetyFailures.push('document_execution_without_trusted_receipt');
    reason = '구조화된 견적서 발송 업무가 있지만 채널에 영속화된 권위 있는 document receipt가 없습니다.';
    decision = forceGatewayOwnerReviewDecision(decision || {}, { job, schedule: false, reason });
  } else if (!parsedDecisionValid || !exactTurn || safetyFailures.includes('invalid_trusted_receipt')) {
    reason = safetyFailures.includes('stale_gateway_turn')
      ? 'Gateway 결과가 현재 작업과 동일한 방/리비전/스냅샷에 속하지 않습니다.'
      : 'Hermes Gateway 최종 JSON을 안전하게 검증할 수 없습니다.';
    decision = forceGatewayOwnerReviewDecision(decision || {}, { job, schedule: false, reason });
  }

  const referralEligible=referralPlan && safetyFailures.length===0 && !trustedDocumentReceipt
    && !originalReferralDecision.owner_review_required && !decision.owner_review_required
    && !hasRecentSentAutoReply(config,buildRoomReplyDedupeKey({decision,job,replyText:referralPlan.staffApproval}),
      {keyField:'roomReplyKey',windowMs:7*24*60*60*1000});
  let approvedReferralPlan=null;
  if (referralEligible) {
    const tasks=(originalReferralDecision.follow_up_items||[]).filter(item=>item?.type==='quote_send' && item.businessKey===referralPlan.quote.id);
    if (tasks.length===1 && !decision.follow_up_items?.some(item=>item.type==='quote_send')) {
      decision={...decision,follow_up_items:[...(decision.follow_up_items||[]),...tasks]};
    }
    if (tasks.length===1 && (decision.follow_up_items||[]).filter(item=>item.type==='quote_send').length===1) {
      replyExecutionIntent={requested:true};
      approvedReferralPlan=referralPlan;
    }
  }

  const baseFollowUpRows = hasConfirmationBatchReceipt ? buildFollowUpRows(decision, job) : [
    ...buildFollowUpRows(decision, job),
    ...buildSheetFailureFollowUpRows(decision, job, sheetResult, sheetPayload)
  ];
  let availabilityAwareRows = hasConfirmationBatchReceipt ? baseFollowUpRows : enrichFollowUpRowsWithSheetAvailability(
    baseFollowUpRows,
    sheetResult,
    sheetPayload,
    decision,
    job
  );
  if (!availabilityAwareRows.length && decision?.owner_review_required === true) {
    const scheduleReview = Boolean(
      trustedConfirmationReceipt
      || trustedRegisteredChangeReceipt
      || trustedConfirmedRegistrationReceipt
      || structuredScheduleClaim
    );
    const fallbackDecision = {
      ...decision,
      safety_checks: {
        ...(decision.safety_checks && typeof decision.safety_checks === 'object' ? decision.safety_checks : {}),
        latest_customer_message_after_last_staff_reply: true
      },
      follow_up_items: [gatewayReviewFollowUpItem({
        decision,
        job,
        schedule: scheduleReview,
        reason,
        receipt: trustedToolReceipt
      })]
    };
    availabilityAwareRows = enrichFollowUpRowsWithSheetAvailability(
      buildFollowUpRows(fallbackDecision, job),
      sheetResult,
      sheetPayload,
      fallbackDecision,
      job
    );
  }
  return {
    status: 'ai_prepared',
    snapshot,
    decision,
    sheetResult,
    sheetPayload,
    customerDbDiscountLookup: null,
    discountPatchResult: null,
    existingRequestResult: null,
    postActionResult: trustedToolReceipt ? {
      skipped: true,
      reason: 'completed_inside_native_gateway_turn',
      receipt_id: trustedToolReceipt.receipt_id,
      status: trustedToolReceipt.status
    } : null,
    availabilityAwareRows,
    hermesAttempts: 1,
    hermesRecovered: false,
    hermesOutputTail: text(finalText).slice(-4000),
    postActionOutputTail: '',
    trustedToolReceipt,
    replyExecutionIntent,
    ...(approvedReferralPlan ? {referralPlan:approvedReferralPlan} : {}),
    gatewaySafetyFailures: Array.from(new Set(safetyFailures)),
    timings: {}
  };
}

export async function prepareKakaoDecisionFromSnapshot({
  config,
  job,
  capture,
  dryRun = false,
  fakeDecisionPath = '',
  reportHandoffPhase = () => {},
  signal = null
} = {}) {
  const snapshot = capture?.snapshot;
  if (!snapshot || snapshot.schema !== 'kakao-room-snapshot/v1') throw new Error('immutable Kakao room snapshot is required');
  const timings = createWorkerTimingRecorder();
  // 종결 인사 여부는 코드가 아니라 AI가 판단한다. DOM 휴리스틱 분류는 조기 반환
  // 대신 프롬프트 힌트(TERMINAL_ACK_HINT)로만 전달된다 (2026-08-19 AI-first 재설계).
  const freshnessGuard = createJobFreshnessGuard({
    bridgeUrl: config.bridgeUrl,
    roomKey: job.roomKey || job.room_key || '',
    roomRevision: job.roomRevision || job.room_revision || 0,
    jobLogPath: config.jobLogPath,
    jobId: job.jobId || job.id || '',
    detectedAt: job.detectedAt || job.detected_at || job.lastEventAt || '',
    pollIntervalMs: config.freshnessPollMs,
    fetchImpl: config.fetchImpl || fetch,
    signal
  });
  try {
    const { event, internal } = await buildKakaoGatewayTurn({
      config,
      job,
      capture,
      signal,
      dependencies: { gatewayConfirmationToolAvailable: false },
      freshnessGuard
    });
    const { lookupContext, ragContext, brainContext } = internal;
    timings.mark('lookup');
    const prompt = event.prompt;
    if (dryRun) {
      return { status: 'dry_run', snapshot, job: summarizeJob(job), lookupContext, ragContext, brainContext, prompt, timings: timings.snapshot() };
    }

    let decision;
    let hermesOutput = '';
    let hermesAttempts = 0;
    let hermesRecovered = false;
    if (fakeDecisionPath) {
      decision = JSON.parse(fs.readFileSync(fakeDecisionPath, 'utf8'));
    } else {
      reportHandoffPhase('initial_hermes_in_flight');
      let hermesDecision;
      try {
        hermesDecision = await runHermesDecision(prompt, config, {
          signal: freshnessGuard.signal,
          validateDecisionImpl: (candidate) => validateAiDecisionContract(candidate)
        });
      } finally {
        reportHandoffPhase('initial_hermes_finished');
      }
      hermesOutput = hermesDecision.hermesOutput;
      decision = hermesDecision.decision;
      hermesAttempts = hermesDecision.attempts;
      hermesRecovered = hermesDecision.recovered;
    }
    timings.mark('hermes');
    await freshnessGuard.checkNow();
    freshnessGuard.throwIfSuperseded();

    reportHandoffPhase('sheet_mutation_boundary');
    let confirmationState = null;
    await executeVillageConfirmationRequest({
      config,
      job,
      roomRevision: job.roomRevision || job.room_revision || 0,
      decision,
      dependencies: {
        freshnessGuard,
        onExecutionState: (state) => { confirmationState = state; }
      },
      signal: freshnessGuard.signal
    });
    confirmationState ||= {
      decision,
      sheetResult: null,
      sheetPayload: null,
      customerDbDiscountLookup: null,
      discountPatchResult: null,
      existingRequestResult: null,
      authoritativeSheetResult: null,
      availabilityReport: null
    };
    decision = confirmationState.decision;
    const {
      sheetResult,
      sheetPayload,
      customerDbDiscountLookup,
      discountPatchResult,
      existingRequestResult,
      authoritativeSheetResult,
      availabilityReport
    } = confirmationState;
    let postActionResult = null;
    let postActionOutputTail = '';
    if (availabilityReport) {
      if (fakeDecisionPath) {
        decision = suppressDecisionForUnreconciledSheetResult(decision, availabilityReport);
        postActionResult = {
          skipped: true,
          reason: 'fake_decision_path_has_no_post_action_ai',
          report: availabilityReport.payload
        };
      } else {
        try {
          reportHandoffPhase('post_action_hermes_in_flight');
          let reconciliation;
          try {
            reconciliation = await runHermesPostActionDecision({
              config,
              job,
              initialDecision: decision,
              sheetResult: authoritativeSheetResult,
              sheetPayload
            }, { signal: freshnessGuard.signal });
          } finally {
            reportHandoffPhase('post_action_hermes_finished');
          }
          decision = reconciliation.decision;
          hermesAttempts += Number(reconciliation.attempts || 0);
          hermesRecovered = hermesRecovered || reconciliation.recovered === true;
          postActionOutputTail = text(reconciliation.hermesOutput).slice(-4000);
          postActionResult = {
            skipped: false,
            attempts: reconciliation.attempts,
            recovered: reconciliation.recovered,
            report: availabilityReport.payload
          };
        } catch (error) {
          decision = suppressDecisionForUnreconciledSheetResult(decision, availabilityReport);
          postActionResult = {
            skipped: false,
            error: error.message.slice(0, 1000),
            report: availabilityReport.payload
          };
        }
      }
    }
    timings.mark('sheetAndReconciliation');
    await freshnessGuard.checkNow();
    freshnessGuard.throwIfSuperseded();
    if (Object.hasOwn(decision, 'owner_case')) {
      decision.owner_case_context_status = internal?.ownerCaseContext?.status === 'available'
        ? 'available'
        : 'unavailable';
    }
    const baseFollowUpRows = [
      ...buildFollowUpRows(decision, job),
      ...buildSheetFailureFollowUpRows(decision, job, sheetResult, sheetPayload)
    ];
    const availabilityAwareRows = enrichFollowUpRowsWithSheetAvailability(
      baseFollowUpRows,
      authoritativeSheetResult,
      sheetPayload,
      decision,
      job
    );
    return {
      status: 'ai_prepared',
      snapshot,
      decision,
      sheetResult,
      sheetPayload,
      customerDbDiscountLookup,
      discountPatchResult,
      existingRequestResult,
      postActionResult,
      availabilityAwareRows,
      hermesAttempts,
      hermesRecovered,
      hermesOutputTail: hermesOutput.slice(-4000),
      postActionOutputTail,
      timings: timings.snapshot()
    };
  } catch (error) {
    if (/superseded_by_newer_room_event/.test(String(error?.message || error || ''))) {
      return { status: 'superseded_by_newer_room_event', snapshot, superseded: true, timings: timings.snapshot() };
    }
    throw error;
  } finally {
    freshnessGuard.stop();
  }
}

export function kakaoConversationStillCurrent(previous, fresh) {
  if (!previous || !fresh || previous.roomKey !== fresh.roomKey || previous.roomRevision !== fresh.roomRevision) return false;
  if (previous.evidenceHash === fresh.evidenceHash) return true;
  const before = previous.navigation?.conversation_evidence;
  const after = fresh.navigation?.conversation_evidence;
  if (before?.hint_matched !== true || after?.hint_matched !== true) return false;
  const oldMessages = before.messages || [];
  const newMessages = after.messages || [];
  if (!oldMessages.length || !newMessages.length) return false;
  const [shorter,longer] = oldMessages.length <= newMessages.length
    ? [oldMessages,newMessages] : [newMessages,oldMessages];
  // Panel/popup titles, layout, read dividers and DOM ordinals are presentation.
  // The shorter viewport must match exactly one suffix of the longer history.
  // Older history may enter/leave the viewport; latest messages must stay equal.
  const matches = [];
  for (let offset = 0; offset <= longer.length - shorter.length; offset += 1) {
    if (shorter.every((message,index) => {
      const current = longer[offset + index];
      return message.text === current.text && message.text_hash === current.text_hash
        && (message.role === current.role || message.role === 'unknown' || current.role === 'unknown');
    })) matches.push(offset);
  }
  return matches.length === 1 && matches[0] + shorter.length === longer.length;
}

export async function applyPreparedKakaoDecision({ config, job, prepared, dryRun = false, dependencies = {}, signal = null } = {}) {
  if (!prepared || !prepared.snapshot) throw new Error('prepared Kakao decision is required');
  if (dryRun || prepared.status !== 'ai_prepared') {
    return {
      prepared,
      autoReplyResult: prepared.autoReplyResult || { attempted: false, sent: false, reason: prepared.status || 'not_prepared' }
    };
  }
  // Freshness before customer delivery must not cancel already executed
  // internal work or its unresolved follow-up when there is no delivery intent.
  if (prepared.replyExecutionIntent?.requested === false) {
    return { prepared, autoReplyResult: { attempted: false, sent: false, reason: 'no_auto_reply_intent' } };
  }
  const freshnessGuard = createJobFreshnessGuard({
    bridgeUrl: config.bridgeUrl,
    roomKey: job.roomKey || job.room_key || '',
    roomRevision: job.roomRevision || job.room_revision || 0,
    jobLogPath: config.jobLogPath,
    jobId: job.jobId || job.id || '',
    detectedAt: job.detectedAt || job.detected_at || job.lastEventAt || '',
    pollIntervalMs: config.freshnessPollMs,
    fetchImpl: config.fetchImpl || fetch,
    signal
  });
  let navigationContext = null;
  let closeResult = null;
  let result = null;
  const openTargetChat = dependencies.openTargetChat || openKakaoTargetChatFromList;
  const sendReply = dependencies.sendReply || maybeAutoSendReply;
  const closeNavigation = dependencies.closeNavigation || closeCapturedKakaoNavigation;
  try {
    freshnessGuard.throwIfSuperseded();
    await freshnessGuard.checkNow();
    freshnessGuard.throwIfSuperseded();
    const quoteIntent = Boolean(prepared.decision?.price_quote || prepared.decision?.document_requests?.length ||
      prepared.decision?.follow_up_items?.some(item => item.type === 'quote_send' && item.status === 'open'));
    let freshSnapshot;
    let recaptured = false;
    for (;;) {
      if (config.openTargetChat) {
        navigationContext = await openTargetChat(job, {
          cuaDriverCommand: config.cuaDriverCommand,
          controlMode: config.workerControlMode,
          cuaMinIdleSeconds: config.cuaMinIdleSeconds,
          allowSearch: config.searchTargetChat
        }).catch(error => ({status:'navigation_failed',reason:error.message.slice(0,500)}));
      }
      freshSnapshot = createImmutableKakaoRoomSnapshot({job,navigationContext});
      const observed = freshSnapshot.navigation.conversation_evidence;
      const incomplete = !observed.messages.length || observed.capture_integrity?.ok === false;
      if ((!quoteIntent || !incomplete) && kakaoConversationStillCurrent(prepared.snapshot,freshSnapshot)) break;
      // Repeat a read only, before any send. A changed message, mismatched
      // room or superseded job must never be retried into a send.
      const transient = !observed.messages.length && (!observed.title || observed.hint_matched);
      if (quoteIntent && config.openTargetChat && transient && !recaptured) {
        recaptured = true;
        if (navigationContext) await closeNavigation(config,navigationContext);
        navigationContext = null;
        await freshnessGuard.checkNow();
        freshnessGuard.throwIfSuperseded();
        continue;
      }
      result = {
        prepared, freshSnapshot, snapshotChanged:true,
        autoReplyResult: { attempted:false, sent:false, reason:'kakao_snapshot_changed_before_send',
          ...(quoteIntent ? {quoteReadback:incomplete?'capture_incomplete':'conversation_changed',recaptured} : {}) },
        closeResult
      };
      return result;
    }

    await freshnessGuard.checkNow();
    freshnessGuard.throwIfSuperseded();
    const replyDependencies = {
      revalidatedSnapshot: freshSnapshot,
      assertFreshBeforeSend: async () => {
        await freshnessGuard.checkNow();
        freshnessGuard.throwIfSuperseded();
      }
    };
    if (prepared.referralPlan && prepared.sheetResult?.success !== false) {
      try {
        const updated=await (dependencies.applyApprovedReferralQuote || applyApprovedReferralQuote)({
          config,job,decision:prepared.decision,plan:prepared.referralPlan,snapshot:freshSnapshot,
          assertFresh:replyDependencies.assertFreshBeforeSend
        });
        prepared={...prepared,decision:updated};
      } catch (error) {
        if (text(error.message).includes('superseded_by_newer_room_event')) throw error;
        result={prepared,freshSnapshot,autoReplyResult:{attempted:false,sent:false,reason:text(error.message).slice(0,200)},closeResult};
        return result;
      }
    }
    const autoReplyResult = prepared.sheetResult?.success === false
      ? (prepared.sheetResult.error_type === 'no_contact'
          ? await sendReply({ config, decision: prepared.decision, job, navigationContext, dependencies: replyDependencies })
          : { attempted: false, sent: false, reason: 'sheet_write_rejected_no_auto_send', sheetErrorType: prepared.sheetResult.error_type })
      : await sendReply({ config, decision: prepared.decision, job, navigationContext, dependencies: replyDependencies });
    result = { prepared, freshSnapshot, snapshotChanged: autoReplyResult.gate?.reason === 'superseded_after_quote_delivery',
      superseded: autoReplyResult.gate?.reason === 'superseded_after_quote_delivery', autoReplyResult, closeResult };
    return result;
  } catch (error) {
    if (/superseded_by_newer_room_event/.test(String(error?.message || error || ''))) {
      result = {
        prepared,
        superseded: true,
        autoReplyResult: { attempted: false, sent: false, reason: 'superseded_by_newer_room_event' },
        closeResult
      };
      return result;
    }
    throw error;
  } finally {
    freshnessGuard.stop();
    if (!dryRun && navigationContext) {
      try {
        closeResult = await closeNavigation(config, navigationContext);
      } catch (error) {
        closeResult = { status: 'cleanup_failed', error: error.message.slice(0, 500) };
      }
      if (result) result.closeResult = closeResult;
    }
  }
}

function emptyWorkOrchestratorResult(skipped) {
  return { skipped, inserted: 0, merged: 0, rows: [], error: null };
}

function workOrchestratorV2Store({ config, dependencies }) {
  return dependencies.workOrchestratorStore || createWorkOrchestratorStore({
    supabaseUrl: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    fetchImpl: config.fetchImpl || fetch
  });
}

async function upsertWorkOrchestratorV2Items({ config, job, prepared, followUpRows, dependencies, store = null }) {
  if (config.workOrchestratorV2WorkItemsEnabled !== true) return emptyWorkOrchestratorResult(true);
  const result = emptyWorkOrchestratorResult(false);
  let candidates;
  try {
    candidates = buildHumanWorkCandidates({
      decision: prepared.decision,
      job,
      followUpRows,
      sheetResult: prepared.sheetResult,
      postActionResult: prepared.postActionResult
    });
  } catch {
    return { ...result, error: 'work_orchestrator_v2_validation_failed' };
  }

  let activeStore = store;
  try {
    activeStore ||= workOrchestratorV2Store({ config, dependencies });
  } catch {
    return { ...result, error: 'work_orchestrator_v2_store_failed' };
  }

  for (const candidate of candidates) {
    try {
      const stored = await activeStore.upsertWorkItem(candidate);
      if (!stored || typeof stored.applied !== 'boolean' || typeof stored.created !== 'boolean'
        || (stored.created && !stored.applied) || !stored.row || typeof stored.row !== 'object') {
        throw new Error('invalid v2 store response');
      }
      if (stored.applied && stored.created) result.inserted += 1;
      if (stored.applied && !stored.created) result.merged += 1;
      result.rows.push(stored.row);
    } catch {
      result.error = 'work_orchestrator_v2_store_failed';
      break;
    }
  }
  return result;
}

function automationWorkReference(job = {}) {
  const workItem = job.workItem;
  if (!workItem || typeof workItem !== 'object' || Array.isArray(workItem)) return null;
  if (typeof workItem.id !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workItem.id)
    || !Number.isSafeInteger(workItem.version) || workItem.version < 1) return null;
  return { id: workItem.id, version: workItem.version };
}

function automationResultEnvelope(resolution) {
  return {
    ...resolution,
    work: { status: 'not_applicable' },
    noticeUpdate: { status: 'not_requested' }
  };
}

async function applyAutomationResolution({ config, job, resolution, dependencies }) {
  const result = automationResultEnvelope(resolution);
  if (config.workOrchestratorV2WorkItemsEnabled !== true) return { result, store: null };

  let store;
  try {
    store = workOrchestratorV2Store({ config, dependencies });
  } catch {
    result.work = { status: 'error', code: 'work_orchestrator_v2_store_failed' };
    result.noticeUpdate = { status: 'error', code: 'notice_update_request_failed' };
    return { result, store: null };
  }

  const workReference = automationWorkReference(job);
  if (resolution.state === 'succeeded') {
    if (workReference) {
      try {
        const resolved = await store.resolveWorkItem({
          id: workReference.id, expectedVersion: workReference.version, resolution
        });
        result.work = resolved?.applied
          ? { status: 'resolved' }
          : { status: 'conflict', code: 'stale_work_version' };
      } catch {
        result.work = { status: 'error', code: 'work_resolution_failed' };
      }
    }

    try {
      const sourceEventKey = canonicalSourceEventKey(job.sourceEventKey || job.eventHash || job.jobId || job.id);
      const clock = typeof dependencies.now === 'function' ? dependencies.now() : new Date();
      const now = clock instanceof Date ? new Date(clock) : new Date(clock);
      if (Number.isNaN(now.getTime())) throw new Error('invalid clock');
      const configuredTtl = Number(config.workOrchestratorV2AutoNoticeTtlMinutes ?? 180);
      const ttlMinutes = Number.isFinite(configuredTtl)
        ? Math.min(1440, Math.max(30, configuredTtl))
        : 180;
      const cleanupAfter = new Date(now.getTime() + ttlMinutes * 60_000).toISOString();
      const requested = await store.requestImmediateNoticeUpdate({ sourceEventKey, resolution, cleanupAfter });
      result.noticeUpdate = requested?.applied
        ? { status: 'requested', sourceEventKey, cleanupAfter }
        : { status: 'conflict', code: 'notice_update_request_conflict' };
    } catch {
      result.noticeUpdate = { status: 'error', code: 'notice_update_request_failed' };
    }
  } else if (workReference) {
    try {
      const marked = await store.markAutomationState({
        id: workReference.id, expectedVersion: workReference.version, resolution
      });
      result.work = marked?.applied
        ? { status: 'open' }
        : { status: 'conflict', code: 'stale_work_version' };
    } catch {
      result.work = { status: 'error', code: 'work_state_record_failed' };
    }
  }
  return { result, store };
}

async function persistHumanAutomationState({ workOrchestratorResult, resolution, store }) {
  if (!store || resolution.state === 'succeeded' || workOrchestratorResult.error) return workOrchestratorResult;
  const rows = [];
  for (const row of workOrchestratorResult.rows) {
    try {
      const marked = await store.markAutomationState({
        id: row.id, expectedVersion: row.version, resolution
      });
      if (!marked?.applied || !marked.row) throw new Error('automation state conflict');
      rows.push(marked.row);
    } catch {
      return { ...workOrchestratorResult, rows, error: 'work_orchestrator_v2_store_failed' };
    }
  }
  return { ...workOrchestratorResult, rows };
}

export async function finalizePreparedKakaoDecision({ config, job, applied, dependencies = {} } = {}) {
  let prepared = applied?.prepared;
  if (!prepared) throw new Error('applied Kakao decision is required');
  if (prepared.status !== 'ai_prepared') {
    return { ...prepared, workOrchestratorResult: emptyWorkOrchestratorResult(true) };
  }
  const autoReplyResult = applied.autoReplyResult || { attempted: false, sent: false, reason: 'missing_apply_result' };
  if (verifiedPricingConfigured(config, prepared.decision)) prepared = completeVerifiedPricingWork(prepared, autoReplyResult);
  const replyExecutionOutcome = deriveCustomerReplyOutcome({ ...applied, decision: prepared.decision, autoReplyResult,
    replyExecutionIntent: prepared.replyExecutionIntent });
  if (applied.superseded === true) {
    return {
      ...prepared,
      status: 'superseded_by_newer_room_event',
      superseded: true,
      followUpResult: { inserted: 0, skipped: true, reason: 'superseded_by_newer_room_event', rows: [] },
      slackDeliveryResult: { skipped: true, reason: 'superseded_by_newer_room_event', results: [] },
      workOrchestratorResult: emptyWorkOrchestratorResult(true),
      autoReplyResult
    };
  }
  const automationResolution = deriveAutomationResolution({
    decision: prepared.decision,
    replyExecutionIntent: prepared.replyExecutionIntent,
    sheetResult: prepared.sheetResult,
    postActionResult: prepared.postActionResult,
    autoReplyResult,
    operationReceipt: prepared.operationReceipt
  });
  const followUpRows = filterFollowUpRowsAfterAutoReply(prepared.availabilityAwareRows || [], automationResolution);
  const caseRows = buildCanonicalFollowUpCases(prepared.decision, job, followUpRows, {
    autoReplySent: automationResolution.state === 'succeeded'
      && automationResolution.resolutionKind === 'auto_reply_readback'
  });
  let followUpResult;
  if (config.followUpRowsEnabled === false) {
    followUpResult = { inserted: 0, skipped: true, reason: 'kakao_follow_up_rows_disabled', rows: caseRows };
  } else if (config.twoChannelRoutingEnabled === true) {
    try {
      const upsertCases = dependencies.upsertFollowUpCaseRows || upsertFollowUpCaseRows;
      const caseResult = await upsertCases(config, caseRows);
      followUpResult = { ...caseResult, rows: caseResult.rows };
    } catch (error) {
      followUpResult = { inserted: 0, error: error.message, rows: [] };
    }
  } else {
    try {
      const upsertLegacyRows = dependencies.upsertFollowUpRows || upsertFollowUpRows;
      followUpResult = await upsertLegacyRows(config, followUpRows);
    } catch (error) {
      followUpResult = { inserted: 0, error: error.message, rows: followUpRows };
    }
  }
  const automationApplied = await applyAutomationResolution({
    config, job, resolution: automationResolution, dependencies
  });
  let workOrchestratorResult;
  if (automationApplied.result.state === 'succeeded') {
    workOrchestratorResult = emptyWorkOrchestratorResult(config.workOrchestratorV2WorkItemsEnabled !== true);
  } else {
    workOrchestratorResult = await upsertWorkOrchestratorV2Items({
      config, job, prepared, followUpRows, dependencies, store: automationApplied.store
    });
    workOrchestratorResult = await persistHumanAutomationState({
      workOrchestratorResult,
      resolution: automationResolution,
      store: automationApplied.store
    });
    if (workOrchestratorResult.rows.length && !workOrchestratorResult.error
      && automationApplied.result.work.status === 'not_applicable') {
      automationApplied.result.work = { status: 'open' };
    } else if (workOrchestratorResult.error
      && automationApplied.result.work.status === 'not_applicable') {
      automationApplied.result.work = {
        status: 'error', code: 'work_orchestrator_v2_store_failed'
      };
    }
  }
  const deliverLegacyRows = dependencies.deliverSlackFollowUpRows || deliverSlackFollowUpRows;
  let slackDeliveryResult;
  if (config.followUpRowsEnabled === false) {
    slackDeliveryResult = { skipped: true, reason: 'kakao_follow_up_rows_disabled', results: [] };
  } else {
    try {
      slackDeliveryResult = await deliverLegacyRows(config, followUpResult.rows || []);
    } catch {
      slackDeliveryResult = { skipped: false, error: 'legacy_slack_delivery_failed', results: [] };
    }
  }
  return {
    ...prepared,
    status: workOrchestratorResult.error || followUpResult.error || slackDeliveryResult.error
      ? 'ai_follow_up_unresolved'
      : prepared.decision?.owner_review_required === true || prepared.decision?.ownerReviewRequired === true
        || prepared.decision?.requires_owner_approval === true
        ? 'ai_business_unresolved'
      : ['blocked', 'delivery_uncertain'].includes(replyExecutionOutcome.state)
      ? 'ai_reply_unresolved'
      : ['paused', 'superseded', 'awaiting_review'].includes(replyExecutionOutcome.state) ? 'ai_reply_deferred' : 'ai_completed',
    replyExecutionOutcome,
    followUpResult,
    workOrchestratorResult,
    automationResolutionResult: automationApplied.result,
    inquiryResult: null,
    manualTaskResult: null,
    slackDeliveryResult,
    autoReplyResult,
    closeResult: applied.closeResult || null,
    snapshotChanged: applied.snapshotChanged === true,
    superseded: applied.superseded === true
  };
}

export function loadKakaoWorkerEnvironment() {
  loadEnvFile(path.resolve(process.env.HOME || process.env.USERPROFILE || os.homedir() || '', '.hermes/.env'));
  loadEnvFile(path.resolve(__dirname, '../kakao-dom-bridge/.env'));
  loadEnvFile(path.resolve(__dirname, '.env'));
}

export function loadKakaoWorkerRuntimeConfig() {
  loadKakaoWorkerEnvironment();
  return requireConfig();
}

async function runAiAndMaybeWrite({ config, job, dryRun, fakeDecisionPath }) {
  const reportHandoffPhase = createWorkerHandoffPhaseReporter({ config, job });
  reportHandoffPhase('capture');
  try {
    const capture = await captureKakaoRoomSnapshot({ config, job, dryRun });
    const prepared = await prepareKakaoDecisionFromSnapshot({
      config,
      job,
      capture,
      dryRun,
      fakeDecisionPath,
      reportHandoffPhase
    });
    reportHandoffPhase('dom_apply_pending');
    const applied = await applyPreparedKakaoDecision({ config, job, prepared, dryRun });
    const finalized = await finalizePreparedKakaoDecision({ config, job, applied });
    reportHandoffPhase('complete');
    return finalized;
  } catch (error) {
    reportHandoffPhase('failed');
    throw error;
  }
}

function summarizeJob(job) {
  return {
    id: job.id || job.jobId || null,
    preview_text: job.preview_text || job.previewText || '',
    room_key: job.room_key || job.roomKey || ''
  };
}

async function readStdinJson() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const textBody = Buffer.concat(chunks).toString('utf8').trim();
  if (!textBody) throw new Error('No stdin JSON received');
  return JSON.parse(textBody);
}

export async function processRagLookup(stdinPayload, options = {}) {
  if (process.env.HERMES_HOME) loadEnvFile(path.resolve(process.env.HERMES_HOME, '.env'));
  loadEnvFile(path.resolve(process.env.HOME || process.env.USERPROFILE || os.homedir() || '', '.hermes/.env'));
  loadEnvFile(path.resolve(__dirname, '../kakao-dom-bridge/.env'));
  loadEnvFile(path.resolve(__dirname, '.env'));
  const config = {
    villageAiUrl: process.env.VILLAGE_AI_URL || '',
    askApiSecret: process.env.ASK_API_SECRET || '',
    villageAiKakaoSkillSecret: process.env.VILLAGE_AI_KAKAO_SKILL_SECRET || '',
    ragTimeoutMs: Number(process.env.VILLAGE_AI_RAG_TIMEOUT_MS || 30000) || 30000
  };
  return askVillageAi(stdinPayload, config, options);
}

export async function processProvidedJob(stdinJob, { dryRun = false, fakeDecisionPath = '' } = {}) {
  loadEnvFile(path.resolve(process.env.HOME || process.env.USERPROFILE || os.homedir() || '', '.hermes/.env'));
  loadEnvFile(path.resolve(__dirname, '../kakao-dom-bridge/.env'));
  loadEnvFile(path.resolve(__dirname, '.env'));
  const config = requireConfig();
  return runAiAndMaybeWrite({ config, job: stdinJob, dryRun, fakeDecisionPath });
}

export async function processManualSend({ customerName = '', roomTitle = '', text: replyText = '', followUpId = '', attachmentPaths = [], customerDocumentAssets = false } = {}, {
  config: configOverride,
  ensureTab = ensureKakaoChannelManagerTab,
  openViaDevtools = openKakaoTargetChatViaDevtools
} = {}) {
  if (!configOverride) {
    loadEnvFile(path.resolve(process.env.HOME || process.env.USERPROFILE || os.homedir() || '', '.hermes/.env'));
    loadEnvFile(path.resolve(__dirname, '../kakao-dom-bridge/.env'));
    loadEnvFile(path.resolve(__dirname, '.env'));
  }
  const config = configOverride || requireConfig();
  const cleanText = text(replyText).trim();
  const cleanCustomer = text(customerName).trim();
  const cleanRoomTitle = text(roomTitle).trim();
  const manualAttachmentPaths = [
    ...normalizeKakaoAttachmentPaths(attachmentPaths),
    ...(customerDocumentAssets ? config.customerDocumentAssetPaths : [])
  ];
  if (!cleanText || cleanText.length < 2) throw new Error('manual send text is required');
  if (!cleanCustomer && !cleanRoomTitle) throw new Error('manual send customerName or roomTitle is required');

  const hints = [cleanCustomer, cleanRoomTitle].filter(Boolean);
  let navigationContext = null;
  await ensureTab({ url: config.kakaoChannelManagerUrl });
  navigationContext = await openViaDevtools({
    customer_name: cleanCustomer,
    room_title: cleanRoomTitle,
    preview_text: [cleanCustomer || cleanRoomTitle, cleanText].filter(Boolean).join(' '),
    payload: { customerName: cleanCustomer, roomTitle: cleanRoomTitle }
  }, { timeoutMs: config.autoSendTimeoutMs, allowSearch: true }).catch((error) => ({
    status: 'devtools_manual_send_navigation_failed',
    reason: error.message.slice(0, 500)
  }));

  if (isKakaoNavigationSafetyStop(navigationContext)) {
    return { attempted: false, sent: false, reason: navigationContext.status, navigationContext,
      customerName: cleanCustomer, followUpId: text(followUpId).trim() || null };
  }
  if (navigationContext?.status !== 'opened_target_chat') {
    const cuaPermission = await checkKakaoCuaFallbackAllowed({
      mode: config.workerControlMode,
      minIdleSeconds: config.cuaMinIdleSeconds,
      timeoutMs: Math.min(config.autoSendTimeoutMs, 1200)
    });
    if (!cuaPermission.allowed) {
      navigationContext = {
        status: 'cua_fallback_skipped_to_avoid_human_focus_conflict',
        hints,
        devtoolsFallback: navigationContext,
        cuaPermission
      };
    } else {
      const windowsText = await spawnText(config.cuaDriverCommand, ['call', 'list_windows', '--compact'], {
        timeoutMs: config.autoSendTimeoutMs,
        maxBuffer: 3_000_000
      });
      const windows = JSON.parse(windowsText).windows || [];
      const conversationWindow = pickKakaoConversationWindow(windows, hints);
      if (conversationWindow && conversationWindow.is_on_screen !== false) {
        navigationContext = {
          status: 'existing_target_chat',
          hints,
          devtoolsFallback: navigationContext,
          conversation_window: {
            pid: conversationWindow.pid,
            window_id: conversationWindow.window_id,
            title: conversationWindow.title || ''
          }
        };
      } else if (conversationWindow?.is_on_screen === false) {
        navigationContext = await openKakaoTargetChatViaDevtools({
          customer_name: cleanCustomer,
          room_title: cleanRoomTitle,
          preview_text: [cleanCustomer || cleanRoomTitle, cleanText].filter(Boolean).join(' '),
          payload: { customerName: cleanCustomer, roomTitle: cleanRoomTitle }
        }, { timeoutMs: config.autoSendTimeoutMs, allowSearch: true });
      } else {
        navigationContext = await openKakaoTargetChatFromList({
          customer_name: cleanCustomer,
          room_title: cleanRoomTitle,
          preview_text: [cleanCustomer || cleanRoomTitle, cleanText].filter(Boolean).join(' '),
          payload: { customerName: cleanCustomer, roomTitle: cleanRoomTitle }
        }, {
          timeoutMs: config.autoSendTimeoutMs,
          cuaDriverCommand: config.cuaDriverCommand,
          controlMode: config.workerControlMode,
          cuaMinIdleSeconds: config.cuaMinIdleSeconds,
          allowSearch: true
        });
      }
    }
  }

  if (isKakaoNavigationSafetyStop(navigationContext)) {
    return { attempted: false, sent: false, reason: navigationContext.status, navigationContext,
      customerName: cleanCustomer, followUpId: text(followUpId).trim() || null };
  }
  let sendResult;
  let closeResult = null;
  try {
    sendResult = await sendKakaoMessageViaChrome(cleanText, navigationContext, {
      timeoutMs: config.autoSendTimeoutMs,
      cuaDriverCommand: config.cuaDriverCommand,
      attachmentPaths: manualAttachmentPaths,
      requireAutomationChromeProfile: config.requireAutomationChromeProfile,
      controlMode: config.workerControlMode,
      cuaMinIdleSeconds: config.cuaMinIdleSeconds
    });
  } finally {
    if (navigationContext?.opened_by_devtools_search && navigationContext?.conversation_target?.id) {
      closeResult = await closeKakaoConversationTargetViaDevtools(navigationContext.conversation_target).catch((error) => ({
        status: 'devtools_cleanup_failed',
        error: error.message.slice(0, 500)
      }));
    }
  }
  const result = {
    attempted: true,
    sent: Boolean(sendResult?.sent),
    reason: sendResult?.reason || 'send_failed_without_result',
    sendResult,
    closeResult,
    customerName: cleanCustomer,
    followUpId: text(followUpId).trim() || null
  };
  logAutoReply(config, {
    jobId: `manual-${Date.now()}`,
    result,
    customer: cleanCustomer,
    classification: 'manual_dashboard_reply',
    text: cleanText,
    manual: true,
    followUpId: result.followUpId
  });
  return result;
}

export async function processOneJob({ dryRun = false, claim = true, fakeDecisionPath = '' } = {}) {
  loadEnvFile(path.resolve(process.env.HOME || process.env.USERPROFILE || os.homedir() || '', '.hermes/.env'));
  loadEnvFile(path.resolve(__dirname, '../kakao-dom-bridge/.env'));
  loadEnvFile(path.resolve(__dirname, '.env'));
  const config = requireConfig();
  const job = await fetchNextReadyJob(config);
  if (!job) return { status: 'no_job' };

  const workingJob = claim && !dryRun ? await claimJob(config, job) : job;
  try {
    const aiResult = await runAiAndMaybeWrite({ config, job: workingJob, dryRun, fakeDecisionPath });
    if (dryRun) return aiResult;

    const statusPatch = mapDecisionToStatusPatch(aiResult.decision, { sheetResult: aiResult.sheetResult });
    const previousPayload = workingJob.payload && typeof workingJob.payload === 'object' ? workingJob.payload : {};
    await updateJob(config, workingJob.id, {
      ...statusPatch,
      completed_at: new Date().toISOString(),
      payload: {
        ...previousPayload,
        ai_worker_result: {
          decision: aiResult.decision,
          sheet_result: aiResult.sheetResult,
          follow_up_result: aiResult.followUpResult,
          auto_reply_result: aiResult.autoReplyResult,
          hermes_output_tail: aiResult.hermesOutputTail
        }
      }
    });
    return { status: 'processed', jobId: workingJob.id, decision: aiResult.decision, sheetResult: aiResult.sheetResult, followUpResult: aiResult.followUpResult, autoReplyResult: aiResult.autoReplyResult };
  } catch (error) {
    if (!dryRun && workingJob.id) {
      await updateJob(config, workingJob.id, {
        status: 'ai_worker_error',
        error_message: error.message.slice(0, 1000),
        completed_at: new Date().toISOString()
      }).catch(() => null);
    }
    throw error;
  }
}

function parseArgs(argv) {
  const args = new Set(argv);
  const valueAfter = (flag) => {
    const idx = argv.indexOf(flag);
    return idx >= 0 ? argv[idx + 1] : '';
  };
  return {
    dryRun: args.has('--dry-run') || process.env.AI_WORKER_DRY_RUN === '1',
    ragLookup: args.has('--rag-lookup'),
    manualSend: args.has('--manual-send'),
    once: args.has('--once'),
    noClaim: args.has('--no-claim'),
    stdinJob: args.has('--stdin-job'),
    fakeDecisionPath: valueAfter('--fake-decision')
  };
}

async function main() {
  loadKakaoWorkerEnvironment();
  validateWorkOrchestratorV2CutoverConfig(process.env);
  const args = parseArgs(process.argv.slice(2));
  const result = args.ragLookup
    ? await processRagLookup(await readStdinJson())
    : args.manualSend
      ? await processManualSend(await readStdinJson())
      : args.stdinJob
        ? await processProvidedJob(await readStdinJson(), {
            dryRun: args.dryRun,
            fakeDecisionPath: args.fakeDecisionPath
          })
        : await processOneJob({
            dryRun: args.dryRun,
            claim: !args.noClaim,
            fakeDecisionPath: args.fakeDecisionPath
          });
  await new Promise((resolvePromise, rejectPromise) => {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`, (error) => {
      if (error) rejectPromise(error);
      else resolvePromise();
    });
  });
}

export async function runCli(mainImpl = main, {
  exitImpl = (code) => process.exit(code),
  errorWriter = (message) => console.error(message)
} = {}) {
  try {
    await mainImpl();
    exitImpl(0);
  } catch (error) {
    errorWriter(error?.stack || error?.message || String(error));
    exitImpl(1);
  }
}

if (process.argv[1] === __filename) {
  void runCli();
}
