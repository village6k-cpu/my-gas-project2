// Only the configured, cross-checked representative's Slack DM. No channel fallback.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {day} from './capture.mjs';

const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const uuid=h=>h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32);
const label={provider:'팝빌 발행 이력',capture:'카카오 수집 기록',ledger:'계산서 원장',inbox:'계산서 업무 목록',publish:'헤이빌리 반영',save:'점검 기록'};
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
  const reported=new Set(previous.reported||[]);
  const auto=report.verified?.filter(r=>r.auto&&!reported.has(r.proofs[0].key))||[];
  const needsReview=report.pending.filter(r=>!r.waiting);
  if (report.providerChecked) {
    // Send one receipt per issue and one alert per unresolved exception.
    const overdueNts=(report.verified||[]).filter(r=>r.proofs?.some(p=>{
      if(p.state===304||p.source==='hometax'||!/^\d{14}$/.test(p.issuedAt||''))return false;
      const z=p.issuedAt, next=new Date(Date.parse(z.slice(0,4)+'-'+z.slice(4,6)+'-'+z.slice(6,8)+'T17:00:00+09:00')+86400000);
      return Date.parse(now)>=next.getTime();
    })).map(r=>({...r,reason:'국세청 전송 지연 확인'}));
    const conflicts=[...overdueNts,...needsReview.filter(r=>!r.reviewed&&(/오류|불일치|반려|충돌|팝빌 증빙 변경|후속 문서 확인|조회 누락/.test(r.reason)
      || (r.overdue||r.urgent||r.repeat)&&(r.closed||r.gap||r.paidReview||r.repeat||r.urgent)))];
    const keys=new Set(previous.conflicts||[]);
    const keyFor=r=>hash([r.key,r.reason,r.ids,r.amount,r.signals]);
    const fresh=conflicts.filter(r=>!keys.has(keyFor(r)) && (previous.conflicts ||
      !known.has(r.key)&&!r.signals.some(k=>known.has(k))));
    const next={...previous,lastSuccess:now,failure:null,conflicts:conflicts.map(keyFor),
      reported:[...reported,...auto.map(r=>r.proofs[0].key)]};
    if(auto.length) {
      const list=auto.map(r=>[r.title.replace(/[<>@\r\n]/g,' ').slice(0,38),r.ids.join(', '),r.amount.toLocaleString('ko-KR')+'원',
        r.proofs.every(p=>p.state===304)?'국세청 성공':'국세청 결과 대기'].join(' · '));
      const text=['세금계산서 자동 발행 완료 · '+auto.length+'건 · '+auto.reduce((n,r)=>n+r.amount,0).toLocaleString('ko-KR')+'원',
        ...list,...(fresh.length?['별도 증빙 판단 필요 '+fresh.length+'건',...fresh.slice(0,4).map(linesFor)]:[])].join('\n');
      return {key:hash(auto.map(r=>r.proofs[0].key).sort()),text,next};
    }
    if(!fresh.length)return {next};
    return {key:hash(fresh.map(keyFor)),text:['계산서 발행 증빙 판단 필요 · '+fresh.length+'건',
      ...fresh.slice(0,5).map(linesFor),...(overdueNts.length?['국세청 전송 결과 확인 필요']:[]),'팝빌 원본을 확인하기 전에는 재발행을 보류합니다.'].join('\n'),next};
  }
  if (auto.length) {
    const keys=auto.map(r=>r.proofs[0].key);
    const lines=auto.map(r=>[r.title.replace(/[<>@\r\n]/g,' ').slice(0,38),r.ids.join(', '),
      r.amount.toLocaleString('ko-KR')+'원',r.proofs[0].key,
      r.proofs[0].state===304?'국세청 성공':'국세청 결과 대기'].join(' · '));
    const text=['세금계산서 자동 발행 완료 · '+auto.length+'건 · '+auto.reduce((n,r)=>n+r.amount,0).toLocaleString('ko-KR')+'원',
      ...lines,'은행 입금과 거래별 수납을 확인하고 팝빌 발행 원본을 다시 조회했습니다.',
      needsReview.length?'추가 대조 '+needsReview.length+'건 · 헤이빌리 후속조치에서 확인':'대표 확인이 필요한 건은 없습니다.'].join('\n');
    return {key:hash(keys),text,next:{...previous,reported:[...reported,...keys],lastSuccess:now}};
  }
  // Do not interrupt the owner for routine incoming requests while payment is pending.
  const pending=report.providerChecked ? needsReview.filter(r=>
    (r.overdue||r.urgent||r.repeat||r.closed||r.gap||/잠금|오류|불일치|반려|충돌/.test(r.reason))) : report.pending;
  const tokens=r=>[...(r.gap||r.signals.some(k=>actionable.has(k))?[]:[r.key]),...r.signals.filter(k=>actionable.has(k)),
    ...(r.closed?['closed:'+r.key]:[]),...(r.overdue?['due:'+(r.signals[0]||r.key)]:[])];
  const repeats=new Set(previous.repeats||[]);
  const fresh=pending.filter(r=>r.repeat&&!repeats.has(r.key)||tokens(r).some(k=>!known.has(k)));
  const initial=!previous.lastSuccess;
  const daily=hour>=10 && previous.reminded!==date;
  const recovering=!!previous.failure;
  const seen=[...new Set(pending.flatMap(tokens))].sort();
  const next={reported:[...reported],seen,repeats:pending.filter(r=>r.repeat).map(r=>r.key),lastSuccess:now,reminded:daily||initial?date:previous.reminded};
  if (!recovering && (!pending.length || !initial&&!daily&&!fresh.length)) return {next};
  const rows=initial||daily?pending:fresh;
  const total=pending.length, repeat=pending.filter(r=>r.repeat).length;
  const paid=pending.filter(r=>r.paidReview);
  const summary=paid.length?'입금 확인 · 팝빌에서 일치 내역 미확인 '+paid.length+'건 · '+paid.reduce((sum,r)=>sum+r.amount,0).toLocaleString('ko-KR')+'원':'';
  const heading=recovering?'계산서 점검 재개':initial?'계산서 누락 점검 시작':daily?'계산서 미처리 점검':'계산서 요청 확인 필요';
  const text=[heading+' · 재요청 '+repeat+'건 · 대조 필요 '+total+'건',
    ...(summary?[summary]:[]),...rows.slice(0,initial?2:5).map(linesFor),
    total?'발행 여부가 확인되지 않은 후보입니다. 확인된 입금과 발행처가 일치하는 단일 거래는 자동 처리합니다.':'확인 대기 건이 없습니다.',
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
