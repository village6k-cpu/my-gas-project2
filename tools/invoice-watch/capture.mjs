// Read saved Kakao evidence only. Keep message fingerprints, never attachment URLs or message bodies.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parseDecision} from '../reservation-reconciliation/reconcile.mjs';

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
export const day = at => new Date(Date.parse(at)+9*3600000).toISOString().slice(0,10);
const compact = s => String(s || '').normalize('NFKC').replace(/\s+/g,'');
const validRoom = room => /^chat:\d+$/.test(room);
function request(s) {
  if (!/계산서|세금계산|세금발[급행]/.test(s)) return false;
  const form=/^\[(세금)?계산서\].+\//.test(s)||/\(세금계산서\).*?(대여|반납|픽업|\d+월|\d+\/\d+)/.test(s);
  if (!form && /\(세금계산서\)/.test(s) && !/계산서\).{0,8}(발행|부탁|신청)/.test(s)) return false;
  if (/감독님,|요청하신내용확인|빌리지입니다|보내드렸|안내드립니다|전송도완료|발행했고|발행건과관련|발급되었습니다/.test(s)) return false;
  if (/요청(을)?확인했|확인해볼게|발[급행](을)?(완료했|해드|하시면|된경우|해주셨|받았)|발[급행]시.{0,15}(부가세|금액|얼마)|필요(가)?(없|하지않)|안(해주셔도|하셔도|받겠|주셔도)|하지(않|마)|괜찮습니다|보내드리겠|처리하겠|발[급행]되었습니다/.test(s)) return false;
  return form || /세금계산서발[행급][\-:·]?\d{1,2}[월/]/.test(s) || /부탁|주세|주실|주셔|가능|신청|요청|필요|받[고을아]|발[행급].{0,8}(됐|되|해|했|바랍|언제)|재전송|정정|누락|계산서발행$|못받|안왔|안됐|안되|미발행/.test(s);
}
function inbound(m) {
  const layout=m?.layout||{};
  return m?.role==='customer'||m?.role==='unknown' && layout.left>=0 && layout.left<layout.viewport_width*0.2
    && layout.right>layout.left && layout.right<layout.viewport_width*0.95;
}
// Only an individually reviewed pair of customer messages in the same capture can retire
// a withdrawn request. A staff reply, a bare dismissal or a later request has no such effect.
export function withdrawals(queue,entries,signals) {
  const keys=new Set();
  for (const {key,file,requestId,withdrawalId} of entries) {
    const s=signals.find(x=>x.key===key);
    if (!s || !/^[a-f0-9]{64}\.json$/.test(file)) continue;
    const location=path.join(queue,'hermes-gateway',file);
    if (!fs.existsSync(location)) continue;
    const j=JSON.parse(fs.readFileSync(location,'utf8'));
    const e=j.local_context?.turn_internal?.snapshot?.navigation?.conversation_evidence;
    if (j.room_key!==s.room||e?.capture_integrity?.ok!==true||!(Date.parse(j.created_at)>Date.parse(s.at))) continue;
    const a=e.messages.findIndex(m=>m.message_id===requestId),b=e.messages.findIndex(m=>m.message_id===withdrawalId);
    if (a<0||b<=a||!inbound(e.messages[a])||!inbound(e.messages[b])) continue;
    if (signal(s.room,s.name,s.at,e.messages[a].text,'customer').key!==s.key) continue;
    if (/계산서.{0,12}(안해주셔도|안하셔도|필요없|필요하지않|발행하지마)/.test(compact(e.messages[b].text))) keys.add(key);
  }
  return keys;
}
function signal(room,name,at,text,source,ref='') {
  const s=compact(text);
  const explicit=source==='customer' && !/\(세금계산서\)|^\[(세금)?계산서\]/.test(s) && /부탁|발행요청|발급요청|신청|해주세|해주실/.test(s)
    && !/청구|전에|누락|언제|받았|보내|혹시|수정|정정|영수증|취소|나중|보류|다음달|말일|아직|재발|발행했|발행된|말아|변경/.test(s);
  return {key:digest([room,day(at),s]),explicit,room,name:String(name||'이름 미확인').slice(0,40),at,source,ref,
    urgent:/금일|오늘|당일|급하|긴급|제발|꼭|다시|재요청|아직|누락/.test(s),
    special:(s.match(/\d{1,2}(?:월|\/)\d{1,2}(?:일)?/g)||[]).length>1 || /재발[급행]|재전송|다시보내|정정|수정|취소|합산|(?:[2-9]|두|세|여러)건/.test(s)};
}
function body(raw,name) {
  let s=String(raw||'').trim().replace(/^중요\s+/,'');
  if (name && s.startsWith(name+' ')) s=s.slice(name.length).trim().replace(/^\d{1,2}\s+/,'');
  return s.replace(/\s*(?:\d+월\s*\d+일|(?:오전|오후)\s*\d+:\d+)$/,'').trim();
}
export function preview(event) {
  const room=event.roomKey||event.room_key, name=event.customerName;
  let at=event.receivedAt||event.detectedAt||event.at;
  if (!validRoom(room)||!Number.isFinite(Date.parse(at))) return null;
  if (typeof event.previewText!=='string'||event.previewText.includes(' || ')) return null;
  const s=body(event.previewText,name);
  if (!request(compact(s))) return null;
  // Catch-up scans repeat old list rows, including across New Year.
  const clock=event.previewText.trim().match(/(오전|오후)\s*(\d{1,2}):(\d{2})$/);
  if (clock && /catchup|backstop|initial/.test(event.reason||'')) {
    const hour=Number(clock[2])%12+(clock[1]==='오후'?12:0);
    const seen=Date.parse(day(at)+'T'+String(hour).padStart(2,'0')+':'+clock[3]+':00+09:00');
    if (seen>Date.parse(at)+60000) at=new Date(seen-86400000).toISOString();
  }
  const label=event.previewText.trim().match(/(\d+)월\s*(\d+)일$/);
  if (label) {
    const date=day(at), mmdd=label[1].padStart(2,'0')+'-'+label[2].padStart(2,'0');
    const year=Number(date.slice(0,4))-Number(mmdd>date.slice(5));
    const previous=year+'-'+mmdd+'T23:59:59+09:00';
    if (!Number.isFinite(Date.parse(previous))) return null;
    if (Date.parse(previous)<Date.parse(at)) at=new Date(previous).toISOString();
  }
  return signal(room,name,at,s,'preview');
}
export function capture(j) {
  const room=j.room_key, ctx=j.local_context, job=ctx?.job, at=j.created_at;
  if (!validRoom(room)||!Number.isFinite(Date.parse(at))||job?.roomKey && job.roomKey!==room) return [];
  const e=ctx?.turn_internal?.snapshot?.navigation?.conversation_evidence;
  const decision=parseDecision(j.result?.content);
  const invoices=Array.isArray(decision?.follow_up_items) ? decision.follow_up_items.filter(i=>i?.type==='tax_invoice') : [];
  const ref=invoices.length===1 ? String(invoices[0].businessKey||invoices[0].business_key||'').slice(0,160) : '';
  const latest=body(job?.previewText,job?.customerName);
  const messages=e?.capture_integrity?.ok===false ? [] : e?.messages||[];
  const m=messages.at(-1);
  // The customer can name just the business in a direct reply to our
  // settlement question. Preserve it for AI review, never as a standalone
  // authorization to issue. No text or recipient details are persisted here.
  const prior=messages.at(-2), shape=prior?.layout;
  if (e?.capture_integrity?.ok===true && inbound(m) && m.text && compact(latest).includes(compact(m.text))
      && shape?.viewport_width>0 && shape.right>=shape.viewport_width*.95 && !inbound(prior)
      && /세금계산서/.test(compact(prior.text)) && /발[행급]/.test(compact(prior.text))
      && /[0-9,]+원/.test(compact(prior.text)) && /입금|송금|이체/.test(compact(m.text))
      && /발[행급](을)?(부탁|해주|요청)/.test(compact(m.text)) && !request(compact(m.text))
      && !changeHint(m.text) && !/말고|말아|나중|보류|안해|취소|다음달/.test(compact(m.text))) {
    const contextual=signal(room,job.customerName,at,latest,'customer',ref);
    return [{...contextual,contextual:true,explicit:false,special:true}];
  }
  if (inbound(m) && request(compact(m.text)) && compact(latest).includes(compact(m.text))) {
    const p=preview({...job,roomKey:room,receivedAt:at});
    return [signal(room,job.customerName,p?.at||at,latest,'customer',ref)];
  }
  // An attachment or short reply can immediately follow the actual request.
  // Only take messages from the unread portion anchored to this exact capture.
  const count=Number(job?.unreadCount);
  const tail=compact(e?.visible_static_text_tail).split('여기까지읽었습니다.').at(-1);
  if (count>1 && e?.capture_integrity?.ok===true && latest && m?.text &&
      (compact(latest).includes(compact(m.text)) || compact(m.text).includes(compact(latest))) &&
      /여기까지읽었습니다\./.test(compact(e.visible_static_text_tail))) {
    const prior=messages.slice(-count,-1).filter(x=>inbound(x)&&request(compact(x.text))&&tail.includes(compact(x.text)));
    if (prior.length) return prior.map(x=>signal(room,job.customerName,at,x.text,'customer',prior.length===1?ref:''));
  }
  if (!invoices.length) return [];
  // A typed action alone can raise review, never authorize a trade link or issue.
  const p=preview({...job,roomKey:room,receivedAt:at});
  return [signal(room,job?.customerName,p?.at||at,p?latest:'업무 후보 '+ref,'decision',ref)];
}

// Store only the timestamp of a later stop/change, never the customer's email or message.
export function changeHint(text) {
  return /계산서.{0,20}(필요없|안해|안하|말아|하지마|보류|취소|다른|변경|다시|정정)|발행.{0,8}(하지마|중지|말아|보류)|메일.{0,9}(오타|다시|변경|수정)|사업자.{0,10}(바뀌|변경|다른)|환불|계산서대신|카드로결제|현금영수증/.test(compact(text));
}
export function scan(queue,previous={},now) {
  const changes={...previous.changes};
  function change(room,at,text) {
    if (validRoom(room)&&changeHint(text)&&Date.parse(at)>(Date.parse(changes[room])||0)) changes[room]=at;
  }
  const cutoff=Math.min(Date.parse(now)-30*86400000, Date.parse(previous.checkedAt||now)-86400000);
  const signals=new Map((previous.signals||[]).map(s=>[s.key,s]));
  const rank={preview:0,decision:1,customer:2};
  function add(s) {
    if (!s || Date.parse(s.at)<cutoff) return;
    const old=signals.get(s.key);
    if (!old) return signals.set(s.key,s);
    if (old.ref && s.ref && old.ref!==s.ref) return add({...s,key:digest([s.key,s.ref])});
    if (rank[s.source]>rank[old.source]) old.source=s.source;
    if(s.explicit && s.ref) old.explicit=true;
    if (!old.ref) old.ref=s.ref;
    if (Date.parse(s.at)<Date.parse(old.at)) old.at=s.at;
  }
  const files={}, dir=path.join(queue,'hermes-gateway');
  let readJobs=0, bytes=0, latest=0;
  for (const name of fs.readdirSync(dir).filter(n=>/^[a-f0-9]{64}\.json$/.test(n))) {
    const file=path.join(dir,name), stat=fs.statSync(file);
    if (stat.mtimeMs<cutoff) continue;
    const stamp=stat.mtimeMs+':'+stat.size;
    files[name]=stamp;
    if (previous.files?.[name]===stamp) continue;
    const j=JSON.parse(fs.readFileSync(file,'utf8'));
    const e=j.local_context?.turn_internal?.snapshot?.navigation?.conversation_evidence;
    const last=e?.messages?.at(-1);
    if (inbound(last)) change(j.room_key,j.created_at,last.text);
    for (const s of capture(j)) add(s);
    readJobs++;
  }
  // Every preview matters, even when a later "감사합니다" replaces it. Keep partial lines for the next pass.
  const journals=fs.readdirSync(queue).filter(n=>/^(events|initial-scans|backstop-events)\.ndjson(?:\.|$)/.test(n));
  if (!journals.includes('events.ndjson')) throw Error('events_unavailable');
  for (const name of journals) {
    const file=path.join(queue,name), stat=fs.statSync(file), old=previous.files?.[name];
    latest=Math.max(latest,stat.mtimeMs);
    if (stat.mtimeMs<cutoff) continue;
    let offset=old?.ino===stat.ino && old.offset<=stat.size ? old.offset : 0;
    if (offset<stat.size) {
      const fd=fs.openSync(file,'r'), data=Buffer.alloc(stat.size-offset);
      try {
        if (fs.readSync(fd,data,0,data.length,offset)!==data.length) throw Error('short_journal_read');
      } finally { fs.closeSync(fd); }
      const end=data.lastIndexOf(10)+1;
      bytes+=data.length;
      for (const line of data.subarray(0,end).toString('utf8').split('\n')) {
        if (/계\s*산\s*서|세\s*금|메일|사업자|환불|영수증|카드|발행/.test(line)) {
          const event=JSON.parse(line);
          change(event.roomKey||event.room_key,event.receivedAt||event.detectedAt||event.at,event.previewText);
          add(preview(event));
        }
      }
      offset+=end;
    }
    files[name]={ino:stat.ino,offset};
  }
  return {files,changes,signals:[...signals.values()],checkedAt:now,readJobs,bytes,latestJournal:new Date(latest).toISOString()};
}
