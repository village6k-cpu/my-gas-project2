// Studio only. Each authorization check reads both Drive versions AFTER the
// request arrives. No Google token, phone, ledger row or customer is persisted.
import {readFileSync,realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {parseEnv} from 'node:util';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

const read = path => readFileSync(path,'utf8');
const home = homedir();
const root = join(home,'my-gas-project2');
const dashboard = join(root,'apps/today-dashboard');
const maxAge = 10*60_000;
const isTrade = id => /^\d{6}-\d{3,6}$/.test(id);

export function indexSnapshot(snapshot, versions, now=Date.now()) {
  const at=Date.parse(snapshot?.observedAt);
  if(snapshot?.success!==true || !Array.isArray(snapshot.accounts) || !versions ||
     !Number.isFinite(at) || at>now+10_000 || now-at>60_000) throw Error('invalid snapshot');
  const blocked=new Set(snapshot.duplicateTradeIds || []), seen=new Set(), rows=new Map();
  for (const a of snapshot.accounts) {
    const id=a.trade_id;
    if (seen.has(id)) blocked.add(id);
    seen.add(id);
    if (!isTrade(id) || a.observed_at!==snapshot.observedAt ||
        !Number.isSafeInteger(a.billed_amount) || a.billed_amount<=0 ||
        !['','미입금'].includes(a.deposit_status) ||
        !a.contract_status || ['취소','계약누락'].includes(a.contract_status)) continue;
    rows.set(id,{amount:a.billed_amount,contract_status:a.contract_status});
  }
  for (const id of blocked) rows.delete(id);
  return {versions,at,rows};
}

export async function verifyTap(index, id, versions, now=Date.now) {
  const row=index?.rows.get(id);
  if (!row || now()-index.at>maxAge) return {checked:false};
  const live=await versions();
  if (!live || live!==index.versions || now()-index.at>maxAge) return {checked:false};
  return {checked:true,...row};
}

async function driveReader() {
  const {OAuth2Client}=createRequire('/usr/local/lib/node_modules/@google/clasp/package.json')('google-auth-library');
  const config=JSON.parse(read(join(home,'.clasprc.json'))).tokens.default;
  const auth=new OAuth2Client(config.client_id,config.client_secret);
  auth.setCredentials(config);
  async function get(url) {
    const {token}=await auth.getAccessToken();
    const r=await fetch(url,{headers:{Authorization:'Bearer '+token},redirect:'error',cache:'no-store',
      signal:AbortSignal.timeout(3500)});
    if (!r.ok) throw Error('metadata unavailable');
    return r.json();
  }
  const parents=await Promise.all(['my-gas-project','my-gas-project2'].map(async repo=>{
    const id=JSON.parse(read(join(home,repo,'.clasp.json'))).scriptId;
    const meta=await get('https://script.googleapis.com/v1/projects/'+encodeURIComponent(id));
    if (!meta.parentId || meta.scriptId!==id) throw Error('unbound script');
    return meta.parentId;
  }));
  const names=['빌리지2.0','빌리지_통합재고관리_v2'];
  return async () => {
    const ids=await Promise.all(parents.map(async (id,i)=>{
      const meta=await get('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?fields=id,name,version,trashed');
      if(meta.id!==id || meta.name!==names[i] || meta.trashed!==false || !/^[1-9]\d*$/.test(meta.version)) throw Error('wrong document');
      return meta.version;
    }));
    return ids.join('/');
  };
}

async function start() {
  const env=parseEnv(read(join(dashboard,'.env.local.bak')));
  const {createClient}=createRequire(join(dashboard,'package.json'))('@supabase/supabase-js');
  const {getVillageGasInternalKey}=await import('./gasInternalKey.mjs');
  const gas=read(join(dashboard,'lib/server/gasPublic.ts')).match(/"https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec"/)?.[0];
  if(!gas) throw Error('missing ledger endpoint');
  const sb=createClient(env.NEXT_PUBLIC_SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,
    {auth:{persistSession:false,autoRefreshToken:false}});
  const db=sb.schema('village');
  const versions=await driveReader();
  let current, refreshing, connected=false, lastOK=Date.now();
  const health=async ready=>{
    const {error}=await db.from('terminal_revision_health').upsert({singleton:true,ready,heartbeat:new Date().toISOString()});
    if(error)throw Error('heartbeat failed');
    if(connected)lastOK=Date.now();
  };
  async function refresh() {
    const before=await versions();
    if (!current || current.versions!==before || Date.now()-current.at>6*60_000) {
      if (current?.versions!==before) { current=undefined; await health(false); }
      const {data,error}=await db.from('payment_account_balances').select('trade_id')
        .eq('status','미입금').gt('balance',0).eq('paid_amount',0).eq('review_required',false)
        .not('contract_status','in','(취소,계약누락)').order('checkout_at',{ascending:false,nullsFirst:false}).limit(1000);
      if (error || !data?.length) throw Error('balance list unavailable');
      const tids=data.map(a=>a.trade_id).filter(isTrade);
      if (!tids.length) throw Error('empty candidate list');
      const r=await fetch(JSON.parse(gas),{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
        body:JSON.stringify({action:'paymentLedgerSnapshot',key:getVillageGasInternalKey(env),tids}),
        signal:AbortSignal.timeout(25_000)});
      if(!r.ok)throw Error('ledger unavailable');
      const snapshot=indexSnapshot(await r.json(),before);
      if (await versions()!==before) throw Error('changed while reading');
      current=snapshot;
      console.log(new Date().toISOString(),'verified rows',current.rows.size);
    }
    await health(connected && current.rows.size>0);
    await db.from('terminal_revision_checks').delete().lt('created_at',new Date(Date.now()-60_000).toISOString());
  }
  function update() {
    if (!refreshing) refreshing=refresh().catch(async ()=>{
      current=undefined;
      await health(false).catch(()=>{});
      console.warn(new Date().toISOString(),'snapshot unavailable');
    }).finally(()=>{ refreshing=undefined; });
    return refreshing;
  }
  async function answer(id) {
    const at=Date.now();
    const {data:request}=await db.from('terminal_revision_checks').select('id,trade_id,created_at')
      .eq('id',id).is('checked',null).abortSignal(AbortSignal.timeout(500)).maybeSingle();
    // Local clock skew never extends the server's UUID-specific 1.25s budget.
    if(!request || request.id!==id || !isTrade(request.trade_id) ||
        Math.abs(at-Date.parse(request.created_at))>30_000)return;
    const index=current;
    const proof=await verifyTap(index,request.trade_id,versions).catch(()=>({checked:false}));
    const verified=current===index && proof.checked && Date.now()-at<1200;
    const {error}=await db.from('terminal_revision_checks').update(verified?proof:{checked:false})
      .eq('id',request.id).eq('trade_id',request.trade_id).is('checked',null);
    if(error) throw Error('reply failed');
    if(!verified)void update();
  }
  const child=spawn(join(home,'village-tax/.venv/bin/python'),['-I',fileURLToPath(new URL('./listen.py',import.meta.url))],
    {stdio:['ignore','pipe','ignore']});
  const stop=()=>{ child.kill(); process.exit(1); };
  process.once('SIGTERM',stop);
  process.once('SIGINT',stop);
  child.on('error',stop);
  child.on('exit',()=>process.exit(1));
  createInterface({input:child.stdout}).on('line',id=>{
    if(id==='ready') { connected=true; void update(); }
    else if(/^[a-f0-9-]{36}$/.test(id)) void answer(id).catch(()=>console.warn('reply unavailable'));
  });
  setInterval(()=>{ if(Date.now()-lastOK>110_000)stop(); void update(); },25_000);
}
if(process.argv[1] && import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href)
  start().catch(()=>{console.error('terminal revision startup failed'); process.exit(1);});
