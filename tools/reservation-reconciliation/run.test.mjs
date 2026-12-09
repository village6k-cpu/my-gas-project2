import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {fetchRows,runAudit} from './run.mjs';
test('every canonical page is read and a failed next page fails the snapshot',async()=>{let calls=0;await assert.rejects(fetchRows({SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'test'},'village','trades','*','trade_id',async()=>++calls===1?{ok:true,json:async()=>Array(1000).fill({})}:{ok:false,status:503}),/canonical_read_failed/);assert.equal(calls,2);});
test('failed canonical fetch preserves prior obligations and writes a failure heartbeat',async()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reservation-audit-test-'));const queue=path.join(dir,'queue');fs.mkdirSync(queue);fs.mkdirSync(path.join(queue,'hermes-gateway'));const out=path.join(dir,'out');fs.mkdirSync(out);const previous={index:{},obligations:[{key:'keep',state:'open'}]};fs.writeFileSync(path.join(out,'state.json'),JSON.stringify(previous));const envFile=path.join(dir,'env.json');fs.writeFileSync(envFile,JSON.stringify({SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'test'}));try{await assert.rejects(runAudit({envFile,queueDir:queue,outputDir:out,fetchImpl:async()=>({ok:false,status:503})}));assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out,'state.json'))),previous);assert.equal(JSON.parse(fs.readFileSync(path.join(out,'health.json'))).status,'failed');assert.equal(fs.existsSync(path.join(out,'run.lock')),false);}finally{fs.rmSync(dir,{recursive:true,force:true});}});
test('verified old captures remain available across repeated audits of observed rooms',async()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reservation-retain-test-')),queue=path.join(dir,'queue'),out=path.join(dir,'out'),envFile=path.join(dir,'env.json');fs.mkdirSync(path.join(queue,'hermes-gateway'),{recursive:true});fs.writeFileSync(envFile,JSON.stringify({SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'test'}));fs.writeFileSync(path.join(queue,'hermes-gateway','a'.repeat(64)+'.json'),JSON.stringify({job_id:'old',room_key:'chat:1',created_at:'2026-10-18T13:00:00Z',result:{content:JSON.stringify({inquiry_disposition:'already_applied'})},local_context:{job:{customerName:'고객',previewText:'중요 고객 감사합니다 오후 10:00'},turn_internal:{snapshot:{capturedAt:'2026-10-18T13:00:00Z',navigation:{conversation_evidence:{messages:[{text:'감사합니다'}]}}}}}}));fs.writeFileSync(path.join(queue,'events.ndjson'),JSON.stringify({roomKey:'chat:1',customerName:'고객',previewText:'중요 고객 감사합니다 10월 18일',receivedAt:'2026-10-19T01:00:00Z'})+'\n');try{for(let n=0;n<3;n++)await runAudit({envFile,queueDir:queue,outputDir:out,now:'2026-11-02T12:00:00Z',fetchImpl:async()=>({ok:true,json:async()=>[]})});const r=JSON.parse(fs.readFileSync(path.join(out,'report.json')));assert.equal(r.coverage.missingCaptures,0);assert.equal(r.io.readFiles,0);}finally{fs.rmSync(dir,{recursive:true,force:true});}});

test('an app outage still delivers the direct booking alert and persists its receipt', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reservation-alert-test-'));
  try {
    const queueDir = path.join(dir, 'queue');
    const outputDir = path.join(dir, 'out');
    const envFile = path.join(dir, 'env.json');
    fs.mkdirSync(path.join(queueDir, 'hermes-gateway'), { recursive: true });
    fs.mkdirSync(outputDir);
    fs.writeFileSync(envFile, JSON.stringify({
      SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test',
      AI_WORKER_PRICING_OWNER_SLACK_USER_ID: 'UOWNER', SLACK_CARD_MENTION_USER_IDS: 'UOWNER',
      SLACK_BOT_TOKEN: 'test'
    }));
    const now = '2026-12-02T12:00:00Z';
    const watch = { key: 'one', room: 'chat:1', operationId: 'operation', state: 'open', status: 'partial_success',
      customer: '테스트', pickup: '2026-12-02T22:00:00+09:00', firstSeen: now };
    fs.writeFileSync(path.join(outputDir, 'state.json'), JSON.stringify({
      index: {}, obligations: [], confirmedBookings: [watch]
    }));
    const calls = [];
    const fetchImpl = async (input, options) => {
      const url = new URL(input);
      calls.push(url.pathname);
      if (url.hostname === 'slack.com') {
        const dm = JSON.parse(options.body);
        assert.equal(dm.channel, 'UOWNER');
        assert.match(dm.text, /헤이빌리 조회 실패/);
        return { ok: true, json: async () => ({ ok: true, ts: '1234567890.123456' }) };
      }
      if (url.pathname.endsWith('/work_items_v2')) {
        return { ok: true, json: async () => [{ id: 'existing-card', state: 'open',
          payload: { blocking_reason: '헤이빌리 조회 실패로 거래번호 확인 불가' } }] };
      }
      return { ok: false, status: 503 };
    };
    await assert.rejects(runAudit({ envFile, queueDir, outputDir, now, publish: true, fetchImpl }), /canonical_read_failed/);
    assert.ok(calls.indexOf('/api/chat.postMessage') < calls.indexOf('/rest/v1/work_items_v2'));
    const notices = path.join(outputDir, 'confirmed-booking-owner-notices');
    const receipt = JSON.parse(fs.readFileSync(path.join(notices, fs.readdirSync(notices)[0]), 'utf8'));
    assert.equal(receipt.state, 'sent');
    assert.ok(receipt.slackTs);
    const saved = JSON.parse(fs.readFileSync(path.join(outputDir, 'state.json'), 'utf8'));
    assert.equal(saved.confirmedBookings[0].state, 'open');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a cancelled unsent alert is rearmed with the current request when registration is still blocked', async () => {
  const { bookingNotice, bookingWork, publishConfirmedBookings } = await import('./confirmed-booking-publication.mjs');
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reservation-rearmed-alert-'));
  try {
    const now = '2026-12-05T01:00:00Z';
    const watch = {
      key: 'case', room: 'chat:1', operationId: 'operation', firstSeen: now,
      pickup: '2026-12-05T10:45:00+09:00', customer: '테스트', requestId: 'RQ-261205-001',
      state: 'open', reason: 'pending_request_no_trade', shouldNotify: true
    };
    const saved = bookingNotice({ ...watch, requestId: 'RQ-261204-001' }, 'UOWNER', now);
    const directory = path.join(outputDir, 'confirmed-booking-owner-notices');
    fs.mkdirSync(directory);
    const receipt = path.join(directory, saved.key + '.json');
    fs.writeFileSync(receipt, JSON.stringify({ ...saved, state: 'cancelled' }));

    const env = { SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test',
      AI_WORKER_PRICING_OWNER_SLACK_USER_ID: 'UOWNER', SLACK_CARD_MENTION_USER_IDS: 'UOWNER',
      SLACK_BOT_TOKEN: 'test' };
    const work = bookingWork(watch, now);
    const delivery = [];
    const fetchImpl = async (input, options) => {
      if (new URL(input).hostname === 'slack.com') {
        delivery.push(JSON.parse(options.body));
        return { ok: true, json: async () => ({ ok: true, ts: '1234567890.123456' }) };
      }
      assert.equal(options.method, undefined);
      return { ok: true, json: async () => [{ id: 'existing', state: 'open', ...work }] };
    };
    await publishConfirmedBookings({ watches: [watch], env, outputDir, now, fetchImpl });
    await publishConfirmedBookings({ watches: [watch], env, outputDir, now, fetchImpl });
    assert.equal(delivery.length, 1);
    assert.match(delivery[0].text, /RQ-261205-001/);
    assert.equal(delivery[0].client_msg_id, saved.clientMsgId);
    assert.equal(JSON.parse(fs.readFileSync(receipt)).state, 'sent');
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

test('a blocked Slack destination preserves app follow-up and exposes the undelivered alert', async () => {
  const { bookingWork, publishConfirmedBookings } = await import('./confirmed-booking-publication.mjs');
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reservation-alert-fallback-'));
  const now = '2026-12-10T01:00:00Z';
  const watch = { key: 'case', room: 'chat:1', operationId: 'operation', firstSeen: now,
    pickup: '2026-12-10T11:00:00+09:00', customer: '테스트', requestId: 'RQ-261210-001',
    state: 'open', reason: 'pending_request_no_trade', shouldNotify: true };
  const work = bookingWork(watch, now);
  const env = { SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test',
    AI_WORKER_PRICING_OWNER_SLACK_USER_ID: 'UOWNER', SLACK_CARD_MENTION_USER_IDS: 'UOTHER',
    SLACK_BOT_TOKEN: 'test' };
  try {
    const result = await publishConfirmedBookings({ watches: [watch], env, outputDir, now,
      fetchImpl: async input => {
        assert.equal(new URL(input).pathname, '/rest/v1/work_items_v2');
        return { ok: true, json: async () => [{ id: 'existing', ...work }] };
      } });
    assert.deepEqual(result, { sent: 0, pending: 0, tracked: 1, alertFailure: 'owner_route_unverified' });
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});
