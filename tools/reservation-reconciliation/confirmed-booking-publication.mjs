import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createWorkOrchestratorStore } from '../work-orchestrator-v2/supabase-store.mjs';
import { flushPricingOwnerNotices, queuePricingOwnerNotice } from '../ai-browser-worker/pricing-owner-notices.mjs';

const active = new Set(['open', 'in_progress', 'snoozed']);
const schema = 'village-confirmed-booking-owner-notice/v1';
const reasons = {
  confirmation_preview_without_capture: '카톡 목록에 확답 문구가 보이지만 상담 본문이 수집되지 않아 대여기간과 거래번호를 확인하지 못했습니다',
  confirmed_plan_unavailable: '카톡 확답을 확인했으나 대여기간과 거래번호를 아직 연결하지 못했습니다',
  app_trade_unverified: '헤이빌리에서 일치하는 거래번호 미확인',
  pending_request_no_trade: '확인요청만 저장됐고 등록 거래번호가 없습니다',
  registration_outcome_uncertain: '등록 응답이 끊겼고 거래번호가 미확인입니다. 부분 적용 여부 확인 필요',
  app_projection_unverified: 'GAS 거래를 찾았으나 헤이빌리 자동 복구 결과를 아직 확인하지 못했습니다',
  app_read_unavailable: '헤이빌리 조회 실패로 거래번호 확인 불가',
  app_period_changed: '같은 거래번호가 있으나 현재 대여 일정이 최초 확답과 다릅니다',
  app_schedule_unverified: '헤이빌리 장비 일정 불일치 또는 미확인',
  gas_trade_or_schedule_unverified: 'GAS 원장과 헤이빌리 일정의 일치 미확인',
  gas_read_unavailable: 'GAS 조회 실패로 등록 상태 미확인'
};
const operationStates = {
  failed: '등록 실행 실패', blocked: '등록 차단', partial_success: '등록 일부 단계만 실행됨',
  receipt_missing: '등록 실행 결과 미수신', captured_confirmation_no_commit: '등록 실행 기록 미확인'
};
const clean = value => String(value || '').replace(/[\r\n<>]/g, ' ').slice(0, 100);
const displayTime = value => value ? value.slice(0, 16).replace('T', ' ') : '미확인';
const digest = value => createHash('sha256').update(value).digest('hex');
const publicKey = watch => 'confirmed-booking-watch:' + watch.key;

function replaceUnsentNotice(file, notice) {
  const temporary = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(notice), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

async function queueCurrentNotice(directory, notice) {
  const file = path.join(directory, notice.key + '.json');
  if (!fs.existsSync(file)) return queuePricingOwnerNotice(directory, notice);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (saved.state === 'cancelled' && !saved.slackTs) {
    replaceUnsentNotice(file, notice);
  } else if (saved.state === 'pending' && notice.text !== saved.text) {
    replaceUnsentNotice(file, { ...saved, text: notice.text });
  }
}

export function bookingNotice(watch, owner, now, kind = 'open') {
  const verified = kind === 'verified';
  const cancelled = kind === 'cancelled';
  const located = kind === 'located';
  const pickup = located ? watch.locatedPickup : watch.pickup || watch.pickupHint;
  const key = digest(publicKey(watch) + ':' + kind);
  const clientMsgId = key.slice(0, 8) + '-' + key.slice(8, 12) + '-4' + key.slice(13, 16)
    + '-a' + key.slice(17, 20) + '-' + key.slice(20, 32);
  const lines = [
    located ? '정정 · 카톡 확답 건의 실제 거래번호 확인'
      : cancelled ? '카톡 확답 건 후속 취소 확인' : verified ? '카톡 확답 건 등록 확인 완료'
      : kind === 'deadline' ? '반출 임박 · 카톡 확답 건 등록 확인 필요'
      : watch.status === 'confirmation_preview_without_capture' ? '긴급 · 카톡 목록의 확답 문구 원문 확인 필요'
      : '긴급 · 카톡 확답 건 예약 등록 확인 필요',
    '고객: ' + clean(watch.customer),
    '반출: ' + displayTime(pickup) + (pickup ? ' KST' : ''),
    '확인요청: ' + (watch.requestId || '미확인'),
    located ? '거래번호: ' + watch.locatedTradeId + ' · 변경된 반출 시각과 GAS·헤이빌리 장비 행 대조 완료'
      : verified ? '거래번호: ' + watch.verifiedTradeId + ' · GAS와 헤이빌리 장비 일정 대조 완료'
      : cancelled ? '거래번호: ' + watch.cancelledTradeId + ' · GAS와 헤이빌리에서 후속 취소 확인'
        : '확인 필요: ' + [operationStates[watch.status], reasons[watch.reason] || '등록 결과 미확인']
        .filter(Boolean).join(' · '),
    ...(watch.knownTradeId && !verified && !cancelled && !located
      ? ['거래번호: ' + watch.knownTradeId + ' · 등록 상태 재확인 필요'] : []),
    ...(verified || cancelled || located ? [] : [
      Date.parse(pickup) <= Date.parse(now) ? '약속한 반출 시각이 지났습니다. 현장 대응과 등록 상태를 확인해 주세요.'
        : '반출 준비 전에 등록 상태를 확인해 주세요.',
      'GAS와 헤이빌리에서 실제 반영을 확인할 때까지 추적합니다.'
    ])
  ];
  return { schema, key, clientMsgId, channel: owner, text: lines.join('\n'), createdAt: now, state: 'pending' };
}

export function bookingWork(watch, now) {
  const title = watch.status === 'confirmation_preview_without_capture'
    ? '카톡 확답 문구 · 상담 원문 및 거래번호 확인 필요' : '카톡 확답 · 실제 예약 등록 확인 필요';
  const reason = reasons[watch.reason] || '등록 결과 미확인';
  const pickup = watch.pickup || watch.pickupHint;
  const summary = `반출 ${displayTime(pickup)} · ${watch.requestId || '확인요청 번호 미확인'} · ${reason}`;
  return {
    work_key: publicKey(watch), source_event_keys: [publicKey(watch) + ':' + watch.operationId],
    room_key: watch.room, title, summary, work_type: 'reservation_review', priority: 'urgent', state: 'open',
    owner_id: null, actionable_at: watch.firstSeen, due_at: pickup ? new Date(pickup).toISOString() : null, snoozed_until: null,
    first_opened_at: watch.firstSeen, last_activity_at: now, automation_state: 'needs_human',
    payload: {
      requires_human_action: true, action_family: 'reservation_reconciliation', business_key: watch.key,
      follow_up_route: 'schedule', follow_up_task_key: publicKey(watch),
      owner_case_key: publicKey(watch), owner_case_title: title, owner_task_key: publicKey(watch),
      owner_case_context_status: 'available', owner_request_summary: title, owner_problem_summary: `반출 ${displayTime(pickup)} · ${reason}`,
      owner_next_action_summary: 'GAS와 헤이빌리에서 실제 거래번호 및 장비 일정을 확인하세요.',
      recommended_action: '최신 카톡 내용과 기존 거래를 대조하세요. 반영 확인까지 이 작업을 열어 두세요.',
      blocking_reason: reason, due_hint: displayTime(pickup)
    }
  };
}

// Read-only bridge from a separately verified staff/audit resolution. The watch
// rechecks the linked trade and its full current schedule before using this ID.
export async function readResolvedBookingLink(watch, env, fetchImpl) {
  const url = new URL(env.SUPABASE_URL + '/rest/v1/work_items_v2');
  url.searchParams.set('work_key', 'eq.' + publicKey(watch));
  url.searchParams.set('state', 'eq.resolved');
  url.searchParams.set('resolution_kind', 'eq.operation_readback');
  url.searchParams.set('select', 'resolution_evidence');
  const headers = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY };
  const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  const rows = await response.json();
  const proof = rows.length === 1 && rows[0].resolution_evidence?.sheet;
  return proof?.status === 'readback_confirmed' ? proof.id : null;
}

export async function publishConfirmedBookings({ watches, env, outputDir, now, fetchImpl }) {
  const directory = path.join(outputDir, 'confirmed-booking-owner-notices');
  const owner = String(env.AI_WORKER_PRICING_OWNER_SLACK_USER_ID || '').trim();
  const routeVerified = /^U[A-Z0-9]+$/.test(owner) && owner === String(env.SLACK_CARD_MENTION_USER_IDS || '').trim();
  let token = env.SLACK_BOT_TOKEN;
  if (routeVerified && !token) {
    try {
      token = fs.readFileSync(path.join(process.env.HOME, '.hermes/.env'), 'utf8')
        .match(/^SLACK_BOT_TOKEN=(.+)$/m)?.[1].trim().replace(/^(['"])(.*)\1$/, '$2');
    } catch { /* The follow-up still has to be written when DM configuration is unavailable. */ }
  }

  for (const watch of routeVerified ? watches : []) {
    const open = bookingNotice(watch, owner, now);
    const deadline = bookingNotice(watch, owner, now, 'deadline');
    const queued = path.join(directory, open.key + '.json');
    const deliverable = fs.existsSync(queued) ? JSON.parse(fs.readFileSync(queued, 'utf8')) : null;
    if (watch.state === 'open' && watch.shouldNotify !== false) {
      await queueCurrentNotice(directory, open);
      const pickup = Date.parse(watch.pickup || watch.pickupHint);
      const timeLeft = pickup - Date.parse(now);
      if (deliverable?.state === 'sent' && timeLeft <= 60 * 60_000
          && pickup - Date.parse(deliverable.sentAt) > 60 * 60_000) {
        await queueCurrentNotice(directory, deadline);
      }
    }
    if (watch.state === 'verified' || watch.state === 'cancelled' || watch.shouldNotify === false) {
      for (const notice of [open, deadline]) {
        const file = path.join(directory, notice.key + '.json');
        if (!fs.existsSync(file)) continue;
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (saved.state !== 'pending') continue;
        replaceUnsentNotice(file, { ...saved, state: 'cancelled' });
      }
      if (deliverable?.state === 'sent') {
        if (['verified', 'cancelled'].includes(watch.state)) {
          await queuePricingOwnerNotice(directory, bookingNotice(watch, owner, now, watch.state));
        } else if (watch.locatedTradeId && watch.locatedPickup) {
          await queuePricingOwnerNotice(directory, bookingNotice(watch, owner, now, 'located'));
        }
      }
    }
  }
  // Direct owner notification takes precedence over the app's follow-up write.
  const delivery = await flushPricingOwnerNotices(directory, {
    token: routeVerified ? token : null, schema, fetchImpl, now: Date.parse(now), maxRetryDelayMs: 300_000
  });
  const store = createWorkOrchestratorStore({ supabaseUrl: env.SUPABASE_URL,
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY, fetchImpl });

  let tracked = 0;
  for (const watch of watches) {
    const filter = new URL(env.SUPABASE_URL + '/rest/v1/work_items_v2');
    filter.searchParams.set('work_key', 'eq.' + publicKey(watch));
    filter.searchParams.set('select', 'id,state,version,payload,summary,due_at');
    const headers = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY };
    const response = await fetchImpl(filter, { headers, signal: AbortSignal.timeout(15000) });
    const rows = await response.json();
    if (!response.ok || !Array.isArray(rows) || rows.length > 1) throw Error('booking_follow_up_read_failed');
    const row = rows[0];
    const work = bookingWork(watch, now);
    if (!row && watch.state === 'open') {
      const result = await store.upsertWorkItem(work);
      if (!result.row?.id || !active.has(result.row?.state)) throw Error('booking_follow_up_not_saved');
    } else if (row && ['verified', 'cancelled'].includes(watch.state) && active.has(row.state)) {
      const resolved = await store.resolveWorkItem({ id: row.id, expectedVersion: row.version,
        resolution: { state: 'succeeded', resolutionKind: 'operation_readback',
          evidence: { sheet: { id: watch.verifiedTradeId || watch.cancelledTradeId, timestamp: watch.verifiedAt, status: 'readback_confirmed' } },
          noticeText: 'The automated operation was confirmed by authoritative readback.' } });
      if (!resolved.applied || resolved.row.state !== 'resolved') throw Error('booking_follow_up_resolution_unverified');
    } else if (row && watch.state === 'open'
      && (!active.has(row.state) || row.payload?.blocking_reason !== work.payload.blocking_reason
        || row.summary !== work.summary || row.due_at !== work.due_at && Date.parse(row.due_at) !== Date.parse(work.due_at))) {
      filter.searchParams.set('id', 'eq.' + row.id);
      filter.searchParams.set('version', 'eq.' + row.version);
      const patched = await fetchImpl(filter, { method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({ ...(active.has(row.state) ? {} : { state: 'open', resolved_at: null, resolved_by: null,
          resolution_kind: null, resolution_evidence: {}, automation_state: 'needs_human' }),
          summary: work.summary, due_at: work.due_at, payload: { ...row.payload,
            blocking_reason: work.payload.blocking_reason, owner_problem_summary: work.payload.owner_problem_summary },
          version: row.version + 1 }),
        signal: AbortSignal.timeout(15000) });
      if (!patched.ok || !(await patched.json())[0]?.id) throw Error('booking_follow_up_update_unverified');
    }
    if (watch.state === 'open') tracked++;
  }
  const pending = fs.existsSync(directory) ? fs.readdirSync(directory)
    .filter(name => /^[a-f0-9]{64}\.json$/.test(name))
    .filter(name => JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8')).state === 'pending').length : 0;
  const needsNotice = watches.some(watch => watch.state === 'open' && watch.shouldNotify !== false);
  return { ...delivery, pending, tracked,
    ...(!routeVerified && needsNotice ? { alertFailure: 'owner_route_unverified' }
      : !token && (pending || needsNotice) ? { alertFailure: 'owner_token_unavailable' }
      : pending ? { alertFailure: 'owner_delivery_pending' } : {}) };
}
