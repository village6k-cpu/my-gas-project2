import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {parseEnv} from 'node:util';
import {createHash} from 'node:crypto';
import {MIN,DAY,local,shiftAt,nextShift,evaluate} from './policy.mjs';
import {database} from './sources.mjs';

const hash=s=>createHash('sha256').update(s).digest('hex');
export async function rpc(cfg,fn,body) {
  const {NEXT_PUBLIC_SUPABASE_URL:base,SUPABASE_SERVICE_ROLE_KEY:key}=parseEnv(readFileSync(cfg.dashboardEnv,'utf8'));
  if(!key||!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(base)) throw Error('후속업무 연결 설정 오류');
  const r=await fetch(base+'/rest/v1/rpc/'+fn,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{apikey:key,authorization:'Bearer '+key,'Content-Type':'application/json','Content-Profile':'village','Accept-Profile':'village'},
    body:JSON.stringify(body)});
  if(!r.ok) throw Error('후속업무 처리 실패 '+fn+' '+r.status);
  return r.json();
}

// Treat the snapshot as an observation only. Do not copy raw conversation,
// banking or customer identifiers into alerts or the service task description.
export function signal(job,now,roster) {
  const ev=job.local_context?.turn_internal?.snapshot?.navigation?.conversation_evidence;
  const audit=job.application?.applied_audit;
  const observed=Date.parse(job.created_at);
  if(!(observed<=now)||job.superseded_by||audit?.superseded||audit?.snapshot_changed||
     !/^chat:\d{5,26}$/.test(job.room_key)||ev?.capture_integrity?.ok!==true||!Array.isArray(ev.messages))return;
  const m=ev.messages.at(-1), l=m?.layout;
  const txt=String(m?.text||'').trim().replace(/\s+/g,' ');
  if(!txt||!l||!Number.isFinite(l.left)||!Number.isFinite(l.right)||!(l.viewport_width>0))return;
  const customer=l.left>=0&&l.left<=80&&l.right<l.viewport_width-38;
  const staff=l.right>=l.viewport_width-36&&l.left>l.viewport_width*.5;
  const promise=staff&&/(확인|정리|처리|발행|발송|알아보|연락|안내|회신|보내|전달).{0,36}(드리겠|드릴게|드릴께|드릴 예정|드리도록|해드릴|하겠습니다|하겠습|할게요|보내겠습니다)/.test(txt)
    &&!/(자동응답|영업시간 외|상담 시간|순차적으로 답변|상담톡|채널 추가)/.test(txt);
  const urgent=/(도착했|앞인데|매장 앞|안 열|안열|연락이 안|전화 안|작동이? 안|고장|급해|지금 현장|촬영 중|촬영중|안 켜)/.test(txt);
  const request=customer&&!audit?.auto_reply_sent&&!job.application?.final_audit?.auto_reply_sent&&
    (urgent||/입금|송금|이체|[?？]|부탁|해주|해 주|되나요|궁금|문의|요청|연락|확인해|가능할|계산서|아직|언제|누락|불편|파손|예약하고|취소하|답변/.test(txt));
  if(!promise&&!request)return;
  const sh=shiftAt(observed,roster)||nextShift(observed,roster);
  const due=Math.min(sh.to,Math.max(sh.from,observed)+(urgent?5:promise?20:15)*MIN);
  const bank=customer&&/(입금|송금|이체).{0,15}(확인|했|드렸|했습니다|완료|했습니다)/.test(txt)&&!/계산서|발행|연장|취소/.test(txt);
  const topic=bank?'입금 대조 확인':promise?'회신 약속 확인':urgent?'긴급 현장 문의 확인':/계산서/.test(txt)?'계산서 문의 확인':'고객 답변 확인';
  // The collector sometimes repeats a snapshot with a new job id. Scope to
  // message context and day so that a later genuine request can be captured.
  const signature=ev.messages.slice(-3).map(x=>[x.message_id,x.text_hash||x.text]);
  return {p_who:null,p_key:hash(JSON.stringify([job.room_key,local(observed).slice(0,10),signature])),
    p_room:job.room_key,p_trade:null,p_title:topic,
    p_detail:local(observed)+' 수집 화면 기준 · '+(promise?'약속한 내용과 실제 안내 여부를 확인하세요.':'최신 카톡을 대조하세요. 이미 답변했으면 중복 연락하지 마세요.'),
    p_due:new Date(due).toISOString(),p_origin:promise?'promise':'channel',
    readyAt:observed+(urgent||promise?0:10*MIN)};
}

export async function capture(cfg,state,now,send=rpc) {
  const bridge=cfg.bridgeEnv||join(homedir(),'VillageMigration/20260930-windows/candidate/control/bridge.env.json');
  const queue=join(JSON.parse(readFileSync(bridge,'utf8')).QUEUE_DIR,'hermes-gateway');
  const since=state.channelSince??now-20*MIN;
  const recent=new Map();
  for(const name of readdirSync(queue)){
    if(!/^[0-9a-f]{64}\.json$/.test(name)) continue;
    const path=join(queue,name);
    if(statSync(path).mtimeMs<since)continue;
    const job=JSON.parse(readFileSync(path,'utf8'));
    const at=Date.parse(job.created_at);
    if(!(at>=since)||at>now||!job.room_key)continue;
    const prior=recent.get(job.room_key);
    if(!prior||Date.parse(prior.created_at)<at)recent.set(job.room_key,job);
  }
  for(const job of recent.values()){
    const hit=signal(job,now,cfg.roster);
    if(!hit||hit.readyAt>now)continue;
    const {readyAt,...body}=hit;
    const id=await send(cfg,'service_intake',body);
    if(!id)throw Error('카톡 후속 등록 미확인');
  }
  state.channelSince=now-20*MIN;
}

export async function deskSnapshot(cfg,rotate=true,db=database(cfg)){
  if(rotate) await rpc(cfg,'service_rotate',{});
  const [tasks,issues]=await Promise.all([
    db('service_queue','id,room,trade_id,kind,phase,lane,assigned,version,opened,next_at,deadline,priority,historical','id',
      {phase:'neq.closed',lane:'in.(staff,decision)'}),
    db('field_quality_followups','issue_id,trade_id,due_date,stage','issue_id'),
  ]);
  return {tasks,issues};
}

export function planDesk(cfg,state,shift,now,{tasks,issues},snap,sent,pending=[]){
  state.liveDesk=[];
  if(!shift||now>=shift.to||now<shift.from)return [];
  const messages=[],url=cfg.dashboard+'/follow-ups';
  const marks=state.deskMarks||={};
  const uncertain=new Set(pending.filter(r=>r.stage==='sending').map(r=>r.id));
  const known=k=>sent[marks[k]]||uncertain.has(marks[k]);
  const post=(recipient,signals,text)=>{
    const fresh=signals.filter(k=>!known(k)).sort();
    if(!fresh.length)return;
    const prev=marks[fresh[0]];
    const digest=hash(JSON.stringify([fresh,text])).slice(0,24);
    const id=(prev&&prev.startsWith(shift.key+'|desk|'+digest+'|')&&pending.some(r=>r.id===prev))
      ?prev:shift.key+'|desk|'+digest+'|'+now;
    state.liveDesk.push(id);
    for(const k of fresh)marks[k]=id;
    messages.push({recipient,id,kind:'desk',ids:[],text});
    return id;
  };
  const due=t=>!t.next_at||Date.parse(t.next_at)<=now;
  const own=tasks.filter(t=>t.lane==='decision'&&due(t));
  const staff=tasks.filter(t=>t.lane==='staff'&&t.assigned===shift.person&&due(t));
  const today=local(now).slice(0,10);
  const repairs=issues.filter(t=>t.due_date<=today||t.stage!=='촬영 재개 확인');
  const prefix=shift.key+'|';
  const firstKey=t=>prefix+t.id+'|'+(t.next_at||'');
  const signals=staff.flatMap(t=>{
    const k=firstKey(t);
    const deadline=Date.parse(t.deadline);
    return [k,...(!t.historical&&deadline<=now+10*MIN?[k+'|soon|'+deadline]:[]),
      ...(!t.historical&&deadline<=now?[k+'|late|'+deadline]:[])];
  });
  for(const r of repairs)signals.push(prefix+'repair|'+r.issue_id);
  const closing=signals.length&&now>=shift.to-20*MIN;
  const finalCheck=closing&&!known(prefix+'close');
  if(closing)signals.push(prefix+'close');
  const late=staff.filter(t=>!t.historical&&Date.parse(t.deadline)<=now).length;
  const soon=staff.filter(t=>!t.historical&&Date.parse(t.deadline)>now&&Date.parse(t.deadline)<=now+10*MIN).length;
  const bills=staff.filter(t=>t.kind==='tax_invoice').length;
  const count=new Set(staff.map(t=>t.room)).size;
  const title=now>=shift.to-20*MIN?'퇴근 전 후속업무 인계 필수':late?'기한 경과 · 즉시 처리':soon?'10분 이내 약속 확인':'근무 중 카톡·후속업무 필수';
  const outstanding=finalCheck?staff.filter(t=>eligible(t,shift)&&
    sent[marks[firstKey(t)]]<=shift.to-30*MIN).map(t=>({
      id:t.id,first:marks[firstKey(t)],deadline:t.deadline,next:t.next_at,kind:t.kind
    })):[];
  const staffId=post(shift.person,signals,['🔴 *'+title+'* · '+cfg.people[shift.person].name+'님',
    ...(outstanding.length?['*마감 기록 확인 '+outstanding.length+'건* · '+local(shift.to).slice(-5)+'까지 완료 근거 또는 다음 조치와 인계 내용을 남기십시오. 반복 누락 시에만 대표에게 보고됩니다.']:[]),
    '<'+url+'|근무 후속업무 열기> · 대화 '+count+'개 / 조치 '+staff.length+'건 · 신규 기한 경과 '+late+'건 · 임박 '+soon+'건 · 고장 확인 '+repairs.length+'건',
    ...(bills?['<'+url+'?section=invoices|계산서 '+bills+'건> · 팝빌과 원문부터 대조하십시오. 기발행 건은 재발행 금지입니다. 전달 결과까지 기록하십시오.']:[]),
    '카톡 원문을 먼저 대조하십시오. 지연 예상 시 기한 전에 고객에게 진행 상황과 다음 안내 시각을 알리십시오.',
    '기존 건은 내부 대조만 하십시오. 입금 대조는 대표 전담입니다. 미완료 건은 퇴근 전 재확인 시각과 인계 내용을 반드시 남기십시오.'].join('\n'));
  if(finalCheck&&staffId&&state.shift?.key===shift.key)
    state.shift.deskFinal={notice:staffId,items:outstanding};
  const bank=new Set(own.map(t=>t.trade_id));
  const deposits=snap.trades.filter(t=>!bank.has(t.trade_id)&&(t.return_done||t.contract_status==='반납완료')&&
    evaluate(t,snap.money.get(t.trade_id),snap.blocked.has(t.trade_id),true,null,now,cfg.settlements)?.check);
  const keys=[...own.map(t=>'owner|'+t.id+'|'+t.version),...deposits.map(t=>'reconcile|'+t.trade_id)];
  const newDeposits=deposits.filter(t=>!known('reconcile|'+t.trade_id));
  post('owner',keys,['🟠 *대표 판단·입금 대조 필요*',
    ...(own.length?['<'+url+'|대표 확인 '+own.length+'건> · 확인 후 직원이 후속 처리를 계속할 수 있도록 결과를 남겨 주세요.']:[]),
    ...(newDeposits.length?['<'+cfg.dashboard+'/payments|신규 수납 대조> · '+newDeposits.slice(0,25).map(t=>t.trade_id).join(', ')+(newDeposits.length>25?' 외 '+(newDeposits.length-25)+'건':'')+' · 미수 확정 전입니다.']:[])].join('\n'));
  for(const k of Object.keys(marks))if(!known(k)&&!state.liveDesk.includes(marks[k])||
    (sent[marks[k]]<now-10*DAY&&/^\d{4}-/.test(k)))delete marks[k];
  return messages;
}

// A responsibility is evaluated from acknowledged sends and a fresh close-time
// snapshot. A missing record is not evidence that a customer was ignored.
const WEEK=7*DAY;
function eligible(t,shift) {
  const deadline=Date.parse(t.deadline);
  return t.historical===false && t.lane==='staff' && t.assigned===shift.person &&
    ['ready','working'].includes(t.phase) && t.kind!=='payment_check' &&
    deadline>=Date.parse(t.opened) && deadline<=shift.to &&
    (!t.next_at||Date.parse(t.next_at)<=shift.to-20*MIN);
}

export function finishShift(cfg,state,shift,now,desk,sent){
  const batch=state.shift;
  if(!desk||batch?.key!==shift.key||batch.finalized||now<shift.to||now>=shift.to+15*MIN)return [];
  const {from,to,key,person}=shift;
  // One assignment at least 30 minutes before end, followed by a distinct,
  // delivered final reminder with at least 10 minutes left to correct it.
  const notified=(first,last)=>first&&last&&first!==last&&sent[first]>=from&&
    sent[first]<=to-30*MIN&&sent[last]>=to-30*MIN&&sent[last]>sent[first]&&sent[last]<=to-10*MIN;
  const open=new Map(desk.tasks.map(t=>[t.id,t]));
  const followups=[];
  for(const item of batch.deskFinal?.items||[]){
    const t=open.get(item.id);
    if(t&&eligible(t,shift)&&t.kind===item.kind&&t.deadline===item.deadline&&t.next_at===item.next&&
      notified(item.first,batch.deskFinal.notice))followups.push({id:t.id,kind:t.kind});
  }
  const returns=[];
  for(const [id,a] of Object.entries(batch.assigned)){
    const c=state.cases[id];
    if(!c||c.closed||c.old||c.help||c.at>to||c.owner!==a.noticeOwner||
       !notified(a.notice,a.final?.id)||a.final.signature!==c.signature||a.final.raw!==c.raw)continue;
    returns.push(id);
  }
  batch.finalized=true;
  const history=state.shiftReviews=(state.shiftReviews||[]).filter(r=>r.to>to-2*WEEK);
  if(history.some(r=>r.key===key&&r.person===person))return [];
  const review={person,key,to,returns,followups};
  history.push(review);
  if(!returns.length&&!followups.length)return [];
  const recent=history.filter(r=>r.person===person&&r.to>to-WEEK);
  const missed=recent.filter(r=>r.returns.length||r.followups.length);
  if(missed.length<2||recent.some(r=>r.report))return [];
  const id=review.report=key+'|repeat|'+person;
  const lines=missed.map(r=>{
    const bills=r.followups.filter(t=>t.kind==='tax_invoice').length;
    return '• '+r.key.slice(5)+' 근무 시작 · 반납 '+r.returns.length+'건 / 후속업무 '+r.followups.length+'건'+
      (bills?' (계산서 '+bills+'건 포함)':'');
  });
  return [{id,kind:'repeat',recipient:'owner',ids:[],expires:to+WEEK,text:[
    '🟠 *근무 마감 기록 반복 누락* · '+cfg.people[person].name+'님 · 최근 7일 중 '+missed.length+'회',
    ...lines,
    '배정과 마감 알림 발송 후에도 종료 시점에 처리 또는 인계 기록이 없었습니다. 실제 고객 응대 여부는 별도 확인이 필요합니다.',
    '남은 건은 근무자에게 계속 배정됩니다. <'+cfg.dashboard+'/follow-ups|후속업무 열기>'
  ].join('\n')}];
}

// Reuse an existing on-duty message. The next worker only sees work that is
// still actionable, never the previous employee's history or performance.
export function remindCarryover(state,shift,desk,events){
  const last=state.shiftReviews?.at(-1);
  if(!last||last.to>shift.from||last.to<=shift.from-WEEK)return;
  for(const m of events){
    if(m.recipient!==shift.person)continue;
    const carry=m.kind==='desk'?desk?.tasks.some(t=>eligible(t,shift)&&
        (!t.next_at||Date.parse(t.next_at)<=shift.from)&&last.followups.some(f=>f.id===t.id)):
      m.kind==='start'&&m.ids.some(id=>last.returns.includes(id));
    if(carry){
      m.text+='\n이전 근무에서 마감 기록이 남지 않은 건이 있습니다. 원문을 대조해 이미 처리한 건은 근거를 남기고, 남은 건은 우선 처리하십시오.';
      state.shift.carryShown=true;
    }
  }
}
