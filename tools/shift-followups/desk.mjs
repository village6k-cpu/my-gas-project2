import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {parseEnv} from 'node:util';
import {createHash} from 'node:crypto';
import {MIN,DAY,local,shiftAt,nextShift,validId} from './policy.mjs';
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
const awaitsCustomer=txt=>/(알려|보내|말씀해|회신해|전달해)\s*주시면[^.!?]{0,30}(확인|안내|처리|발행|전달)(하겠|해 드리겠|드리겠)/.test(txt)
    && !/(오늘|내일|까지|\d+시|먼저|별도|추가로|고 다시|후 다시)/.test(txt);

// Strip only courtesy phrases. A real request later in the same message wins.
function informational(text){
  const t=normal(text);
  const simple=t.replace(/[~!.😊🙏ㅋㅎ^^,]/gu,'');
  if(/^장비(?:를)?반납(?:완료|및)?요청하신자리에(?:옮겨두었습니다|두었습니다|놓았습니다)(?:감사합니다)?$/.test(simple))return true;
  return /^(?:고생많으셨습니다|감사합니다|올한해감사드렸습니다|올한해고생하셨습니다)*(?:(?:20\d\d년|올해|내년|새해)(?:도|에도|에)?)잘부탁드(?:리겠습니다|립니다|려요)(?:평안한연휴보내세요|새해복많이받으세요|감사합니다)*$/.test(simple);
}
const conditionalReturn=text=>/^반납(?:메시지|문자)?확인했습니다[.!]*장비상태를?확인한뒤이상이있으면연락드리겠습니다[.!]*$/.test(normal(text));
const evidence=j=>j.local_context?.turn_internal?.snapshot?.navigation?.conversation_evidence;
const outgoing=m=>m?.layout?.viewport_width>0 && m.layout.left>80 &&
  m.layout.right>=m.layout.viewport_width-36 && m.layout.right<=m.layout.viewport_width;
const normal=s=>String(s||'').normalize('NFC').replace(/\s+/g,'');
const edge=ms=>ms.slice(-3).map(m=>[outgoing(m),m.text_hash||hash(normal(m.text))]);
const legacyKey=(j,at)=>hash(JSON.stringify([j.room_key,local(at).slice(0,10),
  evidence(j).messages.slice(-3).map(m=>[m.message_id,m.text_hash||m.text])]));

// Match the actual failed event, not just the most recent message in the room.
// A customer's quote of a staff message or a missing snapshot is not proof.
function isOurPreview(evt,j){
  const ev=evidence(j);
  if(!evt?.customerName||evt.roomKey!==j.room_key||ev?.hint_matched!==true)return false;
  const preview=normal(evt.previewText).replace(/(?:오전|오후)\d{1,2}:\d{2}$/,'').replace(/[…\.]+$/,'');
  const prefix=normal(evt.customerName);
  const at=preview.indexOf(prefix);
  if(at<0||at>6)return false;
  const body=preview.slice(at+prefix.length);
  if(body.length<24||!body.slice(0,50).includes('빌리지입니다'))return false;
  const matches=ev.messages.filter(m=>normal(m.text).startsWith(body));
  return matches.length===1&&outgoing(matches[0]);
}
export function reviewObservations(rows,jobs,events){
  const result=[],seen=new Map();
  for(const row of [...rows].sort((a,b)=>Date.parse(a.opened)-Date.parse(b.opened))){
    if(!row.source)continue;
    const samples=jobs.filter(j=>j.room_key===row.room&&evidence(j)?.capture_integrity?.ok===true&&
      Array.isArray(evidence(j).messages)&&evidence(j).messages.length&&!j.application?.applied_audit?.snapshot_changed);
    let reason;
    if(row.origin==='work'){
      const evt=events.get(row.source.replace(/^capture-reconciliation:/,''));
      if(samples.some(j=>Date.parse(j.created_at)>=Date.parse(row.opened)&&isOurPreview(evt,j)))reason='outgoing';
    }else{
      const sample=samples.find(j=>row.source===row.origin+':'+legacyKey(j,Date.parse(j.created_at)));
      if(!sample)continue;
      const ms=evidence(sample).messages,m=ms.at(-1);
      const sig=JSON.stringify(edge(ms)),key=hash(row.room+row.origin+sig);
      if(row.origin==='promise'&&outgoing(m)&&awaitsCustomer(m.text))reason='conditional';
      if(row.origin==='channel'&&!outgoing(m)&&informational(m.text))reason='notice';
      if(row.origin==='promise'&&outgoing(m)&&conditionalReturn(m.text))reason='conditional_return';
      const promise=row.origin==='promise'&&outgoing(m)&&/^아직예약이확정되지않았습니다[.!]*장비와일정을확인한뒤확정여부를안내드리겠습니다[.!]*$/.test(normal(m.text));
      if((promise||row.origin==='channel'&&!outgoing(m))&&ms.length>=3){
        const answered=samples.some(j=>{
          if(Date.parse(j.created_at)<Date.parse(sample.created_at))return false;
          const seq=evidence(j).messages;
          const i=seq.findIndex((_,n)=>n>=2&&JSON.stringify(edge(seq.slice(n-2,n+1)))===sig);
          const response=seq[i+1];
          if(promise)return i>=0&&outgoing(response)&&/^(?:네,?)?(?:위건|해당건|요청하신일정)?(?:잡아드렸습니다|예약확정했습니다|예약확정되었습니다|예약해드렸습니다)[.!~]*$/.test(normal(response.text));
          return i>=0&&outgoing(response)&&normal(response.text).length>=4&&
            !/자동응답|영업시간 외|순차적으로 답변|상담 시간|채널 추가/.test(response.text);
        });
        if(answered)reason=promise?'confirmed_reply':'answered';
      }
      if(ms.length>=3&&seen.has(key)&&!samples.some(j=>Date.parse(j.created_at)>seen.get(key)&&
         Date.parse(j.created_at)<Date.parse(sample.created_at)&&JSON.stringify(edge(evidence(j).messages))!==sig))reason='replay';
      if(!reason)seen.set(key,Date.parse(sample.created_at));
    }
    if(reason)result.push({p_id:row.id,p_version:row.version,p_source:row.source,p_reason:reason});
  }
  return result;
}
export async function reconcile(cfg,queue,jobs,send=rpc,db=database(cfg)){
  const rows=await db('service_observations','id,room,origin,source,version,opened','id');
  const wanted=new Set(rows.filter(r=>r.origin==='work'&&r.source).map(r=>r.source.split(':').at(-1)));
  const events=new Map();
  if(wanted.size){
    for(const line of readFileSync(join(queue,'..','jobs.ndjson'),'utf8').split('\n')){
      if(!line.includes('previewText'))continue;
      let e;
      try{e=JSON.parse(line);}catch{continue;}
      if(wanted.has(e.jobId))events.set(e.jobId,e);
    }
  }
  const changes=reviewObservations(rows,jobs,events);
  for(const body of changes)await send(cfg,'service_observe',body);
  return changes.length;
}
// Keep the intake title stable: the database uses it to route and deduplicate.
// Only store a fixed action, never the customer's message or a payment reference.
const topics=[
  [/스트랩/,'스트랩 포함 여부 답변'],[/견적/,'견적 요청 확인 후 답변'],
  [/연장/,'연장 가능 여부 확인 후 답변'],[/취소/,'취소 요청 확인 후 답변'],
  [/영수증/,'영수증 요청 확인 후 답변'],[/반납/,'반납 문의 답변'],
  [/픽업|수령|반출/,'수령 문의 답변'],[/가능|재고/,'대여 가능 여부 확인 후 답변'],
  [/요금|금액|가격/,'대여료 확인 후 답변'],[/예약|일정/,'예약 문의 답변'],
];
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
  const conditional=awaitsCustomer(txt);
  const promise=staff&&!conditional&&!conditionalReturn(txt)&&/(확인|정리|처리|발행|발송|알아보|연락|안내|회신|보내|전달).{0,36}(드리겠|드릴게|드릴께|드릴 예정|드리도록|해드릴|하겠습니다|하겠습|할게요|보내겠습니다)/.test(txt)
    &&!/(자동응답|영업시간 외|상담 시간|순차적으로 답변|상담톡|채널 추가)/.test(txt);
  const urgent=/(도착했|앞인데|매장 앞|안 열|안열|연락이 안|전화 안|작동이? 안|고장|급해|지금 현장|촬영 중|촬영중|안 켜)/.test(txt);
  const request=customer&&!informational(txt)&&!audit?.auto_reply_sent&&!job.application?.final_audit?.auto_reply_sent&&
    (urgent||/입금|송금|이체|[?？]|부탁|해주|해 주|보내\s*주세요|되나요|궁금|문의|요청|연락|확인해|가능할|계산서|아직|언제|누락|불편|파손|예약하고|취소하|답변/.test(txt));
  if(!promise&&!request)return;
  const sh=shiftAt(observed,roster)||nextShift(observed,roster);
  const due=Math.min(sh.to,Math.max(sh.from,observed)+(urgent?5:promise?20:15)*MIN);
  const bank=customer&&/(입금|송금|이체).{0,15}(확인|했|드렸|했습니다|완료|했습니다)/.test(txt)&&!/계산서|발행|연장|취소/.test(txt);
  const topic=bank?'입금 대조 확인':promise?'회신 약속 확인':urgent?'긴급 현장 문의 확인':/계산서/.test(txt)?'계산서 문의 확인':'고객 답변 확인';
  // The collector sometimes repeats a snapshot with a new job id. Scope to
  // message context and day so that a later genuine request can be captured.
  const subject=topic==='고객 답변 확인'&&topics.find(([pattern])=>pattern.test(txt))?.[1];
  const signature=ev.messages.slice(-3).map(x=>[x.message_id,x.text_hash||x.text]);
  return {p_who:null,p_key:hash(JSON.stringify([job.room_key,local(observed).slice(0,10),signature])),
    p_room:job.room_key,p_trade:null,p_title:topic,
    p_detail:local(observed)+' 수집 화면 기준 · '+(subject?subject+' · ':'')+(promise?'약속한 내용과 실제 안내 여부를 확인하세요.':'최신 카톡을 대조하세요. 이미 답변했으면 중복 연락하지 마세요.'),
    p_due:new Date(due).toISOString(),p_origin:promise?'promise':'channel',
    readyAt:observed+(urgent||promise?0:10*MIN)};
}

export async function capture(cfg,state,now,send=rpc) {
  const bridge=cfg.bridgeEnv||join(homedir(),'VillageMigration/20260930-windows/candidate/control/bridge.env.json');
  const queue=join(JSON.parse(readFileSync(bridge,'utf8')).QUEUE_DIR,'hermes-gateway');
  const since=state.channelSince??now-20*MIN;
  const recent=new Map(),history=[];
  const review=send===rpc&&(!state.lastEvidence||state.lastEvidence<=now-5*MIN);
  const turns=state.turnHashes||={};
  for(const name of readdirSync(queue)){
    if(!/^[0-9a-f]{64}\.json$/.test(name)) continue;
    const path=join(queue,name);
    if(statSync(path).mtimeMs<(review?now-8*DAY:since))continue;
    const job=JSON.parse(readFileSync(path,'utf8'));
    const at=Date.parse(job.created_at);
    if(!(at<=now)||!job.room_key)continue;
    if(review&&at>=now-8*DAY&&evidence(job)?.capture_integrity?.ok){
      // Keep only the message evidence for this pass. Never persist raw bodies.
      history.push({created_at:job.created_at,room_key:job.room_key,
       local_context:{turn_internal:{snapshot:{navigation:{conversation_evidence:evidence(job)}}}},
       application:{applied_audit:job.application?.applied_audit}});
    }
    if(at<since)continue;
    const prior=recent.get(job.room_key);
    if(!prior||Date.parse(prior.created_at)<at)recent.set(job.room_key,job);
  }
  for(const job of recent.values()){
    const ms=evidence(job)?.messages,room=hash(job.room_key);
    if(!Array.isArray(ms)||!ms.length||evidence(job).capture_integrity?.ok!==true)continue;
    const context=hash(JSON.stringify(edge(ms)));
    const prev=turns[room];
    if(prev&&prev.context!==context)delete turns[room];
    const hit=signal(job,now,cfg.roster);
    if(prev?.context===context&&ms.length>=3&&now-prev.at<7*DAY)continue;
    if(!hit||hit.readyAt>now)continue;
    const {readyAt,...body}=hit;
    const id=await send(cfg,'service_intake',body);
    if(!id)throw Error('카톡 후속 등록 미확인');
    turns[room]={context,at:now};
  }
  for(const [key,item] of Object.entries(turns))if(item.at<now-7*DAY)delete turns[key];
  state.channelSince=now-20*MIN;
  if(review){await reconcile(cfg,queue,history,send);state.lastEvidence=now;}
}

export async function deskSnapshot(cfg,rotate=true,db=database(cfg)){
  if(rotate) await rpc(cfg,'service_rotate',{});
  const [tasks,issues]=await Promise.all([
    db('service_queue','id,room,trade_id,kind,title,detail,phase,lane,assigned,version,opened,next_at,deadline,priority,historical','id',
      {phase:'neq.closed',lane:'in.(staff,decision)'}),
    db('field_quality_followups','issue_id,trade_id,due_date,stage','issue_id'),
  ]);
  // Only look up the names of linked trades, never choose a customer by amount.
  const all=[...tasks,...issues],ids=[...new Set(all.map(t=>t.trade_id).filter(validId))];
  const byTrade=new Map();
  for(let i=0;i<ids.length;i+=120){
    try{
      const part=await db('trades','trade_id,customer_name','trade_id',{trade_id:'in.('+ids.slice(i,i+120).join(',')+')'});
      for(const t of part)byTrade.set(t.trade_id,t.customer_name);
    }catch{ /* Keep the verified trade number if the name lookup is unavailable. */ }
  }
  for(const t of all)t.customer=byTrade.get(t.trade_id);
  return {tasks,issues};
}

// A Slack link label is plain text. Exclude contact details, mentions and free-form notes.
const compact=s=>String(s||'').normalize('NFC')
  .replace(/https?:\/\/\S+|www\.\S+|\S+@\S+|<[^>]*>|(?:\+?\d[ .()-]*){8,}/gi,' ')
  .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e|<>@&*~_`]/gu,' ').replace(/\s+/g,' ').trim();
function roomNames(cfg,rows){
  const names=new Map(),wanted=new Set(rows.map(t=>t.room).filter(k=>/^chat:\d{5,26}$/.test(k)));
  if(!wanted.size)return names;
  try {
    const bridge=cfg.bridgeEnv||join(homedir(),'VillageMigration/20260930-windows/candidate/control/bridge.env.json');
    const dir=JSON.parse(readFileSync(bridge,'utf8')).QUEUE_DIR;
    for(const line of readFileSync(join(dir,'jobs.ndjson'),'utf8').split('\n').reverse()){
      if(!line.includes('customerName'))continue;
      let e;
      try{e=JSON.parse(line);}catch{continue;}
      if(!wanted.has(e.roomKey))continue;
      const name=compact(e.customerName).split(/[（(]/)[0].trim();
      if(name)names.set(e.roomKey,name.slice(0,24));
      wanted.delete(e.roomKey);
      if(!wanted.size)break;
    }
  } catch { /* A missing local capture cannot suppress a live assignment. */ }
  return names;
}
const linkId=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function actionLabel(t,names){
  const name=compact(t.customer).split(/[（(]/)[0].trim().slice(0,24)||names.get(t.room);
  const tid=validId(t.trade_id)?t.trade_id:'';
  let title=compact(t.title)
    .replace(/(?:\([^()]*\))?\s*대화 처리 누락 확인$/,' · 카톡 예약·변경 요청 확인')
    .replace(/Hermes 결과 확인 필요/gi,'카톡 답변 확인')
    .replace(/스케줄 결과 사장 확인 필요/g,'예약 등록 여부 확인')
    .replace(/^카톡 확답 · 실제 예약 등록 확인 필요$/,'확답한 예약이 등록됐는지 확인')
    .replace(/^회신 약속 확인$/,'약속한 답변 보내기')
    .replace(/^입금 대조 확인$/,'입금 내역과 예약 대조')
    .replace(/^계산서 문의 확인$/,'계산서 발행 여부 확인 후 답변')
    .replace(/^긴급 현장 문의 확인$/,'긴급 현장 문의 답변');
  if(title==='고객 답변 확인')title=topics.find(([,label])=>t.detail?.includes(' · '+label+' · '))?.[1]||'미답변 카톡 확인 후 답변';
  if(t.issue_id)title='고장 후속 확인 · '+compact(t.stage);
  if(!title)title=({tax_invoice:'계산서 발행 여부 확인',payment_check:'입금 확인',reply_needed:'카톡 답변'})[t.kind]||'처리 내역 확인';
  // Curated titles often already start with the full customer name. The chat nickname may differ.
  const named=/^[가-힣A-Za-z]{2,10} · /.test(title)&&!/^(입금|고장|계산서|예약|카톡|장비|반납|검수) /.test(title);
  const who=named||(name&&title.includes(name))?'':name||(tid?(title.includes(tid)?'':tid):/^chat:/.test(t.room)?'카톡 표시명 미확인':'');
  return (who?who+' · ':'')+title.slice(0,65);
}
function linkRow(url,t,names){
  const id=t.issue_id||t.id;
  if(!linkId.test(id))return '';
  return '• <'+url+'?'+(t.issue_id?'repair':'task')+'='+id+'|'+actionLabel(t,names)+'>';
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
  const own=tasks.filter(t=>t.lane==='decision'&&t.phase!=='closed'&&due(t)&&!known('owner|'+t.id+'|'+t.version));
  const staff=tasks.filter(t=>t.lane==='staff'&&t.phase!=='closed'&&t.assigned===shift.person&&due(t)&&(!t.historical||t.next_at||t.phase==='working'));
  const today=local(now).slice(0,10);
  const repairs=issues.filter(t=>t.due_date<=today||t.stage!=='촬영 재개 확인');
  const prefix=shift.key+'|';
  const firstKey=t=>prefix+t.id+'|'+(t.next_at||'');
  // A deadline crossing is not an assignment. Track first deliveries per task
  // and retry only undelivered receipts, including after a process restart.
  const fresh=staff.filter(t=>!known(firstKey(t)));
  const repairKey=r=>prefix+'repair|'+r.issue_id;
  const newRepairs=repairs.filter(r=>!known(repairKey(r)));
  const finalCheck=now>=shift.to-20*MIN&&!known(prefix+'close')&&!!(staff.length||repairs.length);
  const last=Math.max(0,...Object.entries(marks).filter(([k])=>k.startsWith(prefix)).map(([,id])=>sent[id]||0));
  const immediate=newRepairs.length||fresh.some(t=>['p0','urgent'].includes(t.priority)||
    t.kind==='payment_check'||t.next_at||Date.parse(t.deadline)<=now+5*MIN);
  const notify=finalCheck||immediate||now-last>=15*MIN;
  const batch=finalCheck?staff:fresh;
  const checks=finalCheck?repairs:newRepairs;
  const names=roomNames(cfg,[...own,...(notify?batch:[])]);
  const outstanding=finalCheck?staff.filter(t=>eligible(t,shift)&&
    sent[marks[firstKey(t)]]<=shift.to-30*MIN).map(t=>({
      id:t.id,first:marks[firstKey(t)],deadline:t.deadline,next:t.next_at,kind:t.kind
    })):[];
  // Keep one DM for normal shifts. A large batch has a receipt per part so
  // retrying one part cannot repeat another or charge staff for a failed send.
  const sendRows=(rows,owner=false)=>{
    const key=t=>owner?'owner|'+t.id+'|'+t.version:t.issue_id?repairKey(t):firstKey(t);
    const closeKey=t=>prefix+'close|'+key(t);
    const parts=[];
    let part=[],size=0;
    for(const t of rows){
      if(!owner&&finalCheck&&known(closeKey(t)))continue;
      const line=linkRow(url,t,names);
      if(part.length&&size+line.length>3300){parts.push(part);part=[];size=0;}
      part.push({t,line});size+=line.length+1;
    }
    if(part.length)parts.push(part);
    for(const [i,chunk] of parts.entries()){
      const items=chunk.map(r=>r.t),lines=chunk.map(r=>r.line).filter(Boolean);
      const signals=items.map(key);
      const pages=parts.length>1?' ('+(i+1)+'/'+parts.length+')':'';
      if(owner){
        post('owner',signals,['🟠 *대표 판단 필요* · '+items.length+'건'+pages,...lines,
          ...(!lines.length?['<'+url+'?section=decision|대표 확인>']:[])].join('\n'));
        continue;
      }
      if(finalCheck)signals.push(...items.map(closeKey));
      const count=new Set(items.filter(t=>!t.issue_id).map(t=>t.room)).size;
      const summary=[];
      for(const [name,pred] of [
        ['입금 확인',t=>t.kind==='payment_check'],['계산서',t=>t.kind==='tax_invoice'],
        ['카톡 답변',t=>t.kind==='reply_needed'],['예약·장비 등',t=>!t.issue_id&&!['payment_check','tax_invoice','reply_needed'].includes(t.kind)],
        ['고장 확인',t=>!!t.issue_id]
      ]){
        const n=items.filter(pred).length;
        if(n)summary.push(name+' '+n+'건');
      }
      const title=finalCheck?'퇴근 전 남은 일 확인':last?'새로 확인할 일':'근무 시작 · 할 일 확인';
      const remaining=outstanding.filter(r=>items.some(t=>t.id===r.id));
      const staffId=post(shift.person,signals,[
        '*'+title+'* · '+cfg.people[shift.person].name+'님'+(count?' · 대화 '+count+'개':'')+pages,
        ...(items.length===1&&lines.length?[]:[summary.join(' · ')]),
        ...lines,
        ...(!lines.length?['<'+url+'|헤이빌리에서 확인하기>']:[]),
        ...(remaining.length?['마감 기록 확인 '+remaining.length+'건 · '+local(shift.to).slice(-5)+'까지']:[]),
        ...(finalCheck?['끝내지 못한 일은 ‘기타 처리 → 다음 근무 인계’로 남겨 주세요.']:[])
      ].join('\n'));
      if(finalCheck&&staffId&&state.shift?.key===shift.key){
        const final=state.shift.deskFinal||={items:[]};
        final.items=final.items.filter(r=>!items.some(t=>t.id===r.id));
        final.items.push(...remaining.map(r=>({...r,notice:staffId})));
      }
    }
  };
  if(notify)sendRows([...batch,...checks]);
  sendRows(own,true);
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
    ['ready','working'].includes(t.phase) && (t.kind!=='payment_check'||['work','channel','bank'].includes(t.origin)) &&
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
      notified(item.first,item.notice||batch.deskFinal.notice))followups.push({id:t.id,kind:t.kind});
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
