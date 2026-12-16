import { reviewCase } from './publish.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {readIngress,captureGaps} from './coverage.mjs';
test('a journaled event with no worker job cannot vanish after network failure',()=>{const r=captureGaps({ingress:{rooms:{x:{room:'chat:1',name:'고객',at:'2026-11-01T00:00:00Z'}}},jobs:[],now:'2026-11-02T00:00:00Z'});assert.equal(r.gaps[0].kind,'ingress_without_capture');});
test('incremental reading retains incomplete lines across restart and reads appended bytes only',()=>{const p=fs.mkdtempSync(path.join(os.tmpdir(),'ingress-audit-'));try{const file=path.join(p,'events.ndjson');const line=JSON.stringify({roomKey:'chat:1',receivedAt:'2026-11-02T00:00:00Z',customerName:'고객'});fs.writeFileSync(file,line.slice(0,10));const a=readIngress({queueDir:p,cutoff:0});assert.equal(Object.keys(a.rooms).length,0);fs.appendFileSync(file,line.slice(10)+'\n');const b=readIngress({queueDir:p,previous:a,cutoff:0});assert.equal(Object.keys(b.rooms).length,1);const c=readIngress({queueDir:p,previous:b,cutoff:0});assert.equal(c.bytesRead,0);}finally{fs.rmSync(p,{recursive:true,force:true});}});
test('new ingress remains a gap even when the room has an older capture',()=>{const job={room_key:'chat:1',created_at:'2026-11-01T00:00:00Z',local_context:{turn_internal:{snapshot:{capturedAt:'2026-11-01T00:00:00Z',navigation:{conversation_evidence:{messages:[{}]}}}}}};const r=captureGaps({ingress:{rooms:{x:{room:'chat:1',name:'고객',at:'2026-11-02T00:00:00Z'}}},jobs:[job],now:'2026-11-02T01:00:00Z'});assert.equal(r.gaps.length,1);});
test('reading an old row in a new list snapshot does not invent a new message',()=>{const r=captureGaps({ingress:{rooms:{}},jobs:[{room_key:'chat:1',created_at:'2026-11-02T01:00:00Z',local_context:{turn_internal:{snapshot:{navigation:{conversation_evidence:{messages:[{}]}}}}}}],inventory:{capturedAt:'2026-11-02T12:00:00Z',rooms:[{room:'chat:1',name:'고객',displayDate:'11월 1일'}]},now:'2026-11-02T12:00:00Z'});assert.equal(r.gaps.length,0);});
test('an exact repeated backstop preview in the same day does not trigger another capture',()=>{const j={room_key:'chat:1',created_at:'2026-11-02T00:00:00Z',local_context:{job:{previewText:'고객 네 감사합니다 오전 9:00'},turn_internal:{snapshot:{navigation:{conversation_evidence:{messages:[{}]}}}}}};const r=captureGaps({ingress:{rooms:{x:{room:'chat:1',at:'2026-11-02T01:00:00Z',preview:'고객 네 감사합니다 오전 9:00'}}},jobs:[j],now:'2026-11-02T01:00:00Z'});assert.equal(r.gaps.length,0);assert.deepEqual(r.verifiedKeys,['capture-reconciliation:chat:1']);});
test('read badges and next-day date labels do not invent uncaptured messages',()=>{const j={room_key:'chat:1',created_at:'2026-11-01T13:00:01Z',local_context:{job:{customerName:'고객',previewText:'중요 고객 2 네 감사합니다 오후 10:00'},turn_internal:{snapshot:{navigation:{conversation_evidence:{messages:[{}]}}}}}};const r=captureGaps({ingress:{rooms:{x:{room:'chat:1',name:'고객',at:'2026-11-02T01:00:00Z',preview:'중요 고객 네 감사합니다 11월 1일'}}},jobs:[j],now:'2026-11-02T01:00:00Z'});assert.equal(r.gaps.length,0);});
test('identical text on another message day still needs a fresh capture',()=>{const j={room_key:'chat:1',created_at:'2026-11-01T13:00:01Z',local_context:{job:{customerName:'고객',previewText:'중요 고객 2 네 오후 10:00'},turn_internal:{snapshot:{navigation:{conversation_evidence:{messages:[{}]}}}}}};const r=captureGaps({ingress:{rooms:{x:{room:'chat:1',name:'고객',at:'2026-11-02T13:00:00Z',preview:'중요 고객 네 오후 10:00'}}},jobs:[j],now:'2026-11-02T13:00:00Z'});assert.equal(r.gaps.length,1);});
test('different numeric customer requests cannot be stripped as unread counts',()=>{const j={room_key:'chat:1',created_at:'2026-11-02T00:00:01Z',local_context:{job:{customerName:'고객',previewText:'중요 고객 1 주세요 오전 9:00'},turn_internal:{snapshot:{navigation:{conversation_evidence:{messages:[{}]}}}}}};const r=captureGaps({ingress:{rooms:{x:{room:'chat:1',name:'고객',at:'2026-11-02T01:00:00Z',preview:'중요 고객 2 주세요 오전 9:00'}}},jobs:[j],now:'2026-11-02T01:00:00Z'});assert.equal(r.gaps.length,1);});

test('a confirmation preview that could not be captured reaches the top of operations review', () => {
  const now = '2026-12-17T00:00:00Z';
  const row = { room: 'chat:41', name: '테스트(정품 배터리)', at: '2026-12-16T23:45:00Z',
    preview: '중요 테스트(정품 배터리) 네 잡아드렸습니다 오전 12:47' };
  const ordinary = { room: 'chat:42', name: '가나다', at: row.at, preview: '가나다 네 가능합니다 오전 8:40' };
  const question = { room: 'chat:43', name: '나라마', at: row.at, preview: '나라마 예약 확정됐나요? 오전 8:40' };
  const { gaps } = captureGaps({ ingress: { rooms: { 41: row, 42: ordinary, 43: question } }, jobs: [], now });
  assert.deepEqual(gaps.map(gap => gap.kind), [
    'confirmation_preview_without_capture', 'ingress_without_capture', 'ingress_without_capture'
  ]);
  const plan = reviewCase({ rooms: [], findings: [
    ...Array.from({ length: 100 }, (_, index) => ({ name: '가' + index, kind: 'ingress_without_capture' })),
    ...gaps
  ] }, now);
  assert.match(plan.candidate.summary.split('\n')[0], /^테스트.*확정 문구.*본문/);
  const alreadyCaptured = captureGaps({ ingress: { rooms: { 41: row } }, now, jobs: [{
    room_key: row.room,
    local_context: { turn_internal: { snapshot: { capturedAt: now, navigation: { conversation_evidence: {
      capture_integrity: { ok: true }, messages: [{ text: '네 잡아드렸습니다' }]
    } } } } }
  }] });
  assert.equal(alreadyCaptured.gaps.length, 0);
});
