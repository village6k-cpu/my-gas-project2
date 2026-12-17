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

test('a newer captured room tail preserves an explicit confirmation followed by accessory talk', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reservation-confirmation-tail-'));
  const queueDir = path.join(directory, 'queue');
  const captureDir = path.join(queueDir, 'hermes-gateway');
  const outputDir = path.join(directory, 'out');
  const envFile = path.join(directory, 'env.json');
  const now = '2026-12-15T00:08:00Z';
  const at = minute => '2026-12-15T00:0' + minute + ':00Z';
  const prefix = [
    { role: 'customer', text: '내일 20시 반출, 다음 날 20시 반납입니다.' },
    { role: 'staff', text: 'FX6는 가능합니다.' },
    { role: 'customer', text: 'FX6으로 부탁합니다.' }
  ];
  const decisions = [
    { role: 'staff', text: '넵, 감독님 예약 확정해드렸습니다!' },
    { role: 'customer', text: '그립은 따로 있나요?' },
    { role: 'staff', text: '맨프로토 143a입니다.' }
  ];
  const save = (slot, room, minute, messages) => {
    const job = {
      job_id: 'job-' + slot, room_key: room, created_at: at(minute),
      local_context: {
        job: { previewText: messages.at(-1).text },
        turn_internal: { snapshot: { capturedAt: at(minute), navigation: {
          conversation_evidence: { capture_integrity: { ok: true },
            messages: messages.map((message, index) => ({ ...message, message_id: 'dom-' + index })) }
        } } }
      }
    };
    fs.writeFileSync(path.join(captureDir, slot.repeat(64) + '.json'), JSON.stringify(job));
  };

  try {
    fs.mkdirSync(captureDir, { recursive: true });
    fs.writeFileSync(envFile, JSON.stringify({ SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test' }));
    save('a', 'chat:new', 1, prefix);
    save('b', 'chat:new', 3, [...prefix, ...decisions]);
    save('c', 'chat:old', 2, [...prefix, ...decisions]);
    save('d', 'chat:old', 5, [...prefix, ...decisions, { role: 'customer', text: '감사합니다!' }]);
    save('e', 'chat:cancelled', 1, prefix);
    save('f', 'chat:cancelled', 4, [...prefix, ...decisions,
      { role: 'staff', text: '예약 취소해드렸습니다.' }]);
    const fetchImpl = async () => ({ ok: true, json: async () => [] });
    for (let run = 0; run < 2; run++) {
      await runAudit({ envFile, queueDir, outputDir, now, fetchImpl });
      const state = JSON.parse(fs.readFileSync(path.join(outputDir, 'state.json')));
      assert.deepEqual(state.confirmedBookings.map(watch => watch.room), ['chat:new']);
      assert.equal(state.confirmedBookings[0].reason, 'confirmed_plan_unavailable');
      assert.equal(state.confirmedBookings[0].shouldNotify, true);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('an uncaptured staff confirmation stays actionable after the list preview changes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reservation-preview-alert-'));
  try {
    const queueDir = path.join(dir, 'queue');
    const outputDir = path.join(dir, 'out');
    const envFile = path.join(dir, 'env.json');
    fs.mkdirSync(path.join(queueDir, 'hermes-gateway'), { recursive: true });
    fs.writeFileSync(envFile, JSON.stringify({
      SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test',
      AI_WORKER_PRICING_OWNER_SLACK_USER_ID: 'UOWNER', SLACK_CARD_MENTION_USER_IDS: 'UOWNER',
      SLACK_BOT_TOKEN: 'test'
    }));
    const customerName = '테스트감독';
    const event = (body, clock, receivedAt) => ({ roomKey: 'chat:41', customerName, receivedAt,
      previewText: `중요 ${customerName} ${body} 오전 ${clock}` });
    const events = [
      event('네 잡아드렸습니다', '12:47', '2026-12-16T15:47:03Z'),
      event('네 잡아드렸습니다', '12:47', '2026-12-16T15:47:14Z'),
      event('로드도 부탁드립니다', '12:48', '2026-12-16T15:48:05Z'),
      { ...event('1 네 잡아드렸습니다', '12:48', '2026-12-16T15:48:10Z'), roomKey: 'chat:42' },
      { ...event('예약 확정됐나요?', '12:49', '2026-12-16T15:49:04Z'), roomKey: 'chat:43' }
    ];
    fs.writeFileSync(path.join(queueDir, 'events.ndjson'), events.map(row => JSON.stringify(row)).join('\n') + '\n');
    const deliveries = [];
    const fetchImpl = async (input, options) => {
      const url = new URL(input);
      if (url.hostname === 'slack.com') {
        deliveries.push(JSON.parse(options.body));
        return { ok: true, json: async () => ({ ok: true, ts: '1234567890.123456' }) };
      }
      if (url.pathname.endsWith('/work_items_v2')) {
        return { ok: true, json: async () => [{ id: 'existing-review', state: 'open', version: 1,
          payload: {}, summary: '이전 검토' }] };
      }
      return { ok: false, status: 503 };
    };
    const now = '2026-12-16T15:50:00Z';
    for (let scan = 0; scan < 2; scan++) {
      await assert.rejects(runAudit({ envFile, queueDir, outputDir, now, publish: true, fetchImpl }), /canonical_read_failed/);
    }
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].channel, 'UOWNER');
    assert.match(deliveries[0].text, /확답 문구.*상담 본문이 수집되지/);
    const state = JSON.parse(fs.readFileSync(path.join(outputDir, 'state.json')));
    assert.equal(state.confirmedBookings.length, 1);
    const watch = state.confirmedBookings[0];
    assert.equal(watch.sourceAt, '2026-12-16T15:47:00.000Z');
    assert.equal(watch.firstSeen, now);
    assert.equal(watch.state, 'open');
    assert.equal(watch.pickup, null);
    assert.equal(watch.tradeId, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
