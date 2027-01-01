import {realpathSync,statSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {fileURLToPath} from 'node:url';

const minute = 60000;
const revisitTemplate = '027010000030';
const folder = join(homedir(),'Library/Application Support/Village');
const bin = fileURLToPath(new URL('.',import.meta.url));
const stamp = ms => new Date(ms).toISOString();

export function connect() {
  const cfg = JSON.parse(readFileSync(join(folder,'shift-followups/settings.json'),'utf8'));
  const {NEXT_PUBLIC_SUPABASE_URL:url,SUPABASE_SERVICE_ROLE_KEY:key} = parseEnv(readFileSync(cfg.dashboardEnv,'utf8'));
  if (!key || new URL(url).hostname !== 'tedffwpijiylklfuzkua.supabase.co') throw Error('config');
  return async (path, payload, method = payload ? 'POST' : 'GET') => {
    const r = await fetch(url+'/rest/v1/'+path, {method, signal:AbortSignal.timeout(15000),
      redirect:'error',headers:{apikey:key, authorization:'Bearer '+key, 'content-type':'application/json',
        'Content-Profile':'village','Accept-Profile':'village',Prefer:'return=representation'},
      ...(payload && {body:JSON.stringify(payload)})});
    if (!r.ok) throw Error('storage '+r.status);
    return r.json();
  };
}
function popbill(payload) {
  const output = execFileSync(join(homedir(),'village-tax/.venv/bin/python'),
    ['-B',join(bin,'provider.py')],{input:JSON.stringify(payload),encoding:'utf8',timeout:30000,
      stdio:['pipe','pipe','ignore']});
  const response = JSON.parse(output);
  if (response.error) throw Error('popbill');
  return response;
}
export function mobile(raw) {
  const value = String(raw??'').trim().replace(/[ ()-]/g,'').replace(/^\+82(?=10)/,'0');
  if (!/^010[0-9]{8}$/.test(value) || /^010(\d)\1{7}$/.test(value) || value==='01012345678') return '';
  return value;
}

export async function processNotice(job, {db, provider, domain, mapper, code, paymentCode=null, now}) {
  const {trade_id:trade,revision,state} = job;
  if (!/^\d{6}-\d{3}$/.test(trade) || !Number.isSafeInteger(revision)) throw Error('queue');
  async function update(next, reason = null, fields = {}) {
    const saved = await db('return_notices?trade_id=eq.'+trade+'&revision=eq.'+revision+'&state=eq.'+state,
      {state:next, reason, next_at:stamp(now+minute),...fields},'PATCH');
    if (saved.length !== 1 || saved[0].state !== next) throw Error('changed');
    return next;
  }
  const check = ['sending','accepted'].includes(state);
  if (check && now-Date.parse(job.attempted_at)>1440*minute)
    return update('unknown','팝빌 결과 대조 필요');
  if (!check && now-Date.parse(job.queued_at)>=120*minute)
    return update('expired',job.reason || '안내 기한 경과');
  const seen = await db('rpc/return_notice_snapshot',{p_id:trade});
  const row = seen?.trade;
  const phone = mobile(row?.customer_phone);
  const payload = {trade, phone, code:job.code, request:job.request_num, balance:job.notice_balance??null};
  if (check) {
    // From the moment a request is claimed, even a crash may only lead to a receipt lookup.
    let answer;
    try { answer=await provider({...payload, op:'status', receipt:job.receipt}); } catch {}
    if (answer?.result==='delivered') return update('delivered',payload.balance ? '결제 안내 포함' : null,{delivered_at:stamp(now)});
    if (answer?.result==='failed') return update('failed','팝빌 전송 실패');
    if (answer?.result==='unknown') return update('unknown','수신 정보 대조 필요');
    const late=now-Date.parse(job.attempted_at)>15*minute;
    return update(state,late?'팝빌 결과 대조 중':null,{next_at:stamp(now+(late?10:1)*minute)});
  }
  if (!['queued','held'].includes(state) || job.request_num) throw Error('not claimable');
  if (!seen || seen.revision!==revision || row?.return_done!==true || row?.trade_id!==trade)
    return update('void','반납 상태 변경');
  if (!phone || /테스트|test|가상고객/i.test(row.customer_name||'')) return update('held','수신 정보 확인 필요');
  if (!code || job.code!==code) return update('held','승인 양식 확인 필요');
  const t=mapper.tradeFromRow(row,mapper.dedupeOnsiteItems(seen.items.map(mapper.itemFromRow)));
  const reason=domain.returnNoticeBlock(t,seen.incident);
  if (reason) return update('held',reason);
  // Only wait on the bank if the current ledger is eligible. Closing the wait
  // relaxes freshness only. The final claim still checks deposits and card evidence.
  const completed=Date.parse(row.return_done_at);
  const deadline=completed+30*minute;
  const timeout=now>=deadline;
  let bank=null, needsBank=false;
  if (paymentCode && Number.isFinite(deadline)) {
    try {
      const candidate=await db('rpc/return_notice_payment_candidate',{p_id:trade});
      if (Number.isSafeInteger(candidate) && candidate>0) {
        needsBank=true;
        const result=await provider({op:'bank'});
        const checked=Date.parse(result?.checked);
        const fresh=Number.isFinite(checked) && checked>=completed &&
          checked>=now-90000 && checked<=now+30000;
        if (/^[0-9a-f]{64}$/.test(result?.digest) && Number.isSafeInteger(result.count) && result.count>0) {
          if(fresh) bank=result;
          else if(timeout) bank={...result,timeout:true};
        }
      }
    } catch {
      // Missing ledger data never authorizes a payment request. The explicit
      // timeout flag is accepted by SQL only after 30 minutes from return.
      if(needsBank && timeout) bank={timeout:true,unavailable:true};
    }
  }
  if (needsBank && !bank && !timeout) {
    return update('queued','입금 내역 재확인 중',{next_at:stamp(Math.min(now+minute,deadline))});
  }
  const choice=await db('rpc/claim_return_notice_variant',{
    p_id:trade,p_revision:revision,p_code:code,p_seen:seen,p_payment_code:bank ? paymentCode : null,p_bank:bank
  });
  if (!choice) return update('held','최신 반납 기록 재확인');
  const {request,balance,code:selected}=choice;
  if (request!=='VR1-'+trade || (balance===null ? selected!==code :
      !Number.isSafeInteger(balance)||balance<=0||!bank||!paymentCode||selected!==paymentCode||selected===code))
    throw Error('claim');
  // No transport retry: a timeout or lost response can mean the provider accepted the message.
  const result=await provider({...payload,op:'send',request,balance,code:selected});
  if (!result?.receipt) return 'sending';
  const rows=await db('return_notices?trade_id=eq.'+trade+'&request_num=eq.'+request+'&state=eq.sending',
    {state:'accepted',receipt:result.receipt},'PATCH');
  if (rows.length!==1||rows[0].receipt!==result.receipt) throw Error('ack');
  return 'accepted';
}

// This RPC automatically enqueues only verified, fully paid first returns.
// A lost acknowledgement always goes through the original request-number lookup.
export async function processRevisit({db,provider,code,checked,now}) {
  const job = await db('rpc/next_return_offer_notice',{p_code:checked && now-checked < 15*minute ? code : null});
  if (!job) return null;
  if (job.kind!=='revisit' || !/^\d{6}-\d{3}$/.test(job.trade) || !mobile(job.phone) ||
      job.request!=='VO1-'+job.trade || !['send','status'].includes(job.op) ||
      (job.op==='send' && (!code || job.code!==code || job.receipt))) throw Error('revisit binding');
  const result=await provider(job);
  const path='return_offer_requests?state=eq.sending&trade_id=eq.'+job.trade;
  let change;
  if (job.op==='send') {
    if(!result?.receipt) return 'sending';
    change={receipt:result.receipt};
  } else {
    if(!['delivered','blocked','non_delivery','unknown'].includes(result?.result)) return 'sending';
    change=result.result==='non_delivery' ? {state:'channel_ready',route_reason:'delivery_failed'}
      : {state:result.result,finished_at:stamp(now)};
  }
  const saved=await db(path,change,'PATCH');
  if(saved.length!==1 || Object.entries(change).some(([k,v])=>k!=='finished_at' && saved[0][k]!==v))
    throw Error('revisit receipt');
  return change.state || 'sending';
}

async function main() {
  const mode=process.argv[2];
  if (!['tick','preview'].includes(mode)) throw Error('mode');
  const db=connect(), now=Date.now();
  const statusPath=join(folder,'return-notices/status.json');
  const domain=await import('./domain-build/domain/fieldQuality.js');
  const mapper=await import('./domain-build/data/mappers.js');
  const due=await db('return_notices?state=in.(queued,held,sending,accepted)&next_at=lte.now&order=next_at&limit=30');
  let last;
  try { last=JSON.parse(readFileSync(statusPath,'utf8')); } catch {}
  const pending=due.some(j=>['queued','held'].includes(j.state));
  let checked=last?.checked||0, code=last?.code||null, paymentCode=last?.paymentCode||null, errors=0;
  let revisitCode=last?.revisitCode||null, revisitStatus=last?.revisitStatus||'unknown';
  const installed=statSync(fileURLToPath(import.meta.url)).mtimeMs;
  if (mode==='preview' || pending || !checked || checked<installed || now-checked>=10*minute) {
    code=null; paymentCode=null; revisitCode=null; revisitStatus='unknown';
    try {
      const status=popbill({op:'approved'});
      code=status.code;
      paymentCode=status.paymentCode||null;
      revisitStatus=status.revisitStatus||'unknown';
      revisitCode=revisitStatus==='approved' && status.revisitCode===revisitTemplate ? revisitTemplate : null;
      if (code && mode==='tick') await db('rpc/return_notice_ready',{p_code:code});
      checked=now;
    } catch { errors++;code=null;paymentCode=null;checked=0; }
  }
  const states={};
  // One business account per worker. Reuse only within this tick, never across ticks.
  let snapshot;
  function provide(req) {
    if (req.op!=='bank') return popbill(req);
    if (!snapshot) snapshot=Promise.resolve().then(()=>popbill(req));
    return snapshot;
  }
  if (mode==='tick') {
    for (const job of due) {
      try {
        const state=await processNotice(job,{db,provider:provide,domain,mapper,code,paymentCode,now:Date.now()});
        states[state]=(states[state]||0)+1;
      } catch { errors++; }
    }
  }
  if(mode==='tick') {
    try {
      if(checked && last?.checked!==checked) {
        await db('return_offer_gate?singleton=is.true',{
          code:revisitStatus==='unknown'?null:revisitTemplate,template_state:revisitStatus,checked_at:stamp(checked)
        },'PATCH');
      }
      const state=await processRevisit({db,provider:provide,code:revisitCode,checked,now:Date.now()});
      if(state) states['revisit_'+state]=1;
    } catch { errors++; }
  }
  const report={at:stamp(now),mode,checked,code,paymentCode,revisitCode,revisitStatus,waitingForApproval:!code && !errors,due:due.length,states,errors};
  if (mode==='tick') {
    writeFileSync(statusPath+'.tmp',JSON.stringify(report),{mode:0o600});
    renameSync(statusPath+'.tmp',statusPath);
  }
  if (mode==='preview'||errors||due.length||checked!==last?.checked) console.log(JSON.stringify(report));
  if (errors) process.exitCode=1;
}
if (process.argv[1] && realpathSync(process.argv[1])===fileURLToPath(import.meta.url)) main().catch(()=>{
  console.error(stamp(Date.now()),'반납 안내 실행 확인 필요');process.exitCode=1;
});
