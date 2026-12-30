import {invoiceWorkReferences} from '../../apps/today-dashboard/lib/followups/invoice-model.mjs';
import {day,digest} from './capture.mjs';

export const overviewKey='invoice-watch:owner-review';
const active=w=>['open','in_progress','snoozed'].includes(w.state);
const validId=id=>/^\d{6}-\d{3}$/.test(id);
const earlier=(a,b)=>Date.parse(a)<Date.parse(b)?a:b;
const clean=s=>String(s||'').replace(/[\w.+-]+@[\w.-]+|\d{3}[- ]?\d{2,4}[- ]?\d{4,}/g,'…').replace(/\s+/g,' ').trim();

// Internal first-review target (KST), independent of any statutory or customer deadline.
export function dueAt(first) {
  const end=Date.parse(day(first)+'T18:00:00+09:00');
  return new Date(Date.parse(first)<=end-3600000?end:end+16*3600000).toISOString();
}
export function targets(rows) {
  return rows.flatMap(w=>{
    const {ids,buyer,expectedAmount}=invoiceWorkReferences(w);
    return ids.filter(validId).map(tradeId=>({key:w.id,tradeId,buyer,expectedAmount}));
  });
}
function hasReceipt(i) {
  return i?.status==='issued' && i.proofType==='세금계산서' && i.issueStatus==='발행완료'
    && typeof i.mgtKey==='string' && i.mgtKey.trim() && Number.isSafeInteger(i.amount) && i.amount>0
    && Array.isArray(i.missing) && !i.missing.length;
}
function assess(w,events,items) {
  const {ids,expectedAmount,buyer}=invoiceWorkReferences(w);
  // Instructions like "이미 발행됐다면 재발행하지 말고" do not describe the customer's request.
  const {complexReason}=invoiceWorkReferences({...w,payload:{...w.payload,recommended_action:''}});
  const id=ids.length===1 ? ids[0] : null;
  const expected=w.resolution_evidence?.taxInvoice;
  const text=[w.title,w.summary,w.payload?.owner_request_summary].join(' ');
  const special=ids.length>1 || complexReason || /재전송|재송부|재발급|정정|합산|수정발행|현금영수증|다시\s*보내/.test(text) || events.some(s=>s.special);
  const matches=items.filter(i=>i.workspaceKey===w.id&&i.tradeId===id);
  const item=matches.length===1?matches[0]:null;
  const amounts=[...new Set([...String(w.payload?.owner_request_summary||'').matchAll(/([\d,]+)\s*원/g)].map(m=>Number(m[1].replaceAll(',',''))))];
  const original=invoiceWorkReferences({...w,resolution_evidence:{}}).ids;
  const mismatch=original.length && !original.includes(id) || expected?.mgtKey && expected.mgtKey!==item?.mgtKey ||
    expectedAmount!=null && expectedAmount!==item?.amount || amounts.length===1 && amounts[0]!==item?.amount ||
    buyer?.corpNum && buyer.corpNum!==item?.buyer?.corpNum;
  const issued=hasReceipt(item)&&!mismatch;
  const receipts=items.filter(i=>i.workspaceKey===w.id&&ids.includes(i.tradeId)&&hasReceipt(i)).length;
  const reason=ids.length>1?'합산 대조 · 발행 기록 '+receipts+'/'+ids.length:
    special?'합산·정정·증빙 별도 확인':!id?'거래 연결 필요':!item?'원장 조회 미확인':
    issued?'발행 증빙 확인':item.mgtKey||item.issueStatus?'발행 결과 재확인':item.canIssue?'발행 전 대조':'발행 자료·이력 확인';
  return {ids,reason,verified:Boolean(issued&&!special),amount:item?.amount||null};
}

export function reconcile({rows,items,signals,now,previous=[]}) {
  const groups=new Map(rows.map(w=>[w.id,{w,events:[]}]));
  for (const s of signals) {
    const same=rows.filter(w=>w.room_key===s.room);
    const exact=same.filter(w=>w.payload?.invoice_signal_keys?.includes(s.key) ||
      s.ref && (w.payload?.business_key===s.ref || w.payload?.business_key==='tax-invoice:'+s.ref || validId(s.ref)&&invoiceWorkReferences(w).ids.includes(s.ref)));
    // Time proximity can group a review but cannot clear an unlinked request with an old receipt.
    const near=same.filter(w=>Math.abs(Date.parse(w.first_opened_at)-Date.parse(s.at))<86400000);
    const neighbor=same.filter(w=>signals.some(t=>t.room===s.room && t.ref && w.payload?.business_key===t.ref
      && Math.abs(Date.parse(t.at)-Date.parse(s.at))<600000));
    const w=exact.length===1 ? exact[0] : s.ref ? null : neighbor.length===1 ? neighbor[0] : near.length===1 ? near[0] : null;
    const key=w?.id||'gap:'+digest([s.room,s.ref||day(s.at)]);
    if (!groups.has(key)) groups.set(key,{events:[]});
    groups.get(key).events.push({...s,tentative:!exact.length});
  }
  const pending=[],verified=[];
  for (const [key,{w,events}] of groups) {
    events.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    const first=events.length ? earlier(events[0].at,w?.first_opened_at||events[0].at) : w.first_opened_at;
    const latest=events.filter(s=>s.source==='customer').at(-1)?.at||events.at(-1)?.at||w.last_activity_at;
    const due=w?.due_at||dueAt(first);
    const overdue=Date.parse(now)>=Date.parse(due);
    const customer=events.filter(s=>s.source==='customer');
    const repeat=customer.length>1 && (day(customer.at(-1).at)!==day(customer[0].at)||customer.at(-1).urgent);
    const urgent=repeat||events.some(s=>s.urgent)||['urgent','p0'].includes(w?.priority);
    const audit=w ? assess(w,events,items) : {ids:[],reason:customer.length?'계산서 업무 연결 확인':'대화 원문 확인'};
    if (audit.verified && events.some(s=>s.tentative && !events.some(t=>!t.tentative&&Math.abs(Date.parse(t.at)-Date.parse(s.at))<600000))) {
      audit.verified=false; audit.reason='다른 요청 여부 대조';
    }
    const row={key,room:w?.room_key||events[0].room,title:clean(w?.title||events[0].name+' 계산서 문의'),first,latest,due,
      urgent,repeat,overdue,closed:!!w&&!active(w),gap:!w,signals:events.map(s=>s.key),...audit};
    if (audit.verified) verified.push(row);
    else {
      if (row.closed) row.reason='업무 종료 후 '+row.reason;
      // Add only an unlinked review, and only after giving the primary worker time to save its work.
      if (!w && customer.length && !events.some(s=>s.special) && Date.parse(now)-Date.parse(first)>=900000
          && !rows.some(r=>r.room_key===row.room && active(r))) {
        row.restore=true;
      }
      pending.push(row);
    }
  }
  // An empty table or hard deletion is not proof. Preserve the last known obligation.
  for (const p of previous) if (!p.gap && !groups.has(p.key)) pending.push({...p,reason:'기존 업무 조회 누락',urgent:true});
  const score=x=>Number(x.repeat)*16+Number(x.urgent)*8+Number(x.closed)*4+Number(x.gap)*2+Number(x.overdue);
  pending.sort((a,b)=>score(b)-score(a)||Date.parse(b.latest)-Date.parse(a.latest)||a.key.localeCompare(b.key));
  return {pending,verified};
}

// Keep every row in the audit. Surface only exceptions to the owner.
export function needsOwner(r) {
  if (r.reviewed || r.waiting) return false;
  if (/오류|불일치|반려|충돌|팝빌 증빙 변경|후속 문서 확인|조회 누락|재발행 잠금|추가 발행·수정|작성일 판단 필요|사업자 상태 확인|발행 기록 발견|신규 팝빌 기록 발견|정산 근거 재확인 필요/.test(r.reason)) return true;
  return !!((r.overdue||r.urgent||r.repeat)&&(r.closed||r.gap||r.paidReview||r.repeat||r.urgent));
}

export function plan(report,now) {
  const pending=report.pending.filter(r=>report.providerChecked ? needsOwner(r) : !r.waiting);
  if (!pending.length) return null;
  const lines=pending.map(r=>[r.repeat?'재요청':r.urgent?'긴급':r.overdue?'기한 경과':'접수',day(r.first).slice(5),
    r.title.slice(0,36),r.ids.join(', '),r.amount? r.amount.toLocaleString('ko-KR')+'원':'',r.reason].filter(Boolean).join(' · '));
  const full=lines.join('\n');
  const summary=full.length<=4900?full:full.slice(0,4800)+'\n… 나머지 대조 항목은 비공개 점검 보고서에서 확인하세요.';
  const reason=lines.slice(0,3).join(' / ');
  const paid=pending.filter(r=>r.paidReview);
  const other=pending.length-paid.length;
  const title=paid.length
    ? '계산서 · 입금 후 발행 대조 '+paid.length+'건 · '+paid.reduce((n,r)=>n+r.amount,0).toLocaleString('ko-KR')+'원'+(other?' · 기타 '+other+'건':'')
    : '계산서 대조 · '+pending.length+'건 확인 · 재요청 '+pending.filter(r=>r.repeat).length+' · 기한 경과 '+pending.filter(r=>r.overdue).length;
  const fingerprint=digest([title,summary,pending.map(r=>[r.key,r.signals,r.due])]);
  return {work_key:overviewKey,room_key:overviewKey,work_type:'human_review',priority:'urgent',title,summary,
    state:'open',due_at:pending.map(r=>r.due).reduce(earlier),source_event_keys:['invoice-watch:'+fingerprint],
    automation_state:'needs_human',payload:{requires_human_action:true,owner_triage:'critical',owner_triage_kind:'invoice_watch',
      owner_triage_verified_at:now,owner_triage_reason:reason,business_key:fingerprint,
      recommended_action:pending.every(r=>r.reason.startsWith('작성일 판단 필요'))
        ? '입금 대조가 끝났습니다. 표시된 거래의 작성일과 발급 방법만 결정해 주세요.'
        : '표시된 증빙 충돌이나 기한 문제만 확인해 주세요. 자동 대조는 계속됩니다.'}};
}
