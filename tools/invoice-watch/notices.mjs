// Only the configured, cross-checked representative's Slack DM. No channel fallback.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {day} from './capture.mjs';

const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const uuid=h=>h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32);
const label={capture:'카카오 수집 기록',ledger:'계산서 원장',inbox:'계산서 업무 목록',publish:'헤이빌리 반영',save:'점검 기록'};
const display=at=>new Date(Date.parse(at)+9*3600000).toISOString().slice(5,16).replace('T',' ');
function linesFor(row) {
  const title=row.title.replace(/[<>@\r\n]/g,' ').slice(0,50);
  const details=[row.repeat?'재요청':row.closed?'종료 후 미확인':row.gap?'업무 연결 확인':row.overdue?'기한 경과':'접수',
    title,row.ids.join(', '),row.amount?row.amount.toLocaleString('ko-KR')+'원':''].filter(Boolean);
  const when=display(row.first)+(row.repeat?' → '+display(row.latest):'');
  const room=/^chat:(\d+)$/.exec(row.room);
  return [details.join(' · '),when+' 접수 · '+row.reason,
    room?'https://business.kakao.com/space/353491/channel/_xhPMls/chats/'+room[1]:''].filter(Boolean).join('\n');
}
export function noticePlan(previous,report,signals,now,error) {
  const date=day(now);
  if (error) {
    if (previous.failure===error) return null;
    return {key:hash([error,previous.lastSuccess||date]),text:'계산서 누락 점검 장애 · '+label[error]+' 확인 실패\n완료 판단을 보류합니다. 다음 점검에서 다시 확인합니다.',
      next:{...previous,failure:error}};
  }
  const hour=new Date(Date.parse(now)+9*3600000).getUTCHours();
  const known=new Set(previous.seen||[]);
  const actionable=new Set(signals.filter(s=>s.source!=='decision').map(s=>s.key));
  const pending=report.pending;
  const tokens=r=>[...(r.gap||r.signals.some(k=>actionable.has(k))?[]:[r.key]),...r.signals.filter(k=>actionable.has(k)),
    ...(r.closed?['closed:'+r.key]:[]),...(r.overdue?['due:'+(r.signals[0]||r.key)]:[])];
  const repeats=new Set(previous.repeats||[]);
  const fresh=pending.filter(r=>r.repeat&&!repeats.has(r.key)||tokens(r).some(k=>!known.has(k)));
  const initial=!previous.lastSuccess;
  const daily=hour>=10 && previous.reminded!==date;
  const recovering=!!previous.failure;
  const seen=[...new Set(pending.flatMap(tokens))].sort();
  const next={seen,repeats:pending.filter(r=>r.repeat).map(r=>r.key),lastSuccess:now,reminded:daily||initial?date:previous.reminded};
  if (!recovering && (!pending.length || !initial&&!daily&&!fresh.length)) return {next};
  const rows=initial||daily?pending:fresh;
  const total=pending.length, repeat=pending.filter(r=>r.repeat).length;
  const heading=recovering?'계산서 점검 재개':initial?'계산서 누락 점검 시작':daily?'계산서 미처리 점검':'계산서 요청 확인 필요';
  const text=[heading+' · 재요청 '+repeat+'건 · 대조 필요 '+total+'건',
    ...rows.slice(0,initial?2:5).map(linesFor),
    total?'발행 여부가 확인되지 않은 후보입니다. 입금·사업자 자료와 기존 발행 이력을 먼저 확인해 주세요.':'확인 대기 건이 없습니다.',
    '헤이빌리 → 후속조치 → 대표 확인 / 계산서 요청','https://today-dashboard-ten.vercel.app/follow-ups'].join('\n\n');
  return {key:hash([date,heading,seen,next.repeats]),text,next};
}
export async function notifyOwner({dir,env,report,signals,now,send=fetch,error=''}) {
  const file=path.join(dir,'owner-delivery.json');
  const previous=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
  const plan=noticePlan(previous,report,signals,now,error);
  if (!plan) return {status:'unchanged'};
  function save(data) {
    fs.writeFileSync(file+'.tmp',JSON.stringify(data),{mode:0o600});
    fs.renameSync(file+'.tmp',file);
  }
  if (!plan.text) {
    save({...plan.next,receipt:previous.receipt});
    return {status:'unchanged'};
  }
  const owner=String(env.AI_WORKER_PRICING_OWNER_SLACK_USER_ID||'').trim();
  const token=env.SLACK_BOT_TOKEN;
  async function slack(method,body) {
    const r=await send('https://slack.com/api/'+method,{method:'POST',headers:{authorization:'Bearer '+token,'Content-Type':'application/json; charset=utf-8'},
      body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
    const result=await r.json();
    if(!r.ok||result.ok!==true) throw Error('slack_failed');
    return result;
  }
  try {
    if (!/^U[A-Z0-9]+$/.test(owner)||owner!==String(env.SLACK_CARD_MENTION_USER_IDS||'').trim()||!token) throw Error('owner_unverified');
    const auth=await slack('auth.test',{});
    if (!auth.team_id||!auth.user_id||auth.team_id!==env.WORK_ORCHESTRATOR_V2_SLACK_TEAM_ID
        ||auth.user_id!==env.WORK_ORCHESTRATOR_V2_SLACK_BOT_USER_ID) throw Error('bot_unverified');
    const result=await slack('chat.postMessage',{channel:owner,text:plan.text,client_msg_id:uuid(plan.key),mrkdwn:false,unfurl_links:false,unfurl_media:false});
    if (!/^D[A-Z0-9]+$/.test(result.channel)||!result.ts) throw Error('delivery_unconfirmed');
    const receipt={at:now,key:plan.key,channel:result.channel,ts:result.ts};
    fs.appendFileSync(path.join(dir,'owner-receipts.ndjson'),JSON.stringify(receipt)+'\n',{mode:0o600});
    save({...plan.next,receipt});
    return {status:'sent',ts:result.ts};
  } catch {
    save({...previous,retry:plan.key});
    return {status:'pending'};
  }
}
