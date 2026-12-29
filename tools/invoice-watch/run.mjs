// node run.mjs <bridge.env.json> <bridge queue> <private output> [--publish]
// Default is a separate dry-run. No issuing, customer messages or reservation writes.
import fs from 'node:fs';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {getVillageGasInternalKey} from '../../apps/today-dashboard/lib/server/gasInternalKey.mjs';
import {applyProvider,checkProvider,recordProofs} from './provider.mjs';
import {notifyOwner} from './notices.mjs';
import {digest,scan,day,withdrawals} from './capture.mjs';
import {reconcile,targets,overviewKey,plan} from './model.mjs';

const active=['open','in_progress','snoozed'];
const read=(file,fallback)=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):fallback;
function save(file,value) {
  const temp=file+'.'+process.pid+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(value),{mode:0o600});
  fs.renameSync(temp,file);
}
const fields='id,version,room_key,work_type,work_key,title,summary,priority,state,first_opened_at,last_activity_at,due_at,resolution_evidence,payload,updated_at';
export function store(env,send=fetch) {
  async function request(params,method='GET',body) {
    const url=new URL('/rest/v1/work_items_v2',env.SUPABASE_URL);
    url.search=new URLSearchParams({select:fields,...params});
    const key=env.SUPABASE_SERVICE_ROLE_KEY;
    const r=await send(url,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',
      Prefer:'return=representation'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
    if (!r.ok) throw Error('work_'+method+'_'+r.status);
    const rows=await r.json();
    if (!Array.isArray(rows)) throw Error('invalid_db_page');
    return rows;
  }
  async function list() {
    const result=[];
    for (;;) {
      const page=await request({work_type:'eq.tax_invoice',order:'id',offset:result.length,limit:500});
      if (!page.length) return result;
      if (result.length && result.at(-1).id>=page[0].id) throw Error('nonadvancing_page');
      result.push(...page);
    }
  }
  async function write(old,change,now) {
    const rows=old ? await request({id:'eq.'+old.id,version:'eq.'+old.version,state:'eq.'+old.state,updated_at:'eq.'+old.updated_at},
      'PATCH',{...change,version:old.version+1,updated_at:now}) : await request({},'POST',change);
    if (rows.length!==1||!rows[0]?.id) throw Error('write_conflict');
    const saved=await request({id:'eq.'+rows[0].id});
    if (saved.length!==1||saved[0].version!==rows[0].version||saved[0].state!==rows[0].state
      || saved[0].work_key!==(change.work_key||old.work_key)
      || change.priority && saved[0].priority!==change.priority
      || change.due_at && Date.parse(saved[0].due_at)!==Date.parse(change.due_at)
      || change.payload && saved[0].payload?.business_key!==change.payload.business_key) throw Error('write_readback_failed');
    return saved[0];
  }
  async function overview(candidate,now) {
    const rows=await request({work_key:'eq.'+overviewKey,order:'updated_at.desc',limit:2});
    const current=rows.find(w=>active.includes(w.state))||rows[0];
    if (!candidate) {
      if (!current||!active.includes(current.state)) return 'clear';
      await write(current,{state:'resolved',resolved_at:now,resolution_kind:'operation_readback',
        resolution_evidence:{invoice_watch_empty_at:now}},now);
      return 'clear';
    }
    if (current?.state==='open' && current.payload?.owner_triage==='critical'
      && current.payload.business_key===candidate.payload.business_key) return current.id;
    const saved=await write(current,{...candidate,last_activity_at:now,actionable_at:now,
      resolved_at:null,resolved_by:null,resolution_kind:null,snoozed_until:null},now);
    if (saved.state!=='open'||saved.payload.owner_triage!=='critical') throw Error('owner_readback_failed');
    return saved.id;
  }
  return {list,write,overview,request};
}

export async function ledger(env,rows,send=fetch) {
  const list=targets(rows), items=[];
  const url=fs.readFileSync(env.VILLAGE_FINANCE_ENV,'utf8').match(/^VILLAGE2_API_URL\s*=\s*["']?([^"'\s]+)/m)?.[1];
  if (!url||new URL(url).origin!=='https://script.google.com') throw Error('missing_gas_config');
  for (let i=0;i<list.length;i+=200) {
    const batch=list.slice(i,i+200);
    const r=await send(url,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      signal:AbortSignal.timeout(60000),body:JSON.stringify({action:'taxInvoiceWorkspace',key:getVillageGasInternalKey(env),
        tids:[...new Set(batch.map(t=>t.tradeId))],options:{targets:batch}})});
    if (!r.ok) throw Error('ledger_read_failed');
    const data=await r.json();
    if (data.success!==true||!Array.isArray(data.items)||data.items.length!==batch.length) throw Error('incomplete_ledger');
    for (const t of batch) {
      const matches=data.items.filter(x=>x.workspaceKey===t.key&&x.tradeId===t.tradeId);
      if (matches.length!==1) throw Error('ledger_key_mismatch');
      const {workspaceKey,tradeId,status,amount,proofType,issueStatus,mgtKey,missing,buyer,customerName,checkoutAt,checkinAt,depositStatus,paymentMethod,issueNote,supplyCost,tax}=matches[0];
      items.push({workspaceKey,tradeId,status,amount,proofType,issueStatus,mgtKey,missing,buyer,customerName,
        checkoutAt,checkinAt,depositStatus,paymentMethod,issueNote,supplyCost,tax,
        registered:!t.buyer&&!!buyer?.corpNum&&data.buyers?.filter(b=>b.id===buyer.corpNum&&b.name===buyer.corpName).length===1});
    }
  }
  return items;
}

function recovery(r,now) {
  const key='invoice-watch:'+digest([r.room,r.signals[0]]);
  const text=day(r.first)+' 카카오 계산서 요청입니다. 기존 발행 여부와 대상 거래를 먼저 확인하세요. 고객 요청과 거래·입금·발행처를 연결해야 합니다.';
  return {work_key:key,room_key:r.room,work_type:'tax_invoice',title:r.title,summary:text,priority:r.urgent?'urgent':'normal',
    state:'open',actionable_at:now,first_opened_at:r.first,last_activity_at:now,due_at:r.due,automation_state:'needs_human',
    source_event_keys:r.signals.map(k=>'invoice-watch:'+k),payload:{requires_human_action:true,invoice_signal_keys:r.signals,
      business_key:key,follow_up_route:'document',action_family:'invoice_issue',owner_request_summary:text,
      recommended_action:'카카오 대화와 거래 원장·발행 이력을 대조하고 발행처·금액을 확인하세요.'}};
}

export async function publish(db,rows,report,now,start) {
  const changed=[];
  for (const r of report.pending) {
    const w=rows.find(x=>x.id===r.key);
    if (r.restore) {
      const existing=await db.request({room_key:'eq.'+r.room,work_type:'eq.tax_invoice',state:'in.(open,in_progress,snoozed)'});
      if (!existing.length) changed.push((await db.write(null,recovery(r,now),now)).id);
    } else if (w && ['open','in_progress'].includes(w.state)) {
      const change={};
      if (!w.due_at && (r.repeat||Date.parse(w.first_opened_at)>=Date.parse(start))) change.due_at=r.due;
      if (r.repeat && w.priority!=='p0') change.priority='p0';
      if (Object.keys(change).length) changed.push((await db.write(w,change,now)).id);
    }
  }
  return changed;
}

export async function run({envFile,queue,output,publishLive=false,now=new Date().toISOString(),send=fetch}) {
  if (![envFile,queue,output].every(x=>x&&path.isAbsolute(x))) throw Error('absolute_paths_required');
  const dir=publishLive?output:path.join(output,'preview');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const stateFile=path.join(dir,'state.json'),healthFile=path.join(dir,'health.json'),lock=path.join(dir,'lock');
  if (fs.existsSync(lock)) {
    const owner=read(lock,null);
    if (!Number.isSafeInteger(owner?.pid)||owner.pid<=0) throw Error('invalid_lock');
    try { process.kill(owner.pid,0);return {status:'busy'}; }
    catch (err) { if(err.code!=='ESRCH') throw err; }
    fs.renameSync(lock,lock+'.interrupted.'+Date.now());
  }
  fs.writeFileSync(lock,JSON.stringify({pid:process.pid}),{flag:'wx',mode:0o600});
  let stage='config';
  try {
    const env=read(envFile,{});
    if (!env.SUPABASE_URL||!env.SUPABASE_SERVICE_ROLE_KEY) throw Error('config_missing');
    // A preview of an installed watcher starts at its current journal offsets.
    // A pre-install preview can contain stale provisional signals from earlier rule sets.
    const baseline=path.join(output,'state.json');
    const db=store(env,send),prev=read(!publishLive && fs.existsSync(baseline)?baseline:stateFile,{}),start=prev.start||now;
    stage='capture';
    const source=scan(queue,prev.source,now);
    const withdrawn=withdrawals(queue,read(path.join(output,'withdrawals.json'),[]),source.signals);
    const signals=source.signals.filter(s=>!withdrawn.has(s.key));
    stage='inbox';
    const cutoff=Date.parse(start)-30*86400000;
    const watched=new Set(prev.watched||[]);
    const select=all=>all.filter(w=>active.includes(w.state)||watched.has(w.id)||Date.parse(w.first_opened_at)>=cutoff||Date.parse(w.updated_at)>=cutoff);
    let rows=select(await db.list());
    const enabled=fs.existsSync(path.join(output,'policy.json'));
    let results;
    const compare=items=>applyProvider(reconcile({rows,items,signals,previous:prev.pending,now}),results);
    // Recheck the ledger on a new message, closure, edit or at least every 30 minutes.
    const fingerprint=digest([targets(rows),rows.map(w=>[w.id,w.version,w.state,w.updated_at]),source.signals]);
    stage='ledger';
    let snapshot=prev.snapshot,failed=false;
    if (enabled||snapshot?.fingerprint!==fingerprint||Date.parse(now)-Date.parse(snapshot.at)>=1800000) {
      try { snapshot={fingerprint,items:await ledger(env,rows,send),at:enabled?new Date().toISOString():now}; }
      catch { failed=true; snapshot=null; }
    }
    let report=compare(snapshot?.items||[]),changed=[],ownerCard=null;
    if (enabled && !snapshot) throw Error('ledger_read_failed');
    if (enabled && snapshot) {
      stage='provider';
      results=checkProvider({dir:output,envFile,rows,report,signals,snapshot,live:publishLive,changes:source.changes});
      report=compare(snapshot.items);
      if (Object.values(results).some(r=>r.error)) failed=true;
    }
    let delivery;
    if (publishLive) {
      stage='notify';
      delivery=await notifyOwner({dir,env,report,signals,now,send,error:failed?(enabled?'provider':'ledger'):''});
      stage='publish';
      changed=await publish(db,rows,report,now,start);
      if (results) changed.push(...await recordProofs(db,rows,report,now));
      if (changed.length) {
        rows=select(await db.list());
        if (!changed.every(id=>rows.some(w=>w.id===id))) throw Error('inbox_readback_failed');
        report=compare(snapshot?.items||[]);
      }
      const candidate=plan(report,now);
      if (candidate||!failed) ownerCard=await db.overview(candidate,now);
    }
    stage='save';
    const health={delivery,status:failed?(enabled?'provider_failed':'ledger_failed'):delivery?.status==='pending'?'delivery_failed':'ok',checkedAt:now,ledgerAt:snapshot?.at||null,
      latestJournal:source.latestJournal,allChatsVerified:false,withdrawn:withdrawn.size,signals:source.signals.length,tracked:rows.length,
      provider:!!results,auto:report.verified.filter(r=>r.auto).length,excluded:report.excluded?.length||0,
      ntsWaiting:report.verified.filter(r=>r.proofs?.some(p=>p.state!==304)).length,
      verified:report.verified.length,pending:report.pending.length,unlinked:report.pending.filter(x=>x.gap).length,
      repeat:report.pending.filter(x=>x.repeat).length,overdue:report.pending.filter(x=>x.overdue).length,
      changed:changed.length,ownerCard};
    save(stateFile,{start,source,snapshot,watched:[...new Set([...watched,...rows.map(w=>w.id)])],pending:report.pending});
    save(path.join(dir,'report.json'),{...health,...report,changed});
    save(healthFile,health);
    return health;
  } catch (err) {
    let delivery;
    if (publishLive && !['config','notify'].includes(stage)) {
      try { delivery=await notifyOwner({dir,env:read(envFile,{}),now,send,error:stage}); } catch {}
    }
    save(healthFile,{status:'failed',stage,checkedAt:now,allChatsVerified:false,delivery});
    throw err;
  } finally { fs.unlinkSync(lock); }
}

// Same five-minute launchd lifecycle as the booking watcher, with a separate label and lock.
function install(envFile,queueDir,outputDir) {
  if(process.platform!=='darwin'||![envFile,queueDir,outputDir].every(p=>p&&path.isAbsolute(p)))throw Error('macOS and three absolute configured paths required');
  if(!fs.statSync(envFile).isFile()||!fs.statSync(queueDir).isDirectory())throw Error('configured source unavailable');
  const label='com.village.invoice-watch',domain='gui/'+process.getuid();
  const plist=path.join(os.homedir(),'Library/LaunchAgents',label+'.plist');
  const entry=path.join(path.dirname(fileURLToPath(import.meta.url)),'run.mjs');
  const escape=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const args=[process.execPath,entry,envFile,queueDir,outputDir,'--publish'];
  fs.mkdirSync(outputDir,{recursive:true,mode:0o700});fs.mkdirSync(path.dirname(plist),{recursive:true});
  const content=`<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array>${args.map(x=>'<string>'+escape(x)+'</string>').join('')}</array><key>RunAtLoad</key><true/><key>StartInterval</key><integer>300</integer><key>ProcessType</key><string>Background</string><key>LowPriorityIO</key><true/><key>StandardOutPath</key><string>${escape(path.join(outputDir,'service.log'))}</string><key>StandardErrorPath</key><string>${escape(path.join(outputDir,'service-error.log'))}</string></dict></plist>`;
  if(fs.existsSync(plist)&&fs.readFileSync(plist,'utf8')!==content)throw Error('existing service configuration differs; preserve it and review before replacing');
  fs.writeFileSync(plist,content,{mode:0o600});execFileSync('plutil',['-lint',plist]);
  let loaded=false;try{execFileSync('launchctl',['print',domain+'/'+label],{stdio:'ignore'});loaded=true;}catch{}
  if(!loaded)execFileSync('launchctl',['bootstrap',domain,plist]);
  console.log(JSON.stringify({label,installed:true,alreadyLoaded:loaded,intervalSeconds:300,outputDir}));
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const [envFile,queue,output,flag]=process.argv.slice(2);
  if (flag==='--install') install(envFile,queue,output);
  else try {
    const health=await run({envFile,queue,output,publishLive:flag==='--publish'});
    console.log(JSON.stringify(health));
    if (health.status!=='ok') process.exitCode=1;
  } catch (err) {
    console.error(/^[a-z_0-9]+$/i.test(err.message)?err.message:'invoice_watch_failed');
    process.exitCode=1;
  }
}
