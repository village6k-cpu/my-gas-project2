// The settlement heartbeat follows new conversation evidence between nightly runs.
// It never advances the issuer's journal offsets or touches the invoice API.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {scan,withdrawals} from './capture.mjs';
import {reconcile} from './model.mjs';
import {store} from './run.mjs';

const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
export async function intake({root,queue,envFile,now=new Date().toISOString(),send=fetch}) {
  const state=read(path.join(root,'state.json'));
  const baseline=state.source;
  const cache=path.join(root,'settlement-intake.json');
  const saved=fs.existsSync(cache)?read(cache):null;
  const prev=saved?.baseline===baseline.checkedAt?saved.source:baseline;
  // scan may upgrade a preview in place when its full customer message arrives.
  const old=new Map(baseline.signals.map(s=>[s.key,JSON.stringify(s)]));
  const source=scan(queue,prev,now);
  // The cache is optional. Under read-only access retain the nightly snapshot.
  if (source.bytes || source.readJobs) {
    const temp=cache+'.'+process.pid+'.tmp';
    try {
      fs.writeFileSync(temp,JSON.stringify({baseline:baseline.checkedAt,source}),{mode:0o600,flag:'wx'});
      fs.renameSync(temp,cache);
    } catch(e) {
      if (!['EPERM','EACCES','EROFS'].includes(e.code)) throw e;
    }
  }
  // A work item can arrive after the nightly scan first saw the conversation.
  const gaps=new Set((state.pending||[]).filter(r=>r.gap&&!r.reviewed&&!r.ownerHold).flatMap(r=>r.signals));
  const newSignals=source.signals.filter(s=>gaps.has(s.key)||old.get(s.key)!==JSON.stringify(s));
  if (!newSignals.length) return [];
  const ignore=path.join(root,'withdrawals.json');
  const withdrawn=withdrawals(queue,fs.existsSync(ignore)?read(ignore):[],source.signals);
  const assigned=new Set();
  const folder=path.join(root,'settlements');
  if(fs.existsSync(folder)) for(const name of fs.readdirSync(folder)) {
    if (/^[0-9a-f-]{36}\.json$/.test(name)) for(const key of read(path.join(folder,name)).signals)assigned.add(key);
  }
  const fresh=new Set(newSignals.filter(s=>!withdrawn.has(s.key)&&!assigned.has(s.key)).map(s=>s.key));
  if (!fresh.size) return [];
  const rooms=new Set(newSignals.filter(s=>fresh.has(s.key)).map(s=>s.room));
  const signals=source.signals.filter(s=>rooms.has(s.room)&&!withdrawn.has(s.key));
  const db=store(read(envFile),send);
  const rows=[];
  for (const room of rooms) {
    if(!/^chat:[0-9]+$/.test(room))throw Error('invalid_room');
    const page=await db.request({room_key:'eq.'+room,work_type:'eq.tax_invoice',order:'id',limit:500});
    if(page.length>=500)throw Error('work_page_incomplete');
    rows.push(...page);
  }
  // These are candidates only. check and queue each re-read the work, original
  // conversation, live ledger and bank data before any allocation can occur.
  const report=reconcile({rows,items:[],signals,now});
  return report.pending.filter(r=>r.signals.some(k=>fresh.has(k))).map(
    ({key,ids,signals,closed,gap,room,latest,repeat})=>({key,ids,signals,closed,gap,room,latest,repeat,
      reason:gap?'정산 요청 업무 연결 확인':'신규 정산 근거 확인'}));
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const [envFile,queue,root]=process.argv.slice(2);
  try { process.stdout.write(JSON.stringify(await intake({root,queue,envFile}))); }
  catch { process.stderr.write('settlement_intake_failed'); process.exitCode=1; }
}
