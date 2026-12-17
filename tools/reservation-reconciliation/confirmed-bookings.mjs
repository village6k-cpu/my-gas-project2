import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { parseDecision } from './reconcile.mjs';

const operationType = 'confirmed_reservation_commit';
const hour = 3600_000;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const canonicalOperationId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const requestId = value => /^RQ-\d{6}-\d+$/i.test(value || '') ? value.toUpperCase() : null;
const tradeId = value => /^\d{6}-\d+$/.test(value || '') ? value : null;
const phone = value => String(value || '').replace(/[^0-9]/g, '').replace(/^82(?=10)/, '0')
  .replace(/^(?=10\d{8}$)/, '0');
const nameKey = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const active = value => !['취소', '거절', '제외', '삭제'].includes(value);
const dateOf = value => String(value || '').match(/^\d{4}-\d{2}-\d{2}/)?.[0];
const timeOf = value => String(value || '').match(/(?:^|[ T])(\d{1,2}:\d{2})/)?.[1].padStart(5, '0');
const confirmedText = /예약(?:을|은|이)?\s*(?:정상적으로\s*)?(?:(?:확정|완료)\s*(?:해\s*드렸|해\s*드리겠|됐|되었|입니다|했습니다|하겠습니다)|해\s*(?:드렸|두었|뒀))/;
const shortConfirmation = /^(?:네[,.!]?\s*)?(?:그렇게\s*(?:해서\s*)?)?확정\s*(?:해\s*드렸습니다|해\s*드리겠습니다|했습니다)[.!\s]*$/;
const staffHold = /^(?:네[,.!]?\s*)?(?:가능하셔서\s*)?(?:예약(?:은|을)?\s*)?잡아\s*드(?:리겠습니다|렸습니다)[.!\s]*$/;
const customerAcknowledgement = /^(?:네|넵)?[,.!\s]*(?:부탁드리겠습니다[.!\s]*)?(?:감사합니다[.!\s]*)?$/;
const reversedConfirmation = /예약.{0,25}(?:확정|완료)\s*(?:전|후에|아니|되지 않)|예약.{0,25}(?:취소|철회)\s*(?:해\s*드렸|됐|되었|했습니다|입니다)/;
const at = (day, time) => dateOf(day) && timeOf(time) ? `${dateOf(day)}T${timeOf(time)}:00+09:00` : null;
const sameTime = (a, b) => Boolean(a && b) && Date.parse(a) === Date.parse(b);

function isStaffBubble(message) {
  if (message.role === 'staff') return true;
  if (message.role !== 'unknown') return false;
  // Native Kakao captures can omit sender metadata. Only use clearly
  // right-aligned bubbles as escalation evidence, never as write authority.
  const { left, right, viewport_width: width } = message.layout || {};
  return [left, right, width].every(Number.isFinite) && width > 0
    && left >= width * 0.3 && left < right && right >= width * 0.95 && right <= width;
}

function messageText(value) {
  return String(value || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
}

export function hasReservationConfirmationText(value) {
  const text = messageText(value);
  // A quoted question or a hypothetical instruction is not an affirmative reply.
  return (confirmedText.test(text) || staffHold.test(text))
    && !reversedConfirmation.test(text) && !/[?？]/.test(text);
}

function explicitConfirmation(message) {
  return message && isStaffBubble(message) && hasReservationConfirmationText(message.text);
}

function confirmationKey(messages, message) {
  const index = messages.indexOf(message);
  if (index < 1) return null;
  const context = messages.slice(Math.max(0, index - 2), index + 1).map(part => messageText(part.text));
  return context.every(Boolean) ? digest(context) : null;
}

export function confirmedAttempts(job) {
  const attempts = new Map();
  const decision = parseDecision(job.result?.content);
  const plan = decision?.sheet_row_candidate;
  const inquiry = decision?.reservation_inquiry;
  const snapshot = job.local_context?.turn_internal?.snapshot;
  const evidence = snapshot?.navigation?.conversation_evidence;
  const messages = evidence?.capture_integrity?.ok === true ? evidence.messages || [] : [];
  for (const operation of [...(job.tool_operation_history || []), job.tool_operation]) {
    if (operation?.tool !== operationType || !operation.operation_id) continue;
    const { desired_period, request_id } = operation.registration_target || {};
    attempts.set(operation.operation_id, { desired_period, request_id, status: 'receipt_missing', at: operation.created_at });
  }
  for (const receipt of job.tool_receipts || []) {
    if (receipt.schema !== 'village-confirmed-reservation-commit-receipt/v1'
        || receipt.room_key !== job.room_key || receipt.job_id !== job.job_id
        || receipt.authorized_registration?.confirmed !== true || !receipt.operation_id) continue;
    const registration = receipt.authorized_registration;
    const candidate = registration.pending_request_candidate || sameDecisionPlan(plan, registration);
    const approvedBubble = messages.findLast(message => explicitConfirmation(message)
      && registration.source_evidence?.staff_message_ids?.includes(message.message_id));
    attempts.set(receipt.operation_id, {
      desired_period: registration.desired_period, plan: registration.desired_after,
      customer: candidate?.customer_name, phone: candidate?.phone,
      request_id: receipt.effective_request_id || receipt.request_id || registration.request_id,
      trade_id: receipt.trade_id, status: receipt.status, at: receipt.created_at,
      confirmationKey: confirmationKey(messages, approvedBubble)
    });
  }
  // An incomplete equipment plan can still contain a confirmed rental
  // period. Preserve that obligation without authorizing a registration.
  if (!attempts.size && inquiry?.confirmed === true &&
      inquiry.is_reservation_inquiry !== false && inquiry.is_test_message !== true &&
      decision.inquiry_disposition !== 'declined' && plan &&
      evidence?.capture_integrity?.ok === true) {
    const lastDecision = evidence.messages?.filter(message => {
      const text = (message.text || '').trim();
      return isStaffBubble(message) && (explicitConfirmation(message) || reversedConfirmation.test(text)
        || inquiry.is_reservation_inquiry === true && shortConfirmation.test(text));
    }).at(-1);
    if (lastDecision?.message_id && !reversedConfirmation.test(lastDecision.text || '')) {
      const id = createHash('sha256').update(lastDecision.message_id).digest('hex');
      attempts.set('chat-' + id, {
        desired_period: { start_date: plan.start_date || inquiry.rental_start, start_time: plan.pickup_time || inquiry.pickup_time,
          end_date: plan.end_date || inquiry.rental_end, end_time: plan.return_time || inquiry.return_time },
        plan: (plan.equipment || []).map(line => ({ name: line.item || line.name, quantity: line.quantity })),
        customer: plan.customer_name, phone: plan.phone, status: 'captured_confirmation_no_commit',
        planComplete: plan.plan_complete === true, confirmationKey: confirmationKey(messages, lastDecision)
      });
    }
  }
  const identified = [...attempts].flatMap(([operationId, attempt]) => {
    const period = attempt.desired_period || {};
    const pickup = at(period.start_date, period.start_time);
    const dropoff = at(period.end_date, period.end_time);
    if (!Number.isFinite(Date.parse(pickup))) return [];
    const completePeriod = Date.parse(dropoff) > Date.parse(pickup);
    const key = digest(completePeriod ? [job.room_key, pickup, dropoff] : [job.room_key, operationId, 'incomplete']);
    return [{ key, room: job.room_key, operationId, sourceAt: attempt.at || job.created_at || job.updated_at,
      customer: attempt.customer || job.local_context?.job?.customerName || '고객명 확인 필요',
      phone: phone(attempt.phone), requestId: requestId(attempt.request_id), tradeId: tradeId(attempt.trade_id),
      plan: attempt.plan || [], planComplete: attempt.planComplete,
      pickup: completePeriod ? pickup : null, dropoff: completePeriod ? dropoff : null,
      ...(completePeriod ? {} : { pickupHint: pickup }), status: attempt.status,
      confirmationKey: attempt.confirmationKey }];
  });
  if (identified.length || inquiry?.is_test_message === true) return identified;

  // A newly observed explicit confirmation starts an alert even when the
  // captured turn was superseded before FINAL_JSON or any registration call.
  // Preview corroboration prevents a historical bubble in the room from
  // starting a new obligation. This evidence never authorizes a write.
  const latest = messages.at(-1);
  const latestText = messageText(latest?.text);
  const confirmation = latest?.role === 'customer' && customerAcknowledgement.test(latestText)
    ? messages.at(-2) : latest;
  const preview = messageText(job.local_context?.job?.previewText);
  const sourceAt = snapshot?.capturedAt || job.created_at;
  if (!explicitConfirmation(confirmation) || !latestText || !preview.includes(latestText)
      || !Number.isFinite(Date.parse(sourceAt)) || !job.job_id || !job.room_key) return [];
  return [rawConfirmationAttempt(job, messages, confirmation, sourceAt)];
}

function rawConfirmationAttempt(job, messages, confirmation, sourceAt) {
  const key = digest([job.room_key, job.room_revision ?? job.job_id, confirmation.message_id]);
  return { key, room: job.room_key, operationId: 'chat-' + key, confirmationKey: confirmationKey(messages, confirmation),
    sourceAt, customer: job.local_context?.job?.customerName || '고객명 확인 필요',
    phone: '', requestId: null, tradeId: null, plan: [], pickup: null, dropoff: null,
    status: 'captured_confirmation_no_commit' };
}

export function bookingCaptureTail(job) {
  const snapshot = job.local_context?.turn_internal?.snapshot;
  const evidence = snapshot?.navigation?.conversation_evidence;
  const sourceAt = snapshot?.capturedAt;
  if (!job.room_key || evidence?.capture_integrity?.ok !== true || !Number.isFinite(Date.parse(sourceAt))) return null;
  const messages = (evidence.messages || []).slice(-24);
  const preview = messageText(job.local_context?.job?.previewText);
  const latest = messageText(messages.at(-1)?.text);
  if (!latest || !preview.includes(latest)) return null;

  const decision = parseDecision(job.result?.content);
  const lastDecision = messages.findLastIndex(message => isStaffBubble(message)
    && (confirmedText.test(messageText(message.text)) || reversedConfirmation.test(messageText(message.text))));
  const confirmation = messages[lastDecision];
  const candidate = job.job_id && confirmation?.message_id && lastDecision < messages.length - 1
    && explicitConfirmation(confirmation) && decision?.reservation_inquiry?.is_test_message !== true
    && decision?.inquiry_disposition !== 'declined'
    ? rawConfirmationAttempt(job, messages, confirmation, sourceAt) : null;
  return { sourceAt, messages: messages.map(message => digest([isStaffBubble(message), messageText(message.text)])),
    confirmation: candidate && { index: lastDecision, attempt: candidate } };
}

export function continuedConfirmations(jobs, start, now) {
  const latestByRoom = new Map();
  const attempts = [];
  const ordered = jobs.filter(job => job.bookingCapture).sort((a, b) =>
    Date.parse(a.bookingCapture.sourceAt) - Date.parse(b.bookingCapture.sourceAt));
  for (const { room_key: room, bookingCapture: current } of ordered) {
    const observed = Date.parse(current.sourceAt);
    if (observed > Date.parse(now)) continue;
    const previous = latestByRoom.get(room);
    latestByRoom.set(room, current);
    if (!current.confirmation || !previous || observed < Date.parse(start)) continue;
    const elapsed = observed - Date.parse(previous.sourceAt);
    if (elapsed <= 0 || elapsed > hour) continue;

    // Require the earlier capture's distinct trailing messages to match once,
    // before the confirmation. This rules out a reread of an older bubble.
    const anchor = previous.messages.slice(-3);
    if (new Set(anchor).size !== 3) continue;
    const matches = current.messages.flatMap((_, index) =>
      anchor.every((part, offset) => current.messages[index + offset] === part) ? [index] : []);
    if (matches.length === 1 && current.confirmation.index >= matches[0] + anchor.length) {
      attempts.push(current.confirmation.attempt);
    }
  }
  return attempts;
}

function quantities(rows) {
  const result = new Map();
  for (const [name, quantity] of rows) {
    const key = nameKey(name);
    const qty = Number(quantity);
    if (!key || !Number.isSafeInteger(qty) || qty < 1) return null;
    result.set(key, (result.get(key) || 0) + qty);
  }
  return result;
}

function sameItems(left, right) {
  return left?.size && right?.size === left.size && [...left].every(([item, qty]) => right.get(item) === qty);
}

function sameDecisionPlan(plan, registration) {
  const period = registration.desired_period || {};
  if (!plan || !sameTime(at(plan.start_date, plan.pickup_time), at(period.start_date, period.start_time))
      || !sameTime(at(plan.end_date, plan.return_time), at(period.end_date, period.end_time))) return null;
  const interpreted = quantities((plan.equipment || []).map(item => [item.item || item.name, item.quantity]));
  const approved = quantities((registration.desired_after || []).map(item => [item.name, item.quantity]));
  return sameItems(interpreted, approved) ? plan : null;
}

function matchingTrades(attempt, trades) {
  return trades.filter(t => active(t.contract_status)
    && (!attempt.tradeId || t.trade_id === attempt.tradeId)
    && (attempt.phone.length >= 10 ? phone(t.customer_phone) === attempt.phone : Boolean(attempt.tradeId))
    && sameTime(t.checkout_at, attempt.pickup) && sameTime(t.return_at, attempt.dropoff));
}

export function matchApp(attempt, trades, items) {
  const matching = matchingTrades(attempt, trades);
  if (matching.length !== 1) return null;
  const trade = matching[0];
  const schedule = items.filter(row => row.trade_id === trade.trade_id && !row.removed_at && row.checkout_state !== 'excluded');
  if (!sameItems(quantities(attempt.plan.map(item => [item.name, item.quantity])),
    quantities(schedule.filter(row => !row.is_component).map(row => [row.name, row.qty])))) return null;
  return { trade, schedule };
}

export function bookingGasClient(env, fetchImpl) {
  let values;
  async function request(action, params = {}, body = {}) {
    values ||= Object.fromEntries(fs.readFileSync(env.VILLAGE_FINANCE_ENV, 'utf8').split(/\r?\n/)
      .map(line => line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/)).filter(Boolean)
      .map(([, key, value]) => [key, value.replace(/^(['"])(.*)\1$/, '$2')]));
    if (!values.VILLAGE2_API_URL || !values.VILLAGE2_API_KEY) throw Error('gas_read_config_missing');
    const url = new URL(values.VILLAGE2_API_URL);
    for (const [key, value] of Object.entries({ action, ...params })) url.searchParams.set(key, value);
    const response = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, key: values.VILLAGE2_API_KEY }), signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error('gas_read_failed');
    return response.json();
  }
  return {
    async search(sheet, col, query) {
      const data = await request('search', { sheet, col, query });
      if (!Array.isArray(data.results)) throw Error('gas_read_incomplete');
      return data.results.map(row => row.data);
    },
    async repairProjection(id, scheduleIds) {
      const status = await request('repairTradeProjection', {}, { tid: id, statusOnly: true });
      const matchesSource = Array.isArray(status.sourceScheduleIds)
        && status.sourceScheduleIds.length === scheduleIds.length
        && scheduleIds.every(value => status.sourceScheduleIds.includes(value));
      if (status.success !== true || status.tradeId !== id || !matchesSource
          || !Array.isArray(status.claims) || status.claims.length
          || status.queue?.parseError || status.queue?.degraded) return false;
      if (!status.queue) {
        const queued = await request('repairTradeProjection', {}, { tid: id });
        if (queued.success !== true || queued.tradeId !== id || queued.projectionPending !== true) return false;
      }
      const drained = await request('repairTradeProjection', {}, { tid: id, drainPending: true });
      return drained.success === true && drained.tradeId === id && drained.drainPerformed === true;
    }
  };
}

async function readExactGasBooking(watch, id, search) {
  const [contracts, schedules] = await Promise.all([
    search('계약마스터', 'A', id), search('스케줄상세', 'B', id)
  ]);
  const exact = contracts.filter(row => row[0] === id);
  const rows = schedules.filter(row => row[1] === id && active(row[9]));
  if (exact.length !== 1 || exact[0][9] !== '예약' || watch.phone.length < 10
      || phone(exact[0][2]) !== watch.phone || !rows.length) return null;
  if (new Set(rows.map(row => row[0])).size !== rows.length || rows.some(row =>
    !String(row[0]).startsWith(id + '-') || !sameTime(at(row[5], row[6]), watch.pickup)
    || !sameTime(at(row[7], row[8]), watch.dropoff))) return null;
  const topLevel = rows.filter(row => !row[2] || nameKey(row[2]) === nameKey(row[3]));
  return sameItems(quantities(watch.plan.map(item => [item.name, item.quantity])),
    quantities(topLevel.map(row => [row[3], row[4]]))) ? rows : null;
}

export async function verifyGas(attempt, app, search) {
  const id = app.trade.trade_id;
  if (!tradeId(id)) return null;
  const [contracts, schedules] = await Promise.all([
    search('계약마스터', 'A', id), search('스케줄상세', 'B', id)
  ]);
  // Contract time-only cells can serialize with historical timezone offsets.
  // The booking period is confirmed by each schedule row and the app trade.
  // Use the contract for identity and state.
  const exact = contracts.filter(row => row[0] === id && active(row[9])
    && phone(row[2]).length >= 10 && phone(row[2]) === phone(app.trade.customer_phone)
    && (attempt.phone || attempt.tradeId || nameKey(row[1]) === nameKey(attempt.customer)));
  const rows = schedules.filter(row => row[1] === id && active(row[9]));
  if (exact.length !== 1 || rows.some(row => !sameTime(at(row[5], row[6]), attempt.pickup)
    || !sameTime(at(row[7], row[8]), attempt.dropoff))) return null;
  // GAS stores the physical rows of sets; compare the complete projection by schedule ID.
  if (rows.length !== app.schedule.length || !rows.every(row => app.schedule.some(item =>
    item.schedule_id === row[0] && nameKey(item.name) === nameKey(row[3]) && Number(item.qty) === Number(row[4])))) return null;
  if (!attempt.requestId) return id;
  const requests = await search('확인요청', 'A', attempt.requestId);
  const linked = requests.filter(row => row[0] === attempt.requestId);
  if (linked.length && !linked.every(row => row[15] === id)) return null;
  // Older operational paths can remove a finalized request. An absent RQ is
  // acceptable only with a uniquely identified contract and every schedule row above.
  return id;
}

function sameConfirmation(observation, attempt, maxDelay) {
  const elapsed = Date.parse(attempt.sourceAt) - Date.parse(observation.sourceAt);
  if (observation.room !== attempt.room || elapsed < 0 || elapsed > maxDelay || !Number.isFinite(elapsed)) return false;
  if (observation.pickupHint && attempt.pickup && !sameTime(observation.pickupHint, attempt.pickup)) return false;
  return Boolean(observation.operationId && observation.operationId === attempt.operationId) || Boolean(observation.confirmationKey
    && observation.confirmationKey === attempt.confirmationKey);
}

export async function trackConfirmed({
  attempts, previous = [], trades, items, search, now, rawConfirmationStart, repairProjection, readAppTrade, readResolvedLink
}) {
  const watches = new Map(previous.map(watch => [watch.periodKey || watch.key, watch]));
  const ordered = [...attempts].sort((a, b) => Date.parse(a.sourceAt) - Date.parse(b.sourceAt));
  const datedAttempts = ordered.filter(attempt => attempt.pickup);
  const rawStartMs = rawConfirmationStart ? Date.parse(rawConfirmationStart) : Date.parse(now) - 24 * hour;
  for (const attempt of ordered) {
    if (!attempt.pickup) {
      const observedMs = Date.parse(attempt.sourceAt);
      if (observedMs < rawStartMs || observedMs > Date.parse(now) || watches.has(attempt.key)) continue;
      const datedKeys = new Set([...watches.values(), ...datedAttempts]
        .filter(candidate => candidate.pickup && sameConfirmation(attempt, candidate, 48 * hour))
        .map(candidate => candidate.periodKey || candidate.key));
      const sameObservation = [...watches.values()].find(candidate => !candidate.pickup
        && sameConfirmation(candidate, attempt, hour)
        && (!candidate.pickupHint || !attempt.pickupHint || sameTime(candidate.pickupHint, attempt.pickupHint)));
      if (datedKeys.size !== 1 && !sameObservation) {
        watches.set(attempt.key, { ...attempt, firstSeen: now, state: 'open' });
      } else if (sameObservation && !sameObservation.pickupHint) {
        sameObservation.pickupHint = attempt.pickupHint;
        sameObservation.requestId ||= attempt.requestId;
      }
      continue;
    }
    const old = watches.get(attempt.key);
    if (old?.operationId === attempt.operationId && (old.verifiedTradeId || old.cancelledTradeId)) continue;
    if (old?.operationId === attempt.operationId && old.status === attempt.status) {
      if (!old.phone && attempt.phone) Object.assign(old, { phone: attempt.phone, customer: attempt.customer });
      continue;
    }
    if (old && Date.parse(old.sourceAt) > Date.parse(attempt.sourceAt)) continue;
    const pending = [...watches.values()].filter(watch => !watch.pickup
      && sameConfirmation(watch, attempt, 48 * hour));
    const precursor = pending.length === 1 && !datedAttempts.some(other =>
      other.key !== attempt.key && sameConfirmation(pending[0], other, 48 * hour)) ? pending[0] : null;
    const capturedAfterStart = Date.parse(attempt.sourceAt) >= rawStartMs;
    if (!old && !precursor && !capturedAfterStart && Date.parse(attempt.dropoff) < Date.parse(now)) continue;
    if (old && (old.plan.length && !attempt.plan.length
      || !old.operationId.startsWith('chat-') && attempt.operationId.startsWith('chat-'))) continue;
    const identity = old || precursor;
    if (precursor && !old) watches.delete(precursor.key);
    watches.set(attempt.key, {
      ...attempt, key: identity?.key || attempt.key, periodKey: attempt.key,
      requestId: attempt.requestId || old?.requestId,
      confirmationKey: attempt.confirmationKey || old?.confirmationKey,
      firstSeen: identity?.firstSeen || now, state: 'open'
    });
  }
  const currentTime = Date.parse(now);
  const open = [...watches.values()].filter(watch => watch.state === 'open')
    .sort((a, b) => {
      const aPickup = Date.parse(a.pickup || a.pickupHint);
      const bPickup = Date.parse(b.pickup || b.pickupHint);
      if (!Number.isFinite(aPickup) || !Number.isFinite(bPickup)) {
        return Number(Number.isFinite(aPickup)) - Number(Number.isFinite(bPickup));
      }
      return Number(aPickup < currentTime) - Number(bPickup < currentTime) || aPickup - bPickup;
    });
  for (let offset = 0; offset < open.length; offset += 3) {
    await Promise.all(open.slice(offset, offset + 3).map(watch =>
      checkRegistration(watch, trades, items, search, now, repairProjection, readAppTrade, readResolvedLink)));
  }
  return [...watches.values()];
}

async function checkRegistration(watch, trades, items, search, now, repairProjection, readAppTrade, readResolvedLink) {
  if (!watch.pickup) {
    watch.reason = watch.status === 'confirmation_preview_without_capture'
      ? watch.status : 'confirmed_plan_unavailable';
    watch.shouldNotify = true;
    if (watch.reason === 'confirmation_preview_without_capture' && trades && items && readResolvedLink) {
      // A staff/audit resolution explicitly links this list observation to an
      // identified trade. Independently verify that live trade and all rows.
      try {
        const id = tradeId(await readResolvedLink(watch));
        const trade = id && trades.find(row => row.trade_id === id && active(row.contract_status));
        const schedule = trade && items.filter(row => row.trade_id === id
          && !row.removed_at && row.checkout_state !== 'excluded');
        if (schedule?.length && await verifyGas({
          ...watch, tradeId: id, pickup: trade.checkout_at, dropoff: trade.return_at
        }, { trade, schedule }, search)) {
          Object.assign(watch, { state: 'verified', verifiedTradeId: id, verifiedAt: now,
            reason: null, shouldNotify: false });
        }
      } catch { /* Preserve the open preview if a readback is unavailable. */ }
    }
    return;
  }
  if (!trades || !items) {
    watch.reason = 'app_read_unavailable';
    watch.shouldNotify = true;
    return;
  }
  // While reads are unresolved, do not reuse a prior scan's alarm suppression.
  watch.shouldNotify = true;
  delete watch.locatedTradeId;
  delete watch.locatedPickup;
  delete watch.knownTradeId;
  try {
    let requests = [];
    if (watch.requestId && (!watch.tradeId || !watch.phone)) {
      requests = (await search('확인요청', 'A', watch.requestId))
        .filter(row => row[0] === watch.requestId && active(row[14]) && row[14] !== '보류');
    }
    if (!requests.length && !watch.tradeId && ['partial_success', 'receipt_missing'].includes(watch.status)
        && canonicalOperationId.test(watch.operationId)) {
      // A replacement RQ can be written after the operation fence, before its
      // ID comes back. Its no-replay marker is persisted by the same GAS operation.
      const marker = '자동등록 처리중(재실행 금지) [' + watch.operationId + ']';
      const replacements = (await search('확인요청', 'O', marker)).filter(row =>
        requestId(row[0]) && String(row[14]).includes(marker)
        && sameTime(at(row[1], row[2]), watch.pickup) && sameTime(at(row[3], row[4]), watch.dropoff)
        && (!watch.phone || phone(row[11]) === watch.phone));
      if (replacements.length && replacements.every(row => row[0] === replacements[0][0])) {
        requests = replacements;
        watch.requestId = replacements[0][0];
      }
    }
    const phones = [...new Set(requests.map(row => phone(row[11])).filter(Boolean))];
    const linkedId = tradeId(requests[0]?.[15]);
    if (phones.length === 1) watch.phone ||= phones[0];
    if (linkedId && requests.every(row => row[15] === linkedId)) watch.tradeId ||= linkedId;
    if (!watch.tradeId && !watch.phone && readResolvedLink) {
      let reviewedId;
      try { reviewedId = tradeId(await readResolvedLink(watch)); } catch { /* Keep independent checks active. */ }
      const linkedWatch = { ...watch, tradeId: reviewedId };
      const reviewed = reviewedId && matchApp(linkedWatch, trades, items);
      if (reviewed && await verifyGas(linkedWatch, reviewed, search)) {
        Object.assign(watch, { state: 'verified', tradeId: reviewedId, verifiedTradeId: reviewedId,
          verifiedAt: now, reason: null, shouldNotify: false });
        return;
      }
    }
    const cancelled = trades.find(trade => trade.trade_id === watch.tradeId && trade.contract_status === '취소'
      && sameTime(trade.checkout_at, watch.pickup) && sameTime(trade.return_at, watch.dropoff)
      && Date.parse(trade.updated_at) >= Date.parse(watch.sourceAt));
    if (cancelled) {
      const contracts = await search('계약마스터', 'A', cancelled.trade_id);
      if (contracts.filter(row => row[0] === cancelled.trade_id).length === 1
          && contracts.some(row => row[0] === cancelled.trade_id && row[9] === '취소'
            && phone(row[2]).length >= 10 && phone(row[2]) === phone(cancelled.customer_phone))) {
        Object.assign(watch, { state: 'cancelled', cancelledTradeId: cancelled.trade_id, verifiedAt: now,
          reason: null, shouldNotify: false });
        return;
      }
    }
    const linkedAppTrade = watch.tradeId && trades.find(trade => trade.trade_id === watch.tradeId);
    const exactActiveLink = linkedAppTrade && active(linkedAppTrade.contract_status)
      && (!watch.phone || phone(linkedAppTrade.customer_phone) === watch.phone);
    const matching = matchingTrades(watch, trades);
    const knownTrade = matching.length === 1;
    watch.knownTradeId = (knownTrade ? matching[0].trade_id : null) || (exactActiveLink ? linkedAppTrade.trade_id : null);
    // An upcoming or ongoing rental still needs attention when a trade exists
    // but its schedule or source has not been verified. Avoid new schedule-only
    // alerts for historical rentals with a known trade.
    watch.shouldNotify = !watch.knownTradeId || Date.parse(now) < Date.parse(watch.dropoff);
    if (exactActiveLink && !knownTrade) {
      // A new pickup on the same exact transaction must not sound a missing-trade alarm.
      // Re-read the current schedule separately before sending a correction to an old alert.
      watch.reason = 'app_period_changed';
      const schedule = items.filter(row => row.trade_id === linkedAppTrade.trade_id
        && !row.removed_at && row.checkout_state !== 'excluded');
      if (schedule.length && await verifyGas({
        ...watch, pickup: linkedAppTrade.checkout_at, dropoff: linkedAppTrade.return_at, requestId: null
      }, { trade: linkedAppTrade, schedule }, search)) {
        watch.shouldNotify = false;
        watch.locatedTradeId = linkedAppTrade.trade_id;
        watch.locatedPickup = new Date(Date.parse(linkedAppTrade.checkout_at) + 9 * 3600000)
          .toISOString().slice(0, 19) + '+09:00';
      }
      return;
    }
    let app = matchApp(watch, trades, items);
    if (!app) {
      watch.reason = knownTrade ? 'app_schedule_unverified' : 'app_trade_unverified';
      if (!knownTrade && requests.some(row => /재실행 금지/.test(row[14] || ''))) {
        watch.reason = 'registration_outcome_uncertain';
      } else if (!knownTrade && requests.length && !watch.tradeId) {
        watch.reason = 'pending_request_no_trade';
      }
      // Recover only the app projection of an existing, exact GAS booking.
      // A pending request, an ambiguous match or a timed-out registration is
      // not proof of a trade and must never start a second registration here.
      const canRepairProjection = Boolean(repairProjection && readAppTrade);
      const canCheckSource = matching.length === 0 || knownTrade && canRepairProjection;
      if (canCheckSource && watch.planComplete !== false && watch.phone.length >= 10 && watch.plan.length
          && Date.parse(now) < Date.parse(watch.dropoff)) {
        let id = matching[0]?.trade_id || watch.tradeId;
        if (!id) {
          // The request link can be missing even after contract and schedule writes.
          // Use the phone suffix only to search, then require exact identity and dates.
          const contracts = await search('계약마스터', 'C', watch.phone.slice(-4));
          const candidates = contracts.filter(row => tradeId(row[0]) && row[9] === '예약'
            && phone(row[2]) === watch.phone && dateOf(row[4]) === dateOf(watch.pickup)
            && dateOf(row[6]) === dateOf(watch.dropoff));
          if (candidates.length === 1) id = candidates[0][0];
        }
        const source = id && (!trades.some(trade => trade.trade_id === id) || knownTrade)
          ? await readExactGasBooking(watch, id, search) : null;
        if (source) {
          watch.reason = 'app_projection_unverified';
          watch.knownTradeId = id;
          if (canRepairProjection) {
            try {
              await repairProjection(id, source.map(row => row[0]));
            } catch {
              // The write response can be lost after it applies. Read before any next attempt.
            }
            const current = await readAppTrade(id);
            app = matchApp({ ...watch, tradeId: id }, current.trades, current.items);
          }
        }
      }
      if (!app) return;
    }
    const id = await verifyGas(watch, app, search);
    if (id) {
      Object.assign(watch, { state: 'verified', verifiedTradeId: id, verifiedAt: now, reason: null });
    } else {
      watch.reason = 'gas_trade_or_schedule_unverified';
      // A receipt cannot replace a current authoritative readback.
      if (watch.status !== 'ok') watch.shouldNotify = true;
    }
  } catch {
    watch.reason = 'gas_read_unavailable';
  }
}
