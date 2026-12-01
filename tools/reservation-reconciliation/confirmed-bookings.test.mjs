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
const items = [{ name: 'FX6', schedule_id: 'id-1' }, { name: 'Grip arm', schedule_id: 'id-2' }]
  .map(item => ({ ...item, trade_id: trade.trade_id, qty: 1 }));
const search = async sheet => sheet === '계약마스터'
  ? [[trade.trade_id, '테스트 고객', trade.customer_phone, '', '2026-11-29', '20:00', '2026-11-30', '20:00', 1, '예약']]
  : items.map(item => [item.schedule_id, trade.trade_id, '', item.name, item.qty, '2026-11-29', '20:00',
    '2026-11-30', '20:00', '예약']);
const check = overrides => trackConfirmed({ attempts: [attempt], now, trades: [], items: [], search, ...overrides });

test('a failed confirmed operation survives supersession and has its own owner alert and pickup deadline', async () => {
  const [watch] = await check({});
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

test('an existing exact trade with a projection discrepancy stays open without a missing-trade alert', async () => {
  const [watch] = await check({ trades: [trade], items: [] });
  assert.equal(watch.state, 'open');
  assert.equal(watch.reason, 'app_schedule_unverified');
  assert.equal(watch.shouldNotify, false);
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
