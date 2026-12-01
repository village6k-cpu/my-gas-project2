import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { parseDecision } from './reconcile.mjs';

const operationType = 'confirmed_reservation_commit';
const requestId = value => /^RQ-\d{6}-\d+$/i.test(value || '') ? value.toUpperCase() : null;
const tradeId = value => /^\d{6}-\d+$/.test(value || '') ? value : null;
const phone = value => String(value || '').replace(/[^0-9]/g, '').replace(/^82(?=10)/, '0')
  .replace(/^(?=10\d{8}$)/, '0');
const nameKey = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const active = value => !['취소', '거절', '제외', '삭제'].includes(value);
const dateOf = value => String(value || '').match(/^\d{4}-\d{2}-\d{2}/)?.[0];
const timeOf = value => String(value || '').match(/(?:^|[ T])(\d{1,2}:\d{2})/)?.[1].padStart(5, '0');
const confirmedText = /예약(?:을|은|이)?\s*(?:정상적으로\s*)?(?:확정|완료)(?:해\s*드렸|해\s*드렸습니다|됐|되었|입니다|했습니다)/;
const at = (day, time) => dateOf(day) && timeOf(time) ? `${dateOf(day)}T${timeOf(time)}:00+09:00` : null;
const sameTime = (a, b) => Boolean(a && b) && Date.parse(a) === Date.parse(b);

export function confirmedAttempts(job) {
  const attempts = new Map();
  const decision = parseDecision(job.result?.content);
  const plan = decision?.sheet_row_candidate;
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
    attempts.set(receipt.operation_id, {
      desired_period: registration.desired_period, plan: registration.desired_after,
      customer: candidate?.customer_name, phone: candidate?.phone,
      request_id: receipt.effective_request_id || receipt.request_id || registration.request_id,
      trade_id: receipt.trade_id, status: receipt.status, at: receipt.created_at
    });
  }
  const evidence = job.local_context?.turn_internal?.snapshot?.navigation?.conversation_evidence;
  // Before the commit fence exists, only act on a complete structured plan with
  // explicit staff confirmation in the captured room. This is an alert, never authorization to write.
  if (!attempts.size && decision?.reservation_inquiry?.confirmed === true &&
      decision.inquiry_disposition !== 'declined' && plan?.plan_complete === true &&
      evidence?.capture_integrity?.ok === true) {
    const lastStaff = evidence.messages?.filter(message => message.role === 'staff').at(-1);
    if (lastStaff?.message_id && confirmedText.test(lastStaff.text || '')) {
      const id = createHash('sha256').update(lastStaff.message_id).digest('hex');
      attempts.set('chat-' + id, {
        desired_period: { start_date: plan.start_date, start_time: plan.pickup_time,
          end_date: plan.end_date, end_time: plan.return_time },
        plan: (plan.equipment || []).map(line => ({ name: line.item || line.name, quantity: line.quantity })),
        customer: plan.customer_name, phone: plan.phone, status: 'captured_confirmation_no_commit'
      });
    }
  }
  return [...attempts].flatMap(([operationId, attempt]) => {
    const period = attempt.desired_period || {};
    const pickup = at(period.start_date, period.start_time);
    const dropoff = at(period.end_date, period.end_time);
    if (!pickup || !dropoff || !(Date.parse(dropoff) > Date.parse(pickup))) return [];
    const key = createHash('sha256').update(JSON.stringify([job.room_key, pickup, dropoff])).digest('hex');
    return [{ key, room: job.room_key, operationId, sourceAt: attempt.at || job.created_at || job.updated_at,
      customer: attempt.customer || job.local_context?.job?.customerName || '고객명 확인 필요',
      phone: phone(attempt.phone), requestId: requestId(attempt.request_id), tradeId: tradeId(attempt.trade_id),
      plan: attempt.plan || [], pickup, dropoff, status: attempt.status }];
  });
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
    && (attempt.tradeId ? t.trade_id === attempt.tradeId
      : attempt.phone.length >= 10 ? phone(t.customer_phone) === attempt.phone
        : attempt.requestId && nameKey(t.customer_name) === nameKey(attempt.customer))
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

export function gasReader(env, fetchImpl) {
  let values;
  return async (sheet, col, query) => {
    values ||= Object.fromEntries(fs.readFileSync(env.VILLAGE_FINANCE_ENV, 'utf8').split(/\r?\n/)
      .map(line => line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/)).filter(Boolean)
      .map(([, key, value]) => [key, value.replace(/^(['"])(.*)\1$/, '$2')]));
    if (!values.VILLAGE2_API_URL || !values.VILLAGE2_API_KEY) throw Error('gas_read_config_missing');
    const url = new URL(values.VILLAGE2_API_URL);
    for (const [key, value] of Object.entries({ action: 'search', sheet, col, query })) url.searchParams.set(key, value);
    const response = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: values.VILLAGE2_API_KEY }), signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw Error('gas_read_failed');
    const data = await response.json();
    if (!Array.isArray(data.results)) throw Error('gas_read_incomplete');
    return data.results.map(row => row.data);
  };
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

export async function trackConfirmed({ attempts, previous = [], trades, items, search, now }) {
  const watches = new Map(previous.map(watch => [watch.key, watch]));
  for (const attempt of [...attempts].sort((a, b) => Date.parse(a.sourceAt) - Date.parse(b.sourceAt))) {
    const old = watches.get(attempt.key);
    if (old?.operationId === attempt.operationId && (old.verifiedTradeId || old.cancelledTradeId)) continue;
    if (old?.operationId === attempt.operationId && old.status === attempt.status) {
      if (!old.phone && attempt.phone) Object.assign(old, { phone: attempt.phone, customer: attempt.customer });
      continue;
    }
    if (old && Date.parse(old.sourceAt) > Date.parse(attempt.sourceAt)) continue;
    if (!old && Date.parse(attempt.dropoff) < Date.parse(now)) continue;
    if (!old && ((attempt.status === 'ok' && matchingTrades(attempt, trades).length === 1)
      || (attempt.status === 'captured_confirmation_no_commit' && matchApp(attempt, trades, items)))) continue;
    if (old && (old.plan.length && !attempt.plan.length
      || !old.operationId.startsWith('chat-') && attempt.operationId.startsWith('chat-'))) continue;
    watches.set(attempt.key, { ...attempt, requestId: attempt.requestId || old?.requestId,
      firstSeen: old?.firstSeen || now, state: 'open' });
  }
  const open = [...watches.values()].filter(watch => watch.state === 'open')
    .sort((a, b) => Date.parse(a.pickup) - Date.parse(b.pickup));
  for (let offset = 0; offset < open.length; offset += 3) {
    await Promise.all(open.slice(offset, offset + 3).map(watch => checkRegistration(watch, trades, items, search, now)));
  }
  return [...watches.values()];
}

async function checkRegistration(watch, trades, items, search, now) {
  watch.shouldNotify = !(watch.tradeId && trades.some(trade => trade.trade_id === watch.tradeId
    && active(trade.contract_status)));
  try {
    if (watch.requestId && (!watch.phone || !watch.plan.length)) {
      const requests = (await search('확인요청', 'A', watch.requestId)).filter(row => row[0] === watch.requestId);
      const phones = [...new Set(requests.map(row => phone(row[11])).filter(Boolean))];
      const ids = [...new Set(requests.map(row => tradeId(row[15])).filter(Boolean))];
      if (phones.length === 1) watch.phone ||= phones[0];
      if (ids.length === 1) watch.tradeId ||= ids[0];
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
    const knownTrade = (watch.tradeId && trades.some(trade => trade.trade_id === watch.tradeId
      && active(trade.contract_status))) || matchingTrades(watch, trades).length === 1;
    watch.shouldNotify = !knownTrade;
    const app = matchApp(watch, trades, items);
    if (!app) {
      watch.reason = knownTrade ? 'app_schedule_unverified' : 'app_trade_unverified';
      return;
    }
    const id = await verifyGas(watch, app, search);
    if (id) {
      Object.assign(watch, { state: 'verified', verifiedTradeId: id, verifiedAt: now, reason: null });
    } else {
      watch.reason = 'gas_trade_or_schedule_unverified';
    }
  } catch {
    watch.reason = 'gas_read_unavailable';
  }
}
