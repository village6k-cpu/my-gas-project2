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
  const fields='trade_id,return_at,return_done,contract_status,setup_done,note_checkin,deposit_status,amount,payment_warning,return_counts,packed:packing_manifest->counts';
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
  const actorCols='trade_id,actor,created_at,version', actorOrder='trade_id,version';
  const [accounts,events,evidence]=await Promise.all([
    full?db('payment_account_balances',payFields,'trade_id'):byIds('payment_account_balances',payFields,'trade_id',ids),
    full?db('packing_audit',actorCols,actorOrder,{action:'eq.receive'}):byIds('packing_audit',actorCols,actorOrder,ids,{action:'eq.receive'}),
    byIds('incident_evidence','trade_id,evidence_hash','trade_id',reviewedIds)
  ]);
  const actors=new Map();
  for (const e of events) {
    const person=Object.keys(cfg.people).find(k=>k!=='owner' && cfg.people[k].actor===e.actor);
    if (person && !actors.has(e.trade_id)) actors.set(e.trade_id,person);
  }
  const blocked=new Set(pendingRows.map(r=>r.explicit_trade_id));
  const money=new Map(accounts.map(a=>[a.trade_id,a]));
  if (full && (!money.size||!events.length)) throw Error('수납 또는 검수 원장 조회 확인 필요');
  const reviewed=new Set(evidence.filter(e=>e.evidence_hash===last.get(e.trade_id)?.evidence_hash).map(e=>e.trade_id));
  return {trades,money,actors,blocked,reviewed,full};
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
