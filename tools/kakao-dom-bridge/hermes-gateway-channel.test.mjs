import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rename as realRename, rm, writeFile as realWriteFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createHermesGatewayChannel } from './hermes-gateway-channel.mjs';

function event(jobId, roomKey, roomRevision, detectedAt = '2026-08-21T00:00:00.000Z') {
  return { job_id: jobId, room_key: roomKey, room_revision: roomRevision, detected_at: detectedAt };
}

test('fresh Kakao startup catch-up keeps its place ahead of later live jobs and after earlier live jobs', async () => {
  await withChannel(async ({ channel }) => {
    const detectedAt = '2026-11-30T11:30:29.006Z';
    for (const [job, events] of [
      ['dated-history', [{ reason: 'startup_catchup', recoveryOnly: true, displayTime: '11월 29일', detectedAt }]],
      ['older-time', [{ reason: 'startup_catchup', recoveryOnly: true, displayTime: '오후 7:20', detectedAt }]],
      ['future-time', [{ reason: 'startup_catchup', recoveryOnly: true, displayTime: '오후 8:40', detectedAt }]],
      ['earlier-live', [{ reason: 'mutation' }]],
      ['fresh-startup', [{ reason: 'startup_catchup', recoveryOnly: true, displayTime: '오후 8:28', detectedAt }]],
      ['later-live', [{ reason: 'mutation' }]],
      ['receipt-recovery', [{ reason: 'startup_catchup', recoveryOnly: true, recoveryOf: 'attempt', displayTime: '오후 8:29', detectedAt }]]
    ]) {
      await channel.enqueue(event(job, 'room-' + job, 1, detectedAt), { localContext: { job: { events } } });
    }
    const order = [];
    for (let count = 0; count < 7; count += 1) {
      const next = await channel.claim({ consumerId: 'gateway', waitMs: 0 });
      order.push(next.job_id);
    }
    assert.deepEqual(order, ['earlier-live', 'fresh-startup', 'later-live', 'receipt-recovery',
      'dated-history', 'older-time', 'future-time']);
  });
});

test('missing intake cannot complete; a durable repair hint survives native no-final retry', async () => {
  await withChannel(async ({channel}) => {
    await channel.enqueue({...event('missing-intake','room-intake',1),prompt:'original evidence'});
    const claim=await channel.claim({consumerId:'gateway',waitMs:0});
    const decision={should_write_to_sheet:false,inquiry_disposition:'new_inquiry',classification:'already_answered',
      reservation_inquiry:{is_reservation_inquiry:true,already_registered:false,equipment_requested:[{quantity:1}]},
      sheet_row_candidate:{plan_complete:false,start_date:'2026-11-02',end_date:''}};
    await assert.rejects(channel.complete({...claim,content:JSON.stringify(decision)}),{code:'unrecorded_reservation_inquiry'});
    assert.equal((await channel.get(claim.job_id)).state,'claimed');
    await channel.recordOutcome({...claim,outcome:'no_final'});
    const retry=await channel.claim({consumerId:'gateway',waitMs:0});
    assert.match(retry.event.prompt,/INTAKE COMPLETION GUARD/);
    const reserved=await channel.reserveToolOperation(confirmationOperation(retry));
    await channel.recordToolReceipt(confirmationReceipt(retry,reserved.reservation.operation_id));
    const completed=await channel.complete({...retry,content:JSON.stringify(decision)});
    assert.equal(completed.state,'completed');
  });
});

function confirmationOperation(claim, requestDigest = 'request-digest-1') {
  return {
    tool: 'confirmation_request',
    job_id: claim.job_id,
    room_key: claim.room_key,
    room_revision: claim.room_revision,
    lease_id: claim.lease_id,
    request_digest: requestDigest
  };
}

function confirmationReceipt(claim, operationId, requestDigest = 'request-digest-1') {
  return {
    schema: 'village-confirmation-receipt/v1', receipt_id: 'receipt-1',
    job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
    lease_id: claim.lease_id, request_digest: requestDigest, operation_id: operationId,
    status: 'ok', availability_report: [], authoritative_sheet_result: null,
    created_at: '2026-08-21T00:00:00.000Z', error: null
  };
}

function documentOperation(claim, requestDigest = 'document-digest-1') {
  return { ...confirmationOperation(claim, requestDigest), tool: 'document_send' };
}

function documentReceipt(claim, operationId, requestDigest = 'document-digest-1') {
  return {
    schema: 'village-document-receipt/v1', receipt_id: 'document-receipt-1',
    job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
    lease_id: claim.lease_id, request_digest: requestDigest, operation_id: operationId,
    status: 'ok', document_type: 'quote', trade_id: '260822-001', tax_mode: 'supply_only',
    authoritative_document_result: { status: 'OK', tradeID: '260822-001', taxMode: 'supply_only' },
    created_at: '2026-08-21T00:00:00.000Z', error: null
  };
}

function registeredReservationChangeOperation(claim, requestDigest = 'registered-change-digest-1') {
  return { ...confirmationOperation(claim, requestDigest), tool: 'registered_reservation_change' };
}

function registeredReservationChangeReceipt(claim, operationId, requestDigest = 'registered-change-digest-1', overrides = {}) {
  return {
    schema: 'village-registered-reservation-change-receipt/v1', receipt_id: 'registered-change-receipt-1',
    job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
    lease_id: claim.lease_id, request_digest: requestDigest, operation_id: operationId,
    status: 'ok', target_scope: 'registered_trade', trade_id: '260824-008',
    mutation_kind: 'equipment_replace', authoritative_result: { verified: true },
    applied_stages: ['schedule_rows'], attempted_stage: null, customer_reply: 'no_reply',
    created_at: '2026-08-21T00:00:00.000Z', error: null,
    ...overrides
  };
}

function confirmedReservationCommitOperation(claim, requestDigest = 'confirmed-registration-digest-1') {
  return { ...confirmationOperation(claim, requestDigest), tool: 'confirmed_reservation_commit' };
}

function preflightRejectedReceipt(claim, operationId, digest, overrides = {}) {
  return registeredReservationChangeReceipt(claim, operationId, digest, {
    receipt_id: `rejected-${digest}`, status: 'blocked', applied_stages: [], authoritative_result: null,
    error: { code: 'gas_rejected', details: {
      code: 'REGISTERED_CORRECTION_PREFLIGHT_REJECTED', noMutationPerformed: true,
      tradeId: '260824-008', operationId, appliedStages: [], attemptedStage: 'preflight'
    } }, ...overrides
  });
}

test('AI may correct a proven zero-write rejection while every prior payload remains fenced after restart', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    await channel.enqueue(event('job-correct-input', 'room-correct-input', 1));
    const claim = await channel.claim({ consumerId: 'gateway', waitMs: 0 });
    const first = await channel.reserveToolOperation(registeredReservationChangeOperation(claim, 'wrong-rq'));
    await channel.recordToolReceipt(preflightRejectedReceipt(claim, first.reservation.operation_id, 'wrong-rq'));
    const second = await channel.reserveToolOperation(registeredReservationChangeOperation(claim, 'corrected-plan'));
    assert.equal(second.created, true);
    await channel.recordToolReceipt(registeredReservationChangeReceipt(claim, second.reservation.operation_id, 'corrected-plan'));
    const restarted = createHermesGatewayChannel({ directory, now: () => clock.now });
    for (const [digest, id] of [['wrong-rq', first.reservation.operation_id], ['corrected-plan', second.reservation.operation_id]]) {
      const replay = await restarted.reserveToolOperation(registeredReservationChangeOperation(claim, digest));
      assert.equal(replay.created, false);
      assert.equal(replay.reservation.operation_id, id);
    }
    assert.equal((await restarted.get(claim.job_id)).tool_receipts.length, 2);
    await assert.rejects(restarted.reserveToolOperation(registeredReservationChangeOperation(claim, 'third-plan')),
      { code: 'confirmation_operation_conflict' });
  });
});

test('partial, uncertain, uncorrelated and legacy rejections never permit another mutation', async () => {
  for (const failure of ['legacy', 'partial', 'applied', 'wrong-operation', 'wrong-trade', 'missing-proof']) {
    await withChannel(async ({ channel }) => {
      await channel.enqueue(event('job-unsafe-retry', 'room-unsafe-retry', 1));
      const claim = await channel.claim({ consumerId: 'gateway', waitMs: 0 });
      const first = await channel.reserveToolOperation(registeredReservationChangeOperation(claim, 'original'));
      const receipt = preflightRejectedReceipt(claim, first.reservation.operation_id, 'original');
      if (failure === 'legacy') receipt.error.details.code = '';
      if (failure === 'partial') receipt.status = 'partial';
      if (failure === 'applied') receipt.applied_stages = ['scheduleAddEquips'];
      if (failure === 'wrong-operation') receipt.error.details.operationId = 'other-operation';
      if (failure === 'wrong-trade') receipt.error.details.tradeId = '260824-999';
      if (failure === 'missing-proof') delete receipt.error.details.noMutationPerformed;
      await channel.recordToolReceipt(receipt);
      await assert.rejects(channel.reserveToolOperation(registeredReservationChangeOperation(claim, 'changed')),
        { code: 'confirmation_operation_conflict' });
    });
  }
});

test('zero-write input corrections are bounded and an expired lease cannot execute them', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('job-retry-limit', 'room-retry-limit', 1));
    const claim = await channel.claim({ consumerId: 'gateway', waitMs: 0 });
    for (const digest of ['attempt-1', 'attempt-2', 'attempt-3']) {
      const reserved = await channel.reserveToolOperation(registeredReservationChangeOperation(claim, digest));
      await channel.recordToolReceipt(preflightRejectedReceipt(claim, reserved.reservation.operation_id, digest));
    }
    await assert.rejects(channel.reserveToolOperation(registeredReservationChangeOperation(claim, 'attempt-4')),
      { code: 'confirmation_operation_conflict' });
  });
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('job-expired-correction', 'room-expired-correction', 1));
    const claim = await channel.claim({ consumerId: 'gateway', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(registeredReservationChangeOperation(claim, 'rejected'));
    await channel.recordToolReceipt(preflightRejectedReceipt(claim, reserved.reservation.operation_id, 'rejected'));
    clock.now += 1001;
    await assert.rejects(channel.reserveToolOperation(registeredReservationChangeOperation(claim, 'corrected')));
  });
});

test('finishing an AI turn cannot hide an unsuccessful booking operation behind completed state', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-failed-booking', 'room-failed-booking', 1));
    const claim = await channel.claim({ consumerId: 'gateway', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(registeredReservationChangeOperation(claim, 'failed'));
    await channel.recordToolReceipt(preflightRejectedReceipt(claim, reserved.reservation.operation_id, 'failed'));
    const done = await channel.complete({ job_id: claim.job_id, room_key: claim.room_key,
      room_revision: claim.room_revision, lease_id: claim.lease_id, final_text: '{}' });
    assert.equal(done.human_review_required, true);
  });
});

test('completed confirmation can advance to registered change while preserving both replay fences after restart', async () => {
  await withChannel(async ({ channel, directory }) => {
    await channel.enqueue(event('job-two-stages', 'room-two-stages', 1));
    const claim = await channel.claim({ consumerId: 'gateway', waitMs: 0 });
    const first = await channel.reserveToolOperation(confirmationOperation(claim));
    await channel.recordToolReceipt(confirmationReceipt(claim, first.reservation.operation_id));
    const second = await channel.reserveToolOperation(registeredReservationChangeOperation(claim));
    assert.equal(second.created, true);
    assert.notEqual(second.reservation.operation_id, first.reservation.operation_id);
    await channel.recordToolReceipt(registeredReservationChangeReceipt(claim, second.reservation.operation_id));
    const restarted = createHermesGatewayChannel({ directory });
    const replay = await restarted.reserveToolOperation(confirmationOperation(claim));
    assert.equal(replay.created, false);
    assert.equal(replay.reservation.operation_id, first.reservation.operation_id);
    assert.equal((await restarted.get(claim.job_id)).tool_receipts.length, 2);
    await assert.rejects(restarted.reserveToolOperation(confirmationOperation(claim, 'different-plan')),
      { code: 'confirmation_operation_conflict' });
  });
});

for (const status of ['pending', 'error']) {
  test(`another tool cannot advance after ${status} confirmation`, async () => {
    await withChannel(async ({ channel }) => {
      await channel.enqueue(event('job-incomplete', 'room-incomplete', 1));
      const claim = await channel.claim({ consumerId: 'gateway', waitMs: 0 });
      const first = await channel.reserveToolOperation(confirmationOperation(claim));
      if (status === 'error') await channel.recordToolReceipt({
        ...confirmationReceipt(claim, first.reservation.operation_id), status: 'error', error: 'failed'
      });
      await assert.rejects(channel.reserveToolOperation(registeredReservationChangeOperation(claim)),
        { code: 'confirmation_operation_conflict' });
    });
  });
}

function confirmedReservationCommitReceipt(claim, operationId, requestDigest = 'confirmed-registration-digest-1', overrides = {}) {
  return {
    schema: 'village-confirmed-reservation-commit-receipt/v1', receipt_id: 'confirmed-registration-receipt-1',
    job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
    lease_id: claim.lease_id, request_digest: requestDigest, operation_id: operationId,
    status: 'ok', target_scope: 'pending_request', request_id: 'RQ-260907-001',
    effective_request_id: 'RQ-260907-001', trade_id: '260907-001',
    authorized_registration: { confirmed: true }, authoritative_result: { success: true },
    applied_stages: ['commitConfirmedReservation'], attempted_stage: null, customer_reply: 'no_reply',
    created_at: '2026-09-07T00:00:00.000Z', error: null,
    ...overrides
  };
}

test('confirmed registration receipt may correlate a bootstrapped RQ without a fabricated requested id', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-confirmed-bootstrap', 'room-confirmed-bootstrap', 4));
    const claim = await channel.claim({ consumerId: 'gateway-confirmed-bootstrap', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(confirmedReservationCommitOperation(claim));
    const receipt = confirmedReservationCommitReceipt(claim, reserved.reservation.operation_id, undefined, {
      request_id: null,
      effective_request_id: 'RQ-260907-009',
      authorized_registration: {
        confirmed: true,
        request_id: null,
        pending_request_candidate: { customer_name: '테스트 고객' }
      },
      applied_stages: ['pending_request_bootstrap', 'registration', 'authoritative_readback']
    });

    const recorded = await channel.recordToolReceipt(receipt);
    assert.equal(recorded.tool_receipts[0].request_id, null);
    assert.equal(recorded.tool_receipts[0].effective_request_id, 'RQ-260907-009');
  });
});

function automationAuditEvent(overrides = {}) {
  return {
    event_key: `kakao:auto_reply:${'a'.repeat(64)}`,
    job_id: 'job-audit-projection',
    room_revision: 1,
    operation_id: null,
    receipt_id: `reply-readback-${'b'.repeat(64)}`,
    occurred_at: '2026-08-21T00:00:01.000Z',
    effect_type: 'auto_reply',
    action_type: 'send',
    outcome: 'success',
    customer_label: '테스트 고객',
    target_type: 'room',
    target_id: null,
    summary: '카카오 답변을 전송했습니다.',
    change_items: [],
    outbound_text: '네, 가능합니다.',
    evidence: { schema: 'kakao-auto-reply-readback/v1', status: 'sent', readback: true },
    source_message_at: '2026-08-21T00:00:00.000Z',
    historical_import: false,
    ...overrides
  };
}

async function withChannel(run, options = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'hermes-gateway-channel-'));
  const clock = { now: Date.parse('2026-08-21T00:00:00.000Z') };
  try {
    await run({
      directory,
      clock,
      channel: createHermesGatewayChannel({
        directory,
        leaseMs: 1_000,
        maxAttempts: 2,
        now: () => clock.now,
        ...options
      })
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('active native work renews the same lease beyond its initial duration without a retry', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('long-reasoning', 'room-long', 1));
    const claim = await channel.claim({ consumerId: 'native', waitMs: 0 });
    for (let i = 0; i < 12; i++) {
      clock.now += 700;
      const renewed = await channel.renewLease(claim);
      assert.equal(renewed.lease_id, claim.lease_id);
      assert.equal(renewed.attempts, 1);
      assert.equal(await channel.claim({ consumerId: 'other', waitMs: 0 }), null);
    }
    await channel.reserveToolOperation(confirmationOperation(claim));
    clock.now += 700;
    assert.ok((await channel.renewLease(claim)).tool_operation);
  });
});

test('lease renewal cannot resurrect expired work or renew another room or replaced lease', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('old-renewal', 'room-renew', 1));
    const claim = await channel.claim({ consumerId: 'native', waitMs: 0 });
    await assert.rejects(channel.renewLease({ ...claim, room_key: 'other' }));
    await assert.rejects(channel.renewLease({ ...claim, lease_id: 'other' }));
    clock.now += 1_001;
    await assert.rejects(channel.renewLease(claim), /lease/);
    const replacement = await channel.claim({ consumerId: 'native', waitMs: 0 });
    assert.notEqual(replacement.lease_id, claim.lease_id);
    await assert.rejects(channel.renewLease(claim), /lease/);
  });
});

test('persists every job atomically under a SHA-256 name and recovers it after restart', async () => {
  await withChannel(async ({ directory, channel, clock }) => {
    await channel.enqueue(event('job-private-1', 'private-room', 1));

    const queueDirectory = path.join(directory, 'hermes-gateway');
    const expectedName = `${createHash('sha256').update('job-private-1').digest('hex')}.json`;
    assert.deepEqual(await readdir(queueDirectory), [expectedName]);
    const persisted = JSON.parse(await readFile(path.join(queueDirectory, expectedName), 'utf8'));
    assert.equal(persisted.job_id, 'job-private-1');
    assert.equal(persisted.state, 'ready');
    assert.equal(JSON.stringify(persisted).includes('private-room'), true);

    const restarted = createHermesGatewayChannel({
      directory,
      leaseMs: 1_000,
      maxAttempts: 2,
      now: () => clock.now
    });
    assert.equal((await restarted.get('job-private-1')).state, 'ready');
  });
});

test('terminal jobs keep full durable payloads on disk without retaining them in bridge memory', async () => {
  await withChannel(async ({ directory, channel, clock }) => {
    const largeText = 'x'.repeat(128 * 1024);
    await channel.enqueue({
      ...event('job-compact-memory', 'room-compact-memory', 1),
      transcript: largeText
    }, { localContext: { transcript: largeText } });
    const claim = await channel.claim({ consumerId: 'gateway', waitMs: 0 });
    await channel.complete({
      job_id: claim.job_id,
      room_key: claim.room_key,
      room_revision: claim.room_revision,
      lease_id: claim.lease_id,
      final_text: '{}'
    });

    assert.deepEqual((await channel.status()).memory, {
      resident_jobs: 1,
      compacted_terminal_jobs: 0,
      resident_event_payload_jobs: 1,
      resident_local_context_jobs: 1
    });
    await channel.queueAuditProjection({
      job_id: claim.job_id,
      events: [automationAuditEvent({ job_id: claim.job_id })]
    });

    assert.deepEqual((await channel.status()).memory, {
      resident_jobs: 1,
      compacted_terminal_jobs: 1,
      resident_event_payload_jobs: 0,
      resident_local_context_jobs: 0
    });

    const hydrated = await channel.get(claim.job_id);
    assert.equal(hydrated.event.transcript, largeText);
    assert.equal(hydrated.local_context.transcript, largeText);

    const queueDirectory = path.join(directory, 'hermes-gateway');
    const [persistedName] = await readdir(queueDirectory);
    const persisted = JSON.parse(await readFile(path.join(queueDirectory, persistedName), 'utf8'));
    assert.equal(persisted.event.transcript, largeText);
    assert.equal(persisted.local_context.transcript, largeText);

    const restarted = createHermesGatewayChannel({
      directory,
      leaseMs: 1_000,
      maxAttempts: 2,
      now: () => clock.now
    });
    assert.deepEqual((await restarted.status()).memory, {
      resident_jobs: 1,
      compacted_terminal_jobs: 1,
      resident_event_payload_jobs: 0,
      resident_local_context_jobs: 0
    });
    assert.equal((await restarted.get(claim.job_id)).event.transcript, largeText);
  });
});

test('queues one bounded immutable audit projection and exact retries are idempotent', async () => {
  await withChannel(async ({ channel }) => {
    const created = await channel.enqueue(event('job-audit-projection', 'room-audit-projection', 1));
    assert.equal(created.audit_projection, null);

    const auditEvent = automationAuditEvent();
    const queued = await channel.queueAuditProjection({
      job_id: created.job_id,
      events: [auditEvent]
    });
    assert.deepEqual(queued.audit_projection, {
      state: 'pending',
      events: [auditEvent],
      event_keys: [auditEvent.event_key],
      created_at: '2026-08-21T00:00:00.000Z',
      delivered_at: null,
      attempts: 0,
      last_attempt_at: null,
      error_type: null
    });

    const retry = await channel.queueAuditProjection({ job_id: created.job_id, events: [auditEvent] });
    assert.deepEqual(retry.audit_projection, queued.audit_projection);

    const conflicting = { ...auditEvent, summary: '같은 키의 다른 사실' };
    await assert.rejects(
      channel.queueAuditProjection({ job_id: created.job_id, events: [conflicting] }),
      { code: 'audit_projection_conflict' }
    );
    assert.deepEqual((await channel.get(created.job_id)).audit_projection, queued.audit_projection);

    await assert.rejects(channel.queueAuditProjection({
      job_id: created.job_id,
      events: Array.from({ length: 5 }, (_, index) => automationAuditEvent({
        event_key: `kakao:auto_reply:${String(index + 1).repeat(64)}`
      }))
    }), { code: 'invalid_audit_projection' });
  });
});

test('delivers only the exact audit projection key set and keeps business state unchanged', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-audit-projection', 'room-audit-projection', 1));
    const claim = await channel.claim({ consumerId: 'gateway-audit', waitMs: 0 });
    const before = {
      state: claim.state,
      lease_id: claim.lease_id,
      attempts: claim.attempts,
      application: claim.application,
      tool_operation: claim.tool_operation,
      tool_receipts: claim.tool_receipts,
      failure_notification: claim.failure_notification
    };
    const auditEvent = automationAuditEvent();
    await channel.queueAuditProjection({ job_id: claim.job_id, events: [auditEvent] });

    await assert.rejects(channel.markAuditProjectionDelivered({
      job_id: claim.job_id,
      event_keys: [`kakao:auto_reply:${'c'.repeat(64)}`],
      audit: { inserted: 1, existing: 0 }
    }), { code: 'stale_audit_projection' });

    const delivered = await channel.markAuditProjectionDelivered({
      job_id: claim.job_id,
      event_keys: [auditEvent.event_key],
      audit: { inserted: 1, existing: 0 }
    });
    assert.equal(delivered.audit_projection.state, 'delivered');
    assert.equal(delivered.audit_projection.attempts, 1);
    assert.equal(delivered.audit_projection.delivered_at, '2026-08-21T00:00:00.000Z');
    assert.equal(delivered.audit_projection.last_attempt_at, '2026-08-21T00:00:00.000Z');
    assert.equal(delivered.audit_projection.error_type, null);
    assert.deepEqual({
      state: delivered.state,
      lease_id: delivered.lease_id,
      attempts: delivered.attempts,
      application: delivered.application,
      tool_operation: delivered.tool_operation,
      tool_receipts: delivered.tool_receipts,
      failure_notification: delivered.failure_notification
    }, before);
  });
});

test('failed audit delivery remains pending across restart and a conflict is terminal only for projection', async () => {
  await withChannel(async ({ directory, channel, clock }) => {
    await channel.enqueue(event('job-audit-projection', 'room-audit-projection', 1));
    const auditEvent = automationAuditEvent();
    await channel.queueAuditProjection({ job_id: 'job-audit-projection', events: [auditEvent] });
    clock.now += 5_000;
    const failed = await channel.markAuditProjectionFailed({
      job_id: 'job-audit-projection',
      event_keys: [auditEvent.event_key],
      error_type: 'automation_audit_store_unavailable'
    });
    assert.equal(failed.audit_projection.state, 'pending');
    assert.equal(failed.audit_projection.attempts, 1);
    assert.equal(failed.audit_projection.error_type, 'automation_audit_store_unavailable');

    const restarted = createHermesGatewayChannel({
      directory,
      leaseMs: 1_000,
      maxAttempts: 2,
      now: () => clock.now
    });
    const pending = await restarted.listPendingAuditProjections({ limit: 10 });
    assert.deepEqual(pending.map((job) => job.job_id), ['job-audit-projection']);
    assert.equal(pending[0].audit_projection.attempts, 1);

    const conflicted = await restarted.markAuditProjectionConflict({
      job_id: 'job-audit-projection',
      event_keys: [auditEvent.event_key]
    });
    assert.equal(conflicted.audit_projection.state, 'conflict');
    assert.equal(conflicted.audit_projection.attempts, 2);
    assert.equal(conflicted.state, 'ready');
    assert.equal(conflicted.human_review_required, false);
    assert.equal((await restarted.listPendingAuditProjections({ limit: 10 })).length, 0);
  });
});

test('discovers exact durable tool and reply evidence that has no audit projection', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-audit-tool-candidate', 'room-audit-tool', 1), {
      localContext: { job: { customerName: '도구 고객' } }
    });
    const toolClaim = await channel.claim({ consumerId: 'gateway-audit-tool', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(confirmationOperation(toolClaim));
    const receipt = confirmationReceipt(toolClaim, reserved.reservation.operation_id);
    receipt.authoritative_sheet_result = { success: true, reqID: 'RQ-260821-001' };
    await channel.recordToolReceipt(receipt);

    await channel.enqueue(event('job-audit-reply-candidate', 'room-audit-reply', 1), {
      localContext: { job: { customerName: '답변 고객' } }
    });
    const replyClaim = await channel.claim({ consumerId: 'gateway-audit-reply', waitMs: 0 });
    await channel.complete({
      job_id: replyClaim.job_id,
      room_key: replyClaim.room_key,
      room_revision: replyClaim.room_revision,
      lease_id: replyClaim.lease_id,
      content: 'FINAL_JSON {"reply_decision":{"replyMode":"auto_send"}}'
    });
    const application = await channel.claimApplication({ jobId: replyClaim.job_id });
    await channel.beginApplication({ job_id: replyClaim.job_id, application_id: application.application_id });
    const text = '네, 가능합니다.';
    await channel.recordApplicationApplied({
      job_id: replyClaim.job_id,
      application_id: application.application_id,
      audit: {
        auto_reply_readback: {
          schema: 'kakao-auto-reply-readback/v1',
          receipt_id: `reply-readback-${'d'.repeat(64)}`,
          confirmed_at: '2026-08-21T00:00:00.000Z',
          text,
          text_sha256: createHash('sha256').update(text).digest('hex'),
          readback_confirmed: true,
          customer_label: '답변 고객',
          source_message_at: '2026-08-21T00:00:00.000Z'
        }
      }
    });

    const first = await channel.listAuditProjectionCandidates({ limit: 1 });
    assert.deepEqual(first.map((job) => job.job_id), ['job-audit-tool-candidate']);
    const all = await channel.listAuditProjectionCandidates({ limit: 10 });
    assert.deepEqual(all.map((job) => job.job_id), ['job-audit-tool-candidate', 'job-audit-reply-candidate']);

    await channel.queueAuditProjection({
      job_id: 'job-audit-tool-candidate',
      events: [automationAuditEvent({
        event_key: `kakao:confirmation_request:${'e'.repeat(64)}`,
        job_id: 'job-audit-tool-candidate',
        effect_type: 'confirmation_request',
        action_type: 'create',
        target_type: 'request',
        target_id: 'RQ-260821-001',
        outbound_text: null,
        evidence: { schema: 'village-confirmation-receipt/v1', status: 'ok', readback: true }
      })]
    });
    assert.deepEqual((await channel.listAuditProjectionCandidates({ limit: 10 })).map((job) => job.job_id), [
      'job-audit-reply-candidate'
    ]);
  });
});

test('audit projection status exposes aggregates only', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('job-audit-projection', 'room-audit-projection', 1));
    const firstEvent = automationAuditEvent();
    await channel.queueAuditProjection({ job_id: 'job-audit-projection', events: [firstEvent] });
    clock.now += 3_000;

    await channel.enqueue(event('job-audit-conflict', 'room-audit-conflict', 1));
    const secondEvent = automationAuditEvent({
      event_key: `kakao:auto_reply:${'f'.repeat(64)}`,
      job_id: 'job-audit-conflict',
      customer_label: '다른 고객'
    });
    await channel.queueAuditProjection({ job_id: 'job-audit-conflict', events: [secondEvent] });
    await channel.markAuditProjectionConflict({
      job_id: 'job-audit-conflict',
      event_keys: [secondEvent.event_key]
    });

    const status = await channel.status();
    assert.deepEqual(status.audit_projection, {
      pending: 1,
      conflict: 1,
      oldest_pending_age_ms: 3_000
    });
    const serialized = JSON.stringify(status);
    assert.equal(serialized.includes('테스트 고객'), false);
    assert.equal(serialized.includes(firstEvent.event_key), false);
    assert.equal(serialized.includes(firstEvent.summary), false);
  });
});

test('persists an exact native document receipt before allowing the Hermes result to complete', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-document', 'room-document', 1));
    const claim = await channel.claim({ consumerId: 'gateway-document', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(documentOperation(claim));
    const receipt = documentReceipt(claim, reserved.reservation.operation_id);

    await channel.recordToolReceipt(receipt);
    await channel.complete({
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, content: 'FINAL_JSON {"reply_decision":{"replyMode":"no_reply"}}'
    });

    const persisted = await channel.get(claim.job_id);
    assert.equal(persisted.state, 'completed');
    assert.equal(persisted.tool_operation.tool, 'document_send');
    assert.equal(persisted.tool_operation.state, 'completed');
    assert.deepEqual(persisted.tool_receipts, [receipt]);
  });
});

test('claims ready jobs FIFO across rooms while allowing only one active lease per room', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('job-a1', 'room-a', 1, '2026-08-21T00:00:00.000Z'));
    clock.now += 1;
    await channel.enqueue(event('job-b1', 'room-b', 1, '2026-08-21T00:00:00.001Z'));

    const first = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const second = await channel.claim({ consumerId: 'gateway-2', waitMs: 0 });
    const third = await channel.claim({ consumerId: 'gateway-3', waitMs: 0 });
    assert.equal(first.job_id, 'job-a1');
    assert.equal(second.job_id, 'job-b1');
    assert.equal(third, null);
  });
});

test('coalesces duplicate jobs and supersedes an older same-room revision', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-a1', 'room-a', 1));
    const duplicate = await channel.enqueue(event('job-a1', 'room-a', 1));
    const coalesced = await channel.enqueue(event('job-a1-replay', 'room-a', 1));
    await channel.enqueue(event('job-a2', 'room-a', 2));

    assert.equal(duplicate.job_id, 'job-a1');
    assert.equal(coalesced.job_id, 'job-a1');
    assert.equal((await channel.get('job-a1')).state, 'superseded');
    assert.equal((await channel.get('job-a1')).superseded_by, 'job-a2');
    assert.equal((await channel.claim({ consumerId: 'gateway-1', waitMs: 0 })).job_id, 'job-a2');
  });
});

test('reports the durable latest room revision after restart so new events cannot collide with completed work', async () => {
  await withChannel(async ({ directory, channel, clock }) => {
    await channel.enqueue(event('job-old', 'room-restarted', 7));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    await channel.complete({
      job_id: claim.job_id,
      room_key: claim.room_key,
      room_revision: claim.room_revision,
      lease_id: claim.lease_id,
      content: 'FINAL_JSON {}'
    });

    const restarted = createHermesGatewayChannel({
      directory,
      leaseMs: 1_000,
      maxAttempts: 2,
      now: () => clock.now
    });

    assert.equal(await restarted.latestRoomRevision('room-restarted'), 7);
    assert.equal(await restarted.latestRoomRevision('room-new'), 0);
  });
});

test('requeues only an expired lease and fails terminally after the second claim expires', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('job-a1', 'room-a', 1));
    const first = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    assert.equal(first.attempts, 1);
    clock.now += 1_000;
    await channel.reapExpiredLeases();
    assert.equal((await channel.get('job-a1')).state, 'ready');

    const second = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    assert.equal(second.job_id, 'job-a1');
    assert.equal(second.attempts, 2);
    clock.now += 1_000;
    await channel.reapExpiredLeases();
    const exhausted = await channel.get('job-a1');
    assert.equal(exhausted.state, 'failed');
    assert.equal(exhausted.error.type, 'lease_retry_exhausted');
  });
});

test('records an exact tool receipt and completes a claimed job idempotently', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-a1', 'room-a', 4));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(confirmationOperation(claim));
    const receipt = confirmationReceipt(claim, reserved.reservation.operation_id);
    await channel.recordToolReceipt(receipt);
    const completed = await channel.complete({
      job_id: 'job-a1', room_key: 'room-a', room_revision: 4, lease_id: claim.lease_id, final: { reply_mode: 'draft_only' }
    });
    const repeated = await channel.complete({
      job_id: 'job-a1', room_key: 'room-a', room_revision: 4, lease_id: claim.lease_id, final: { reply_mode: 'draft_only' }
    });
    assert.equal(completed.state, 'completed');
    assert.deepEqual(repeated, completed);
    assert.equal((await channel.get('job-a1')).tool_receipts[0].receipt_id, 'receipt-1');
  });
});

test('rejects a stale result revision without completing the claimed job', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-a1', 'room-a', 3));
    await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    await assert.rejects(
      channel.complete({ job_id: 'job-a1', room_key: 'room-a', room_revision: 2, final: {} }),
      { code: 'stale_room_revision' }
    );
    assert.equal((await channel.get('job-a1')).state, 'claimed');
  });
});

test('retries no_final once before any tool reservation, then fails durably without a third claim', async () => {
  await withChannel(async ({ directory, channel, clock }) => {
    await channel.enqueue(event('job-no-final', 'room-a', 1));
    const noFinalClaim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    await channel.recordOutcome({ job_id: 'job-no-final', room_key: 'room-a', room_revision: 1, lease_id: noFinalClaim.lease_id, outcome: 'no_final' });
    const retryable = await channel.get('job-no-final');
    assert.equal(retryable.state, 'ready');
    assert.equal(retryable.attempts, 1);
    assert.equal(retryable.error.type, 'no_final_retry');
    assert.equal(retryable.human_review_required, false);
    assert.equal(retryable.failure_notification, null);

    const restarted = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });
    const retryClaim = await restarted.claim({ consumerId: 'gateway-2', waitMs: 0 });
    assert.equal(retryClaim.job_id, noFinalClaim.job_id);
    assert.equal(retryClaim.attempts, 2);
    assert.notEqual(retryClaim.lease_id, noFinalClaim.lease_id);
    await restarted.recordOutcome({
      job_id: retryClaim.job_id, room_key: retryClaim.room_key, room_revision: retryClaim.room_revision,
      lease_id: retryClaim.lease_id, outcome: 'no_final'
    });
    const exhausted = await restarted.get(retryClaim.job_id);
    assert.equal(exhausted.state, 'failed');
    assert.equal(exhausted.error.type, 'no_final');
    assert.equal(exhausted.human_review_required, true);
    assert.equal(exhausted.failure_notification.state, 'pending');
    assert.equal(await restarted.claim({ consumerId: 'gateway-3', waitMs: 0 }), null);

    await restarted.enqueue(event('job-old', 'room-b', 1));
    const oldClaim = await restarted.claim({ consumerId: 'gateway-1', waitMs: 0 });
    await restarted.enqueue(event('job-new', 'room-b', 2));
    await restarted.recordOutcome({ job_id: 'job-old', room_key: 'room-b', room_revision: 1, lease_id: oldClaim.lease_id, outcome: 'cancelled' });
    const cancelled = await restarted.get('job-old');
    assert.equal(cancelled.state, 'superseded');
    assert.equal(cancelled.outcome.outcome, 'cancelled');
  });
});

test('does not publish a new or claimed state until its write and rename are durable', async () => {
  let failWrite = true;
  let failRename = false;
  const storage = {
    async writeFile(...args) {
      if (failWrite) {
        failWrite = false;
        throw new Error('injected write failure');
      }
      return realWriteFile(...args);
    },
    async rename(...args) {
      if (failRename) {
        failRename = false;
        throw new Error('injected rename failure');
      }
      return realRename(...args);
    }
  };
  await withChannel(async ({ channel }) => {
    await assert.rejects(channel.enqueue(event('job-a1', 'room-a', 1)), /injected write failure/);
    assert.equal(await channel.get('job-a1'), null);

    await channel.enqueue(event('job-a1', 'room-a', 1));
    failRename = true;
    await assert.rejects(channel.claim({ consumerId: 'gateway-1', waitMs: 0 }), /injected rename failure/);
    assert.equal((await channel.get('job-a1')).state, 'ready');
    assert.equal((await channel.claim({ consumerId: 'gateway-1', waitMs: 0 })).state, 'claimed');
  }, { storage });
});

test('recovers a multi-document same-room supersession with the durable newer revision authoritative', async () => {
  let renameCalls = 0;
  let failAtRename = Number.POSITIVE_INFINITY;
  const storage = {
    async rename(...args) {
      renameCalls += 1;
      if (renameCalls === failAtRename) throw new Error('injected supersession rename failure');
      return realRename(...args);
    }
  };
  await withChannel(async ({ directory, channel, clock }) => {
    await channel.enqueue(event('job-old', 'room-a', 1));
    failAtRename = 3;
    await assert.rejects(channel.enqueue(event('job-new', 'room-a', 2)), /injected supersession rename failure/);

    assert.equal((await channel.claim({ consumerId: 'gateway-1', waitMs: 0 })).job_id, 'job-new');
    const restarted = createHermesGatewayChannel({ directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now });
    assert.equal((await restarted.get('job-old')).state, 'superseded');
    assert.equal((await restarted.get('job-new')).room_revision, 2);
  }, { storage });
});

test('requires a durable fence for receipts and the current unexpired lease for completion and outcome mutations', async () => {
  await withChannel(async ({ channel, clock }) => {
    for (const jobId of ['job-receipt', 'job-completion', 'job-outcome']) {
      await channel.enqueue(event(jobId, `room-${jobId}`, 1));
      const first = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
      clock.now += 1_000;
      await channel.reapExpiredLeases();
      const second = await channel.claim({ consumerId: 'gateway-2', waitMs: 0 });
      assert.notEqual(first.lease_id, second.lease_id);
      const base = { job_id: jobId, room_key: `room-${jobId}`, room_revision: 1, lease_id: first.lease_id };
      if (jobId === 'job-receipt') {
        await assert.rejects(channel.recordToolReceipt({
          ...base, schema: 'village-confirmation-receipt/v1', receipt_id: 'late-receipt', status: 'ok',
          availability_report: [], authoritative_sheet_result: null, created_at: '2026-08-21T00:00:00.000Z', error: null
        }), { code: 'operation_fence_required' });
      } else if (jobId === 'job-completion') {
        await assert.rejects(channel.complete({ ...base, final: {} }), { code: 'stale_lease' });
      } else {
        await assert.rejects(channel.recordOutcome({ ...base, outcome: 'no_final' }), { code: 'stale_lease' });
      }
    }
  });
});

test('persists only complete bridge-authored confirmation receipts and treats reordered duplicates as idempotent', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-a1', 'room-a', 4));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(confirmationOperation(claim));
    const base = {
      schema: 'village-confirmation-receipt/v1', receipt_id: 'receipt-1', job_id: 'job-a1', room_key: 'room-a',
      room_revision: 4, lease_id: claim.lease_id, status: 'ok', availability_report: [],
      authoritative_sheet_result: null, created_at: '2026-08-21T00:00:00.000Z', error: null,
      request_digest: 'request-digest-1', operation_id: reserved.reservation.operation_id
    };
    for (const invalid of [
      { ...base, schema: 'wrong-schema' },
      { ...base, status: '' },
      { ...base, availability_report: {} },
      { ...base, authoritative_sheet_result: 'not-an-object' },
      { ...base, created_at: 'not-an-iso-date' },
      { ...base, error: 42 }
    ]) {
      await assert.rejects(channel.recordToolReceipt(invalid), { code: 'invalid_receipt' });
    }
    await channel.recordToolReceipt(base);
    const reorderedReceipt = {
      error: null, created_at: '2026-08-21T00:00:00.000Z', authoritative_sheet_result: null,
      availability_report: [], status: 'ok', lease_id: claim.lease_id, room_revision: 4,
      room_key: 'room-a', job_id: 'job-a1', receipt_id: 'receipt-1', schema: 'village-confirmation-receipt/v1',
      request_digest: 'request-digest-1', operation_id: reserved.reservation.operation_id
    };
    assert.equal((await channel.recordToolReceipt(reorderedReceipt)).tool_receipts.length, 1);

    const result = { job_id: 'job-a1', room_key: 'room-a', room_revision: 4, lease_id: claim.lease_id, final: { reply_mode: 'draft_only', confidence: 0.9 } };
    await channel.complete(result);
    const reorderedResult = { final: { confidence: 0.9, reply_mode: 'draft_only' }, lease_id: claim.lease_id, room_revision: 4, room_key: 'room-a', job_id: 'job-a1' };
    assert.equal((await channel.complete(reorderedResult)).state, 'completed');
  });
});

test('persists a channel-owned confirmation reservation and accepts only its exact receipt after lease expiry', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('job-reserved', 'room-reserved', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(confirmationOperation(claim));

    assert.equal(reserved.created, true);
    assert.equal(reserved.reservation.schema, 'village-tool-operation-reservation/v1');
    assert.match(reserved.reservation.operation_id, /^[0-9a-f-]{36}$/);
    assert.equal(reserved.reservation.state, 'reserved');

    await assert.rejects(
      channel.recordToolReceipt(confirmationReceipt(claim, 'wrong-operation-id')),
      { code: 'operation_fence_mismatch' }
    );

    clock.now += 1_000;
    await channel.reapExpiredLeases();
    const fenced = await channel.get(claim.job_id);
    assert.equal(fenced.state, 'failed');
    assert.equal(fenced.human_review_required, true);
    assert.equal(fenced.error.type, 'confirmation_operation_unresolved');

    const recorded = await channel.recordToolReceipt(
      confirmationReceipt(claim, reserved.reservation.operation_id)
    );
    assert.equal(recorded.tool_receipts.length, 1);
    assert.equal(recorded.tool_operation.state, 'completed');
    assert.equal(recorded.tool_operation.receipt_id, 'receipt-1');
  });
});

test('persists and fences the exact registered reservation change operation envelope', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('job-registered-change', 'room-registered-change', 6));
    const claim = await channel.claim({ consumerId: 'gateway-registered-change', waitMs: 0 });
    const operation = registeredReservationChangeOperation(claim);
    const reserved = await channel.reserveToolOperation(operation);
    const persisted = await channel.get(claim.job_id);

    assert.equal(reserved.created, true);
    assert.deepEqual(
      Object.fromEntries(['tool', 'job_id', 'room_key', 'room_revision', 'lease_id', 'request_digest']
        .map((key) => [key, persisted.tool_operation[key]])),
      operation
    );
    assert.match(persisted.tool_operation.operation_id, /^[0-9a-f-]{36}$/);

    await assert.rejects(
      channel.reserveToolOperation({ ...operation, lease_id: '' }),
      { code: 'stale_lease' }
    );
    await assert.rejects(
      channel.reserveToolOperation({ ...operation, lease_id: 'wrong-lease' }),
      { code: 'confirmation_operation_conflict' }
    );
    await assert.rejects(
      channel.reserveToolOperation({ ...operation, request_digest: 'different-mutation-digest' }),
      { code: 'confirmation_operation_conflict' }
    );
    await assert.rejects(
      channel.reserveToolOperation({ ...operation, tool: 'confirmation_request' }),
      { code: 'confirmation_operation_conflict' }
    );
    await assert.rejects(
      channel.recordToolReceipt(registeredReservationChangeReceipt(claim, 'wrong-operation-id')),
      { code: 'operation_fence_mismatch' }
    );
    await assert.rejects(
      channel.recordToolReceipt(registeredReservationChangeReceipt(
        claim, reserved.reservation.operation_id, undefined, { lease_id: '' }
      )),
      { code: 'stale_lease' }
    );
    await assert.rejects(
      channel.recordToolReceipt(registeredReservationChangeReceipt(
        claim, reserved.reservation.operation_id, undefined, { lease_id: 'wrong-lease' }
      )),
      { code: 'operation_fence_mismatch' }
    );
    await assert.rejects(
      channel.recordToolReceipt(registeredReservationChangeReceipt(
        claim, reserved.reservation.operation_id, 'different-mutation-digest'
      )),
      { code: 'operation_fence_mismatch' }
    );

    clock.now += 1_000;
    await channel.reapExpiredLeases();
    const recorded = await channel.recordToolReceipt(
      registeredReservationChangeReceipt(claim, reserved.reservation.operation_id)
    );
    assert.equal(recorded.tool_operation.state, 'completed');
    assert.equal(recorded.tool_operation.receipt_id, 'registered-change-receipt-1');
    assert.equal(recorded.tool_receipts.length, 1);
  });
});

test('restart makes an unresolved registered reservation change human-review-only and never replayable', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    await channel.enqueue(event('job-registered-restart', 'room-registered-restart', 2));
    const claim = await channel.claim({ consumerId: 'gateway-registered-change', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(registeredReservationChangeOperation(claim));
    const restarted = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });

    const review = await restarted.get(claim.job_id);
    assert.equal(review.state, 'failed');
    assert.equal(review.human_review_required, true);
    assert.equal(review.error.type, 'confirmation_operation_unresolved');
    assert.equal(review.error.operation_id, reserved.reservation.operation_id);
    assert.equal(review.error.operation_state, 'reserved');
    assert.equal(review.failure_notification.state, 'pending');
    assert.equal(await restarted.claim({ consumerId: 'gateway-after-restart', waitMs: 0 }), null);

    const restartedAgain = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });
    const durableReview = await restartedAgain.get(claim.job_id);
    assert.equal(durableReview.state, 'failed');
    assert.equal(durableReview.human_review_required, true);
    assert.equal(durableReview.failure_notification.state, 'pending');

    const withLateEvidence = await restarted.recordToolReceipt(
      registeredReservationChangeReceipt(claim, reserved.reservation.operation_id)
    );
    assert.equal(withLateEvidence.state, 'failed');
    assert.equal(withLateEvidence.human_review_required, true);
    assert.equal(withLateEvidence.failure_notification.state, 'pending');
    assert.equal(withLateEvidence.tool_operation.state, 'completed');
    assert.equal(withLateEvidence.tool_receipts.length, 1);
    await assert.rejects(restarted.complete({
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, final: { reply_mode: 'no_reply' }
    }), { code: 'confirmation_operation_unresolved' });
  });
});

test('persists and fences the exact confirmed reservation commit operation envelope and late receipt', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('job-confirmed-registration', 'room-confirmed-registration', 7));
    const claim = await channel.claim({ consumerId: 'gateway-confirmed-registration', waitMs: 0 });
    const operation = confirmedReservationCommitOperation(claim);
    const reserved = await channel.reserveToolOperation(operation);
    assert.equal(reserved.created, true);
    assert.equal(reserved.reservation.tool, 'confirmed_reservation_commit');
    await assert.rejects(
      channel.reserveToolOperation({ ...operation, request_digest: 'different-registration-digest' }),
      { code: 'confirmation_operation_conflict' }
    );
    await assert.rejects(
      channel.recordToolReceipt(confirmedReservationCommitReceipt(claim, 'wrong-operation-id')),
      { code: 'operation_fence_mismatch' }
    );
    clock.now += 1_000;
    await channel.reapExpiredLeases();
    const recorded = await channel.recordToolReceipt(
      confirmedReservationCommitReceipt(claim, reserved.reservation.operation_id)
    );
    assert.equal(recorded.tool_operation.state, 'completed');
    assert.equal(recorded.tool_operation.receipt_id, 'confirmed-registration-receipt-1');
    assert.equal(recorded.tool_receipts.length, 1);
  });
});

test('restart makes unresolved confirmed reservation commit human-review-only and never replayable', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    await channel.enqueue(event('job-confirmed-registration-restart', 'room-confirmed-registration-restart', 8));
    const claim = await channel.claim({ consumerId: 'gateway-confirmed-registration', waitMs: 0 });
    const reserved = await channel.reserveToolOperation({
      ...confirmedReservationCommitOperation(claim),
      audit_target: {
        schema: 'village-kakao-tool-audit-target/v1',
        effect_type: 'reservation_registration',
        action_type: 'create',
        target_type: 'request',
        target_id: 'RQ-260907-001'
      }
    });
    const restarted = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });
    const review = await restarted.get(claim.job_id);
    assert.equal(review.state, 'failed');
    assert.equal(review.human_review_required, true);
    assert.equal(review.error.type, 'confirmation_operation_unresolved');
    assert.equal(review.error.operation_id, reserved.reservation.operation_id);
    assert.equal(review.failure_notification.state, 'pending');
    assert.equal(await restarted.claim({ consumerId: 'gateway-after-restart', waitMs: 0 }), null);
    assert.deepEqual(
      (await restarted.listAuditProjectionCandidates({ limit: 10 })).map((job) => job.job_id),
      [claim.job_id]
    );
  });
});

test('rejects a late confirmation receipt that has no durable operation fence', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('job-unfenced', 'room-unfenced', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    clock.now += 1_000;
    await channel.reapExpiredLeases();

    const unfenced = confirmationReceipt(claim, 'invented-operation-id');
    await assert.rejects(channel.recordToolReceipt(unfenced), { code: 'operation_fence_required' });
  });
});

test('conflicts a confirmation reservation with a different digest, lease, or correlation', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-conflict', 'room-conflict', 2));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    await channel.reserveToolOperation(confirmationOperation(claim));

    await assert.rejects(
      channel.reserveToolOperation(confirmationOperation(claim, 'different-request-digest')),
      { code: 'confirmation_operation_conflict' }
    );
    await assert.rejects(
      channel.reserveToolOperation({ ...confirmationOperation(claim), lease_id: 'different-lease' }),
      { code: 'confirmation_operation_conflict' }
    );
    await assert.rejects(
      channel.reserveToolOperation({ ...confirmationOperation(claim), room_revision: 1 }),
      { code: 'stale_room_revision' }
    );
  });
});

test('an unresolved durable confirmation reservation survives restart and never requeues', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    await channel.enqueue(event('job-restart', 'room-restart', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(confirmationOperation(claim));

    const restarted = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });
    const recovered = await restarted.get(claim.job_id);
    assert.equal(recovered.tool_operation.operation_id, reserved.reservation.operation_id);

    const duplicate = await restarted.reserveToolOperation(confirmationOperation(claim));
    assert.equal(duplicate.created, false);
    assert.equal(duplicate.reservation.operation_id, reserved.reservation.operation_id);

    clock.now += 1_000;
    await restarted.reapExpiredLeases();
    const review = await restarted.get(claim.job_id);
    assert.equal(review.state, 'failed');
    assert.equal(review.human_review_required, true);
    assert.equal(review.error.type, 'confirmation_operation_unresolved');
    assert.equal(await restarted.claim({ consumerId: 'gateway-2', waitMs: 0 }), null);
  });
});

test('accepts an exact reserved receipt after a newer same-room revision supersedes the operation', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-old-operation', 'room-shared', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(confirmationOperation(claim));

    await channel.enqueue(event('job-new-turn', 'room-shared', 2));
    const superseded = await channel.get(claim.job_id);
    assert.equal(superseded.state, 'superseded');
    assert.equal(superseded.human_review_required, true);
    assert.equal(superseded.error.type, 'confirmation_operation_unresolved');

    const recorded = await channel.recordToolReceipt(
      confirmationReceipt(claim, reserved.reservation.operation_id)
    );
    assert.equal(recorded.tool_receipts.length, 1);
    assert.equal(recorded.tool_operation.state, 'completed');
  });
});

test('a result submitted before its reserved confirmation receipt fails terminally and survives restart', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    await channel.enqueue(event('job-result-before-receipt', 'room-result-before-receipt', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(confirmationOperation(claim));
    const result = {
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, final: { reply_mode: 'draft_only' }
    };

    await assert.rejects(channel.complete(result), { code: 'confirmation_operation_unresolved' });
    const failed = await channel.get(claim.job_id);
    assert.equal(failed.state, 'failed');
    assert.equal(failed.human_review_required, true);
    assert.equal(failed.error.type, 'confirmation_operation_unresolved');
    assert.equal(failed.error.operation_id, reserved.reservation.operation_id);
    assert.equal(failed.error.operation_state, 'reserved');

    const restarted = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });
    const recovered = await restarted.get(claim.job_id);
    assert.equal(recovered.state, 'failed');
    assert.equal(recovered.human_review_required, true);
    assert.equal((await restarted.status()).counts.completed, 0);
    assert.equal((await restarted.status()).counts.failed, 1);
    assert.equal(await restarted.claim({ consumerId: 'gateway-2', waitMs: 0 }), null);
  });
});

test('a late exact receipt enriches an unresolved result job without auto-completing or retrying it', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-late-result-receipt', 'room-late-result-receipt', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(confirmationOperation(claim));
    const result = {
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, final: { reply_mode: 'draft_only' }
    };
    await assert.rejects(channel.complete(result), { code: 'confirmation_operation_unresolved' });

    const withReceipt = await channel.recordToolReceipt(
      confirmationReceipt(claim, reserved.reservation.operation_id)
    );
    assert.equal(withReceipt.tool_receipts.length, 1);
    assert.equal(withReceipt.tool_operation.state, 'completed');
    assert.equal(withReceipt.state, 'failed');
    assert.equal(withReceipt.human_review_required, true);
    assert.equal(withReceipt.error.type, 'confirmation_operation_unresolved');
    await assert.rejects(channel.complete(result), { code: 'confirmation_operation_unresolved' });
    assert.equal(await channel.claim({ consumerId: 'gateway-2', waitMs: 0 }), null);
  });
});

test('a completed operation missing its exact persisted receipt fails closed instead of completing the job', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    await channel.enqueue(event('job-corrupt-operation', 'room-corrupt-operation', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(confirmationOperation(claim));
    const jobPath = path.join(
      directory,
      'hermes-gateway',
      `${createHash('sha256').update(claim.job_id).digest('hex')}.json`
    );
    const persisted = JSON.parse(await readFile(jobPath, 'utf8'));
    persisted.tool_operation = {
      ...persisted.tool_operation,
      state: 'completed',
      receipt_id: 'receipt-never-persisted',
      completed_at: '2026-08-21T00:00:00.000Z'
    };
    await realWriteFile(jobPath, JSON.stringify(persisted) + '\n', 'utf8');

    const restarted = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });
    await assert.rejects(restarted.complete({
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, final: { reply_mode: 'draft_only' }
    }), { code: 'confirmation_operation_unresolved' });
    const failed = await restarted.get(claim.job_id);
    assert.equal(failed.state, 'failed');
    assert.equal(failed.human_review_required, true);
    assert.equal(failed.error.reason, 'exact_receipt_missing');
    assert.equal(failed.error.operation_id, reserved.reservation.operation_id);
  });
});

test('no_final and superseded cancellation preserve unresolved confirmation operation evidence', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-no-final-operation', 'room-no-final-operation', 1));
    const noFinalClaim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const noFinalReservation = await channel.reserveToolOperation(confirmationOperation(noFinalClaim));
    await assert.rejects(channel.recordOutcome({
      job_id: noFinalClaim.job_id, room_key: noFinalClaim.room_key, room_revision: noFinalClaim.room_revision,
      lease_id: noFinalClaim.lease_id, outcome: 'no_final'
    }), { code: 'confirmation_operation_unresolved' });
    const noFinal = await channel.get(noFinalClaim.job_id);
    assert.equal(noFinal.state, 'failed');
    assert.equal(noFinal.human_review_required, true);
    assert.equal(noFinal.error.type, 'confirmation_operation_unresolved');
    assert.equal(noFinal.error.operation_id, noFinalReservation.reservation.operation_id);

    await channel.enqueue(event('job-cancelled-operation', 'room-cancelled-operation', 1));
    const cancelledClaim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const cancelledReservation = await channel.reserveToolOperation(confirmationOperation(cancelledClaim));
    await channel.enqueue(event('job-cancelled-new-turn', 'room-cancelled-operation', 2));
    await channel.recordOutcome({
      job_id: cancelledClaim.job_id, room_key: cancelledClaim.room_key, room_revision: cancelledClaim.room_revision,
      lease_id: cancelledClaim.lease_id, outcome: 'cancelled'
    });
    const cancelled = await channel.get(cancelledClaim.job_id);
    assert.equal(cancelled.state, 'superseded');
    assert.equal(cancelled.human_review_required, true);
    assert.equal(cancelled.error.type, 'confirmation_operation_unresolved');
    assert.equal(cancelled.error.operation_id, cancelledReservation.reservation.operation_id);
  });
});

test('wrong or missing result leases cannot preempt a reserved confirmation operation', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-wrong-result-lease', 'room-wrong-result-lease', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(confirmationOperation(claim));
    const original = await channel.get(claim.job_id);

    for (const suppliedLease of [undefined, '', 'different-lease']) {
      const result = {
        job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
        final: { reply_mode: 'draft_only' },
        ...(suppliedLease === undefined ? {} : { lease_id: suppliedLease })
      };
      await assert.rejects(channel.complete(result), { code: 'stale_lease' });
      assert.deepEqual(await channel.get(claim.job_id), original);
    }

    await channel.recordToolReceipt(confirmationReceipt(claim, reserved.reservation.operation_id));
    const completed = await channel.complete({
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, final: { reply_mode: 'draft_only' }
    });
    assert.equal(completed.state, 'completed');
  });
});

test('wrong or missing no_final leases cannot hide or terminally preempt a reserved operation', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-wrong-outcome-lease', 'room-wrong-outcome-lease', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const reserved = await channel.reserveToolOperation(confirmationOperation(claim));
    const original = await channel.get(claim.job_id);

    for (const suppliedLease of [undefined, '', 'different-lease']) {
      const outcome = {
        job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
        outcome: 'no_final',
        ...(suppliedLease === undefined ? {} : { lease_id: suppliedLease })
      };
      await assert.rejects(channel.recordOutcome(outcome), { code: 'stale_lease' });
      assert.deepEqual(await channel.get(claim.job_id), original);
    }

    await channel.recordToolReceipt(confirmationReceipt(claim, reserved.reservation.operation_id));
    const completed = await channel.complete({
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, final: { reply_mode: 'draft_only' }
    });
    assert.equal(completed.state, 'completed');
  });
});

test('an already failed unresolved operation still rejects a wrong lease without rewriting evidence', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-failed-wrong-lease', 'room-failed-wrong-lease', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    await channel.reserveToolOperation(confirmationOperation(claim));
    const exactResult = {
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, final: { reply_mode: 'draft_only' }
    };
    await assert.rejects(channel.complete(exactResult), { code: 'confirmation_operation_unresolved' });
    const failed = await channel.get(claim.job_id);

    await assert.rejects(
      channel.complete({ ...exactResult, lease_id: 'different-lease' }),
      { code: 'stale_lease' }
    );
    assert.deepEqual(await channel.get(claim.job_id), failed);
    await assert.rejects(channel.complete(exactResult), { code: 'confirmation_operation_unresolved' });
    assert.deepEqual(await channel.get(claim.job_id), failed);
  });
});

test('Gateway channel keeps local turn context durable but exposes only the bounded event to a claim', async () => {
  await withChannel(async ({ channel }) => {
    const gatewayEvent = {
      ...event('job-local-context', 'room-local-context', 1),
      schema: 'village-kakao-gateway-event/v1', prompt: 'bounded prompt', raw: { safe: true }
    };
    const localContext = {
      job: { jobId: 'job-local-context', roomKey: 'room-local-context', roomRevision: 1 },
      turn_internal: { snapshot: { schema: 'kakao-room-snapshot/v1' }, private_lookup: 'local-only' }
    };
    await channel.enqueue(gatewayEvent, { localContext });

    const claimed = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    assert.deepEqual(claimed.event, gatewayEvent);
    assert.equal('local_context' in claimed.event, false);
    assert.deepEqual((await channel.get(gatewayEvent.job_id)).local_context, localContext);
  });
});

test('completed Gateway result creates one durable application claim and finalizes in order', async () => {
  await withChannel(async ({ channel }) => {
    await channel.enqueue(event('job-application', 'room-application', 1), {
      localContext: { job: { jobId: 'job-application', roomKey: 'room-application', roomRevision: 1 } }
    });
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    const completed = await channel.complete({
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, content: 'FINAL_JSON {}'
    });
    assert.equal(completed.application.state, 'pending');

    const application = await channel.claimApplication({ jobId: claim.job_id });
    assert.equal(application.claimed, true);
    assert.equal(application.job.application.state, 'claimed');
    assert.equal(typeof application.application_id, 'string');
    assert.equal((await channel.claimApplication({ jobId: claim.job_id })).claimed, false);

    const applying = await channel.beginApplication({
      job_id: claim.job_id, application_id: application.application_id
    });
    assert.equal(applying.application.state, 'applying');

    const applied = await channel.recordApplicationApplied({
      job_id: claim.job_id, application_id: application.application_id,
      audit: { auto_reply_sent: false }
    });
    assert.equal(applied.application.state, 'applied');
    const finalized = await channel.finalizeApplication({
      job_id: claim.job_id, application_id: application.application_id,
      audit: { status: 'ai_completed' }
    });
    assert.equal(finalized.application.state, 'finalized');
    assert.equal((await channel.claimApplication({ jobId: claim.job_id })).claimed, false);
  });
});

test('restart during an applying DOM phase fails human-review instead of replaying Kakao apply', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    await channel.enqueue(event('job-ambiguous-apply', 'room-ambiguous-apply', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    await channel.complete({
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, content: 'FINAL_JSON {}'
    });
    const application = await channel.claimApplication({ jobId: claim.job_id });
    await channel.beginApplication({ job_id: claim.job_id, application_id: application.application_id });

    const restarted = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });
    const recovered = await restarted.get(claim.job_id);
    assert.equal(recovered.application.state, 'failed');
    assert.equal(recovered.human_review_required, true);
    assert.equal(recovered.application.error.type, 'ambiguous_post_apply_restart');
    assert.equal(recovered.application.failure_notification.state, 'pending');
    assert.deepEqual((await restarted.listPendingApplicationFailureNotifications()).map((job) => job.job_id), [claim.job_id]);
    const notified = await restarted.markApplicationFailureNotified({
      job_id: claim.job_id,
      application_id: application.application_id,
      audit: { follow_up_created: true }
    });
    assert.equal(notified.application.failure_notification.state, 'delivered');
    assert.deepEqual(await restarted.listPendingApplicationFailureNotifications(), []);
    assert.equal((await restarted.status()).unnotified_application_failures, 0);
    assert.equal((await restarted.claimApplication({ jobId: claim.job_id })).claimed, false);
  });
});

test('restart after durable DOM apply but before finalize requires human review without replaying apply', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    await channel.enqueue(event('job-incomplete-finalize', 'room-incomplete-finalize', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    await channel.complete({
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, content: 'FINAL_JSON {}'
    });
    const application = await channel.claimApplication({ jobId: claim.job_id });
    await channel.beginApplication({ job_id: claim.job_id, application_id: application.application_id });
    await channel.recordApplicationApplied({
      job_id: claim.job_id, application_id: application.application_id,
      audit: { auto_reply_sent: false }
    });

    const restarted = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });
    const recovered = await restarted.get(claim.job_id);
    assert.equal(recovered.application.state, 'failed');
    assert.equal(recovered.human_review_required, true);
    assert.equal(recovered.application.error.type, 'incomplete_finalize_restart');
    assert.equal(recovered.application.failure_notification.state, 'pending');
    assert.deepEqual((await restarted.listPendingApplicationFailureNotifications()).map((job) => job.job_id), [claim.job_id]);
    assert.equal((await restarted.claimApplication({ jobId: claim.job_id })).claimed, false);
  });
});

test('restart keeps a completed pending application safely claimable before any DOM apply began', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    await channel.enqueue(event('job-pending-restart', 'room-pending-restart', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    await channel.complete({
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, content: 'FINAL_JSON {}'
    });

    const restarted = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });
    const pending = await restarted.listPendingApplications();
    assert.deepEqual(pending.map((job) => job.job_id), [claim.job_id]);
    const application = await restarted.claimApplication({ jobId: claim.job_id });
    assert.equal(application.claimed, true);
    assert.equal(application.job.application.state, 'claimed');
  });
});

test('restart before the DOM apply boundary returns a claimed application to pending', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    await channel.enqueue(event('job-claimed-restart', 'room-claimed-restart', 1));
    const claim = await channel.claim({ consumerId: 'gateway-1', waitMs: 0 });
    await channel.complete({
      job_id: claim.job_id, room_key: claim.room_key, room_revision: claim.room_revision,
      lease_id: claim.lease_id, content: 'FINAL_JSON {}'
    });
    const firstApplication = await channel.claimApplication({ jobId: claim.job_id });
    assert.equal(firstApplication.job.application.state, 'claimed');

    const restarted = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });
    const recovered = await restarted.get(claim.job_id);
    assert.equal(recovered.application.state, 'pending');
    assert.equal(recovered.human_review_required, false);
    const reclaimed = await restarted.claimApplication({ jobId: claim.job_id });
    assert.equal(reclaimed.claimed, true);
    assert.notEqual(reclaimed.application_id, firstApplication.application_id);
  });
});

test('a newer same-room native event is claimable immediately and the superseded cancellation stays terminal', async () => {
  await withChannel(async ({ channel, clock }) => {
    const firstEvent = { ...event('interrupt-old', 'interrupt-room', 1), schema: 'village-kakao-gateway-event/v1', prompt: 'old', raw: {} };
    const newerEvent = { ...event('interrupt-new', 'interrupt-room', 2), schema: 'village-kakao-gateway-event/v1', prompt: 'new', raw: {} };
    await channel.enqueue(firstEvent);
    const firstClaim = await channel.claim({ consumerId: 'gateway-native', waitMs: 0 });
    await channel.enqueue(newerEvent);
    const newerClaim = await channel.claim({ consumerId: 'gateway-native', waitMs: 0 });
    assert.equal(newerClaim.job_id, newerEvent.job_id);
    assert.deepEqual(newerClaim.event, newerEvent);
    await channel.recordOutcome({
      job_id: firstClaim.job_id, room_key: firstClaim.room_key, room_revision: firstClaim.room_revision,
      lease_id: firstClaim.lease_id, outcome: 'cancelled'
    });
    clock.now += 5_000;
    await channel.reapExpiredLeases();
    assert.equal((await channel.get(firstClaim.job_id)).state, 'superseded');
    assert.equal((await channel.get(firstClaim.job_id)).outcome.outcome, 'cancelled');
  });
});

test('lease expiry re-exposes the exact same native event and local context once, then creates durable human review notification', async () => {
  await withChannel(async ({ channel, clock, directory }) => {
    const nativeEvent = { ...event('retry-exact', 'retry-room', 1), schema: 'village-kakao-gateway-event/v1', prompt: 'same turn', raw: { revision: 1 } };
    const localContext = { job: { jobId: nativeEvent.job_id }, turn_internal: { private_lookup: 'same local evidence' } };
    await channel.enqueue(nativeEvent, { localContext });
    const first = await channel.claim({ consumerId: 'gateway-native', waitMs: 0 });
    clock.now += 1_000;
    await channel.reapExpiredLeases();
    const second = await channel.claim({ consumerId: 'gateway-native', waitMs: 0 });
    assert.equal(second.job_id, first.job_id);
    assert.equal(second.room_key, first.room_key);
    assert.equal(second.room_revision, first.room_revision);
    assert.deepEqual(second.event, first.event);
    assert.deepEqual((await channel.get(second.job_id)).local_context, localContext);
    assert.notEqual(second.lease_id, first.lease_id);
    clock.now += 1_000;
    await channel.reapExpiredLeases();
    const failed = await channel.get(second.job_id);
    assert.equal(failed.state, 'failed');
    assert.equal(failed.human_review_required, true);
    assert.equal(failed.failure_notification.state, 'pending');

    const restarted = createHermesGatewayChannel({ directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now });
    assert.deepEqual((await restarted.listPendingFailureNotifications()).map((job) => job.job_id), [second.job_id]);
    await restarted.markFailureNotified({ job_id: second.job_id, audit: { follow_up_id: 'follow-up-retry' } });
    assert.deepEqual(await restarted.listPendingFailureNotifications(), []);
    assert.equal((await restarted.get(second.job_id)).failure_notification.state, 'delivered');
  });
});

test('confirmation reservation never retries and no_final without a reservation retries only once', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('reserved-no-retry', 'reserved-room', 1));
    const reservedClaim = await channel.claim({ consumerId: 'gateway-native', waitMs: 0 });
    await channel.reserveToolOperation(confirmationOperation(reservedClaim));
    clock.now += 1_000;
    await channel.reapExpiredLeases();
    const reservedFailed = await channel.get(reservedClaim.job_id);
    assert.equal(reservedFailed.state, 'failed');
    assert.equal(reservedFailed.error.type, 'confirmation_operation_unresolved');
    assert.equal(reservedFailed.failure_notification.state, 'pending');
    assert.equal(await channel.claim({ consumerId: 'gateway-native', waitMs: 0 }), null);

    await channel.enqueue(event('no-final-notify', 'no-final-room', 1));
    const noFinalClaim = await channel.claim({ consumerId: 'gateway-native', waitMs: 0 });
    await channel.recordOutcome({
      job_id: noFinalClaim.job_id, room_key: noFinalClaim.room_key, room_revision: noFinalClaim.room_revision,
      lease_id: noFinalClaim.lease_id, outcome: 'no_final'
    });
    const retryClaim = await channel.claim({ consumerId: 'gateway-native', waitMs: 0 });
    assert.equal(retryClaim.job_id, noFinalClaim.job_id);
    assert.equal(retryClaim.attempts, 2);
    await channel.recordOutcome({
      job_id: retryClaim.job_id, room_key: retryClaim.room_key, room_revision: retryClaim.room_revision,
      lease_id: retryClaim.lease_id, outcome: 'no_final'
    });
    const exhausted = await channel.get(retryClaim.job_id);
    assert.equal(exhausted.state, 'failed');
    assert.equal(exhausted.error.type, 'no_final');
    assert.equal(exhausted.failure_notification.state, 'pending');
    assert.equal(await channel.claim({ consumerId: 'gateway-native', waitMs: 0 }), null);
  });
});

test('channel status reports consumer freshness coordinates, oldest active claim, completion, and notification counts without payloads', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('status-claimed', 'status-room-a', 1));
    const claim = await channel.claim({ consumerId: 'gateway-status-consumer', waitMs: 0 });
    clock.now += 250;
    await channel.enqueue(event('status-completed', 'status-room-b', 1));
    const completedClaim = await channel.claim({ consumerId: 'gateway-status-consumer', waitMs: 0 });
    await channel.complete({
      job_id: completedClaim.job_id, room_key: completedClaim.room_key, room_revision: completedClaim.room_revision,
      lease_id: completedClaim.lease_id, content: 'FINAL_JSON {}'
    });
    clock.now += 250;
    const status = await channel.status();
    assert.equal(status.last_consumer_id, 'gateway-status-consumer');
    assert.equal(status.last_consumer_seen_at, '2026-08-21T00:00:00.250Z');
    assert.equal(status.oldest_lease_age_ms, 500);
    assert.equal(status.last_completed_job_id, completedClaim.job_id);
    assert.deepEqual(status.failure_notification_counts, { pending: 0, delivered: 0 });
    assert.equal('event' in status, false);
    assert.equal('local_context' in status, false);
    assert.equal('result' in status, false);
    assert.equal((await channel.get(claim.job_id)).state, 'claimed');
  });
});

test('channel status derives non-sensitive registered change aggregates from durable jobs', async () => {
  await withChannel(async ({ channel, clock }) => {
    await channel.enqueue(event('registered-success', 'registered-status-success', 1));
    const successClaim = await channel.claim({ consumerId: 'gateway-status', waitMs: 0 });
    const successReservation = await channel.reserveToolOperation(registeredReservationChangeOperation(successClaim, 'success-digest'));
    await channel.recordToolReceipt(registeredReservationChangeReceipt(
      successClaim, successReservation.reservation.operation_id, 'success-digest',
      { receipt_id: 'registered-success-receipt' }
    ));
    await channel.complete({
      job_id: successClaim.job_id, room_key: successClaim.room_key,
      room_revision: successClaim.room_revision, lease_id: successClaim.lease_id,
      final: { reply_mode: 'no_reply' }
    });

    await channel.enqueue(event('registered-review', 'registered-status-review', 1));
    const reviewClaim = await channel.claim({ consumerId: 'gateway-status', waitMs: 0 });
    await channel.reserveToolOperation(registeredReservationChangeOperation(reviewClaim, 'review-digest'));
    clock.now += 1_000;
    await channel.reapExpiredLeases();

    await channel.enqueue(event('registered-reserved', 'registered-status-reserved', 1));
    const reservedClaim = await channel.claim({ consumerId: 'gateway-status', waitMs: 0 });
    await channel.reserveToolOperation(registeredReservationChangeOperation(reservedClaim, 'reserved-digest'));
    clock.now += 250;

    const status = await channel.status();
    assert.deepEqual(status.registered_reservation_change, {
      reserved: 2,
      completed: 1,
      failed_human_review: 1,
      pending_failure_notifications: 1,
      oldest_reserved_age_ms: 1250,
      last_success_at: '2026-08-21T00:00:00.000Z'
    });
    assert.equal(JSON.stringify(status.registered_reservation_change).includes('260824-008'), false);
    assert.equal(JSON.stringify(status.registered_reservation_change).includes('equipment_replace'), false);
  });
});

test('registered change last success uses durable operation completion after the pre-work receipt timestamp', async () => {
  await withChannel(async ({ channel, clock }) => {
    clock.now = Date.parse('2026-08-21T12:00:00.000Z');
    await channel.enqueue(event('registered-timing-success', 'registered-timing-room', 1));
    const claim = await channel.claim({ consumerId: 'gateway-status', waitMs: 0 });
    const reservation = await channel.reserveToolOperation(registeredReservationChangeOperation(claim, 'timing-digest'));
    clock.now += 60_000;
    await channel.recordToolReceipt(registeredReservationChangeReceipt(
      claim,
      reservation.reservation.operation_id,
      'timing-digest',
      {
        receipt_id: 'registered-timing-receipt',
        created_at: '2026-08-21T11:59:00.000Z'
      }
    ));

    const persisted = await channel.get(claim.job_id);
    assert.equal(persisted.tool_operation.completed_at, '2026-08-21T12:01:00.000Z');
    assert.equal((await channel.status()).registered_reservation_change.last_success_at, '2026-08-21T12:01:00.000Z');
  });
});

test('registered change status counts exact blocked failed and partial receipts after notification delivery without double-counting infrastructure review', async () => {
  await withChannel(async ({ channel, clock }) => {
    async function persistReceipt(jobId, status, { makeInfrastructureFailure = false } = {}) {
      await channel.enqueue(event(jobId, `${jobId}-room`, 1));
      const claim = await channel.claim({ consumerId: 'gateway-status', waitMs: 0 });
      const requestDigest = `${jobId}-digest`;
      const reservation = await channel.reserveToolOperation(registeredReservationChangeOperation(claim, requestDigest));
      await channel.recordToolReceipt(registeredReservationChangeReceipt(
        claim,
        reservation.reservation.operation_id,
        requestDigest,
        {
          receipt_id: `${jobId}-receipt`,
          status,
          authoritative_result: status === 'ok' ? { verified: true } : null,
          applied_stages: status === 'partial_success' ? ['scheduleRemoveEquips'] : [],
          error: status === 'ok' ? null : { code: `${status}_fixture` }
        }
      ));
      await channel.complete({
        job_id: claim.job_id, room_key: claim.room_key,
        room_revision: claim.room_revision, lease_id: claim.lease_id,
        final: { reply_mode: status === 'ok' ? 'no_reply' : 'draft_only' }
      });
      if (makeInfrastructureFailure) {
        const application = await channel.claimApplication({ jobId });
        await channel.beginApplication({ job_id: jobId, application_id: application.application_id });
        await channel.failApplication({
          job_id: jobId,
          application_id: application.application_id,
          error: { type: 'fixture_application_failure' }
        });
        await channel.markApplicationFailureNotified({
          job_id: jobId,
          application_id: application.application_id,
          audit: { delivered: true }
        });
      }
    }

    await persistReceipt('registered-receipt-ok', 'ok');
    await persistReceipt('registered-receipt-blocked', 'blocked');
    await persistReceipt('registered-receipt-failed', 'failed');
    await persistReceipt('registered-receipt-partial', 'partial_success', { makeInfrastructureFailure: true });

    await channel.enqueue(event('registered-unresolved-infrastructure', 'registered-unresolved-room', 1));
    const unresolvedClaim = await channel.claim({ consumerId: 'gateway-status', waitMs: 0 });
    await channel.reserveToolOperation(registeredReservationChangeOperation(unresolvedClaim, 'unresolved-digest'));
    clock.now += 1_001;
    await channel.reapExpiredLeases();
    await channel.markFailureNotified({
      job_id: unresolvedClaim.job_id,
      audit: { delivered: true }
    });

    const aggregate = (await channel.status()).registered_reservation_change;
    assert.equal(aggregate.failed_human_review, 4);
    assert.equal(aggregate.pending_failure_notifications, 0);
    assert.deepEqual(Object.keys(aggregate).sort(), [
      'completed', 'failed_human_review', 'last_success_at', 'oldest_reserved_age_ms',
      'pending_failure_notifications', 'reserved'
    ]);
  });
});

test('registered change last success compares parsed completion instants and ignores invalid completion timestamps', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    const completions = new Map([
      ['registered-completion-later', '2026-08-21T00:00:00.999Z'],
      ['registered-completion-earlier', '2026-08-21T00:00:00Z'],
      ['registered-completion-invalid', 'not-an-iso-timestamp']
    ]);

    for (const [jobId] of completions) {
      await channel.enqueue(event(jobId, `${jobId}-room`, 1));
      const claim = await channel.claim({ consumerId: 'gateway-status', waitMs: 0 });
      const requestDigest = `${jobId}-digest`;
      const reservation = await channel.reserveToolOperation(registeredReservationChangeOperation(claim, requestDigest));
      await channel.recordToolReceipt(registeredReservationChangeReceipt(
        claim,
        reservation.reservation.operation_id,
        requestDigest,
        { receipt_id: `${jobId}-receipt`, created_at: '2026-08-20T00:00:00.000Z' }
      ));

      const jobPath = path.join(
        directory,
        'hermes-gateway',
        `${createHash('sha256').update(jobId).digest('hex')}.json`
      );
      const persisted = JSON.parse(await readFile(jobPath, 'utf8'));
      persisted.tool_operation.completed_at = completions.get(jobId);
      await realWriteFile(jobPath, `${JSON.stringify(persisted)}\n`, 'utf8');
    }

    clock.now = Date.parse('2026-08-21T01:00:00.000Z');
    const restarted = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });
    assert.equal(
      (await restarted.status()).registered_reservation_change.last_success_at,
      '2026-08-21T00:00:00.999Z'
    );
  });
});

test('registered change status counts pending top-level and application notifications only for registered operations', async () => {
  await withChannel(async ({ channel, clock }) => {
    async function completeRegisteredJob(jobId) {
      await channel.enqueue(event(jobId, `${jobId}-room`, 1));
      const claim = await channel.claim({ consumerId: 'gateway-status', waitMs: 0 });
      const requestDigest = `${jobId}-digest`;
      const reservation = await channel.reserveToolOperation(registeredReservationChangeOperation(claim, requestDigest));
      await channel.recordToolReceipt(registeredReservationChangeReceipt(
        claim,
        reservation.reservation.operation_id,
        requestDigest,
        { receipt_id: `${jobId}-receipt` }
      ));
      await channel.complete({
        job_id: claim.job_id,
        room_key: claim.room_key,
        room_revision: claim.room_revision,
        lease_id: claim.lease_id,
        final: { reply_mode: 'no_reply' }
      });
      return claim;
    }

    async function failApplication(jobId) {
      const application = await channel.claimApplication({ jobId });
      await channel.beginApplication({ job_id: jobId, application_id: application.application_id });
      await channel.failApplication({
        job_id: jobId,
        application_id: application.application_id,
        error: { type: 'test_application_failure' }
      });
      return application;
    }

    const nestedPending = await completeRegisteredJob('registered-nested-pending');
    await failApplication(nestedPending.job_id);

    const nestedDelivered = await completeRegisteredJob('registered-nested-delivered');
    const deliveredApplication = await failApplication(nestedDelivered.job_id);
    await channel.markApplicationFailureNotified({
      job_id: nestedDelivered.job_id,
      application_id: deliveredApplication.application_id,
      audit: { delivered: true }
    });

    await channel.enqueue(event('registered-top-pending', 'registered-top-pending-room', 1));
    const topPendingClaim = await channel.claim({ consumerId: 'gateway-status', waitMs: 0 });
    await channel.reserveToolOperation(registeredReservationChangeOperation(topPendingClaim, 'top-pending-digest'));
    clock.now += 1_001;
    await channel.reapExpiredLeases();

    await channel.enqueue(event('registered-top-delivered', 'registered-top-delivered-room', 1));
    const topDeliveredClaim = await channel.claim({ consumerId: 'gateway-status', waitMs: 0 });
    await channel.reserveToolOperation(registeredReservationChangeOperation(topDeliveredClaim, 'top-delivered-digest'));
    clock.now += 1_001;
    await channel.reapExpiredLeases();
    await channel.markFailureNotified({
      job_id: topDeliveredClaim.job_id,
      audit: { delivered: true }
    });

    await channel.enqueue(event('nonregistered-nested-pending', 'nonregistered-nested-pending-room', 1));
    const nonregisteredClaim = await channel.claim({ consumerId: 'gateway-status', waitMs: 0 });
    await channel.complete({
      job_id: nonregisteredClaim.job_id,
      room_key: nonregisteredClaim.room_key,
      room_revision: nonregisteredClaim.room_revision,
      lease_id: nonregisteredClaim.lease_id,
      final: { reply_mode: 'draft_only' }
    });
    await failApplication(nonregisteredClaim.job_id);

    const status = await channel.status();
    assert.equal(status.unnotified_application_failures, 2);
    assert.equal(status.registered_reservation_change.pending_failure_notifications, 2);
  });
});

test('rejects a claim-attempt cap above two so one event can never receive a third Hermes claim', async () => {
  await assert.rejects(
    withChannel(async () => {}, { maxAttempts: 3 }),
    { code: 'invalid_config' }
  );
});

test('restart backfills a pending notification for a legacy superseded unresolved confirmation operation', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    await channel.enqueue(event('legacy-superseded-operation', 'legacy-superseded-room', 1));
    const oldClaim = await channel.claim({ consumerId: 'gateway-native', waitMs: 0 });
    await channel.reserveToolOperation(confirmationOperation(oldClaim));
    await channel.enqueue(event('legacy-newer-job', 'legacy-superseded-room', 2));

    const oldPath = path.join(
      directory,
      'hermes-gateway',
      `${createHash('sha256').update(oldClaim.job_id).digest('hex')}.json`
    );
    const legacyPersisted = JSON.parse(await readFile(oldPath, 'utf8'));
    assert.equal(legacyPersisted.state, 'superseded');
    assert.equal(legacyPersisted.human_review_required, true);
    assert.equal(legacyPersisted.error.type, 'confirmation_operation_unresolved');
    assert.ok(legacyPersisted.tool_operation);
    delete legacyPersisted.failure_notification;
    await realWriteFile(oldPath, `${JSON.stringify(legacyPersisted)}\n`, 'utf8');

    const restarted = createHermesGatewayChannel({
      directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now
    });
    const recovered = await restarted.get(oldClaim.job_id);
    assert.equal(recovered.state, 'superseded');
    assert.equal(recovered.failure_notification.state, 'pending');
    assert.deepEqual(
      (await restarted.listPendingFailureNotifications()).map((job) => job.job_id),
      [oldClaim.job_id]
    );
    assert.equal((await restarted.claim({ consumerId: 'gateway-native', waitMs: 0 })).job_id, 'legacy-newer-job');
    assert.equal(await restarted.claim({ consumerId: 'gateway-native', waitMs: 0 }), null);
  });
});


test('composite receipt persists as one operation and keeps the different-second-mutation fence after restart', async () => {
  await withChannel(async ({ channel, directory, clock }) => {
    await channel.enqueue(event('job-composite', 'room-composite', 6));
    const claim = await channel.claim({ consumerId: 'gateway-composite', waitMs: 0 });
    const operation = registeredReservationChangeOperation(claim);
    const reserved = await channel.reserveToolOperation(operation);
    const receipt = registeredReservationChangeReceipt(claim, reserved.reservation.operation_id, undefined, {
      mutation_kind: 'equipment_and_date_change'
    });
    const recorded = await channel.recordToolReceipt(receipt);
    assert.equal(recorded.tool_receipts.length, 1);
    assert.equal(recorded.tool_operation.state, 'completed');
    assert.equal((await channel.reserveToolOperation(operation)).created, false);
    const restarted = createHermesGatewayChannel({ directory, leaseMs: 1_000, maxAttempts: 2, now: () => clock.now });
    assert.equal((await restarted.get(claim.job_id)).tool_receipts[0].mutation_kind, 'equipment_and_date_change');
    await assert.rejects(restarted.reserveToolOperation({ ...operation, request_digest: 'second-equipment-change' }), {
      code: 'confirmation_operation_conflict'
    });
  });
});

test('external allocation receipt is persisted and returned after restart without executing again',async()=>{await withChannel(async({channel,directory})=>{await channel.enqueue(event('external-allocation','external-room',1));const claim=await channel.claim({consumerId:'test'});const reserved=await channel.reserveToolOperation(registeredReservationChangeOperation(claim));const receipt=registeredReservationChangeReceipt(claim,reserved.reservation.operation_id,undefined,{mutation_kind:'external_supply_allocation'});await channel.recordToolReceipt(receipt);const restarted=createHermesGatewayChannel({directory});const job=await restarted.get(claim.job_id);assert.equal(job.tool_operation.state,'completed');assert.equal(job.tool_receipts[0].mutation_kind,'external_supply_allocation')})});

test('durable room observation survives process restart without exposing mutable state', async () => {
  await withChannel(async ({channel,directory,clock}) => {
    const input={...event('job-read-observation','room-read-observation',1),previewText:'테스트 고객 네 감사합니다 오전 8:50',detectedAt:'2026-11-01T03:45:00Z'};
    await channel.enqueue(input);
    const restarted=createHermesGatewayChannel({directory,leaseMs:1000,maxAttempts:2,now:()=>clock.now});
    const observed=await restarted.latestRoomObservation('room-read-observation');
    assert.equal(observed.event.previewText,input.previewText);
    observed.event.previewText='changed by caller';
    assert.equal((await restarted.latestRoomObservation('room-read-observation')).event.previewText,input.previewText);
    assert.equal(await restarted.latestRoomObservation('room-never-observed'),null);
  });
});
