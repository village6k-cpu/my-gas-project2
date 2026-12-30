import {readFileSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {plan, shiftAt, local, nextShift, evaluate, MIN} from './policy.mjs';
import {capture,deskSnapshot,planDesk,finishShift,remindCarryover} from './desk.mjs';
import {snapshot, slackClient, saveShiftOwners} from './sources.mjs';

export function store(file) {
  const db=new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS kv (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, data TEXT NOT NULL, stage TEXT NOT NULL,
      channel TEXT, attempted INTEGER, delivered INTEGER, receipt TEXT);
    CREATE TABLE IF NOT EXISTS changes (at INTEGER, trade_id TEXT, detail TEXT);`);
  return {
    get:()=>JSON.parse(db.prepare("SELECT value FROM kv WHERE id='state'").get()?.value || 'null'),
    sent:()=>Object.fromEntries(db.prepare("SELECT id,delivered FROM deliveries WHERE stage='sent'").all().map(v=>[v.id,v.delivered])),
    pending:()=>db.prepare("SELECT * FROM deliveries WHERE stage IN ('queued','sending') ORDER BY rowid").all(),
    attempt:(id,channel,now)=>db.prepare("UPDATE deliveries SET channel=?,attempted=?,stage='sending' WHERE id=?").run(channel,now,id),
    retry:id=>db.prepare("UPDATE deliveries SET stage='queued' WHERE id=?").run(id),
    done:(id,now,ts)=>db.prepare("UPDATE deliveries SET stage='sent',delivered=?,receipt=? WHERE id=?").run(now,ts,id),
    skip:id=>db.prepare("UPDATE deliveries SET stage='skipped' WHERE id=?").run(id),
    save(state,messages,now) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const prev=this.get()?.cases || {};
        const change=db.prepare('INSERT INTO changes VALUES(?,?,?)');
        for (const id of new Set([...Object.keys(prev),...Object.keys(state.cases)])) {
          const item=state.cases[id];
          if (JSON.stringify(prev[id])!==JSON.stringify(item)) change.run(now,id,JSON.stringify(item || {removed:true}));
        }
        db.prepare("INSERT OR REPLACE INTO kv VALUES('state',?)").run(JSON.stringify(state));
        const add=db.prepare("INSERT OR IGNORE INTO deliveries (id,data,stage) VALUES(?,?,'queued')");
        for (const m of messages) add.run(m.id,JSON.stringify(m));
        db.exec('COMMIT');
      } catch (e) {db.exec('ROLLBACK');throw e;}
    },
    close:()=>db.close()
  };
}

// Reserve before posting. After a network interruption, only a matching bot
// message in the same DM can resolve the attempt. Never blindly post again.
export async function dispatch(log,slack,state,now,clock=Date.now,onlyFault=false) {
  const shift=state.shift;
  let errors=[];
  for (const row of log.pending()) {
    const m=JSON.parse(row.data);
    if (onlyFault && m.kind!=='fault') continue;
    if (m.kind==='fault' && !onlyFault && row.stage==='queued') {log.skip(m.id);continue;}
    const marker='빌리지 업무 #'+createHash('sha256').update(m.id).digest('hex').slice(0,12);
    try {
      if (row.stage==='sending') {
        await slack.verify();
        const ts=await slack.lookup(row.channel,marker,row.attempted);
        if (ts) log.done(m.id,row.attempted,ts);
        else errors.push('발송 결과 미확인 '+marker);
        continue;
      }
      if ((m.kind==='deskFailure'&&!state.deskFailedAt)||m.kind==='report'||(m.kind==='desk'&&!state.liveDesk?.includes(m.id))) {log.skip(m.id);continue;}
      const repeat=m.kind==='repeat'&&m.recipient==='owner';
      if ((repeat?!(now<m.expires):!m.id.startsWith(shift.key+'|')) || (m.recipient!=='owner' && now>=state.to)) {
        if (m.kind==='help') {
          for (const id of m.ids) if (state.cases[id]) state.cases[id].reportedHelp=false;
          log.save(state,[],now);
        }
        log.skip(m.id); continue;
      }
      const current=m.ids.filter(id=>{
        const c=state.cases[id];
        return c&&!c.closed&&(m.kind==='help'?c.help:!c.help&&!(c.at>now));
      });
      const changed=current.some(id=>{
        const c=state.cases[id];
        return m.versions?.[id]!==JSON.stringify([c.signature,c.raw,c.amount]);
      });
      if (m.kind!=='fault' && (changed || current.length!==m.ids.length)) {
        // Never retry a stale list: reassign remaining undelivered work on the next poll.
        if (m.kind==='start'||m.kind==='due') for (const id of current) delete shift.assigned[id];
        if (m.kind==='help') for (const id of current) state.cases[id].reportedHelp=false;
        log.save(state,[],now);log.skip(m.id);continue;
      }
      const channel=await slack.channel(m.recipient);
      const when=clock();
      if (m.recipient!=='owner' && when>=state.to) {log.skip(m.id);continue;}
      log.attempt(m.id,channel,when);
      try {
        const ts=await slack.post(channel,m.text+'\n'+marker);
        log.done(m.id,when,ts);
      } catch (e) {if(e.rejected)log.retry(m.id);throw e;}
    } catch(e) {errors.push(e.message);}
  }
  if (errors.length) throw Error(errors[0]);
}

export function needsRefresh(state,shift,now,log) {
  if (state.failure || state.shift?.key!==shift.key || log.pending().length || !state.lastPoll) return true;
  if(now>=shift.to&&!state.shift.finalized)return true;
  const boundaries=[shift.to-30*MIN,shift.to-20*MIN,shift.to,...Object.values(state.cases).map(c=>c.at)];
  const sent=log.sent();
  for (const a of Object.values(state.shift.assigned)) if (sent[a.notice]) boundaries.push(sent[a.notice]+30*MIN);
  return now>=state.lastPoll+5*MIN || boundaries.some(b=>b>state.lastPoll&&b<=now);
}

const report = (state,snap,cfg,now,msgs)=>({
  shopTime:local(now),shift:state.shift?.key,person:cfg.people[state.shift?.person]?.name,
  full:snap.full,read:snap.trades.length,backlog:state.shift?.old?.length,
  assigned:Object.keys(state.shift?.assigned||{}).length,
  waiting:Object.values(state.cases).filter(c=>c.at>now).length,
  planned:msgs.map(m=>[m.kind,m.ids.length])
});

async function main() {
  process.umask(0o077);
  const [mode,folder,...args]=process.argv.slice(2);
  if (!['preview','tick','status','close','reopen'].includes(mode)||!folder) throw Error('실행 인수 확인 필요');
  const cfg=JSON.parse(readFileSync(join(folder,'settings.json'),'utf8'));
  if (!Number.isSafeInteger(cfg.settlements?.after) || !cfg.settlements.ownerTrades)
    throw Error('정산 인계 기준 설정 확인 필요');
  const now=Date.now();
  const shift=shiftAt(now,cfg.roster,15*MIN);
  if (mode==='tick'&&!shift) return;
  if (mode==='preview') {
    const slack=slackClient(cfg);
    for (const who of Object.keys(cfg.people)) await slack.channel(who);
    const start=shift && now<shift.to?shift:nextShift(now,cfg.roster);
    const state={cases:{},cutoff:cfg.cutoff};
    const snap=await snapshot(cfg,state,now);
    const when=Math.max(start.from,now);
    const msgs=plan(state,snap,cfg,when,{});
    const desk=await deskSnapshot(cfg,false);
    msgs.push(...planDesk(cfg,state,start,when,desk,snap,{}));
    const nextPoll=await snapshot(cfg,state,when);
    if (!Object.keys(state.cases).every(id=>nextPoll.trades.some(t=>t.trade_id===id))) throw Error('재조회 거래 불일치');
    const candidates=snap.trades.map(t=>evaluate(t,snap.money.get(t.trade_id),snap.blocked.has(t.trade_id),snap.reviewed.has(t.trade_id),cfg.approved[t.trade_id],now,cfg.settlements)).filter(Boolean);
    console.log(JSON.stringify({...report(state,snap,cfg,when,msgs),asOf:local(now),historical:candidates.filter(c=>c.due<cfg.cutoff).length,
      open:candidates.filter(c=>c.open).length,check:candidates.filter(c=>c.check).length,
      approved:candidates.filter(c=>c.amount).length,
      owned:Object.values(state.cases).filter(c=>snap.actors.has(c.id)).length},null,2));
    if (args.includes('--show')) for(const m of msgs) console.log(m.text);
    return;
  }
  mkdirSync(folder,{recursive:true,mode:0o700});
  // Separate connection holds the single-run lock across reads and external sends.
  const lock=new DatabaseSync(join(folder,'lock.sqlite'));
  let log;
  try {
    lock.exec('BEGIN IMMEDIATE');
    log=store(join(folder,'work.sqlite'));
    const state=log.get() || {cases:{},cutoff:cfg.cutoff};
    if (mode==='status') {
      console.log(JSON.stringify({lastPoll:state.lastPoll&&local(state.lastPoll),shift:state.shift?.key,
        pending:log.pending().length,tracked:Object.keys(state.cases).length,sent:Object.keys(log.sent()).length,
        next:local(nextShift(now,cfg.roster).from),failure:state.failure},null,2));
      return;
    }
    if (mode==='close'||mode==='reopen') {
      const [id,...words]=args, reason=words.join(' ').trim();
      if (reason.length<3||!Object.hasOwn(state.cases,id)) throw Error('추적 중인 거래번호와 대표 결정 사유가 필요합니다');
      if (mode==='close') state.cases[id].closed={reason,at:now};
      else {delete state.cases[id].closed; delete state.cases[id].help; delete state.cases[id].reportedHelp;}
      log.save(state,[],now);return;
    }
    if (!needsRefresh(state,shift,now,log)) return;
    const slack=slackClient(cfg);
    let snap;
    try {snap=await snapshot(cfg,state,now);}
    catch(e) {
      if (state.failure?.key!==shift.key) state.failure={since:now,key:shift.key};
      if (now-state.failure.since>=10*MIN) {
        const fault={id:shift.key+'|fault|',recipient:'owner',kind:'fault',ids:[],
          text:'⚠️ 빌리지 근무 알림 원장 조회가 10분 이상 지연됐습니다. 이번 근무의 후속 배정을 확인해 주세요. 직원 미조치로 집계하지 않습니다.'};
        log.save(state,[fault],now);
        await dispatch(log,slack,{...state,shift},now,Date.now,true);
      }
      log.save(state,[],now);
      throw e;
    }
    const events=plan(state,snap,cfg,now,log.sent());
    state.liveDesk=[];
    if (now<shift.to) {
      // Failures in one source must not suppress independent return reminders.
      let problem=false;
      try {await capture(cfg,state,now);} catch {problem=true;console.error(local(now),'카톡 수집 상태 확인 필요');}
      try {
        const desk=await deskSnapshot(cfg);
        events.push(...planDesk(cfg,state,shift,now,desk,snap,log.sent(),log.pending()));
        if(!state.shift.carryShown)remindCarryover(state,shift,desk,events);
      } catch {problem=true;console.error(local(now),'후속업무 배정 조회 확인 필요');}
      if(problem) {
        state.deskFailedAt??=now;
        if(now-state.deskFailedAt>=10*MIN) {
          const id=shift.key+'|deskFailure';
          if(!log.sent()[id])events.push({kind:'deskFailure',id,recipient:'owner',ids:[],
            text:'⚠️ 카톡 수집 또는 근무 후속업무 연결을 10분 이상 확인할 수 없습니다. 카카오 채널과 후속업무 원본을 직접 대조해 주세요.'});
        }
      } else delete state.deskFailedAt;
    } else if(!state.shift.finalized) {
      // Do not rotate the queue into the next shift before checking the work.
      // On a failed read retry during the grace period; never infer a miss.
      try {
        const desk=await deskSnapshot(cfg,false);
        events.push(...finishShift(cfg,state,shift,now,desk,log.sent()));
      } catch {console.error(local(now),'마감 원장 재조회 필요 · 기록 누락 판정 보류');}
    }
    if (now<shift.to) await saveShiftOwners(cfg,state,snap,events);
    state.to=shift.to;
    state.lastPoll=now;
    delete state.failure;
    log.save(state,events,now);
    if (events.length||snap.full) console.log(JSON.stringify(report(state,snap,cfg,now,events)));
    await dispatch(log,slack,state,now);
  } finally {log?.close();lock.close();}
}

if (process.argv[1]===fileURLToPath(import.meta.url)) main().catch(e=>{
  console.error(local(Date.now()),e.message?.slice(0,160));process.exitCode=1;
});
