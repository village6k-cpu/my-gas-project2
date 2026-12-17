import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmedAttempts, trackConfirmed } from './confirmed-bookings.mjs';
import { bookingNotice, bookingWork } from './confirmed-booking-publication.mjs';

const now = '2026-11-28T12:30:00.000Z';
const desired_period = { start_date: '2026-11-29', start_time: '20:00', end_date: '2026-11-30', end_time: '20:00' };
const job = {
  job_id: 'job-one', room_key: 'room-one', updated_at: now, state: 'superseded',
  tool_receipts: [{
    schema: 'village-confirmed-reservation-commit-receipt/v1', room_key: 'room-one', job_id: 'job-one',
    operation_id: 'operation-one', status: 'failed',
    authorized_registration: { confirmed: true, desired_period,
      pending_request_candidate: { customer_name: '테스트 고객', phone: '01012345678' },
      desired_after: [{ name: 'FX6', quantity: 1 }, { name: 'Grip arm', quantity: 1 }] }
  }]
};
const [attempt] = confirmedAttempts(job);
const trade = { trade_id: '261129-001', customer_phone: '01012345678', contract_status: '예약',
  checkout_at: attempt.pickup, return_at: attempt.dropoff };
const items = [{ name: 'FX6', schedule_id: '261129-001-01' }, { name: 'Grip arm', schedule_id: '261129-001-02' }]
  .map(item => ({ ...item, trade_id: trade.trade_id, qty: 1 }));
const search = async sheet => sheet === '계약마스터'
  ? [[trade.trade_id, '테스트 고객', trade.customer_phone, '', '2026-11-29', '20:00', '2026-11-30', '20:00', 1, '예약']]
  : items.map(item => [item.schedule_id, trade.trade_id, '', item.name, item.qty, '2026-11-29', '20:00',
    '2026-11-30', '20:00', '예약']);
const check = overrides => trackConfirmed({ attempts: [attempt], now, trades: [], items: [], search, ...overrides });

test('a failed confirmed operation survives supersession and has its own owner alert and pickup deadline', async () => {
  const [watch] = await check({ search: async () => [] });
  assert.equal(watch.state, 'open');
  assert.equal(watch.reason, 'app_trade_unverified');
  const work = bookingWork(watch, now);
  assert.equal(work.due_at, '2026-11-29T11:00:00.000Z');
  assert.match(bookingNotice(watch, 'UOWNER', now).text, /헤이빌리.*거래번호/);
  assert.doesNotMatch(bookingNotice(watch, 'UOWNER', now).text, /01012345678/);
  assert.equal(confirmedAttempts({ ...job, room_key: 'different' }).length, 0);
});

test('confirmation requests, duplicate candidates and missing app schedule cannot close the obligation', async () => {
  const [old] = await check({});
  for (const overrides of [{ trades: [trade], items: items.slice(0, 1) },
    { trades: [trade, { ...trade, trade_id: '261129-002' }], items }]) {
    const [watch] = await check({ previous: [old], ...overrides });
    assert.equal(watch.state, 'open');
  }
});

test('a blocked booking stays open after pickup and only closes on independent GAS and app readback', async () => {
  const open = await check({});
  const clock = '2026-12-01T10:00:00.000Z';
  const [blocked] = await check({ attempts: [], previous: open, now: clock, trades: [trade], items,
    search: async () => { throw Error('offline'); } });
  assert.equal(blocked.state, 'open');
  assert.equal(blocked.reason, 'gas_read_unavailable');
  const [verified] = await check({ attempts: [], previous: open, now: clock, trades: [trade], items });
  assert.equal(verified.verifiedTradeId, trade.trade_id);
  assert.equal(verified.state, 'verified');
});

test('fenced commits without a receipt are tracked, never replayed', async () => {
  const [pending] = confirmedAttempts({ ...job, tool_receipts: [], tool_operation: {
    tool: 'confirmed_reservation_commit', operation_id: 'operation-one', registration_target: {
      desired_period, request_id: 'RQ-261128-001'
    }
  } });
  const [watch] = await check({ attempts: [pending], search: async () => [] });
  assert.equal(watch.requestId, 'RQ-261128-001');
  assert.equal(watch.status, 'receipt_missing');
  assert.equal(watch.state, 'open');
});

test('an upcoming trade with an unverified schedule alerts with its known trade number', async () => {
  const [watch] = await check({ trades: [trade], items: [] });
  assert.equal(watch.state, 'open');
  assert.equal(watch.reason, 'app_schedule_unverified');
  assert.equal(watch.shouldNotify, true);
  assert.match(bookingNotice(watch, 'UOWNER', now).text, /거래번호: 261129-001/);
});

test('a same-job decision may supply contact only for the exact approved plan and period', () => {
  const noContact = structuredClone(job);
  delete noContact.tool_receipts[0].authorized_registration.pending_request_candidate;
  const candidate = { start_date: desired_period.start_date, pickup_time: desired_period.start_time,
    end_date: desired_period.end_date, return_time: desired_period.end_time,
    phone: '01012345678', equipment: [{ item: 'FX6', quantity: 1 }, { item: 'Grip arm', quantity: 1 }] };
  noContact.result = { content: JSON.stringify({ sheet_row_candidate: candidate }) };
  assert.equal(confirmedAttempts(noContact)[0].phone, '01012345678');
  noContact.result.content = JSON.stringify({ sheet_row_candidate: { ...candidate, pickup_time: '21:00' } });
  assert.equal(confirmedAttempts(noContact)[0].phone, '');
});

test('contact from the same operation enriches a retained watch despite prior job update time', async () => {
  const [verified] = await check({ previous: [{ ...attempt, sourceAt: '2026-11-28T13:00:00.000Z',
    phone: '', firstSeen: now, state: 'open' }], trades: [trade], items });
  assert.equal(verified.verifiedTradeId, trade.trade_id);
});

test('a newer cancellation closes only the exact trade after both ledgers agree', async () => {
  const cancelled = { ...trade, contract_status: '취소', updated_at: '2026-11-28T14:00:00.000Z' };
  const linked = { ...attempt, tradeId: trade.trade_id };
  const reversed = async sheet => (await search(sheet)).map(row => sheet === '계약마스터'
    ? row.map((value, index) => index === 9 ? '취소' : value) : row);
  const [verified] = await check({ attempts: [linked], trades: [cancelled], search: reversed });
  assert.equal(verified.state, 'cancelled');
  const [unverified] = await check({ attempts: [linked], trades: [cancelled] });
  assert.equal(unverified.state, 'open');
});

test('staff confirmation survives later equipment conversation, but a later staff cancellation supersedes it', () => {
  const messages = [
    { role: 'staff', message_id: 'confirm', text: '넵, 감독님 예약 확정해드렸습니다!' },
    { role: 'customer', message_id: 'accessory', text: '조이포토 말씀하시는 건가요?' },
    { role: 'staff', message_id: 'answer', text: '네네' }
  ];
  const captured = {
    ...job, tool_receipts: [],
    result: { content: JSON.stringify({ reservation_inquiry: { confirmed: true }, sheet_row_candidate: {
      plan_complete: true, customer_name: '테스트 고객', phone: '01012345678', start_date: desired_period.start_date,
      pickup_time: desired_period.start_time, end_date: desired_period.end_date, return_time: desired_period.end_time,
      equipment: [{ item: 'FX6', quantity: 1 }, { item: 'Grip arm', quantity: 1 }]
    } }) },
    local_context: { turn_internal: { snapshot: { navigation: { conversation_evidence: {
      capture_integrity: { ok: true }, messages
    } } } } }
  };
  assert.equal(confirmedAttempts(captured)[0].status, 'captured_confirmation_no_commit');
  messages.push({ role: 'staff', message_id: 'cancel', text: '요청하신 예약 취소해드렸습니다.' });
  assert.equal(confirmedAttempts(captured).length, 0);
});

test('a proven GAS trade with no app row triggers repair and closes only after independent readback', async () => {
  const linked = { ...attempt, tradeId: trade.trade_id };
  const calls = [];
  const repairProjection = async (id, ids) => {
    calls.push([id, ids]);
    throw Error('repair response lost');
  };
  const [fixed] = await check({ attempts: [linked], repairProjection, readAppTrade: async () => ({ trades: [trade], items }) });
  assert.deepEqual(calls, [[trade.trade_id, ['261129-001-01', '261129-001-02']]]);
  assert.equal(fixed.state, 'verified');
  assert.equal(fixed.verifiedTradeId, trade.trade_id);
  const [stillOpen] = await check({ attempts: [linked], repairProjection, readAppTrade: async () => ({ trades: [trade], items: items.slice(1) }) });
  assert.equal(stillOpen.state, 'open');
  assert.equal(stillOpen.reason, 'app_projection_unverified');
  assert.equal(stillOpen.shouldNotify, true);
});

test('a request-only registration with commit uncertainty alerts the owner and performs no repair or replay', async () => {
  const request = Array(16).fill('');
  request[0] = 'RQ-261128-001';
  request[11] = trade.customer_phone;
  request[14] = '⚠️ 자동등록 처리중(재실행 금지) [op]';
  const [watch] = await check({
    attempts: [{ ...attempt, requestId: request[0], status: 'partial_success' }],
    search: async sheet => sheet === '확인요청' ? [request] : [],
    repairProjection: async () => assert.fail('there is no verified GAS trade to repair'),
    readAppTrade: async () => assert.fail('nothing could have been repaired')
  });
  assert.equal(watch.state, 'open');
  assert.equal(watch.reason, 'registration_outcome_uncertain');
  assert.equal(watch.shouldNotify, true);
  assert.match(bookingNotice(watch, 'UOWNER', now).text, /부분 적용 여부 확인 필요/);
});

test('an app outage keeps the open booking and uses an unavailable-read alert', async () => {
  const [old] = await check({});
  const [watch] = await check({ attempts: [], previous: [old], trades: undefined, items: undefined });
  assert.equal(watch.state, 'open');
  assert.equal(watch.reason, 'app_read_unavailable');
  assert.equal(watch.shouldNotify, true);
});

test('the exact linked trade with a later pickup is not reported as missing', async () => {
  const later = { ...trade, checkout_at: '2026-11-29T21:00:00+09:00' };
  const readLater = async sheet => (await search(sheet)).map(row => sheet === '스케줄상세'
    ? row.map((value, index) => index === 6 ? '21:00' : value) : row);
  const [watch] = await check({ attempts: [{ ...attempt, tradeId: later.trade_id }], trades: [later], items, search: readLater });
  assert.equal(watch.state, 'open');
  assert.equal(watch.reason, 'app_period_changed');
  assert.equal(watch.shouldNotify, false);
  assert.equal(watch.locatedTradeId, later.trade_id);
  assert.match(bookingNotice(watch, 'UOWNER', now, 'located').text, /21:00 KST/);
});

test('a lost response can locate the replacement request by the exact durable marker and dates', async () => {
  const operationId = '12345678-1234-4123-a123-123456789abc';
  const replacement = Array(16).fill('');
  replacement.splice(0, 5, 'RQ-261128-002', desired_period.start_date, desired_period.start_time,
    desired_period.end_date, desired_period.end_time);
  replacement[11] = trade.customer_phone;
  replacement[14] = '⚠️ 자동등록 처리중(재실행 금지) [' + operationId + ']';
  const [watch] = await check({
    attempts: [{ ...attempt, operationId, requestId: 'RQ-261128-001', status: 'partial_success' }],
    search: async (sheet, col) => sheet === '확인요청' && col === 'O' ? [replacement] : [],
    repairProjection: async () => assert.fail('the operation marker does not authorize replay')
  });
  assert.equal(watch.requestId, replacement[0]);
  assert.equal(watch.state, 'open');
  assert.equal(watch.reason, 'registration_outcome_uncertain');
  assert.equal(watch.shouldNotify, true);
});

test('a separately verified work resolution survives another scan only when both booking ledgers match', async () => {
  const withoutContact = { ...attempt, customer: '카톡 표시명', phone: '', requestId: 'RQ-261128-001' };
  const readResolvedLink = async () => trade.trade_id;
  const verified = await check({ attempts: [withoutContact], trades: [trade], items, readResolvedLink });
  assert.equal(verified[0].verifiedTradeId, trade.trade_id);
  const incomplete = await check({ attempts: [withoutContact], trades: [trade], items: items.slice(0, 1), readResolvedLink });
  assert.equal(incomplete[0].state, 'open');
});

test('a right-aligned staff confirmation with incomplete intake and no registration receipt is tracked', async () => {
  const messages = [
    { role: 'unknown', message_id: 'customer', text: 'FX6으로 부탁합니다',
      layout: { left: 55, right: 168, viewport_width: 1280 } },
    { role: 'unknown', message_id: 'confirmation', text: '넵, 감독님 예약 확정해드렸습니다!',
      layout: { left: 1052, right: 1260, viewport_width: 1280 } }
  ];
  const captured = {
    ...job, tool_receipts: [],
    result: { content: JSON.stringify({ inquiry_disposition: 'already_applied', reservation_inquiry: { confirmed: true },
      sheet_row_candidate: { plan_complete: false, customer_name: '테스트 고객', phone: trade.customer_phone,
        start_date: desired_period.start_date, pickup_time: desired_period.start_time,
        end_date: desired_period.end_date, return_time: desired_period.end_time,
        equipment: [{ item: 'FX6', quantity: 1 }] } }) },
    local_context: { turn_internal: { snapshot: { navigation: { conversation_evidence: {
      capture_integrity: { ok: true }, messages
    } } } } }
  };
  const [pending] = confirmedAttempts(captured);
  assert.equal(pending.status, 'captured_confirmation_no_commit');
  assert.equal(pending.planComplete, false);
  const [open] = await check({ attempts: [pending], search: async () => [],
    repairProjection: async () => assert.fail('cannot repair an incomplete plan') });
  assert.equal(open.state, 'open');
  assert.equal(open.shouldNotify, true);

  messages[1].layout = { left: 55, right: 260, viewport_width: 1280 };
  assert.deepEqual(confirmedAttempts(captured), []);
  messages[1].layout = { left: 1052, right: 1260, viewport_width: 1280 };
  messages[1].role = 'customer';
  assert.deepEqual(confirmedAttempts(captured), []);
  messages[1].role = 'unknown';
  messages.push({ role: 'unknown', message_id: 'cancel', text: '예약 취소해드렸습니다.',
    layout: { left: 1030, right: 1260, viewport_width: 1280 } });
  assert.deepEqual(confirmedAttempts(captured), []);
});

test('an apparent match from the app alone does not skip independent registration verification', async () => {
  const [open] = await check({
    attempts: [{ ...attempt, status: 'captured_confirmation_no_commit' }], trades: [trade], items,
    search: async () => []
  });
  assert.equal(open.state, 'open');
  assert.equal(open.reason, 'gas_trade_or_schedule_unverified');
  const [verified] = await check({
    attempts: [{ ...attempt, status: 'captured_confirmation_no_commit' }], trades: [trade], items
  });
  assert.equal(verified.verifiedTradeId, trade.trade_id);
});

test('an existing app trade with missing schedule is repaired only after the full GAS plan matches', async () => {
  const calls = [];
  const [verified] = await check({ trades: [trade], items: items.slice(0, 1),
    repairProjection: async (id, ids) => calls.push([id, ids]),
    readAppTrade: async () => ({ trades: [trade], items }) });
  assert.deepEqual(calls, [[trade.trade_id, items.map(item => item.schedule_id)]]);
  assert.equal(verified.verifiedTradeId, trade.trade_id);
});

test('an app outage rechecks link state and alerts when a prior suppression is no longer current', async () => {
  const [open] = await check({ attempts: [], trades: undefined, items: undefined,
    previous: [{ ...attempt, tradeId: trade.trade_id, firstSeen: now, state: 'open', shouldNotify: false }] });
  assert.equal(open.reason, 'app_read_unavailable');
  assert.equal(open.shouldNotify, true);
});

test('a superseded turn with an explicit staff confirmation alerts before any model result or request exists', async () => {
  const messages = [
    { message_id: 'dom-16', role: 'staff', text: 'FX6는 가능합니다' },
    { message_id: 'dom-17', role: 'customer', text: '6로 부탁합니다!' },
    { message_id: 'dom-18', role: 'unknown', text: '넵, 감독님 예약 확정해드렸습니다!',
      layout: { left: 1052, right: 1260, viewport_width: 1280 } }
  ];
  const captured = {
    ...job, created_at: now, room_revision: 91, tool_receipts: [],
    local_context: { job: { customerName: '테스트 고객', previewText: messages[2].text },
      turn_internal: { snapshot: { capturedAt: now, navigation: {
        conversation_evidence: { capture_integrity: { ok: true }, messages } } } } }
  };
  const raw = confirmedAttempts(captured);
  assert.equal(raw.length, 1);
  const [open] = await check({ attempts: raw, search: async () => assert.fail('unknown booking identity') });
  assert.equal(open.state, 'open');
  assert.equal(open.shouldNotify, true);
  assert.equal(open.reason, 'confirmed_plan_unavailable');
  assert.match(bookingNotice(open, 'UOWNER', now).text, /반출: 미확인/);
  assert.equal(bookingWork(open, now).due_at, null);

  const later = structuredClone(captured);
  later.created_at = '2026-11-28T12:32:00.000Z';
  later.room_revision = 95;
  const laterMessages = later.local_context.turn_internal.snapshot.navigation.conversation_evidence.messages;
  for (const [index, message] of laterMessages.entries()) message.message_id = 'dom-' + (index + 5);
  laterMessages.push({ message_id: 'dom-8', role: 'customer', text: '그립은 따로 있나요?' });
  later.local_context.job.previewText = laterMessages.at(-1).text;
  assert.deepEqual(confirmedAttempts(later), [], 'an older bubble alone must not generate an alert');

  later.tool_receipts = structuredClone(job.tool_receipts);
  later.tool_receipts[0].created_at = later.created_at;
  later.tool_receipts[0].authorized_registration.source_evidence = { staff_message_ids: ['dom-7'] };
  const [linked] = await check({ attempts: [...raw, ...confirmedAttempts(later)], previous: [open],
    trades: [trade], items, now: later.created_at });
  assert.equal(linked.key, open.key, 'retain the original alert and follow-up identity');
  assert.equal(linked.pickup, attempt.pickup);
  assert.equal(linked.state, 'verified');
  assert.equal(linked.verifiedTradeId, trade.trade_id);

  captured.local_context.job.previewText = messages[1].text;
  assert.deepEqual(confirmedAttempts(captured), [], 'raw-only detection requires the live list preview');
  captured.local_context.job.previewText = messages[2].text;
  messages[2].role = 'customer';
  assert.deepEqual(confirmedAttempts(captured), [], 'a customer bubble cannot claim staff approval');
});

test('a first scan after an outage still alerts on a confirmation captured before pickup', async () => {
  const now = '2026-12-01T00:00:00.000Z';
  const [watch] = await check({
    now, rawConfirmationStart: '2026-11-28T00:00:00.000Z', search: async () => []
  });
  assert.equal(watch?.state, 'open');
  assert.equal(watch.shouldNotify, true);
  assert.match(bookingNotice(watch, 'UOWNER', now).text, /반출 시각이 지났습니다/);
});

test('a read failure still alerts when Heybilli already has a trade number', async () => {
  const [open] = await check({
    attempts: [{ ...attempt, status: 'ok' }], trades: [trade], items,
    search: async () => { throw Error('offline'); }
  });
  assert.equal(open.state, 'open');
  assert.equal(open.shouldNotify, true);
  assert.equal(open.reason, 'gas_read_unavailable');
});

test('an exact GAS booking can recover its app projection during an ongoing rental', async () => {
  const clock = '2026-11-29T13:00:00.000Z';
  const calls = [];
  const [watch] = await check({ now: clock, repairProjection: async id => calls.push(id),
    readAppTrade: async () => ({ trades: [trade], items }) });
  assert.deepEqual(calls, [trade.trade_id]);
  assert.equal(watch.verifiedTradeId, trade.trade_id);
});

test('a known pickup stays on the alert and work card when return time is unavailable', async () => {
  const captured = structuredClone(job);
  captured.tool_receipts[0].authorized_registration.desired_period = { ...desired_period, end_time: '' };
  const observed = confirmedAttempts(captured);
  assert.equal(observed.length, 1);
  const [watch] = await check({ attempts: observed, search: async () => assert.fail('incomplete period') });
  assert.equal(watch.state, 'open');
  assert.equal(watch.reason, 'confirmed_plan_unavailable');
  assert.match(bookingNotice(watch, 'UOWNER', now).text, /반출: 2026-11-29 20:00 KST/);
  assert.equal(bookingWork(watch, now).due_at, '2026-11-29T11:00:00.000Z');
});

test('a recent staff hold followed by a customer acknowledgement starts a watch', () => {
  const messages = [
    { message_id: 'dom-1', role: 'customer', text: '내일 11:30에 카메라 예약 부탁드립니다' },
    { message_id: 'dom-2', role: 'staff', text: '네, 잡아 드리겠습니다' },
    { message_id: 'dom-3', role: 'customer', text: '넵 부탁드리겠습니다 감사합니다' }
  ];
  const captured = { ...job, created_at: now, tool_receipts: [],
    local_context: { job: { previewText: messages.at(-1).text }, turn_internal: {
      snapshot: { capturedAt: now, navigation: { conversation_evidence: { capture_integrity: { ok: true }, messages } } }
    } } };
  assert.equal(confirmedAttempts(captured).length, 1);
  messages[1].text = '네, 재고 확인해 드리겠습니다';
  assert.deepEqual(confirmedAttempts(captured), []);
  messages[1].text = '네, 잡아 드리겠습니다';
  messages[2].text = '예약은 취소 부탁드립니다';
  captured.local_context.job.previewText = messages[2].text;
  assert.deepEqual(confirmedAttempts(captured), []);
});

test('staff linkage closes a list-only alert only after exact GAS and app readback', async () => {
  const preview = { ...attempt, key: 'preview', operationId: 'preview-key', phone: '',
    plan: [], pickup: null, dropoff: null, status: 'confirmation_preview_without_capture' };
  const input = { attempts: [preview], now, trades: [trade], items, search,
    readResolvedLink: async () => trade.trade_id };
  const [unlinked] = await trackConfirmed({ ...input, readResolvedLink: async () => null });
  const [mismatch] = await trackConfirmed({ ...input, items: items.slice(0, 1) });
  const [verified] = await trackConfirmed(input);
  assert.equal(unlinked.state, 'open');
  assert.equal(mismatch.state, 'open');
  assert.equal(verified.state, 'verified');
  assert.equal(verified.verifiedTradeId, trade.trade_id);
});
