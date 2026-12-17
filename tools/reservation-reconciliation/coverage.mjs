import { hasReservationConfirmationText } from './confirmed-bookings.mjs';
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
// The ingress journal is independent of Supabase and worker success. Read appended bytes only.
export function readIngress({queueDir,previous={files:{},rooms:{}},cutoff}){
  const files={},rooms={...previous.rooms};
  const confirmationPreviews={...previous.confirmationPreviews};
  const previewVersion = 1;
  const cursors = previous.confirmationPreviewVersion === previewVersion ? previous.files : {};
  let bytesRead=0;
  for(const name of fs.readdirSync(queueDir).filter(n=>/^(events|initial-scans|backstop-events)\.ndjson(?:\.|$)/.test(n))){
    const file=path.join(queueDir,name),stat=fs.statSync(file),old=cursors[name];
    if(old?.ino===stat.ino&&old.size===stat.size){files[name]=old;continue;}
    const start=old?.ino===stat.ino&&old.offset<=stat.size?old.offset:0;
    const fd=fs.openSync(file,'r'),buffer=Buffer.alloc(stat.size-start);try{let n=0;while(n<buffer.length){const size=fs.readSync(fd,buffer,n,buffer.length-n,start+n);if(size<=0)throw Error('incomplete_ingress_read');n+=size;}}finally{fs.closeSync(fd);}
    bytesRead+=buffer.length;const end=buffer.lastIndexOf(10);files[name]={ino:stat.ino,size:stat.size,offset:end<0?start:start+end+1};
    if(end<0)continue;
    for(const line of buffer.subarray(0,end).toString('utf8').split('\n')){let e;try{e=JSON.parse(line);}catch{continue;}
      const room=e.roomKey||e.room_key,at=e.receivedAt||e.detectedAt||e.at;
      if(!/^chat:\d+$/.test(room||'')||!Number.isFinite(Date.parse(at))||Date.parse(at)<cutoff)continue;
      const observed = {room,at,name:e.customerName||room,preview:e.previewText||'',reason:e.reason||'',file:name};
      if(!rooms[room]||Date.parse(at)>Date.parse(rooms[room].at))rooms[room]=observed;
      const identity = confirmationPreview(observed);
      if (identity && !confirmationPreviews[identity.key]) confirmationPreviews[identity.key] = identity;
    }
  }
  for (const [key, preview] of Object.entries(confirmationPreviews)) {
    if (Date.parse(preview.sourceAt) < cutoff) delete confirmationPreviews[key];
  }
  return {files,rooms,confirmationPreviews,confirmationPreviewVersion:previewVersion,bytesRead};
}
function inventoryMessageAt(row,capturedAt){
  const date=new Date(Date.parse(capturedAt)+9*3600000).toISOString().slice(0,10),year=Number(date.slice(0,4));
  const day=/^(\d+)월\s*(\d+)일$/.exec(row.displayDate||'');
  if(day){let at=Date.parse(`${year}-${day[1].padStart(2,'0')}-${day[2].padStart(2,'0')}T23:59:59+09:00`);if(at>Date.parse(capturedAt)+86400000)at=Date.parse(`${year-1}-${day[1].padStart(2,'0')}-${day[2].padStart(2,'0')}T23:59:59+09:00`);if(Number.isFinite(at))return new Date(at).toISOString();}
  const clock=/^(오전|오후)\s*(\d{1,2}):(\d{2})$/.exec(row.displayDate||'');
  if (clock) {
    const hour = Number(clock[2]);
    const minute = Number(clock[3]);
    if (hour < 1 || hour > 12 || minute > 59) return null;
    const localHour = hour % 12 + (clock[1] === '오후' ? 12 : 0);
    return new Date(`${date}T${String(localHour).padStart(2,'0')}:${clock[3]}:00+09:00`).toISOString();
  }
  return capturedAt;
}
function previewIdentity(text,name,at){
  let body=String(text||'').replace(/\s+/g,' ').trim();
  body=body.replace(/^중요\s+/,'');
  const prefix=String(name||'').replace(/\s+/g,' ').trim();
  if(!name||!body.startsWith(prefix+' '))return null;
  body=body.slice(prefix.length).trim();
  const label=body.match(/(?:\d+월\s*\d+일|(?:오전|오후)\s*\d{1,2}:\d{2})$/)?.[0];
  if(!label||!Number.isFinite(Date.parse(at)))return null;
  const messageAt=inventoryMessageAt({displayDate:label},at);
  if (!messageAt) return null;
  return {body:body.slice(0,-label.length).trim(),messageAt,clock:/^(오전|오후)/.test(label),
    day:new Date(Date.parse(messageAt)+9*3600000).toISOString().slice(0,10)};
}

function confirmationPreview(row) {
  const preview = previewIdentity(row.preview, row.name, row.at);
  if (!preview?.clock || /^\d+\s/.test(preview.body) || !hasReservationConfirmationText(preview.body)) return null;
  if (Date.parse(preview.messageAt) > Date.parse(row.at)) return null;
  const key = createHash('sha256').update(JSON.stringify([row.room, preview.messageAt, preview.body])).digest('hex');
  return { key, room: row.room, customer: row.name, sourceAt: preview.messageAt };
}

export function uncapturedConfirmationAttempts({ ingress, jobs, now }) {
  const latestCapture = new Map();
  const capturedPreviews = new Set();
  for (const job of jobs) {
    const context = job.local_context;
    const snapshot = context?.turn_internal?.snapshot;
    if (snapshot?.navigation?.conversation_evidence?.capture_integrity?.ok !== true) continue;
    const at = Date.parse(snapshot.capturedAt);
    if (at > (latestCapture.get(job.room_key) ?? -Infinity)) latestCapture.set(job.room_key, at);
    const matched = confirmationPreview({ room: job.room_key, name: context.job?.customerName,
      preview: context.job?.previewText, at: snapshot.capturedAt });
    if (matched && job.confirmedAttempts?.length) capturedPreviews.add(matched.key);
  }
  return Object.values(ingress.confirmationPreviews || {}).flatMap(preview => {
    const messageTime = Date.parse(preview.sourceAt);
    const age = Date.parse(now) - messageTime;
    // The chat list supplies only a fallback alert. It cannot provide a
    // customer identity, rental period, or approval for any reservation write.
    if (!(age >= 0 && age < 86_400_000) || capturedPreviews.has(preview.key)
        || latestCapture.get(preview.room) >= messageTime + 60_000) return [];
    return [{ ...preview, operationId: 'preview-' + preview.key, status: 'confirmation_preview_without_capture',
      phone: '', requestId: null, tradeId: null, plan: [], pickup: null, dropoff: null }];
  });
}

export function captureGaps({ingress,jobs,inventory=null,manualCaptures=[],now}){
  const captured=new Map();
  for(const j of jobs){const snap=j.local_context?.turn_internal?.snapshot;if(!snap?.navigation?.conversation_evidence?.messages?.length||snap.navigation.conversation_evidence.capture_integrity?.ok===false)continue;const at=Date.parse(snap.capturedAt||j.created_at);if(!captured.has(j.room_key)||at>captured.get(j.room_key).at)captured.set(j.room_key,{at,name:j.local_context?.job?.customerName,preview:String(j.local_context?.job?.previewText||'').replace(/\s+/g,' ').trim()});}
  const manuallyCaptured=new Map(manualCaptures.filter(c=>c.sha256===createHash('sha256').update(c.snapshot||'').digest('hex')&&Number.isFinite(Date.parse(c.capturedAt))&&c.snapshot?.includes('- emphasis:')).map(c=>['chat:'+c.id,Date.parse(c.capturedAt)]));
  const observed=new Map(Object.values(ingress.rooms).map(r=>[r.room,r]));
  for(const r of inventory?.rooms||[])if(!observed.has(r.room))observed.set(r.room,{room:r.room,name:r.name,at:inventoryMessageAt(r,inventory.capturedAt),reason:'live_inventory'});
  function hasCapture(r){const c=captured.get(r.room);if(c?.at>=Date.parse(r.at)||manuallyCaptured.get(r.room)>=Date.parse(r.at))return true;
    // A repeated backstop observation of the exact same row is not a new message.
    const samePreview=c?.preview&&c.preview===String(r.preview||'').replace(/\s+/g,' ').trim();
    const sameDay=c&&new Date(c.at+9*3600000).toISOString().slice(0,10)===new Date(Date.parse(r.at)+9*3600000).toISOString().slice(0,10);
    const a=c&&previewIdentity(c.preview,c.name,new Date(c.at).toISOString()),b=previewIdentity(r.preview,r.name,r.at);
    const badgeOnly=a?.body&&b?.body&&/^\d+\s/.test(a.body)!==/^\d+\s/.test(b.body)&&a.body.replace(/^\d+\s+/,'')===b.body.replace(/^\d+\s+/,'');
    return Boolean(samePreview&&sameDay||a?.body&&a.day===b?.day&&(a.body===b.body||badgeOnly));}
  const verifiedKeys=[...observed.values()].filter(hasCapture).map(r=>'capture-reconciliation:'+r.room);
  const gaps=[...observed.values()].filter(r=>!hasCapture(r)).map(r=>{
    const preview=previewIdentity(r.preview,r.name,r.at);
    const age=Date.parse(now)-Date.parse(preview?.messageAt);
    // Chat-list text carries no sender proof. Raise a review, never a registration.
    const possibleConfirmation=age>=0&&age<86400000&&!/^\d+\s/.test(preview.body)
      &&hasReservationConfirmationText(preview.body);
    return {key:'capture-reconciliation:'+r.room,room:r.room,name:r.name,sourceAt:r.at,
      kind:possibleConfirmation?'confirmation_preview_without_capture':'ingress_without_capture',
      priority:possibleConfirmation?'urgent':'normal',preview:r.preview||'',state:'open'};
  });
  const inventoryFresh=inventory?.reachedBeforeWindow===true&&Date.parse(now)-Date.parse(inventory.capturedAt)<86400000;
  return {gaps,verifiedKeys,coverage:{ingressRooms:Object.keys(ingress.rooms).length,listedRooms:inventory?.rooms?.length||0,inventoryFresh,
    missingCaptures:gaps.length,manualCaptures:manuallyCaptured.size,allKakaoRoomsVerified:false}};
}
