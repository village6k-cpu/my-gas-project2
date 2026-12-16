import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createDurableIntake} from './durable-intake.mjs';import {createIntakeCoordinator} from './intake-coordinator.mjs';
function fixture(){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'recovery-coordinator-'));return {journal:createDurableIntake({directory,reserveBytes:0}),directory};}
const job={jobId:'original',roomKey:'chat:123',roomRevision:3,events:[]};
test('crash between event acceptance and debounce replays full exact event',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));const event={eventHash:'original-hash',roomKey:'chat:123',roomRevision:3};createIntakeCoordinator({...f}).accept(event);const scheduled=[];const c=createIntakeCoordinator({...f,schedule:e=>scheduled.push(e)});await c.replay();assert.deepEqual({...scheduled[0],intakeIds:undefined},{...event,intakeIds:undefined});});
test('job is persisted before dispatch and source acknowledged only to durable job',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));let dispatched;const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},dispatch:async j=>{assert.equal(f.journal.pending({limit:10}).filter(x=>x.event.kind==='job').length,1);dispatched=j;return {durable:true};}});const e=c.accept({eventHash:'a'});await c.submit({...job,intakeIds:[e.id]});assert.deepEqual(dispatched,job);assert.equal(f.journal.status().pending,0);});
test('existing authoritative gateway job prevents re-execution after crash',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));f.journal.accept({kind:'job',job});let runs=0;const c=createIntakeCoordinator({...f,gateway:{get:async()=>({job_id:job.jobId,room_key:job.roomKey,room_revision:3})},dispatch:async()=>runs++});await c.replay();assert.equal(runs,0);assert.equal(f.journal.status().pending,0);});
test('uncertain result stays pending and retry waits instead of assuming success',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));let runs=0;const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},now:()=>0,dispatch:async()=>{runs++;return {ok:false};}});await c.submit(job);await c.replay();assert.equal(runs,1);assert.equal(f.journal.status().pending,1);});
test('only the exact persisted capture receipt releases the local retry', async t => {
 const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));
 let clock=0, calls=0;
 const exact={row_id:'supabase-1',job_id:job.jobId,room_key:job.roomKey,room_revision:job.roomRevision,status:'ai_worker_error'};
 const c=createIntakeCoordinator({...f,now:()=>clock,gateway:{get:async()=>null},dispatch:async()=>{
  calls++;
  return {ok:false,capture_handoff:calls===1?{...exact,room_revision:job.roomRevision+1}:exact};
 }});
 await c.submit(job);
 assert.equal(f.journal.status().pending,1);
 const [pending]=f.journal.pending();
 clock+=61_000;
 await c.replay();
 clock+=61_000;
 await c.replay();
 assert.equal(calls,2);
 assert.equal(f.journal.read(pending.id).proof.destination,'supabase_capture_recovery');
 assert.equal(f.journal.status().pending,0);
});
test('unavailable capture storage leaves the original in manual review without another dispatch', async t => {
 const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));
 let calls=0;
 const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},
  dispatch:async()=>{calls++;return {ok:false,status:'needs_human_review',capture_review_required:true};}});
 assert.equal((await c.submit(job)).blocked,true);
 await c.replay();
 assert.equal(calls,1);
 const [review]=f.journal.pending();
 assert.equal(review.event.reason,'capture_recovery_persistence_unavailable');
 assert.deepEqual(review.event.job,job);
});
test('legacy duplicate with no durable gateway proof is preserved for review',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));let runs=0;const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},dispatch:async()=>runs++});await c.submit(job,{blocked:true});await c.replay();assert.equal(runs,0);assert.equal(f.journal.pending({limit:10})[0].event.kind,'review_required');});
test('identity mismatch never dispatches or acknowledges',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));const c=createIntakeCoordinator({...f,gateway:{get:async()=>({room_key:'wrong'})},dispatch:()=>assert.fail()});assert.equal((await c.submit(job)).blocked,true);assert.equal(f.journal.pending()[0].event.kind,'review_required');});

test('crash after durable job commit before event ack replays job first exactly once',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));const e=f.journal.accept({kind:'event',event:{eventHash:'a'}});f.journal.accept({kind:'job',job,sourceIds:[e.id]});let runs=0,scheduled=0;const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},dispatch:async j=>{assert.deepEqual(j,job);runs++;return {durable:true};},schedule:()=>scheduled++});await c.replay();assert.equal(runs,1);assert.equal(scheduled,0);assert.equal(f.journal.status().pending,0);});

test('restart revision drift with identical source hashes reuses original gateway receipt',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));const original={...job,previewText:'same',events:[{eventHash:'original'}]};let runs=0;const c=createIntakeCoordinator({...f,gateway:{get:async()=>({job_id:job.jobId,room_key:job.roomKey,room_revision:2,local_context:{job:original}})},dispatch:async()=>runs++});await c.submit(original);assert.equal(runs,0);assert.equal(f.journal.status().pending,0);});

test('repeated capture failures cannot starve downtime events or later jobs',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));let clock=0;for(let i=0;i<6;i++)f.journal.accept({kind:'job',job:{...job,jobId:'failed-'+i}});f.journal.accept({kind:'event',event:{eventHash:'downtime'}});const runs=[],scheduled=[];const c=createIntakeCoordinator({...f,now:()=>clock,gateway:{get:async()=>null},dispatch:async j=>{runs.push(j.jobId);return {ok:false};},schedule:e=>scheduled.push(e)});await c.replay(3);clock+=61000;await c.replay(3);assert.ok(scheduled.length>0);assert.equal(new Set(runs).size,6);});
test('burst intake persists all jobs but bounds browser capture concurrency',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));let release;const wait=new Promise(r=>release=r);let runs=0;const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},dispatch:async()=>{runs++;await wait;return {durable:true};}});const work=Array.from({length:20},(_,i)=>c.submit({...job,jobId:'burst-'+i}));await new Promise(r=>setImmediate(r));assert.equal(runs,1);assert.equal(f.journal.status().records,20);release();await Promise.all(work);assert.equal(f.journal.status().pending,19);});
test('backfill can be held while live dispatch continues and originals remain durable',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));const runs=[];const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},canDispatch:j=>!j.events.some(e=>e.recoveryOnly),dispatch:async j=>{runs.push(j.jobId);return{durable:true};}});assert.equal((await c.submit({...job,jobId:'backfill',events:[{recoveryOnly:true}]})).deferred,true);await c.submit({...job,jobId:'live'});assert.deepEqual(runs,['live']);assert.equal(f.journal.status().pending,1);});
test('same-day canonical source proof reuses the existing job without another business run',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));const current={...job,previewText:'name 0 thanks',events:[{eventHash:'new-observation'}]};const existing={job_id:job.jobId,room_key:job.roomKey,room_revision:2,local_context:{job:{events:[{eventHash:'old-observation'}]}}};const c=createIntakeCoordinator({...f,gateway:{get:async()=>existing},sameSource:()=>true,dispatch:()=>assert.fail('must not rerun')});await c.submit(current);assert.equal(f.journal.status().pending,0);});
test('review backlog can close by source proof but can never auto-dispatch',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));for(let i=0;i<25;i++)f.journal.accept({kind:'review_required',reason:'source_uncertain',job:{...job,jobId:'review-'+i}});const c=createIntakeCoordinator({...f,gateway:{get:async id=>({job_id:id,room_key:job.roomKey,local_context:{job}})},sameSource:(original,current)=>current.jobId==='review-24',dispatch:()=>assert.fail()});await c.replay();await c.replay();assert.equal(f.journal.status().pending,24);});
test('a current zero-effect recovery cannot sit behind the historical audit backlog',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));for(let i=0;i<5;i++)f.journal.accept({kind:'job',job:{...job,jobId:'history-'+i,events:[{recoveryOnly:true}]}});f.journal.accept({kind:'job',job:{...job,jobId:'urgent-recovery',events:[{recoveryOnly:true,recoveryOf:'interrupted'}]}});const runs=[];const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},dispatch:async j=>{runs.push(j.jobId);return{durable:true};}});await c.replay(1);assert.deepEqual(runs,['urgent-recovery']);});

test('pending customer work gets the capture slot before newly replayed historical events',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));f.journal.accept({kind:'event',event:{eventHash:'history',recoveryOnly:true}});f.journal.accept({kind:'job',job:{...job,jobId:'waiting-customer'}});const order=[];const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},dispatch:async j=>{order.push(j.jobId);return{durable:true};},schedule:e=>order.push('history-scheduled')});await c.replay(1);assert.deepEqual(order,['waiting-customer','history-scheduled']);});
test('temporarily deferred captures do not consume the actual dispatch budget',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));for(const id of ['blocked','available'])f.journal.accept({kind:'job',job:{...job,jobId:id}});const runs=[];const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},canDispatch:j=>j.jobId!=='blocked',dispatch:async j=>{runs.push(j.jobId);return{durable:true};}});await c.replay(1);assert.deepEqual(runs,['available']);});

test('repeated observations preserve their original evidence but share one pending execution',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));let runs=0;const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},canDispatch:()=>false,dispatch:async()=>{runs++;return{durable:true};}});for(let i=0;i<4;i++){const time=`2026-11-05T0${i}:00:00Z`;const event={eventHash:'same-message',detectedAt:time,receivedAt:time,raw:{detectedAt:time,text:'unchanged'},intakeIds:[]};const raw=c.accept(event);await c.submit({...job,detectedAt:time,firstEventAt:time,lastEventAt:time,events:[{...event,intakeIds:[raw.id]}],intakeIds:[raw.id]});}assert.equal(f.journal.pending().filter(r=>r.event.kind==='job').length,1);assert.equal(runs,0);assert.equal(fs.readdirSync(f.directory).filter(n=>n.endsWith('.event.json')).length,8);});
test('restart coalesces historical observation duplicates without dispatching and preserves changed business payloads',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));for(let i=0;i<4;i++)f.journal.accept({kind:'job',job:{...job,detectedAt:`2026-11-05T0${i}:00:00Z`,events:[{eventHash:'source',detectedAt:`2026-11-05T0${i}:00:00Z`}]}});f.journal.accept({kind:'job',job:{...job,roomRevision:4,events:[{eventHash:'changed'}]}});const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},canDispatch:()=>false,dispatch:()=>assert.fail()});await c.replay();assert.equal(f.journal.pending().filter(r=>r.event.kind==='job').length,2);});
test('a locally queued recovery is visible until durable gateway handoff and does not hide a changed request',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));let allow=false;const event={eventHash:'retry',previewText:'request',recoveryOf:'failed'};const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},canDispatch:()=>allow,dispatch:async()=>({durable:true})});await c.submit({...job,events:[event]});assert.equal(c.pendingRoomObservation(job.roomKey).event.eventHash,'retry');allow=true;await c.replay();assert.equal(c.pendingRoomObservation(job.roomKey),null);});

test('equal event IDs never merge different business values or a later room revision',async t=>{const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));const c=createIntakeCoordinator({...f,gateway:{get:async()=>null},canDispatch:()=>false});for(const [revision,qty]of [[3,1],[3,2],[4,2]])await c.submit({...job,roomRevision:revision,events:[{eventHash:'same',raw:{qty,returnDate:'2026-11-07'}}]});assert.equal(f.journal.pending().filter(r=>r.event.kind==='job').length,3);});

test('fresh room approval reaches dispatch ahead of a long historical queue', async t => {
 const f=fixture(); t.after(()=>fs.rmSync(f.directory,{recursive:true}));
 for(let i=0;i<110;i++) f.journal.accept({kind:'job',job:{...job,roomKey:'old',jobId:'old-'+i,roomRevision:i+1}});
 const newest={...job,roomKey:'new',jobId:'approval',roomRevision:7};
 f.journal.accept({kind:'job',job:newest});
 const calls=[];
 const c=createIntakeCoordinator({...f,gateway:{get:async()=>null,latestRoomRevision:async()=>0},
   canDispatch:j=>j.roomKey==='new',dispatch:async j=>{calls.push(j.jobId);return {durable:true,job_id:j.jobId};}});
 await c.replay(1);
 assert.deepEqual(calls,['approval']);
});

test('another job with the same revision cannot supply a handoff receipt',async t=>{
 const f=fixture();t.after(()=>fs.rmSync(f.directory,{recursive:true}));
 const c=createIntakeCoordinator({...f,gateway:{get:async()=>null,latestRoomRevision:async()=>job.roomRevision},
   dispatch:()=>assert.fail('stale capture')});
 assert.equal((await c.submit(job)).blocked,true);
 assert.equal(f.journal.pending()[0].event.kind,'review_required');
});

test('health and replay do not reread the manual-review backlog', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-review-index-'));
  t.after(() => fs.rmSync(directory, { recursive: true }));
  const writer = createDurableIntake({ directory, reserveBytes: 0 });
  for (let index = 0; index < 50; index++) {
    writer.accept({ kind: 'review_required', reason: 'uncertain', job: { ...job, jobId: 'review-' + index } });
  }
  let reads = 0;
  const journal = createDurableIntake({
    directory, reserveBytes: 0,
    storage: { readFileSync(...args) { reads++; return fs.readFileSync(...args); } }
  });
  reads = 0;
  const coordinator = createIntakeCoordinator({ journal, gateway: { get: async () => null },
    dispatch: () => assert.fail('manual review cannot dispatch') });
  assert.equal(coordinator.status().reviewRequiredCount, 50);
  assert.equal(reads, 0, 'health must not block the event loop with journal reads');
  assert.equal((await coordinator.replay()).reviewRequiredCount, 50);
  assert.equal(reads, 20, 'replay revalidates only the review records in this batch');
});
