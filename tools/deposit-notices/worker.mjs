// Studio Mac, independent 60s job. Never posts historical rentals at installation.
// The live SMS listener shares a journal with the fallback. No names, account
// numbers, SMS bodies or bank balances are written to disk by this worker.
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {DatabaseSync} from 'node:sqlite';

const root=join(homedir(),'Library/Application Support/Village');
const place=join(root,'deposit-notices');
const channel='C0B6WAR7R7H', team='T03EB8LSB18', smsBot='B0BA5HTH7U4';
const read=path=>readFileSync(path,'utf8');
const iso=n=>new Date(n).toISOString();
const minute=60000;

export function journal(path,now) {
  const db=new DatabaseSync(path);
  db.exec(`pragma busy_timeout=5000;
    create table if not exists activation (id integer primary key check(id=1),since integer not null);
    create table if not exists alerts (id text primary key, started integer not null,
      state text not null, ts text unique);
    create table if not exists verified_channel(id integer primary key check(id=1),workspace text not null,
      channel text not null,bot text not null);
    create table if not exists sms_activation (id integer primary key check(id=1),since integer not null);
    create table if not exists notice_links(proof text primary key,alert_id text unique not null,receipt_id text unique);`);
  db.prepare('insert or ignore into activation values (1,?)').run(now);
  return db;
}

function settings() {
  const cfg=JSON.parse(read(join(root,'shift-followups/settings.json')));
  const env=parseEnv(read(cfg.dashboardEnv));
  const token=parseEnv(read(cfg.slackEnv)).SLACK_BOT_TOKEN;
  const {NEXT_PUBLIC_SUPABASE_URL:url,SUPABASE_SERVICE_ROLE_KEY:key}=env;
  const payment=JSON.parse(read(join(root,'return-notices/payment-template.json')));
  const account=payment.body.match(/^입금 계좌: 우리은행 ([0-9-]+) /m)?.[1].replaceAll('-','');
  if(!key || cfg.team!==team || !token || !cfg.bot || !/^[0-9]{13}$/.test(account||'')
      || new URL(url).origin!=='https://tedffwpijiylklfuzkua.supabase.co') throw Error('config');
  async function rows(since) {
    // Use occurrence time for the initial cutoff, not the time the bank was imported.
    const params=new URLSearchParams({select:'id,source_id,amount,source,status,occurred_at,sender:raw->>remark1,ending:raw->>balance',
      source:'eq.bank',status:'eq.active',occurred_at:'gte.'+iso(since),order:'occurred_at,id',limit:'1000'});
    const res=await fetch(new URL('/rest/v1/payment_receipts?'+params,url),{redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{apikey:key,Authorization:'Bearer '+key,'Accept-Profile':'village',Prefer:'count=exact'}});
    if(!res.ok) throw Error('source');
    const data=await res.json();
    if(!Array.isArray(data)||String(data.length)!==res.headers.get('content-range')?.split('/')[1]) throw Error('coverage');
    return data;
  }
  async function slack(method,args={},retry=true) {
    const res=await fetch('https://slack.com/api/'+method,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/x-www-form-urlencoded; charset=utf-8'},
      body:new URLSearchParams(Object.entries(args).filter(([,v])=>v!==undefined)
        .map(([k,v])=>[k,typeof v==='object'?JSON.stringify(v):String(v)]))});
    if(res.status===429 && retry && method!=='chat.postMessage') {
      const wait=Number(res.headers.get('retry-after'));
      if(wait>0 && wait<=30) {
        await new Promise(resolve=>setTimeout(resolve,(wait+1)*1000));
        return slack(method,args,false);
      }
    }
    if(!res.ok) throw Object.assign(Error('slack '+method+' '+res.status),{rejected:res.status===429});
    const result=await res.json();
    if(!result.ok) throw Object.assign(Error('slack api'),{rejected:!['internal_error','request_timeout','fatal_error'].includes(result.error)});
    return result;
  }
  const client={
    user:cfg.bot,
    async verify({checkName=true}={}) {
      const auth=await slack('auth.test');
      if(auth.team_id!==team||auth.user_id!==cfg.bot) throw Error('sender');
      if(!checkName) return; // The pinned ID was verified at installation.
      const {channel:c}=await slack('conversations.info',{channel});
      if(c.id!==channel||c.name!=='agent-정산'||c.is_archived||!c.is_member) throw Error('channel');
    },
    async history(since) {
      const out=[];let cursor;
      do {
        const page=await slack('conversations.history',{channel,oldest:String(since/1000),limit:100,cursor});
        out.push(...page.messages);
        cursor=page.response_metadata?.next_cursor;
        if(page.has_more&&!cursor) throw Error('history');
      } while(cursor);
      return out;
    },
    async post(text,block) {
      const result=await slack('chat.postMessage',{channel,text,unfurl_links:false,unfurl_media:false,mrkdwn:false,
        blocks:[{type:'section',block_id:block,text:{type:'plain_text',text,emoji:false}}]});
      if(result.channel!==channel||!result.ts) throw Error('ack');
      return result.ts;
    }
  };
  async function reconcile() {
    const {getVillageGasInternalKey}=await import('./gasInternalKey.mjs');
    const res=await fetch('https://today-dashboard-ten.vercel.app/api/internal/payments',{
      method:'POST',headers:{'Content-Type':'application/json','x-payment-internal-key':getVillageGasInternalKey(env)},
      redirect:'error',signal:AbortSignal.timeout(40000),body:JSON.stringify({action:'bankSweep'})});
    if(!res.ok)throw Error('bank sweep');
    return res.json();
  }
  return {account,client,rows,reconcile};
}

// The immutable Slack IDs are pinned to this workspace, channel and bot.
export async function bindChannel(db,client,now) {
  await client.verify({checkName:false});
  const prior=db.prepare("select id,ts from alerts where state='confirmed' and ts is not null order by started desc limit 1").get();
  // An exact previous delivery receipt revalidates this channel without an
  // extra conversations.info request on every real-time deposit.
  const messages=prior&&Number(prior.ts)*1000>now-7*86400000?
    await client.history(Number(prior.ts)*1000-1000):[];
  if(!messages.some(m=>m.ts===prior.ts && m.user===client.user &&
    m.blocks?.some(b=>b.block_id==='bank_notice_'+prior.id))) await client.verify();
  db.prepare('insert or replace into verified_channel values(1,?,?,?)').run(team,channel,client.user);
}
async function verifyTarget(db,client) {
  const bound=db.prepare('select * from verified_channel where id=1').get();
  if(!bound) return client.verify?.();
  if(bound.workspace!==team||bound.channel!==channel||bound.bot!==client.user) throw Error('channel');
  await client.verify({checkName:false});
}

const digest=value=>createHash('sha256').update(value).digest('hex');

// Both sources carry the same KST minute, amount and balance after the
// transaction. The Mac supplies only the existing one-way SMS proof.
export function ledgerProof(r) {
  if(!/^-?\d+$/.test(String(r.ending??''))) return null;
  const kst=iso(Date.parse(r.occurred_at)+9*3600000);
  return digest(kst.slice(5,10).replace('-','/')+' '+kst.slice(11,16)+'|'+r.amount+'|'+BigInt(r.ending));
}

// Reserve a single delivery ID BEFORE touching Slack. The same journal is
// opened by the real-time listener and the independent bank poller.
function deliveryId(db,account,at,proof,receipt=null) {
  if(!proof) return receipt;
  const key=digest(account+'|'+Math.floor(at/minute)+'|'+proof);
  db.exec("begin immediate");
  try {
    const link=db.prepare("select * from notice_links where proof=? or receipt_id=? order by receipt_id=? desc limit 1")
      .get(key,receipt,receipt);
    let id=link?.alert_id;
    if(!link) {
      id=receipt||'sms_'+randomUUID();
      db.prepare("insert into notice_links values(?,?,?)").run(key,id,receipt);
    } else if(receipt&&!link.receipt_id) {
      db.prepare("update notice_links set receipt_id=? where proof=?").run(receipt,key);
    } else if(receipt&&link.receipt_id!==receipt) {
      // A second real receipt ID must survive even if two transfers returned
      // to the same balance within one minute (e.g. a withdrawal in between).
      id=receipt;
    }
    db.exec("commit");
    return id;
  } catch(e) {
    db.exec("rollback");
    throw e;
  }
}

function completed(db,id) {
  return !!db.prepare("select 1 from alerts where id=? and state in ('confirmed','sms')").get(id);
}
export function enableSMS(db,now) {
  db.prepare("insert or ignore into sms_activation values(1,?)").run(now);
  return db.prepare("select since from sms_activation where id=1").get().since;
}
export async function notifySMS({db,client,account,now},batch) {
  const since=db.prepare("select since from sms_activation where id=1").get()?.since;
  if(!since||batch.suffix!==account.slice(-6)||!Array.isArray(batch.deposits)) throw Error('config');
  const totals={confirmed:0,sms:0,known:0,errors:0};
  let verified=false;
  for(const item of batch.deposits) {
    const {at,received,amount,sender,proof}=item;
    if(!Number.isSafeInteger(at)||at%minute!==0||!Number.isSafeInteger(received)||at>received||
       received>now||at<=now-30*minute||received<since||at<Math.floor(since/minute)*minute||
       !Number.isSafeInteger(amount)||amount<=0||typeof sender!=='string'||!sender.trim()||sender.length>64||
       !/^[a-f0-9]{64}$/.test(proof)) continue;
    const id=deliveryId(db,account,at,proof);
    if(completed(db,id)) {totals.known++;continue;}
    if(!verified) {await verifyTarget(db,client);verified=true;}
    const r={amount,sender,occurred_at:iso(at)};
    try {
      const text=formatDeposit(r,'입금 문자');
      totals[await deliver(db,client,id,text,at-10*minute,now,r)]++;
    } catch {totals.errors++;}
  }
  if(totals.errors) throw Error('review');
  return totals;
}

const safeName=name=>String(name||'').replace(/[^가-힣ㄱ-ㅎㅏ-ㅣa-zA-Z0-9㈜(). _-]/g,' ')
  .replace(/\d(?:[ .-]*\d){5,}/g,'***').replace(/\s+/g,' ').trim().slice(0,32)||'입금자 미상';
export function formatDeposit(r,source='사업자 계좌') {
  const kst=iso(Date.parse(r.occurred_at)+9*3600000).slice(0,16).replace('T',' ');
  return '💰 입금 '+r.amount.toLocaleString('ko-KR')+'원 — '+safeName(r.sender)+'\n'+kst+' KST · '+source;
}
function sameSMS(r,m) {
  if(m.bot_id!==smsBot||!m.text?.includes('SMS속보')||
     Math.abs(Number(m.ts)*1000-Date.parse(r.occurred_at))>10*minute) return false;
  const match=m.text.match(/입금 ([\d,]+)원\*?\s*—\s*([^\n]+)/);
  if(!match||Number(match[1].replaceAll(',',''))!==r.amount) return false;
  const sms=safeName(match[2]).replaceAll(' ',''), bank=safeName(r.sender).replaceAll(' ','');
  // The bank SMS can shorten a 9-character sender to the first 7 characters.
  return sms===bank || (sms.length===7 && bank.startsWith(sms) &&
    Math.abs(Number(m.ts)*1000-Date.parse(r.occurred_at))<=minute);
}

export async function deliver(db,client,id,text,since,now,r=null) {
  const block='bank_notice_'+id;
  const prev=db.prepare('select * from alerts where id=?').get(id);
  if(prev?.state==='confirmed'||prev?.state==='sms') return 'known';
  const history=await client.history(since);
  function find(list) {
    return list.find(m=>m.user===client.user && m.blocks?.some(b=>b.block_id===block &&
      (b.text?.text?.replace(/^:moneybag:/,'💰')===text ||
       // Name and label can differ across sources. A reserved, unique block
       // in this channel from this bot recovers either acknowledgement.
       (prev && (!prev.ts||prev.ts===m.ts) && db.prepare('select 1 from notice_links where alert_id=?').get(id)))));
  }
  function confirm(ts) {
    db.prepare("insert into alerts values(?,?,'confirmed',?) on conflict(id) do update set state='confirmed',ts=excluded.ts")
      .run(id,now,ts);
    return 'confirmed';
  }
  const found=find(history);
  if(found) return confirm(found.ts);
  // An uncertain acknowledgement is never permission to send twice.
  if(prev) throw Error('verify');
  if(r) for(const m of history) {
    if(sameSMS(r,m)&&db.prepare("insert or ignore into alerts values(?,?,'sms',?)").run(id,now,m.ts).changes) return 'sms';
  }
  if(!db.prepare("insert or ignore into alerts values(?,?,'sending',null)").run(id,now).changes) {
    if(completed(db,id)) return 'known';
    throw Error('verify');
  }
  let ts;
  try { ts=await client.post(text,block); }
  catch(e) {
    if(e.rejected) db.prepare("delete from alerts where id=? and state='sending'").run(id);
    throw e;
  }
  db.prepare("update alerts set state='accepted',ts=? where id=? and state='sending'").run(ts,id);
  if(find(await client.history(now-2*minute))?.ts!==ts) throw Error('verify');
  return confirm(ts);
}

export async function run({db,client,rows,account,now}) {
  const since=db.prepare('select since from activation where id=1').get().since;
  const start=Math.max(since,now-7*86400000);
  const results={confirmed:0,sms:0,known:0,errors:0};
  let verified=false;
  for(const r of await rows(start)) {
    const at=Date.parse(r.occurred_at);
    if(r.source!=='bank'||r.status!=='active'||!r.source_id?.startsWith('0020:'+account+':')
        || !(at>=start&&at<=now) || !Number.isSafeInteger(r.amount)||r.amount<=0) continue;
    if(!/^[a-f0-9-]{36}$/.test(r.id)) throw Error('receipt');
    const id=deliveryId(db,account,at,ledgerProof(r),r.id);
    if(completed(db,id))continue;
    if(!verified) {await verifyTarget(db,client);verified=true;}
    try {results[await deliver(db,client,id,formatDeposit(r),at-10*minute,now,r)]++;}
    catch {results.errors++;}
  }
  if(results.errors) throw Error('review');
  return results;
}

// Retry independently of the Slack delivery result. The bank bridge normally
// reconciles on import. This recovers missing projections and changed bookings.
export async function retryBank(db,now,reconcile) {
  db.exec('create table if not exists bank_health (id integer primary key check(id=1),checked integer,matched integer,pending integer)');
  const prior=db.prepare('select * from bank_health where id=1').get();
  if(prior&&prior.pending===0&&prior.checked>now-5*minute)return prior;
  const r=await reconcile();
  if(r?.success!==true||r.enabled!==true||!Number.isSafeInteger(r.matched)||!Number.isSafeInteger(r.pending))throw Error('bank sweep');
  db.prepare('insert or replace into bank_health values(1,?,?,?)').run(now,r.matched,r.pending);
  return {checked:now,matched:r.matched,pending:r.pending};
}

async function main(mode) {
  process.umask(0o077);
  const env=settings(),now=Date.now();
  if(mode==='preview') {
    await env.client.verify({checkName:false});
    const rows=await env.rows(now-28*86400000);
    const real=rows.filter(r=>r.source_id.startsWith('0020:'+env.account+':'));
    if(!real.length||!real.every(r=>r.sender&&Number.isSafeInteger(r.amount)&&r.amount>0)) throw Error('sample');
    await env.client.history(now-minute);
    console.log(JSON.stringify({verified:true,bankRows:real.length}));return;
  }
  if(mode==='enable-sms'||mode==='sms') {
    const db=journal(join(place,'receipts.sqlite'),now);
    try {
      if(mode==='enable-sms') {
        await bindChannel(db,env.client,now);
        // Link previously delivered bank rows without replaying them.
        const since=db.prepare("select since from activation where id=1").get().since;
        for(const r of await env.rows(Math.max(since,now-30*minute))) {
          if(r.source_id?.startsWith('0020:'+env.account+':')&&completed(db,r.id))
            deliveryId(db,env.account,Date.parse(r.occurred_at),ledgerProof(r),r.id);
        }
        console.log(JSON.stringify({smsSince:iso(enableSMS(db,Date.now()))}));
      } else {
        const input=JSON.parse(read(0));
        const result=await notifySMS({...env,db,now},input);
        console.log(JSON.stringify(result));
      }
    } finally { db.close(); }
    return;
  }
  if(mode!=='tick') throw Error('mode');
  const db=journal(join(place,'receipts.sqlite'),now);
  const result={at:iso(now),since:iso(db.prepare('select since from activation').get().since)};
  try {
    const [alert,bank]=await Promise.allSettled([run({...env,now,db}),retryBank(db,now,env.reconcile)]);
    if(bank.status==='fulfilled')result.bank=bank.value;
    if(alert.status==='fulfilled')Object.assign(result,alert.value);
    if(alert.status==='rejected')throw alert.reason;
    if(bank.status==='rejected')throw bank.reason;
  }
  catch(e) {result.errors=1;throw e;}
  finally {
    db.close();
    writeFileSync(join(place,'status.tmp'),JSON.stringify(result));
    renameSync(join(place,'status.tmp'),join(place,'status.json'));
  }
}
export {settings};
if(process.argv[1] && realpathSync(process.argv[1])===fileURLToPath(import.meta.url)) main(process.argv[2]).catch(e=>{
  const reason=/^(slack [a-z.]+ [0-9]+|slack api|coverage|sender|source|channel|config|sample|review|history)$/.test(e.message)?e.message:'runtime';
  console.error(iso(Date.now()),'계좌 알림 실행 또는 수신 확인 필요',reason);process.exitCode=1;
});
