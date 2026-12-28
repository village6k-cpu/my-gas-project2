import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir as defaultMkdir,
  readFile as defaultReadFile,
  readdir as defaultReaddir,
  rename as defaultRename,
  unlink as defaultUnlink,
  writeFile as defaultWriteFile
} from 'node:fs/promises';
import path from 'node:path';

import {
  confirmedRegistrationTarget, independentConfirmedRegistrationTargets, verifiedConfirmedRegistrationResult
} from '../ai-browser-worker/staff-confirmed-registration.mjs';
import { normalizeKakaoAutomationAuditEvent } from './kakao-automation-audit.mjs';
import { MAX_REGISTERED_INPUT_CORRECTIONS, isProvenUnappliedRegisteredReceipt } from '../ai-browser-worker/registered-operation-recovery.mjs';
import { unrecordedReservationInquiry, INTAKE_REPAIR_INSTRUCTION } from '../ai-browser-worker/reservation-intake-guard.mjs';

const TERMINAL_STATES = new Set(['completed', 'superseded', 'failed']);
const JOB_STATES = new Set(['ready', 'claimed', 'completed', 'superseded', 'retry_wait', 'failed']);
const TOOL_OPERATION_STATES = new Set(['reserved', 'completed']);
const TOOL_RECEIPT_SCHEMAS = new Map([
  ['confirmation_request', 'village-confirmation-receipt/v1'],
  ['document_send', 'village-document-receipt/v1'],
  ['registered_reservation_change', 'village-registered-reservation-change-receipt/v1'],
  ['confirmed_reservation_commit', 'village-confirmed-reservation-commit-receipt/v1']
]);
const APPLICATION_STATES = new Set(['pending', 'claimed', 'applying', 'applied', 'finalized', 'failed']);
const FAILURE_NOTIFICATION_STATES = new Set(['pending', 'delivered']);
const AUDIT_PROJECTION_STATES = new Set(['pending', 'delivered', 'conflict']);

const clone = (value) => JSON.parse(JSON.stringify(value));
const iso = (value) => new Date(value).toISOString();
const digest = (value) => createHash('sha256').update(value).digest('hex');

function channelError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function requiredString(value, name, code = 'invalid_event') {
  const normalized = String(value ?? '').trim();
  if (!normalized) throw channelError(code, name + ' is required');
  return normalized;
}

function positiveRevision(value) {
  const revision = Number(value);
  if (!Number.isInteger(revision) || revision <= 0) {
    throw channelError('invalid_event', 'room_revision must be a positive integer');
  }
  return revision;
}

function normalizeEvent(event) {
  return {
    job_id: requiredString(event?.job_id ?? event?.jobId, 'job_id'),
    room_key: requiredString(event?.room_key ?? event?.roomKey, 'room_key'),
    room_revision: positiveRevision(event?.room_revision ?? event?.roomRevision),
    event: clone(event)
  };
}

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalJson(value[key])]));
  }
  return value;
}

const sameResult = (left, right) => JSON.stringify(canonicalJson(left)) === JSON.stringify(canonicalJson(right));
const isObjectOrNull = (value) => value === null || (value && typeof value === 'object' && !Array.isArray(value));
const isValidIso = (value) => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
  && Number.isFinite(Date.parse(value));
const hasPendingApplicationFailureNotification = (job) => job?.application?.state === 'failed'
  && job.application?.failure_notification?.state === 'pending';

function validateReceipt(receipt) {
  if (!new Set(TOOL_RECEIPT_SCHEMAS.values()).has(receipt?.schema)) throw channelError('invalid_receipt', 'receipt schema is invalid');
  requiredString(receipt?.receipt_id ?? receipt?.receiptId, 'receipt_id', 'invalid_receipt');
  if (!String(receipt?.status ?? '').trim()) throw channelError('invalid_receipt', 'receipt status is required');
  if (receipt.schema === 'village-confirmation-receipt/v1') {
    if (!Array.isArray(receipt?.availability_report)) throw channelError('invalid_receipt', 'availability_report must be a list');
    if (!isObjectOrNull(receipt?.authoritative_sheet_result)) throw channelError('invalid_receipt', 'authoritative_sheet_result must be an object or null');
  } else if (receipt.schema === 'village-document-receipt/v1') {
    if (receipt?.document_type !== 'quote') throw channelError('invalid_receipt', 'document_type must be quote');
    if (!/^\d{6}-\d{3}$/.test(String(receipt?.trade_id || ''))) throw channelError('invalid_receipt', 'trade_id is invalid');
    if (!['vat_included', 'supply_only'].includes(receipt?.tax_mode)) throw channelError('invalid_receipt', 'tax_mode is invalid');
    if (!isObjectOrNull(receipt?.authoritative_document_result)) throw channelError('invalid_receipt', 'authoritative_document_result must be an object or null');
  } else if (receipt.schema === 'village-registered-reservation-change-receipt/v1') {
    if (receipt?.target_scope !== 'registered_trade') throw channelError('invalid_receipt', 'target_scope must be registered_trade');
    if (!/^\d{6}-\d{3}$/.test(String(receipt?.trade_id || ''))) throw channelError('invalid_receipt', 'trade_id is invalid');
    if (!['external_supply_allocation', 'equipment_add', 'equipment_remove', 'equipment_replace', 'equipment_quantity_change', 'date_time_change', 'equipment_and_date_change', 'reservation_cancel']
      .includes(receipt?.mutation_kind)) throw channelError('invalid_receipt', 'mutation_kind is invalid');
    if (!isObjectOrNull(receipt?.authoritative_result)) throw channelError('invalid_receipt', 'authoritative_result must be an object or null');
    if (!Array.isArray(receipt?.applied_stages)) throw channelError('invalid_receipt', 'applied_stages must be a list');
    if (!(receipt?.attempted_stage === null || typeof receipt?.attempted_stage === 'string')) {
      throw channelError('invalid_receipt', 'attempted_stage must be null or a string');
    }
    if (receipt?.customer_reply !== 'no_reply') throw channelError('invalid_receipt', 'customer_reply must be no_reply');
  } else {
    if (receipt?.target_scope !== 'pending_request') throw channelError('invalid_receipt', 'target_scope must be pending_request');
    if (!(receipt?.request_id === null
      || /^RQ-\d{6}-\d{3}$/.test(String(receipt?.request_id || '')))) {
      throw channelError('invalid_receipt', 'request_id is invalid');
    }
    if (!(receipt?.effective_request_id === null
      || /^RQ-\d{6}-\d{3}$/.test(String(receipt?.effective_request_id || '')))) {
      throw channelError('invalid_receipt', 'effective_request_id is invalid');
    }
    if (!(receipt?.trade_id === null || /^\d{6}-\d{3}$/.test(String(receipt?.trade_id || '')))) {
      throw channelError('invalid_receipt', 'trade_id is invalid');
    }
    if (!receipt?.authorized_registration || typeof receipt.authorized_registration !== 'object'
      || Array.isArray(receipt.authorized_registration)) {
      throw channelError('invalid_receipt', 'authorized_registration must be an object');
    }
    if (!isObjectOrNull(receipt?.authoritative_result)) throw channelError('invalid_receipt', 'authoritative_result must be an object or null');
    if (!Array.isArray(receipt?.applied_stages)) throw channelError('invalid_receipt', 'applied_stages must be a list');
    if (!(receipt?.attempted_stage === null || typeof receipt?.attempted_stage === 'string')) {
      throw channelError('invalid_receipt', 'attempted_stage must be null or a string');
    }
    if (receipt?.customer_reply !== 'no_reply') throw channelError('invalid_receipt', 'customer_reply must be no_reply');
    if (receipt.request_id === null && receipt.status === 'ok'
      && (!/^RQ-\d{6}-\d{3}$/.test(String(receipt.effective_request_id || ''))
        || !receipt.applied_stages.includes('pending_request_bootstrap'))) {
      throw channelError('invalid_receipt', 'bootstrapped confirmed registration receipt is incomplete');
    }
  }
  if (!isValidIso(receipt?.created_at)) throw channelError('invalid_receipt', 'created_at must be ISO-8601');
  if (!(receipt?.error === null || typeof receipt?.error === 'string' || isObjectOrNull(receipt?.error))) {
    throw channelError('invalid_receipt', 'error must be null, a string, or an object');
  }
}

function normalizeToolOperation(operation) {
  const tool = requiredString(operation?.tool, 'tool', 'invalid_tool_operation');
  if (!TOOL_RECEIPT_SCHEMAS.has(tool)) {
    throw channelError('invalid_tool_operation', 'unsupported tool operation');
  }
  return {
    tool,
    job_id: requiredString(operation?.job_id ?? operation?.jobId, 'job_id', 'invalid_tool_operation'),
    room_key: requiredString(operation?.room_key ?? operation?.roomKey, 'room_key', 'invalid_tool_operation'),
    room_revision: positiveRevision(operation?.room_revision ?? operation?.roomRevision),
    lease_id: requiredString(operation?.lease_id ?? operation?.leaseId, 'lease_id', 'stale_lease'),
    request_digest: requiredString(operation?.request_digest ?? operation?.requestDigest, 'request_digest', 'invalid_tool_operation')
  };
}

function normalizeToolOperationAuditTarget(value, operation) {
  if (value === undefined || value === null) return null;
  if (operation.tool !== 'confirmed_reservation_commit'
    || !value || typeof value !== 'object' || Array.isArray(value)
    || !sameResult(Object.keys(value).sort(), [
      'action_type', 'effect_type', 'schema', 'target_id', 'target_type'
    ])) {
    throw channelError('invalid_tool_operation', 'tool audit target is invalid');
  }
  if (value.schema !== 'village-kakao-tool-audit-target/v1'
    || value.effect_type !== 'reservation_registration'
    || value.action_type !== 'create'
    || !['request', 'room'].includes(value.target_type)) {
    throw channelError('invalid_tool_operation', 'tool audit target is invalid');
  }
  if (value.target_type === 'request') {
    const targetId = requiredString(value.target_id, 'audit_target.target_id', 'invalid_tool_operation').toUpperCase();
    if (!/^RQ-\d{6}-\d{3}$/.test(targetId)) {
      throw channelError('invalid_tool_operation', 'tool audit request target is invalid');
    }
    return { ...value, target_id: targetId };
  }
  if (value.target_id !== null) {
    throw channelError('invalid_tool_operation', 'room audit target_id must be null');
  }
  return { ...value };
}

function normalizeRegistrationTarget(value, operation) {
  if (value == null) return null;
  const normalized = confirmedRegistrationTarget(value);
  if (operation.tool !== 'confirmed_reservation_commit' || !normalized || !sameResult(normalized,value)) {
    throw channelError('invalid_tool_operation','registration target is invalid');
  }
  return normalized;
}

function independentRegistrationOperations(job, operations, nextTarget) {
  if (!operations.length || operations.some(op => op?.tool !== 'confirmed_reservation_commit')
    || !independentConfirmedRegistrationTargets([...operations.map(op => op.registration_target), nextTarget])) return false;
  const receipts = operations.map(op => exactReceiptForToolOperation(job, op));
  return receipts.every((receipt, index) => receipt?.status === 'ok' && receipt.error === null
    && sameResult(confirmedRegistrationTarget(receipt.authorized_registration), operations[index].registration_target)
    && verifiedConfirmedRegistrationResult(receipt.authoritative_result, receipt.authorized_registration)
    && receipt.applied_stages?.includes('registration') && receipt.applied_stages?.includes('authoritative_readback')
    && receipt.trade_id === receipt.authoritative_result.trade_id
    && receipt.effective_request_id === receipt.authoritative_result.effective_request_id)
    && new Set(receipts.map(receipt => receipt.trade_id)).size === receipts.length
    && new Set(receipts.map(receipt => receipt.effective_request_id)).size === receipts.length;
}

function sameToolOperationEnvelope(reservation, operation) {
  return reservation?.tool === operation.tool
    && reservation?.job_id === operation.job_id
    && reservation?.room_key === operation.room_key
    && reservation?.room_revision === operation.room_revision
    && reservation?.lease_id === operation.lease_id
    && reservation?.request_digest === operation.request_digest;
}

function exactReceiptForToolOperation(job, reservation = job?.tool_operation) {
  if (!reservation || reservation.state !== 'completed') return null;
  return (Array.isArray(job.tool_receipts) ? job.tool_receipts : []).find((receipt) => (
    receipt?.schema === TOOL_RECEIPT_SCHEMAS.get(reservation.tool)
    && receipt.receipt_id === reservation.receipt_id
    && receipt.operation_id === reservation.operation_id
    && receipt.job_id === reservation.job_id
    && receipt.room_key === reservation.room_key
    && receipt.room_revision === reservation.room_revision
    && receipt.lease_id === reservation.lease_id
    && receipt.request_digest === reservation.request_digest
  )) || null;
}

function isProvenUnappliedRegisteredOperation(job, operation) {
  const receipt = exactReceiptForToolOperation(job, operation);
  return operation?.tool === 'registered_reservation_change'
    && isProvenUnappliedRegisteredReceipt(receipt);
}

// Exact payloads always replay their durable receipt, including failed attempts.
// Only a server-proven zero-write rejection lets the AI revise its input in this lease.
export function toolOperationForRequest(job, tool, requestDigest, registrationTarget = null) {
  const operations = [...(job?.tool_operation_history || []), job?.tool_operation].filter(Boolean);
  const matching = operations.filter((operation) => operation.tool === tool);
  const exact = matching.find((operation) => operation.request_digest === requestDigest);
  if (exact) return exact;
  const existing = matching.at(-1);
  if (existing) {
    if (tool==='confirmed_reservation_commit' && requestDigest && registrationTarget && existing===job?.tool_operation
      && independentRegistrationOperations(job,operations,registrationTarget)) return null;
    if (requestDigest && existing === job?.tool_operation
      && matching.length <= MAX_REGISTERED_INPUT_CORRECTIONS
      && matching.every((operation) => isProvenUnappliedRegisteredOperation(job, operation))) return null;
    return existing;
  }
  const current = job?.tool_operation;
  // A group of committed rentals is kept as a homogeneous audit/receipt set.
  return current && (operations.filter(op=>op.tool==='confirmed_reservation_commit').length>1
    || exactReceiptForToolOperation(job)?.status !== 'ok') ? current : null;
}

function unresolvedToolOperationForAudit(job) {
  const operation = job?.tool_operation;
  if (!operation || operation.tool !== 'confirmed_reservation_commit' || operation.state !== 'reserved'
    || !['failed', 'superseded'].includes(job?.state)
    || job?.error?.type !== 'confirmation_operation_unresolved'
    || job.error.operation_id !== operation.operation_id
    || (Array.isArray(job?.tool_receipts) && job.tool_receipts.some(receipt=>receipt.operation_id===operation.operation_id))) {
    return null;
  }
  const normalized = normalizeToolOperation(operation);
  const auditTarget = normalizeToolOperationAuditTarget(operation.audit_target, normalized);
  return auditTarget ? { operation, auditTarget } : null;
}

function validatePersistedToolOperation(job) {
  if (job.tool_operation_history !== undefined) {
    if (!Array.isArray(job.tool_operation_history)) {
      throw channelError('invalid_persisted_job', 'persisted tool operation history is invalid');
    }
    const registrations = job.tool_operation?.tool==='confirmed_reservation_commit'
      && independentRegistrationOperations(job,job.tool_operation_history,job.tool_operation.registration_target);
    if (!registrations && job.tool_operation_history.length >= TOOL_RECEIPT_SCHEMAS.size + MAX_REGISTERED_INPUT_CORRECTIONS) {
      throw channelError('invalid_persisted_job', 'persisted tool operation history is invalid');
    }
    const seenIds = new Set(job.tool_operation ? [job.tool_operation.operation_id] : []);
    const closedTools = new Set();
    const digests = new Set();
    const attempts = new Map();
    for (const previous of job.tool_operation_history) {
      if (!previous || seenIds.has(previous.operation_id) || (!registrations && closedTools.has(previous.tool))) {
        throw channelError('invalid_persisted_job', 'duplicate or invalid historical tool operation');
      }
      seenIds.add(previous.operation_id);
      validatePersistedToolOperation({ ...job, tool_operation: previous, tool_operation_history: undefined });
      const unapplied = isProvenUnappliedRegisteredOperation(job, previous);
      if (!unapplied && exactReceiptForToolOperation(job, previous)?.status !== 'ok') {
        throw channelError('invalid_persisted_job', 'historical tool operation has no successful receipt');
      }
      if (!unapplied) closedTools.add(previous.tool);
      const digest = `${previous.tool}:${previous.request_digest}`;
      if (digests.has(digest)) throw channelError('invalid_persisted_job', 'duplicate historical request');
      digests.add(digest);
      attempts.set(previous.tool, (attempts.get(previous.tool) || 0) + 1);
    }
    if (job.tool_operation && ((!registrations && closedTools.has(job.tool_operation.tool))
      || digests.has(`${job.tool_operation.tool}:${job.tool_operation.request_digest}`)
      || (!registrations && (attempts.get(job.tool_operation.tool) || 0) > MAX_REGISTERED_INPUT_CORRECTIONS))) {
      throw channelError('invalid_persisted_job', 'invalid corrected tool operation history');
    }
  }
  const reservation = job?.tool_operation;
  if (reservation == null) return;
  if (reservation.schema !== 'village-tool-operation-reservation/v1'
    || !TOOL_OPERATION_STATES.has(reservation.state)
    || !isValidIso(reservation.created_at)
    || !String(reservation.operation_id || '').trim()) {
    throw channelError('invalid_persisted_job', 'persisted tool operation is invalid');
  }
  const normalized = normalizeToolOperation(reservation);
  normalizeToolOperationAuditTarget(reservation.audit_target, normalized);
  normalizeRegistrationTarget(reservation.registration_target, normalized);
  if (normalized.job_id !== job.job_id
    || normalized.room_key !== job.room_key
    || normalized.room_revision !== job.room_revision
    || (reservation.state === 'completed' && !String(reservation.receipt_id || '').trim())) {
    throw channelError('invalid_persisted_job', 'persisted tool operation does not match its job');
  }
}

function validatePersistedApplication(job) {
  const application = job?.application;
  if (application == null) return;
  if (!APPLICATION_STATES.has(application.state)
    || !isValidIso(application.created_at)
    || (application.state !== 'pending' && !String(application.application_id || '').trim())) {
    throw channelError('invalid_persisted_job', 'persisted application state is invalid');
  }
  const notification = application.failure_notification;
  if (notification != null && (!FAILURE_NOTIFICATION_STATES.has(notification.state)
    || !isValidIso(notification.created_at)
    || (notification.state === 'delivered' && !isValidIso(notification.notified_at)))) {
    throw channelError('invalid_persisted_job', 'persisted application failure notification is invalid');
  }
}

function validatePersistedFailureNotification(job) {
  const notification = job?.failure_notification;
  if (notification == null) return;
  if (!FAILURE_NOTIFICATION_STATES.has(notification.state)
    || !isValidIso(notification.created_at)
    || (notification.state === 'delivered' && !isValidIso(notification.notified_at))) {
    throw channelError('invalid_persisted_job', 'persisted Gateway failure notification is invalid');
  }
}

function normalizeAuditProjectionEvents(events, job) {
  const priorRegistrations = (job.tool_operation_history || []).filter(op => op.tool === 'confirmed_reservation_commit').length;
  if (!Array.isArray(events) || events.length < 1 || events.length > 4 + priorRegistrations) {
    throw channelError('invalid_audit_projection', 'audit projection event count is invalid');
  }
  let normalized;
  try {
    normalized = events.map(normalizeKakaoAutomationAuditEvent);
  } catch {
    throw channelError('invalid_audit_projection', 'audit projection event is invalid');
  }
  if (normalized.some((event) => event.job_id !== job.job_id || event.room_revision !== job.room_revision)) {
    throw channelError('invalid_audit_projection', 'audit projection does not match its job');
  }
  normalized.sort((left, right) => left.event_key.localeCompare(right.event_key));
  if (new Set(normalized.map((event) => event.event_key)).size !== normalized.length) {
    throw channelError('invalid_audit_projection', 'audit projection event keys must be unique');
  }
  return normalized;
}

function validatePersistedAuditProjection(job) {
  const projection = job?.audit_projection;
  if (projection === undefined || projection === null) return;
  if (!AUDIT_PROJECTION_STATES.has(projection.state)
    || !isValidIso(projection.created_at)
    || !(projection.delivered_at === null || isValidIso(projection.delivered_at))
    || !Number.isSafeInteger(projection.attempts)
    || projection.attempts < 0
    || !(projection.last_attempt_at === null || isValidIso(projection.last_attempt_at))
    || !(projection.error_type === null
      || (typeof projection.error_type === 'string' && /^[a-z0-9_]{1,120}$/.test(projection.error_type)))) {
    throw channelError('invalid_persisted_job', 'persisted audit projection is invalid');
  }
  const events = normalizeAuditProjectionEvents(projection.events, job);
  const keys = events.map((event) => event.event_key);
  if (!Array.isArray(projection.event_keys)
    || !sameResult(projection.event_keys, keys)
    || (projection.state === 'delivered' && !isValidIso(projection.delivered_at))
    || (projection.state !== 'delivered' && projection.delivered_at !== null)) {
    throw channelError('invalid_persisted_job', 'persisted audit projection keys are invalid');
  }
}

function boundedListLimit(value, fallback = 50) {
  const limit = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw channelError('invalid_audit_projection', 'audit projection limit must be between 1 and 100');
  }
  return limit;
}

function exactProjectionKeys(projection, values) {
  if (!Array.isArray(values) || values.length < 1 || values.some((value) => typeof value !== 'string')) {
    throw channelError('stale_audit_projection', 'audit projection keys are required');
  }
  const keys = [...new Set(values)].sort();
  if (keys.length !== values.length || !sameResult(keys, projection?.event_keys)) {
    throw channelError('stale_audit_projection', 'audit projection keys are no longer current');
  }
  return keys;
}

function exactReplyReadbackForAudit(job) {
  const proof = job?.application?.applied_audit?.auto_reply_readback;
  return proof?.schema === 'kakao-auto-reply-readback/v1'
    && proof.readback_confirmed === true
    && typeof proof.receipt_id === 'string'
    && typeof proof.text === 'string'
    && typeof proof.text_sha256 === 'string'
    && isValidIso(proof.confirmed_at)
    ? proof
    : null;
}

const kakaoQueueClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

function isCurrentStartupObservation(event) {
  if (event.reason !== 'startup_catchup' || event.recoveryOf) return false;
  const clock = /^(오전|오후)\s*(0?[1-9]|1[0-2]):([0-5]\d)$/.exec(String(event.displayTime || '').trim());
  const detectedAt = Date.parse(event.detectedAt);
  if (!clock || !Number.isFinite(detectedAt)) return false;
  const [hour, minute] = kakaoQueueClock.format(detectedAt).split(':').map(Number);
  const previewMinutes = (Number(clock[2]) % 12 + (clock[1] === '오후' ? 12 : 0)) * 60 + Number(clock[3]);
  const age = hour * 60 + minute - previewMinutes;
  // A trailing Kakao clock denotes today; dated history and future clocks stay in recovery order.
  return age >= 0 && age <= 20;
}

function claimPriority(job) {
  const events = job.local_context?.job?.events;
  if (!Array.isArray(events) || !events.length || events.some((event) => event.recoveryOnly !== true)
    || events.some(isCurrentStartupObservation)) return 0;
  return events.some((event) => event.recoveryOf) ? 1 : 2;
}

export function createHermesGatewayChannel({ directory, leaseMs = 300000, maxAttempts = 2, now = Date.now, storage = {}, heldJobs = [], freezeBefore = null } = {}) {
  const queueDirectory = path.join(requiredString(directory, 'directory'), 'hermes-gateway');
  const leaseDuration = Number(leaseMs);
  const maximumAttempts = Number(maxAttempts);
  if (!Number.isFinite(leaseDuration) || leaseDuration <= 0) throw channelError('invalid_config', 'leaseMs must be positive');
  if (!Number.isInteger(maximumAttempts) || maximumAttempts < 1 || maximumAttempts > 2) {
    throw channelError('invalid_config', 'maxAttempts must be either 1 or 2');
  }

  const fs = {
    mkdir: defaultMkdir, readFile: defaultReadFile, readdir: defaultReaddir, rename: defaultRename,
    unlink: defaultUnlink, writeFile: defaultWriteFile, ...storage
  };
  // An operator-reviewed recovery fence is external to historical job JSON.
  // Keep frozen jobs resident for exact-ID dedupe and room revision authority.
  if (!Array.isArray(heldJobs)) throw channelError('invalid_config', 'recovery hold must be an array');
  const recoveryHolds = new Map();
  for (const entry of heldJobs) {
    if (!entry || typeof entry.jobId !== 'string' || !entry.jobId.trim()
      || entry.jobId.length > 240 || !/^[a-f0-9]{64}$/.test(String(entry.sha256 || ''))
      || recoveryHolds.has(entry.jobId)) throw channelError('invalid_config', 'invalid or duplicate recovery hold');
    recoveryHolds.set(entry.jobId, entry.sha256);
  }
  const freezeBeforeMs = freezeBefore === null ? null : Date.parse(freezeBefore);
  if (freezeBefore !== null && (!isValidIso(freezeBefore) || !Number.isFinite(freezeBeforeMs))) {
    throw channelError('invalid_config', 'invalid recovery hold cutoff');
  }
  const isHeldJob = (job) => Boolean(job && (recoveryHolds.has(job.job_id)
    || (freezeBeforeMs !== null && (!isValidIso(job.created_at) || Date.parse(job.created_at) <= freezeBeforeMs))));
  function assertNotHeld(job) {
    if (isHeldJob(job)) throw channelError('recovery_job_held', 'historical job is held for reviewed recovery');
  }
  const jobs = new Map();
  let initialized = false;
  let initializationFailure = null;
  let directoryReady = false;
  let needsReconciliation = false;
  let needsStartupOperationReconciliation = false;
  let queueOrder = 0;
  let mutationTail = Promise.resolve();
  let lastConsumerId = null;
  let lastConsumerSeenAt = null;
  const currentTime = () => {
    const value = now();
    const milliseconds = value instanceof Date ? value.getTime() : Number(value);
    if (!Number.isFinite(milliseconds)) throw channelError('invalid_clock', 'now() must return a timestamp');
    return milliseconds;
  };
  const fileFor = (jobId) => path.join(queueDirectory, digest(jobId) + '.json');

  function residentJob(job, { startup = false } = {}) {
    if (!TERMINAL_STATES.has(job?.state)
      || (!startup && (job.audit_projection === null || job.audit_projection === undefined))) return job;
    const { event: _event, local_context: _localContext, ...metadata } = job;
    return metadata;
  }

  async function hydrateJob(job) {
    if (!job || (Object.hasOwn(job, 'event') && Object.hasOwn(job, 'local_context'))) return job;
    const hydrated = JSON.parse(await fs.readFile(fileFor(job.job_id), 'utf8'));
    if (hydrated.job_id !== job.job_id) {
      throw channelError('invalid_persisted_job', 'persisted Hermes Gateway job id changed');
    }
    return hydrated;
  }

  async function cloneHydrated(job) {
    return clone(await hydrateJob(job));
  }

  async function persist(nextJob) {
    assertNotHeld(nextJob);
    const target = fileFor(nextJob.job_id);
    const temporary = target + '.' + process.pid + '.' + randomUUID() + '.tmp';
    try {
      await fs.writeFile(temporary, JSON.stringify(nextJob) + '\n', 'utf8');
      await fs.rename(temporary, target);
    } catch (error) {
      await fs.unlink(temporary).catch(() => {});
      throw error;
    }
  }

  async function initialize({ readOnly = false } = {}) {
    if (initializationFailure) throw initializationFailure;
    if (!readOnly && !directoryReady) {
      await fs.mkdir(queueDirectory, { recursive: true });
      directoryReady = true;
    }
    if (initialized) return;
    let names;
    try { names = await fs.readdir(queueDirectory); }
    catch (error) {
      if (!readOnly || error.code !== 'ENOENT') throw error;
      return;
    }
    for (const name of names) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const raw = await fs.readFile(path.join(queueDirectory, name), 'utf8');
      const job = JSON.parse(raw);
      if (recoveryHolds.has(job.job_id) && digest(raw) !== recoveryHolds.get(job.job_id)) {
        initializationFailure = channelError('recovery_hold_mismatch', 'held job bytes changed: ' + job.job_id);
        throw initializationFailure;
      }
      if (!JOB_STATES.has(job.state) || !job.job_id || path.basename(fileFor(job.job_id)) !== name) {
        throw channelError('invalid_persisted_job', 'invalid persisted Hermes Gateway job: ' + name);
      }
      validatePersistedToolOperation(job);
      validatePersistedApplication(job);
      validatePersistedFailureNotification(job);
      validatePersistedAuditProjection(job);
      jobs.set(job.job_id, residentJob(job, { startup: true }));
      queueOrder = Math.max(queueOrder, Number(job.queue_order) || 0);
    }
    for (const jobId of recoveryHolds.keys()) {
      if (!jobs.has(jobId)) {
        initializationFailure = channelError('recovery_hold_mismatch', 'held job is missing: ' + jobId);
        throw initializationFailure;
      }
    }
    initialized = true;
    needsReconciliation = true;
    needsStartupOperationReconciliation = jobs.size > 0;
  }

  async function update(job, changes) {
    const hydrated = await hydrateJob(job);
    const next = { ...hydrated, ...clone(changes), updated_at: iso(currentTime()) };
    await persist(next);
    jobs.set(next.job_id, residentJob(next));
    return next;
  }

  function roomJobs(roomKey) {
    return [...jobs.values()].filter((job) => job.room_key === roomKey)
      .sort((left, right) => right.room_revision - left.room_revision || right.queue_order - left.queue_order);
  }

  const authoritativeJob = (roomKey) => roomJobs(roomKey)[0] ?? null;
  const isAuthoritative = (job) => authoritativeJob(job.room_key)?.job_id === job.job_id;

  function pendingFailureNotification(job, atMs = currentTime()) {
    return job?.failure_notification || {
      state: 'pending', created_at: iso(atMs), notified_at: null, audit: null
    };
  }

  async function reconcileRoom(roomKey) {
    const authoritative = authoritativeJob(roomKey);
    if (!authoritative) return;
    for (const older of roomJobs(roomKey)) {
      if (isHeldJob(older)) continue;
      if (older.job_id === authoritative.job_id || TERMINAL_STATES.has(older.state)) continue;
      await update(older, {
        state: 'superseded', superseded_by: authoritative.job_id, superseded_lease_id: older.lease_id,
        claimed_by: null, lease_id: null, lease_expires_at: null, lease_expires_at_ms: null,
        claimed_at: null, claimed_at_ms: null,
        ...(older.tool_operation ? {
          human_review_required: true,
          failure_notification: pendingFailureNotification(older),
          error: {
            type: 'confirmation_operation_unresolved',
            operation_id: older.tool_operation.operation_id,
            operation_state: older.tool_operation.state
          }
        } : {})
      });
    }
  }

  async function reconcilePending() {
    if (!needsReconciliation) return;
    const reconcileRestartedOperations = needsStartupOperationReconciliation;
    for (const job of [...jobs.values()]) {
      if (isHeldJob(job)) continue;
      if (job.state === 'retry_wait') await update(job, { state: 'ready' });
      if (job.application?.state === 'claimed') {
        await update(job, {
          application: {
            ...job.application,
            state: 'pending',
            application_id: null,
            claimed_at: null,
            error: null
          }
        });
      } else if (job.application?.state === 'applying' || job.application?.state === 'applied') {
        const interruptedState = job.application.state;
        const failedAt = iso(currentTime());
        await update(job, {
          human_review_required: true,
          application: {
            ...job.application,
            state: 'failed',
            failed_at: failedAt,
            error: {
              type: interruptedState === 'applying' ? 'ambiguous_post_apply_restart' : 'incomplete_finalize_restart'
            },
            failure_notification: {
              state: 'pending', created_at: failedAt, notified_at: null, audit: null
            }
          }
        });
      } else if (job.application?.state === 'failed' && !job.application.failure_notification) {
        const createdAt = isValidIso(job.application.failed_at) ? job.application.failed_at : iso(currentTime());
        await update(job, {
          application: {
            ...job.application,
            failure_notification: {
              state: 'pending', created_at: createdAt, notified_at: null, audit: null
            }
          }
        });
      }
      let reconciledJob = jobs.get(job.job_id);
      if (reconcileRestartedOperations
        && reconciledJob.tool_operation?.state === 'reserved'
        && !TERMINAL_STATES.has(reconciledJob.state)) {
        const operation = reconciledJob.tool_operation;
        reconciledJob = await update(reconciledJob, {
          state: 'failed',
          claimed_by: null,
          lease_id: null,
          lease_expires_at: null,
          lease_expires_at_ms: null,
          claimed_at: null,
          claimed_at_ms: null,
          human_review_required: true,
          failure_notification: pendingFailureNotification(reconciledJob),
          error: {
            type: 'confirmation_operation_unresolved',
            operation_id: operation.operation_id,
            operation_state: operation.state,
            reason: 'receipt_not_persisted'
          }
        });
      }
      const missingOperationalFailureNotification = !reconciledJob.failure_notification
        && reconciledJob.human_review_required === true
        && (reconciledJob.state === 'failed'
          || (reconciledJob.state === 'superseded'
            && reconciledJob.error?.type === 'confirmation_operation_unresolved'
            && Boolean(reconciledJob.tool_operation)));
      if (missingOperationalFailureNotification) {
        await update(reconciledJob, { failure_notification: pendingFailureNotification(reconciledJob) });
      }
    }
    for (const roomKey of new Set([...jobs.values()].map((job) => job.room_key))) await reconcileRoom(roomKey);
    needsReconciliation = false;
    needsStartupOperationReconciliation = false;
  }

  async function mutate(operation, { readOnly = false } = {}) {
    const previous = mutationTail;
    let release;
    mutationTail = new Promise((resolve) => { release = resolve; });
    await previous;
    try {
      await initialize({ readOnly });
      if (!readOnly) await reconcilePending();
      return await operation();
    } finally {
      release();
    }
  }

  async function reapExpiredLeasesInternal() {
    const nowMs = currentTime();
    const reaped = [];
    for (const job of [...jobs.values()]) {
      if (isHeldJob(job)) continue;
      if (job.state !== 'claimed' || Number(job.lease_expires_at_ms) > nowMs) continue;
      const next = job.tool_operation
        ? await update(job, {
          state: 'failed', claimed_by: null, lease_id: null, lease_expires_at: null, lease_expires_at_ms: null,
          claimed_at: null, claimed_at_ms: null,
          human_review_required: true,
          failure_notification: pendingFailureNotification(job, nowMs),
          error: {
            type: 'confirmation_operation_unresolved',
            operation_id: job.tool_operation.operation_id,
            operation_state: job.tool_operation.state
          }
        })
        : job.attempts >= maximumAttempts
        ? await update(job, {
          state: 'failed', claimed_by: null, lease_id: null, lease_expires_at: null, lease_expires_at_ms: null,
          claimed_at: null, claimed_at_ms: null,
          human_review_required: true, failure_notification: pendingFailureNotification(job, nowMs),
          error: { type: 'lease_retry_exhausted', attempts: job.attempts }
        })
        : await update(job, {
          state: 'ready', claimed_by: null, lease_id: null, lease_expires_at: null, lease_expires_at_ms: null,
          claimed_at: null, claimed_at_ms: null,
          error: { type: 'lease_expired', attempts: job.attempts }
        });
      reaped.push(clone(next));
    }
    return reaped;
  }

  function assertEnvelope(job, envelope) {
    const roomKey = requiredString(envelope?.room_key ?? envelope?.roomKey, 'room_key');
    const roomRevision = positiveRevision(envelope?.room_revision ?? envelope?.roomRevision);
    if (job.room_key !== roomKey || job.room_revision !== roomRevision) {
      throw channelError('stale_room_revision', 'result does not match the current room revision');
    }
  }

  function assertCurrentLease(job, envelope) {
    const leaseId = requiredString(envelope?.lease_id ?? envelope?.leaseId, 'lease_id', 'stale_lease');
    if (job.state !== 'claimed' || job.lease_id !== leaseId || Number(job.lease_expires_at_ms) <= currentTime()) {
      throw channelError('stale_lease', 'mutation lease is no longer current');
    }
  }

  function assertToolOperationLease(job, envelope) {
    const leaseId = requiredString(envelope?.lease_id ?? envelope?.leaseId, 'lease_id', 'stale_lease');
    if (!job.tool_operation || job.tool_operation.lease_id !== leaseId) {
      throw channelError('stale_lease', 'mutation lease does not match the durable tool operation');
    }
    if (job.state === 'claimed' && job.lease_id !== leaseId) {
      throw channelError('stale_lease', 'mutation lease is no longer the current claim');
    }
  }

  async function rejectUnresolvedToolOperation(job, { outcome = null } = {}) {
    if (job.state === 'failed' && job.error?.type === 'confirmation_operation_unresolved') {
      throw channelError('confirmation_operation_unresolved', 'confirmation operation requires human review');
    }
    if (job.state === 'superseded' && job.error?.type === 'confirmation_operation_unresolved') {
      throw channelError('confirmation_operation_unresolved', 'superseded confirmation operation requires human review');
    }
    const operation = job.tool_operation;
    const error = {
      type: 'confirmation_operation_unresolved',
      operation_id: operation.operation_id,
      operation_state: operation.state,
      reason: operation.state === 'completed' ? 'exact_receipt_missing' : 'receipt_not_persisted'
    };
    await update(job, {
      state: 'failed',
      claimed_by: null,
      lease_id: null,
      lease_expires_at: null,
      lease_expires_at_ms: null,
      claimed_at: null,
      claimed_at_ms: null,
      human_review_required: true,
      failure_notification: pendingFailureNotification(job),
      error,
      ...(outcome ? { outcome: clone(outcome) } : {})
    });
    throw channelError('confirmation_operation_unresolved', 'confirmation operation requires human review');
  }

  async function claimOnce(consumerId) {
    await reapExpiredLeasesInternal();
    const activeRooms = new Set([...jobs.values()].filter((job) => job.state === 'claimed' && isAuthoritative(job)).map((job) => job.room_key));
    const candidate = [...jobs.values()]
      .filter((job) => !isHeldJob(job) && job.state === 'ready' && isAuthoritative(job) && !activeRooms.has(job.room_key))
      .sort((left, right) => claimPriority(left) - claimPriority(right) || left.queue_order - right.queue_order)[0];
    if (!candidate) return null;
    const nowMs = currentTime();
    return clone(await update(candidate, {
      state: 'claimed', attempts: candidate.attempts + 1, claimed_by: consumerId, lease_id: randomUUID(),
      claimed_at: iso(nowMs), claimed_at_ms: nowMs,
      lease_expires_at: iso(nowMs + leaseDuration), lease_expires_at_ms: nowMs + leaseDuration,
      outcome: null, error: null
    }));
  }

  return {
    async latestRoomObservation(roomKey) {
      const key = requiredString(roomKey, 'roomKey');
      return mutate(async () => {
        const metadata = authoritativeJob(key);
        if (!metadata) return null;
        const job = await hydrateJob(metadata);
        const observation = job.local_context?.job || job.event?.raw?.job || job.event;
        return clone({ roomRevision: job.room_revision, state: job.state, event: observation });
      });
    },

    async latestRoomRevision(roomKey) {
      const key = requiredString(roomKey, 'roomKey');
      return mutate(async () => Number(authoritativeJob(key)?.room_revision || 0));
    },

    async enqueue(event, { localContext = null } = {}) {
      return mutate(async () => {
        const normalized = normalizeEvent(event);
        const existing = jobs.get(normalized.job_id);
        if (existing) {
          if (existing.room_key !== normalized.room_key || existing.room_revision !== normalized.room_revision) {
            throw channelError('job_id_conflict', 'job_id is already bound to another room revision');
          }
          return cloneHydrated(existing);
        }
        const latest = authoritativeJob(normalized.room_key);
        if (latest && normalized.room_revision < latest.room_revision) throw channelError('stale_room_revision', 'cannot enqueue an older room revision');
        if (latest && normalized.room_revision === latest.room_revision) return cloneHydrated(latest);
        const nowMs = currentTime();
        const job = {
          schema: 'village-hermes-gateway-job/v1', ...normalized, state: 'ready', attempts: 0, queue_order: ++queueOrder,
          created_at: iso(nowMs), updated_at: iso(nowMs), claimed_by: null, lease_id: null, lease_expires_at: null,
          lease_expires_at_ms: null, claimed_at: null, claimed_at_ms: null,
          superseded_by: null, superseded_lease_id: null, tool_receipts: [], result: null,
          tool_operation: null, outcome: null, error: null, human_review_required: false,
          failure_notification: null, local_context: localContext === null ? null : clone(localContext), application: null,
          audit_projection: null
        };
        await persist(job);
        jobs.set(job.job_id, job);
        needsReconciliation = true;
        await reconcilePending();
        return clone(jobs.get(job.job_id));
      });
    },

    async claim({ consumerId, waitMs = 0 } = {}) {
      const consumer = requiredString(consumerId, 'consumerId');
      const seenAtMs = currentTime();
      lastConsumerId = consumer.slice(0, 128);
      lastConsumerSeenAt = iso(seenAtMs);
      const deadline = currentTime() + Math.max(0, Number(waitMs) || 0);
      do {
        const claimed = await mutate(() => claimOnce(consumer));
        if (claimed || currentTime() >= deadline) return claimed;
        await new Promise((resolve) => setTimeout(resolve, Math.min(25, deadline - currentTime())));
      } while (true);
    },

    async renewLease(envelope) {
      return mutate(async () => {
        const job = jobs.get(requiredString(envelope?.job_id, 'job_id'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        assertEnvelope(job, envelope);
        assertCurrentLease(job, envelope);
        // Renewal belongs to the running native turn, never a new attempt. In
        // particular it cannot resurrect an expired or superseded operation.
        const expiresAt = currentTime() + leaseDuration;
        return clone(await update(job, {
          lease_expires_at: iso(expiresAt), lease_expires_at_ms: expiresAt
        }));
      });
    },

    async reserveToolOperation(operation) {
      return mutate(async () => {
        const normalized = normalizeToolOperation(operation);
        const auditTarget = normalizeToolOperationAuditTarget(operation?.audit_target, normalized);
        const registrationTarget = normalizeRegistrationTarget(operation?.registration_target, normalized);
        const job = jobs.get(normalized.job_id);
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        assertEnvelope(job, normalized);
        const existing = toolOperationForRequest(job, normalized.tool, normalized.request_digest, registrationTarget);
        if (existing) {
          if (!sameToolOperationEnvelope(existing, normalized)
            || !sameResult(existing.audit_target ?? null, auditTarget)
            || !sameResult(existing.registration_target ?? null, registrationTarget)) {
            throw channelError('confirmation_operation_conflict', 'job already has another confirmation operation');
          }
          return { created: false, reservation: clone(existing) };
        }
        assertCurrentLease(job, normalized);
        const reservation = {
          schema: 'village-tool-operation-reservation/v1',
          operation_id: randomUUID(),
          ...normalized,
          ...(auditTarget ? { audit_target: auditTarget } : {}),
          ...(registrationTarget ? { registration_target: registrationTarget } : {}),
          state: 'reserved',
          created_at: iso(currentTime()),
          receipt_id: null,
          completed_at: null
        };
        const next = await update(job, {
          ...(job.tool_operation ? {
            tool_operation_history: [...(job.tool_operation_history || []), job.tool_operation]
          } : {}),
          tool_operation: reservation
        });
        return { created: true, reservation: clone(next.tool_operation) };
      });
    },

    async recordToolReceipt(receipt) {
      return mutate(async () => {
        validateReceipt(receipt);
        const job = jobs.get(requiredString(receipt?.job_id ?? receipt?.jobId, 'job_id'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        assertEnvelope(job, receipt);
        const receiptId = requiredString(receipt?.receipt_id ?? receipt?.receiptId, 'receipt_id', 'invalid_receipt');
        const existing = job.tool_receipts.find((item) => item.receipt_id === receiptId);
        if (existing) {
          if (!sameResult(existing, receipt)) throw channelError('receipt_conflict', 'receipt_id already has another value');
          return cloneHydrated(job);
        }
        const reservation = job.tool_operation;
        if (!reservation) throw channelError('operation_fence_required', 'receipt has no durable tool operation reservation');
        const operationId = requiredString(receipt?.operation_id ?? receipt?.operationId, 'operation_id', 'operation_fence_mismatch');
        const receiptOperation = normalizeToolOperation({ ...receipt, tool: reservation.tool });
        if (reservation.operation_id !== operationId || !sameToolOperationEnvelope(reservation, receiptOperation)) {
          throw channelError('operation_fence_mismatch', 'receipt does not match its durable tool operation reservation');
        }
        if (reservation.state === 'completed') {
          throw channelError('receipt_conflict', 'tool operation already has another receipt');
        }
        const completedAt = iso(currentTime());
        return clone(await update(job, {
          tool_receipts: [...job.tool_receipts, clone(receipt)],
          tool_operation: {
            ...reservation,
            state: 'completed',
            receipt_id: receiptId,
            completed_at: completedAt
          }
        }));
      });
    },

    async complete(result) {
      return mutate(async () => {
        const job = jobs.get(requiredString(result?.job_id ?? result?.jobId, 'job_id'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        assertEnvelope(job, result);
        if (job.tool_operation && !exactReceiptForToolOperation(job)) {
          assertToolOperationLease(job, result);
          return rejectUnresolvedToolOperation(job);
        }
        if (job.state === 'failed' && job.error?.type === 'confirmation_operation_unresolved') {
          assertToolOperationLease(job, result);
          throw channelError('confirmation_operation_unresolved', 'confirmation operation requires human review');
        }
        if (job.state === 'completed') {
          if (sameResult(job.result, result)) return cloneHydrated(job);
          throw channelError('completion_conflict', 'job already has another completion result');
        }
        if (job.state === 'superseded') throw channelError('stale_room_revision', 'superseded jobs cannot complete');
        assertCurrentLease(job, result);
        if (unrecordedReservationInquiry(result, job.tool_receipts || [])) {
          // Keep the lease live: the native adapter reports no_final and retries
          // this same immutable evidence. Never convert FINAL into a host write.
          if (!String(job.event?.prompt || '').includes('INTAKE COMPLETION GUARD:')) {
            await update(job, {event:{...job.event,prompt:String(job.event?.prompt || '') + INTAKE_REPAIR_INSTRUCTION}});
          }
          throw channelError('unrecorded_reservation_inquiry', 'New unresolved inquiry needs a native intake receipt, including incomplete schedules');
        }
        const finalReceipt = exactReceiptForToolOperation(job);
        const bookingUnresolved = ['registered_reservation_change', 'confirmed_reservation_commit'].includes(job.tool_operation?.tool)
          && finalReceipt && finalReceipt.status !== 'ok';
        return clone(await update(job, {
          state: 'completed', result: clone(result), claimed_by: null, lease_id: null, lease_expires_at: null, lease_expires_at_ms: null,
          ...(bookingUnresolved ? { human_review_required: true } : {}),
          claimed_at: null, claimed_at_ms: null,
          application: {
            state: 'pending',
            application_id: null,
            created_at: iso(currentTime()),
            claimed_at: null,
            applying_at: null,
            applied_at: null,
            finalized_at: null,
            failed_at: null,
            applied_audit: null,
            final_audit: null,
            error: null,
            failure_notification: null
          }
        }));
      });
    },

    async claimApplication({ jobId } = {}) {
      return mutate(async () => {
        const job = jobs.get(requiredString(jobId, 'job_id'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        if (job.state !== 'completed' || job.application?.state !== 'pending') {
          return { claimed: false, job: await cloneHydrated(job) };
        }
        const applicationId = randomUUID();
        const claimedAt = iso(currentTime());
        const next = await update(job, {
          application: {
            ...job.application,
            state: 'claimed',
            application_id: applicationId,
            claimed_at: claimedAt
          }
        });
        return { claimed: true, application_id: applicationId, job: clone(next) };
      });
    },

    async listPendingApplications() {
      return mutate(async () => Promise.all([...jobs.values()]
        .filter((job) => !isHeldJob(job))
        .filter((job) => job.state === 'completed' && job.application?.state === 'pending')
        .sort((left, right) => Number(left.queue_order || 0) - Number(right.queue_order || 0))
        .map(cloneHydrated)));
    },

    async listPendingApplicationFailureNotifications({ createdAfter = null } = {}) {
      return mutate(async () => Promise.all([...jobs.values()]
        .filter((job) => !isHeldJob(job))
        .filter((job) => createdAfter === null || Date.parse(job.created_at) >= Date.parse(createdAfter))
        .filter((job) => job.application?.state === 'failed'
          && job.application?.failure_notification?.state === 'pending')
        .sort((left, right) => Number(left.queue_order || 0) - Number(right.queue_order || 0))
        .map(cloneHydrated)));
    },

    async beginApplication({ job_id: jobId, jobId: camelJobId, application_id: applicationId, applicationId: camelApplicationId } = {}) {
      return mutate(async () => {
        const job = jobs.get(requiredString(jobId ?? camelJobId, 'job_id'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        const suppliedId = requiredString(applicationId ?? camelApplicationId, 'application_id', 'stale_application');
        if (job.application?.state !== 'claimed' || job.application.application_id !== suppliedId) {
          throw channelError('stale_application', 'application claim is no longer current');
        }
        return clone(await update(job, {
          application: {
            ...job.application,
            state: 'applying',
            applying_at: iso(currentTime())
          }
        }));
      });
    },

    async recordApplicationApplied({ job_id: jobId, jobId: camelJobId, application_id: applicationId, applicationId: camelApplicationId, audit = null } = {}) {
      return mutate(async () => {
        const job = jobs.get(requiredString(jobId ?? camelJobId, 'job_id'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        const suppliedId = requiredString(applicationId ?? camelApplicationId, 'application_id', 'stale_application');
        if (job.application?.state !== 'applying' || job.application.application_id !== suppliedId) {
          throw channelError('stale_application', 'application claim is no longer current');
        }
        return clone(await update(job, {
          application: {
            ...job.application,
            state: 'applied',
            applied_at: iso(currentTime()),
            applied_audit: audit === null ? null : clone(audit)
          }
        }));
      });
    },

    async finalizeApplication({ job_id: jobId, jobId: camelJobId, application_id: applicationId, applicationId: camelApplicationId, audit = null } = {}) {
      return mutate(async () => {
        const job = jobs.get(requiredString(jobId ?? camelJobId, 'job_id'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        const suppliedId = requiredString(applicationId ?? camelApplicationId, 'application_id', 'stale_application');
        if (job.application?.state !== 'applied' || job.application.application_id !== suppliedId) {
          throw channelError('stale_application', 'application claim is no longer current');
        }
        return clone(await update(job, {
          application: {
            ...job.application,
            state: 'finalized',
            finalized_at: iso(currentTime()),
            final_audit: audit === null ? null : clone(audit)
          }
        }));
      });
    },

    async failApplication({ job_id: jobId, jobId: camelJobId, application_id: applicationId, applicationId: camelApplicationId, error = null } = {}) {
      return mutate(async () => {
        const job = jobs.get(requiredString(jobId ?? camelJobId, 'job_id'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        const suppliedId = requiredString(applicationId ?? camelApplicationId, 'application_id', 'stale_application');
        if (!['claimed', 'applying', 'applied'].includes(job.application?.state) || job.application.application_id !== suppliedId) {
          throw channelError('stale_application', 'application claim is no longer current');
        }
        const normalizedError = error && typeof error === 'object' && !Array.isArray(error)
          ? clone(error)
          : { type: 'gateway_application_failed', message: String(error || 'Gateway result application failed').slice(0, 1000) };
        const failedAt = iso(currentTime());
        return clone(await update(job, {
          human_review_required: true,
          application: {
            ...job.application,
            state: 'failed',
            failed_at: failedAt,
            error: normalizedError,
            failure_notification: {
              state: 'pending', created_at: failedAt, notified_at: null, audit: null
            }
          }
        }));
      });
    },

    async markApplicationFailureNotified({ job_id: jobId, jobId: camelJobId, application_id: applicationId, applicationId: camelApplicationId, audit = null } = {}) {
      return mutate(async () => {
        const job = jobs.get(requiredString(jobId ?? camelJobId, 'job_id'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        const suppliedId = requiredString(applicationId ?? camelApplicationId, 'application_id', 'stale_application');
        const notification = job.application?.failure_notification;
        if (job.application?.state !== 'failed' || job.application.application_id !== suppliedId || !notification) {
          throw channelError('stale_application', 'application failure notification is no longer current');
        }
        if (notification.state === 'delivered') return cloneHydrated(job);
        if (notification.state !== 'pending') {
          throw channelError('stale_application', 'application failure notification is no longer pending');
        }
        return clone(await update(job, {
          application: {
            ...job.application,
            failure_notification: {
              ...notification,
              state: 'delivered',
              notified_at: iso(currentTime()),
              audit: audit === null ? null : clone(audit)
            }
          }
        }));
      });
    },

    async recordOutcome(outcome) {
      return mutate(async () => {
        const job = jobs.get(requiredString(outcome?.job_id ?? outcome?.jobId, 'job_id'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        assertEnvelope(job, outcome);
        const kind = requiredString(outcome?.outcome, 'outcome');
        if (job.outcome && sameResult(job.outcome, outcome)) return cloneHydrated(job);
        if (kind === 'no_final') {
          if (job.tool_operation && !exactReceiptForToolOperation(job)) {
            assertToolOperationLease(job, outcome);
            return rejectUnresolvedToolOperation(job, { outcome });
          }
          assertCurrentLease(job, outcome);
          if (!job.tool_operation && job.attempts < maximumAttempts) {
            return clone(await update(job, {
              state: 'ready', outcome: clone(outcome), claimed_by: null, lease_id: null,
              lease_expires_at: null, lease_expires_at_ms: null, claimed_at: null, claimed_at_ms: null,
              human_review_required: false, failure_notification: null,
              error: { type: 'no_final_retry', attempts: job.attempts }
            }));
          }
          return clone(await update(job, {
            state: 'failed', outcome: clone(outcome), claimed_by: null, lease_id: null, lease_expires_at: null,
            lease_expires_at_ms: null, claimed_at: null, claimed_at_ms: null,
            human_review_required: true, failure_notification: pendingFailureNotification(job), error: { type: 'no_final' }
          }));
        }
        const leaseId = requiredString(outcome?.lease_id ?? outcome?.leaseId, 'lease_id', 'stale_lease');
        if (kind === 'cancelled' && job.state === 'superseded' && job.superseded_lease_id === leaseId) {
          return clone(await update(job, { outcome: clone(outcome) }));
        }
        throw channelError('invalid_outcome', 'only no_final and superseded cancelled outcomes are accepted');
      });
    },

    async queueAuditProjection({ job_id: jobId, jobId: camelJobId, events } = {}) {
      return mutate(async () => {
        const job = jobs.get(requiredString(jobId ?? camelJobId, 'job_id', 'invalid_audit_projection'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        const normalizedEvents = normalizeAuditProjectionEvents(events, job);
        if (job.audit_projection) {
          if (!sameResult(job.audit_projection.events, normalizedEvents)) {
            throw channelError('audit_projection_conflict', 'job already has different audit projection facts');
          }
          return cloneHydrated(job);
        }
        const createdAt = iso(currentTime());
        return clone(await update(job, {
          audit_projection: {
            state: 'pending',
            events: normalizedEvents,
            event_keys: normalizedEvents.map((event) => event.event_key),
            created_at: createdAt,
            delivered_at: null,
            attempts: 0,
            last_attempt_at: null,
            error_type: null
          }
        }));
      });
    },

    async listPendingAuditProjections({ limit } = {}) {
      return mutate(async () => Promise.all([...jobs.values()]
        .filter((job) => !isHeldJob(job))
        .filter((job) => job.audit_projection?.state === 'pending')
        .sort((left, right) => Number(left.queue_order || 0) - Number(right.queue_order || 0))
        .slice(0, boundedListLimit(limit))
        .map(cloneHydrated)));
    },

    async listAuditProjectionCandidates({ limit } = {}) {
      return mutate(async () => Promise.all([...jobs.values()]
        .filter((job) => !isHeldJob(job))
        .filter((job) => (job.audit_projection === undefined || job.audit_projection === null)
          && Boolean(exactReceiptForToolOperation(job)
            || unresolvedToolOperationForAudit(job)
            || exactReplyReadbackForAudit(job)))
        .sort((left, right) => Number(left.queue_order || 0) - Number(right.queue_order || 0))
        .slice(0, boundedListLimit(limit))
        .map(cloneHydrated)));
    },

    async markAuditProjectionDelivered({
      job_id: jobId,
      jobId: camelJobId,
      event_keys: eventKeys,
      eventKeys: camelEventKeys,
      audit
    } = {}) {
      return mutate(async () => {
        const job = jobs.get(requiredString(jobId ?? camelJobId, 'job_id', 'stale_audit_projection'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        const projection = job.audit_projection;
        exactProjectionKeys(projection, eventKeys ?? camelEventKeys);
        const auditKeys = audit && typeof audit === 'object' && !Array.isArray(audit)
          ? Object.keys(audit).sort()
          : [];
        const inserted = Number(audit?.inserted);
        const existing = Number(audit?.existing);
        if (!sameResult(auditKeys, ['existing', 'inserted'])
          || !Number.isSafeInteger(inserted) || inserted < 0
          || !Number.isSafeInteger(existing) || existing < 0
          || inserted + existing !== projection.event_keys.length) {
          throw channelError('invalid_audit_projection', 'audit projection delivery result is invalid');
        }
        if (projection.state === 'delivered') return cloneHydrated(job);
        if (projection.state !== 'pending') {
          throw channelError('stale_audit_projection', 'audit projection is no longer pending');
        }
        const attemptedAt = iso(currentTime());
        return clone(await update(job, {
          audit_projection: {
            ...projection,
            state: 'delivered',
            delivered_at: attemptedAt,
            attempts: projection.attempts + 1,
            last_attempt_at: attemptedAt,
            error_type: null
          }
        }));
      });
    },

    async markAuditProjectionFailed({
      job_id: jobId,
      jobId: camelJobId,
      event_keys: eventKeys,
      eventKeys: camelEventKeys,
      error_type: errorType,
      errorType: camelErrorType
    } = {}) {
      return mutate(async () => {
        const job = jobs.get(requiredString(jobId ?? camelJobId, 'job_id', 'stale_audit_projection'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        const projection = job.audit_projection;
        exactProjectionKeys(projection, eventKeys ?? camelEventKeys);
        const normalizedError = requiredString(errorType ?? camelErrorType, 'error_type', 'invalid_audit_projection');
        if (!/^[a-z0-9_]{1,120}$/.test(normalizedError)) {
          throw channelError('invalid_audit_projection', 'audit projection error_type is invalid');
        }
        if (projection.state !== 'pending') {
          throw channelError('stale_audit_projection', 'audit projection is no longer pending');
        }
        return clone(await update(job, {
          audit_projection: {
            ...projection,
            attempts: projection.attempts + 1,
            last_attempt_at: iso(currentTime()),
            error_type: normalizedError
          }
        }));
      });
    },

    async markAuditProjectionConflict({
      job_id: jobId,
      jobId: camelJobId,
      event_keys: eventKeys,
      eventKeys: camelEventKeys
    } = {}) {
      return mutate(async () => {
        const job = jobs.get(requiredString(jobId ?? camelJobId, 'job_id', 'stale_audit_projection'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        const projection = job.audit_projection;
        exactProjectionKeys(projection, eventKeys ?? camelEventKeys);
        if (projection.state === 'conflict') return cloneHydrated(job);
        if (projection.state !== 'pending') {
          throw channelError('stale_audit_projection', 'audit projection is no longer pending');
        }
        return clone(await update(job, {
          audit_projection: {
            ...projection,
            state: 'conflict',
            attempts: projection.attempts + 1,
            last_attempt_at: iso(currentTime()),
            error_type: 'automation_audit_projection_conflict'
          }
        }));
      });
    },

    async reapExpiredLeases() { return mutate(reapExpiredLeasesInternal); },
    async listPendingFailureNotifications({ createdAfter = null } = {}) {
      return mutate(async () => Promise.all([...jobs.values()]
        .filter((job) => !isHeldJob(job))
        .filter((job) => createdAfter === null || Date.parse(job.created_at) >= Date.parse(createdAfter))
        .filter((job) => job.failure_notification?.state === 'pending')
        .sort((left, right) => Number(left.queue_order || 0) - Number(right.queue_order || 0))
        .map(cloneHydrated)));
    },
    async markFailureNotified({ job_id: jobId, jobId: camelJobId, audit = null } = {}) {
      return mutate(async () => {
        const job = jobs.get(requiredString(jobId ?? camelJobId, 'job_id'));
        if (!job) throw channelError('unknown_job', 'job does not exist');
        assertNotHeld(job);
        const notification = job.failure_notification;
        if (!notification) throw channelError('stale_notification', 'Gateway failure notification is not pending');
        if (notification.state === 'delivered') return cloneHydrated(job);
        if (notification.state !== 'pending') throw channelError('stale_notification', 'Gateway failure notification is not pending');
        return clone(await update(job, {
          failure_notification: {
            ...notification,
            state: 'delivered',
            notified_at: iso(currentTime()),
            audit: audit === null ? null : clone(audit)
          }
        }));
      });
    },
    async get(jobId) {
      return mutate(async () => {
        const job = jobs.get(requiredString(jobId, 'job_id'));
        return job ? cloneHydrated(job) : null;
      });
    },
    async status({ readOnly = false } = {}) {
      return mutate(async () => {
        const counts = Object.fromEntries([...JOB_STATES].map((state) => [state, 0]));
        const applicationCounts = Object.fromEntries([...APPLICATION_STATES].map((state) => [state, 0]));
        const failureNotificationCounts = Object.fromEntries([...FAILURE_NOTIFICATION_STATES].map((state) => [state, 0]));
        let lastCompleted = null;
        let oldestLeaseAgeMs = null;
        const registeredReservationChange = {
          reserved: 0,
          completed: 0,
          failed_human_review: 0,
          pending_failure_notifications: 0,
          oldest_reserved_age_ms: null,
          last_success_at: null
        };
        const auditProjection = {
          pending: 0,
          conflict: 0,
          oldest_pending_age_ms: null
        };
        let registeredLastSuccessAtMs = null;
        const nowMs = currentTime();
        for (const job of jobs.values()) {
          counts[job.state] += 1;
          if (job.application?.state) applicationCounts[job.application.state] += 1;
          if (job.failure_notification?.state) failureNotificationCounts[job.failure_notification.state] += 1;
          if (job.state === 'claimed') {
            const claimedAtMs = Number(job.claimed_at_ms);
            const fallbackClaimedAtMs = Number(job.lease_expires_at_ms) - leaseDuration;
            const effectiveClaimedAtMs = Number.isFinite(claimedAtMs) ? claimedAtMs : fallbackClaimedAtMs;
            if (Number.isFinite(effectiveClaimedAtMs)) {
              const age = Math.max(0, nowMs - effectiveClaimedAtMs);
              oldestLeaseAgeMs = oldestLeaseAgeMs === null ? age : Math.max(oldestLeaseAgeMs, age);
            }
          }
          if (job.state === 'completed' && (!lastCompleted || job.updated_at > lastCompleted.updated_at)) lastCompleted = job;
          if (job.audit_projection?.state === 'pending') {
            auditProjection.pending += 1;
            const createdAtMs = Date.parse(job.audit_projection.created_at);
            if (Number.isFinite(createdAtMs)) {
              const age = Math.max(0, nowMs - createdAtMs);
              auditProjection.oldest_pending_age_ms = auditProjection.oldest_pending_age_ms === null
                ? age
                : Math.max(auditProjection.oldest_pending_age_ms, age);
            }
          } else if (job.audit_projection?.state === 'conflict') {
            auditProjection.conflict += 1;
          }
          if (job.tool_operation?.tool === 'registered_reservation_change') {
            const operation = job.tool_operation;
            const exactReceipt = exactReceiptForToolOperation(job);
            if (operation.state === 'reserved') {
              registeredReservationChange.reserved += 1;
              const createdAtMs = Date.parse(operation.created_at);
              if (Number.isFinite(createdAtMs)) {
                const age = Math.max(0, nowMs - createdAtMs);
                registeredReservationChange.oldest_reserved_age_ms = registeredReservationChange.oldest_reserved_age_ms === null
                  ? age
                  : Math.max(registeredReservationChange.oldest_reserved_age_ms, age);
              }
            } else if (operation.state === 'completed') {
              registeredReservationChange.completed += 1;
            }
            const receiptRequiresHumanReview = exactReceipt?.schema === 'village-registered-reservation-change-receipt/v1'
              && ['blocked', 'failed', 'partial_success'].includes(exactReceipt.status);
            if (receiptRequiresHumanReview || job.human_review_required === true) {
              registeredReservationChange.failed_human_review += 1;
            }
            if (job.failure_notification?.state === 'pending') {
              registeredReservationChange.pending_failure_notifications += 1;
            }
            if (hasPendingApplicationFailureNotification(job)) {
              registeredReservationChange.pending_failure_notifications += 1;
            }
            const completedAtMs = Date.parse(operation.completed_at);
            const successfulCompletion = exactReceipt?.schema === 'village-registered-reservation-change-receipt/v1'
              && exactReceipt.status === 'ok'
              && isValidIso(operation.completed_at)
              && Number.isFinite(completedAtMs)
              ? operation.completed_at
              : null;
            if (successfulCompletion && (registeredLastSuccessAtMs === null || completedAtMs > registeredLastSuccessAtMs)) {
              registeredLastSuccessAtMs = completedAtMs;
              registeredReservationChange.last_success_at = successfulCompletion;
            }
          }
        }
        const residentJobs = [...jobs.values()];
        return {
          counts,
          ...((recoveryHolds.size || freezeBeforeMs !== null) ? {
            recovery_hold: { jobs: [...jobs.values()].filter(isHeldJob).length,
              preserved: true, ...(freezeBefore !== null ? { freeze_before: freezeBefore } : {}) },
            execution_counts: Object.fromEntries([...JOB_STATES].map(state => [state,
              [...jobs.values()].filter(job => !isHeldJob(job) && job.state === state).length])),
            execution_application_counts: Object.fromEntries([...APPLICATION_STATES].map(state => [state,
              [...jobs.values()].filter(job => !isHeldJob(job) && job.application?.state === state).length]))
          } : {}),
          application_counts: applicationCounts,
          failure_notification_counts: failureNotificationCounts,
          unnotified_application_failures: [...jobs.values()].filter(hasPendingApplicationFailureNotification).length,
          oldest_lease_age_ms: oldestLeaseAgeMs,
          last_completed_job_id: lastCompleted?.job_id ?? null,
          last_consumer_id: lastConsumerId,
          last_consumer_seen_at: lastConsumerSeenAt,
          registered_reservation_change: registeredReservationChange,
          audit_projection: auditProjection,
          memory: {
            resident_jobs: residentJobs.length,
            compacted_terminal_jobs: residentJobs.filter((job) => TERMINAL_STATES.has(job.state)
              && !Object.hasOwn(job, 'event') && !Object.hasOwn(job, 'local_context')).length,
            resident_event_payload_jobs: residentJobs.filter((job) => Object.hasOwn(job, 'event')).length,
            resident_local_context_jobs: residentJobs.filter((job) => Object.hasOwn(job, 'local_context')).length
          }
        };
      }, { readOnly });
    }
  };
}
