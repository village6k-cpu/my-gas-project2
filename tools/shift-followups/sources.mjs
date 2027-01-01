import {parseEnv} from 'node:util';
import {readFileSync} from 'node:fs';
import {DAY, shiftAt, validId} from './policy.mjs';

const env = file => parseEnv(readFileSync(file,'utf8'));
export function database(cfg) {
  const {NEXT_PUBLIC_SUPABASE_URL:base,SUPABASE_SERVICE_ROLE_KEY:key}=env(cfg.dashboardEnv);
  if (!key || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(base)) throw Error('대시보드 연결 설정 오류');
  return async function list(table,columns,order,filters={}) {
    const all=[];
    let total;
    for (let offset=0;;) {
      const q=new URLSearchParams({select:columns,order,...filters,offset:String(offset),limit:'500'});
      const r=await fetch(base+'/rest/v1/'+table+'?'+q,{redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{apikey:key,Authorization:'Bearer '+key,'Accept-Profile':'village',Prefer:'count=exact'}});
      if (!r.ok) throw Error('원장 조회 오류 '+table+' '+r.status);
      const count=Number(r.headers.get('content-range')?.split('/')[1]);
      const page=await r.json();
      if (!Number.isInteger(count)||!Array.isArray(page)||(total!==undefined&&count!==total)) throw Error('원장 재조회 필요 '+table);
      total=count;
      all.push(...page);
      offset+=page.length;
      if (offset===total) return all;
      if (!page.length || offset>total) throw Error('원장 일부 누락 '+table);
    }
  };
}

export async function snapshot(cfg,state,now,db=database(cfg)) {
  const shift=shiftAt(now,cfg.roster,15*60000);
  const full=state.shift?.key!==shift?.key || !state.shift;
  const tracked=Object.keys(state.cases).filter(validId);
  const recent=new Date(Math.max(state.cutoff,now-7*DAY)).toISOString();
  const fields='trade_id,customer_name,return_at,return_done,contract_status,setup_done,note_checkin,deposit_status,amount,payment_warning,return_counts,packed:packing_manifest->counts';
  const byIds=async (table,columns,order,ids,extra={})=>{
    const out=[];
    for(let n=0;n<ids.length;n+=120) {
      const part=ids.slice(n,n+120);
      out.push(...await db(table,columns,order,{...extra,trade_id:'in.('+part.join(',')+')'}));
    }
    return out;
  };
  const pending={status:'eq.active',explicit_trade_id:'not.is.null',remaining_amount:'gt.0'};
  const before={return_at:'lte.'+new Date(now).toISOString(),contract_status:'neq.취소'};
  const [recentRows,trackedRows,pendingRows,reviews]=await Promise.all([
    db('trades',fields,'trade_id',full?before:{...before,and:'(return_at.gte.'+recent+')'}),
    full?[]:byIds('trades',fields,'trade_id',tracked),
    db('payment_receipt_balances','id,explicit_trade_id','id',pending),
    db('incident_reviews','case_key,evidence_hash,state,revision','case_key,revision'),
  ]);
  if (new Set(recentRows.map(r=>r.trade_id)).size!==recentRows.length || (full&&!recentRows.length))
    throw Error('거래 조회 무결성 확인 필요');
  const trades=[...new Map([...recentRows,...trackedRows].map(r=>[r.trade_id,r])).values()];
  const ids=trades.map(t=>t.trade_id).filter(validId);
  const payFields='trade_id,billed_amount,balance,status,observed_at,review_required,contract_status,needs_projection';
  const last=new Map(reviews.map(v=>[v.case_key,v]));
  const reviewedIds=[...last.values()].filter(r=>['해결','제외'].includes(r.state)&&validId(r.case_key)).map(r=>r.case_key);
  const actorCols='trade_id,assigned_staff,revision', actorOrder='trade_id,revision.desc';
  const [accounts,events,evidence]=await Promise.all([
    full?db('payment_account_balances',payFields,'trade_id'):byIds('payment_account_balances',payFields,'trade_id',ids),
    full?db('return_ownership',actorCols,actorOrder):byIds('return_ownership',actorCols,actorOrder,ids),
    byIds('incident_evidence','trade_id,evidence_hash','trade_id',reviewedIds)
  ]);
  const actors=new Map();
  for (const e of events) {
    if (actors.has(e.trade_id)) continue;
    if (!cfg.people[e.assigned_staff]?.actor) throw Error('담당자 명부 불일치');
    actors.set(e.trade_id,e.assigned_staff);
  }
  const blocked=new Set(pendingRows.map(r=>r.explicit_trade_id));
  const money=new Map(accounts.map(a=>[a.trade_id,a]));
  if (full && !money.size) throw Error('수납 원장 조회 확인 필요');
  const reviewed=new Set(evidence.filter(e=>e.evidence_hash===last.get(e.trade_id)?.evidence_hash).map(e=>e.trade_id));
  // Only fetch item names for unreviewed exceptions, never infer items from a memo.
  const flagged=new Map(trades.filter(t=>validId(t.trade_id) && !reviewed.has(t.trade_id) &&
    Object.values(t.return_counts||{}).some(c=>c?.reportedMissing>0||c?.damaged>0||c?.lost>0))
    .map(t=>[t.trade_id,t]));
  try {
    const items=await byIds('schedule_items','trade_id,schedule_id,actual_name,name','trade_id,schedule_id',[...flagged.keys()],{removed_at:'is.null'});
    for (const item of items) {
      const t=flagged.get(item.trade_id);
      if (!t || !Object.hasOwn(t.return_counts,item.schedule_id)) continue;
      (t.itemNames??=new Map()).set(item.schedule_id,item.actual_name||item.name);
    }
  } catch { /* Missing optional labels must not hide an assignment. */ }
  return {trades,money,actors,blocked,reviewed,full};
}

// Keep the first shift assignment in the dashboard. The database serializes it
// against real inspections and manual transfers, which take precedence.
export async function saveShiftOwners(cfg, state, snap, messages, post=fetch) {
  const ids=new Set(messages.filter(m=>m.kind==='start'||m.kind==='due').flatMap(m=>m.ids));
  const missing=[...ids].filter(id=>validId(id) && !snap.actors.has(id));
  if (!missing.length) return;
  const {NEXT_PUBLIC_SUPABASE_URL:base,SUPABASE_SERVICE_ROLE_KEY:key}=env(cfg.dashboardEnv);
  if (!key || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(base)) throw Error('담당자 연결 설정 오류');
  for (const trade of missing) {
    const actor=cfg.people[state.cases[trade].owner]?.actor;
    if (!actor) throw Error('근무자 계정 연결 필요');
    const r=await post(base+'/rest/v1/rpc/record_return_inspection',{
      method:'POST',signal:AbortSignal.timeout(10000),redirect:'error',
      headers:{apikey:key,Authorization:'Bearer '+key,'Content-Profile':'village','Content-Type':'application/json'},
      body:JSON.stringify({p_trade:trade,p_actor:actor,p_source:'shift'})
    });
    if (!r.ok) throw Error('근무 배정 저장 지연');
  }
  const rows=await database(cfg)('return_ownership','trade_id,assigned_staff,revision','trade_id,revision.desc',{trade_id:'in.('+missing.join(',')+')'});
  for (const id of missing) {
    if (rows.find(r=>r.trade_id===id)?.assigned_staff!==state.cases[id].owner)
      throw Error('담당자 변경 감지, 다음 조회에서 다시 배정');
  }
}

export function slackClient(cfg) {
  const token=env(cfg.slackEnv).SLACK_BOT_TOKEN;
  if (!token) throw Error('Slack 설정 확인 필요');
  async function api(method,body={}) {
    const r=await fetch('https://slack.com/api/'+method,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/x-www-form-urlencoded; charset=utf-8'},body:new URLSearchParams(body)});
    if (!r.ok) throw Object.assign(Error('Slack '+method+' '+r.status),{rejected:r.status===429});
    const out=await r.json();
    if (!out.ok) throw Object.assign(Error('Slack '+method+' '+String(out.error).slice(0,70)),{rejected:!['internal_error','request_timeout','fatal_error'].includes(out.error)});
    return out;
  }
  let verified=false;
  const channels=new Map();
  return {
    async verify() {
      if (verified) return;
      const test=await api('auth.test');
      if (test.team_id!==cfg.team || test.user_id!==cfg.bot) throw Error('Slack 발신자 불일치');
      await Promise.all(Object.values(cfg.people).map(async p=>{
        const {user}=await api('users.info',{user:p.uid});
        if (user?.id!==p.uid || user.team_id!==cfg.team || user.real_name!==p.name || user.deleted || user.is_bot)
          throw Error('Slack 직원 매핑 불일치');
      }));
      const expected=new Map(Object.entries(cfg.people).map(([key,p])=>[p.uid,key]));
      if (expected.size!==3) throw Error('근무자·대표 계정 중복');
      let cursor='';
      do {
        const page=await api('conversations.list',{types:'im',limit:200,exclude_archived:true,cursor});
        for (const c of page.channels) {
          if (expected.has(c.user) && c.is_im && !c.is_archived && /^D[A-Z0-9]+$/.test(c.id))
            channels.set(expected.get(c.user),c.id);
        }
        cursor=page.response_metadata?.next_cursor;
      } while (cursor && channels.size<expected.size);
      verified=true;
    },
    async channel(person) {
      await this.verify();
      if (!channels.has(person)) throw Error('해당 직원의 기존 DM 확인 실패');
      return channels.get(person);
    },
    async lookup(channel,marker,since) {
      const result=await api('conversations.history',{channel,oldest:String(Math.floor(since/1000)-5),limit:50});
      return result.messages.find(m=>m.user===cfg.bot && m.text?.includes(marker))?.ts;
    },
    async post(channel,text) {
      const out=await api('chat.postMessage',{channel,text,unfurl_links:false,unfurl_media:false});
      if (out.channel!==channel || !out.ts) throw Error('DM 발송 응답 확인 필요');
      return out.ts;
    },
  };
}
