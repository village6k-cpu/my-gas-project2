// Independent, read-only reconciliation. No entry here grants permission to issue.
import fs from 'node:fs';
import path from 'node:path';
const idOK=s=>/^\d{6}-\d{3}$/.test(s);
const validTime=s=>Number.isFinite(Date.parse(s));
const unique=xs=>[...new Set(xs)].sort();
const idsOf=r=>(r.ids||[]).filter(idOK);
const file='proof-tracking.json';
function parse(dir,name) {
  const f=path.join(dir,name);
  return fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):null;
}
export function loadTracking(dir) {
  const data=parse(dir,file);
  if(!data && !fs.existsSync(path.join(dir,file))){
    if(controls(dir).requireTracking||parse(dir,'state.json')?.trackingVersion)throw Error('tracking_missing');
    return null;
  }
  if(data?.version!==1||!validTime(data.checkedAt)||!Array.isArray(data.openIds)||
    !data.records||Array.isArray(data.records)||data.count!==Object.keys(data.records).length||
    Object.entries(data.records).some(([k,v])=>k!==v.key||!v.status||!validTime(v.first)))
    throw Error('tracking_incomplete');
  return data;
}
export function controls(dir) {
  const c=parse(dir,'tracking-controls.json');
  if(!c){
    if(fs.existsSync(path.join(dir,'tracking-controls.json'))||parse(dir,file)?.requiresControls)throw Error('tracking_controls_missing');
    return {};
  }
  if(c.version!==1||!c.holds||Object.entries(c.holds).some(([k,v])=>!idOK(k)||!v.reason||
    !validTime(v.first)||!['conflict','manual','review'].includes(v.type)))throw Error('tracking_controls_invalid');
  return c;
}
export function commitTracking(dir,data) {
  const target=path.join(dir,file),tmp=target+'.'+process.pid+'.tmp';
  const fd=fs.openSync(tmp,'wx',0o600);
  try {fs.writeFileSync(fd,JSON.stringify(data));fs.fsyncSync(fd)} finally {fs.closeSync(fd)}
  fs.renameSync(tmp,target);
  if(JSON.stringify(loadTracking(dir))!==JSON.stringify(data))throw Error('tracking_readback_failed');
}
const ref=p=>p.source==='hometax'?p.key?.replace(/^hometax:/,''):
  p.approval?.replace(/^(\d{8})([A-Za-z0-9]{8})([A-Za-z0-9]{8})$/,'$1-$2-$3');
function confirmed(p) {
  return p.source==='hometax' ? p.state==='verified'&&validTime(p.verifiedAt)&&
    /^hometax:\d{8}-\d{8}-\d{8}$/.test(p.key):
    p.state===304&&p.nts==='SUC001'&&typeof p.key==='string'&&p.key&&
      /^\d{8}-[A-Za-z0-9]{8}-[A-Za-z0-9]{8}$/.test(ref(p));
}
function evidence(r,verified,claims) {
  const parts=r.proofs||[],ids=idsOf(r);
  if(!r.verified||!ids.length||!parts.length||!parts.every(p=>confirmed(p)&&Number.isSafeInteger(p.amount)&&p.amount>0)
    ||unique(parts.map(ref)).length!==parts.length)return null;
  const p=parts[0];
  if(parts.length===1&&p.tradeAmounts) {
    const entries=Object.entries(p.tradeAmounts);
    if(entries.length<2||ids.length!==1||entries.reduce((s,[,n])=>s+n,0)!==p.invoiceTotal||
      entries.length!==claims.get(ref(p)).size||!entries.every(([t,n])=>idOK(t)&&Number.isSafeInteger(n)&&n>0&&
      verified.some(q=>q.verified&&q.ids.length===1&&q.ids[0]===t&&q.amount===n&&q.proofs?.length===1&&
      confirmed(q.proofs[0])&&q.proofs[0].amount===n&&ref(q.proofs[0])===ref(p)&&q.proofs[0].invoiceTotal===p.invoiceTotal&&
      JSON.stringify(Object.entries(q.proofs[0].tradeAmounts||{}).sort())===JSON.stringify(entries.slice().sort()))))return null;
    return [ref(p)];
  }
  // Several sales, corrections, or a partial claim require an explicit line allocation.
  if(ids.length!==1||parts.length!==1||r.amount!==p.amount||claims.get(ref(p))?.size!==1)return null;
  return [ref(p)];
}
// Cross-check the separately recorded HomeTax readback with each fresh
// provider lookup and every matching ledger line. Never trust a sheet flag alone.
export function checkedOriginals(control,items,results){
  const rows=[];
  for(const [tid,h] of Object.entries(control.readbacks||{})){
    if(!idOK(tid)||h.tradeId!==tid||results?._readbacks?.[tid]!==h.approval||!validTime(h.verifiedAt))continue;
    const lines=items.filter(i=>i.tradeId===tid),amount=h.tradeAmounts?.[tid]??h.total;
    if(!lines.length||!lines.every(i=>i.customerName===h.customer&&i.amount===amount&&
       i.proofType==='세금계산서'&&i.issueStatus==='발행완료'&&(!i.buyer?.corpNum||i.buyer.corpNum===h.buyer)))continue;
    const proof={source:'hometax',state:'verified',key:'hometax:'+h.approval,verifiedAt:h.verifiedAt,
      amount,recipient:h.buyer,...(h.tradeAmounts?{tradeAmounts:h.tradeAmounts,invoiceTotal:h.total}:{})};
    rows.push({key:'readback:'+tid,ids:[tid],amount,verified:true,proofs:[proof],first:h.verifiedAt});
  }
  return rows;
}

export function track(previous,report,now,control={}) {
  const old=previous?.records||{},records={},links=new Map(),claims=new Map();
  const {pending=[],excluded=[]}=report;
  const verified=[...(report.verified||[]),...(control.originals||[])];
  for(const r of verified)for(const p of r.proofs||[]) {
    const k=ref(p);
    if(!claims.has(k))claims.set(k,new Set());
    for(const t of idsOf(r))claims.get(k).add(t);
  }
  function add(k,r,state,proof) {
    if(!links.has(k))links.set(k,[]);
    links.get(k).push({r,state,proof});
  }
  const signalTrades=new Map();
  for(const r of [...pending,...verified,...excluded]) for(const s of r.signals||[])if(idsOf(r).length){
    if(!signalTrades.has(s))signalTrades.set(s,new Set());
    for(const tid of idsOf(r))signalTrades.get(s).add(tid);
  }
  for(const r of [...pending,...verified,...excluded]) {
    const ids=idsOf(r),proof=verified.includes(r)&&report.providerChecked?evidence(r,verified,claims):null;
    const state=excluded.includes(r)?'excluded':r.ownerHold?'held':proof?'confirmed':
      verified.includes(r)?'check_proof':r.waiting?'waiting':'open';
    if(ids.length)for(const t of ids)add(t,r,state,proof);
    else if(!excluded.includes(r))for(const s of r.signals?.length?r.signals:[r.key])add('request:'+s,r,state,null);
  }
  for(const [t,h] of Object.entries(control.holds||{})){
    if(!idOK(t))throw Error('tracking_invalid_id');
    if(!links.has(t))add(t,{key:'manual:'+t,ids:[t],first:h.first,amount:h.amount,reason:h.reason},'open');
  }
  for(const key of unique([...Object.keys(old),...links.keys()])) {
    const prev=old[key],rows=links.get(key)||[],pin=control.holds?.[key];
    const base=rows[0]?.r,proofs=unique(rows.flatMap(x=>x.proof||[]));
    const amounts=unique(rows.flatMap(({r})=>r.ids?.length===1&&r.amount>0?[r.amount]:[]));
    let status='missing',reason='기존 업무 조회 누락 · 발급 증빙 재확인';
    if(rows.length){
      const checked=rows.find(v=>v.proof&&v.r.key==='readback:'+key);
      const open=rows.find(v=>!['confirmed','excluded'].includes(v.state)&&
        !(checked&&v.state==='open'&&!v.r.gap&&
          !v.r.proofs?.length&&Date.parse(v.r.latest||v.r.first)<=Date.parse(checked.r.first)));
      status=open?.state||(!proofs.length?'excluded':'confirmed');
      reason=open?.r.reason||base.reason||'원본 대조 필요';
      if(rows.some(x=>x.state==='held'))status='held';
      if(checked&&!open)reason='홈택스 직접 발급 승인 대조 완료';
      if(status==='check_proof')reason='승인·합산 배분 또는 수정 내역 재확인';
      if(status==='excluded'&&!rows.every(x=>x.r.reason&&/현금영수증|기존 업무의 잘못된 연결|기존 발급에 대한 안내/.test(x.r.reason)))status='open';
      if(amounts.length>1||proofs.length>1||prev?.amount&&amounts.length&&prev.amount!==amounts[0]||
        prev?.lastProof?.length&&proofs.length&&prev.lastProof.join()!==proofs.join()){
        status='conflict';reason='금액 또는 승인번호 변경 · 재발행 보류';
      }
    }
    const buyerConflict=rows.some(({r})=>(r.proofs||[]).some(p=>
      (p.recipient && control.blockedBuyerNumbers?.includes(p.recipient)) ||
      (pin?.buyer && p.recipient!==pin.buyer)));
    if(buyerConflict){status='conflict';reason='사업자등록증과 승인 수취인 충돌';}
    if(control.readbacks?.[key]&&!rows.some(x=>x.proof&&x.r.key==='readback:'+key)){
      status='conflict';reason='기존 홈택스 승인·사업자·원장 재확인';
    }
    if(pin&&status!=='conflict'&&!(pin.type!=='conflict'&&status==='confirmed'&&amounts.length===1&&amounts[0]===pin.amount)){
      status=pin.type;reason=pin.reason;
    }
    if(pin?.correction){
      const match=rows.length===1&&rows[0].r.key==='ledger:'+key;
      if(match&&rows[0].state==='waiting'&&base.reason==='수정발급 완료 · 국세청 전송 결과 대기'&&
         !prev?.lastProof?.length&&amounts.length===1&&amounts[0]===pin.amount&&status==='review'){
        reason=base.reason;
      }else if(status!=='confirmed'||!match||ref(base.proofs[0])!==ref({approval:pin.correction.replacement})){
        status='conflict';reason='수정발급 원본·차감·정정 불일치 · 재발행 금지';
      }
    }
    if(key.startsWith('request:')&&signalTrades.has(key.slice(8))&&!rows.length){
      status='linked';reason='동일 단서의 거래별 추적 전환';
    }
    if(key.startsWith('request:')&&control.withdrawn?.has(key.slice(8))&&!rows.length){
      status='withdrawn';reason='원문 철회 검증';
    }
    if(prev?.status==='conflict'&&status!=='conflict'&&!control.resolvedConflicts?.includes(key)){
      status='conflict';reason=prev.reason;
    }
    if(!rows.length&&key.startsWith('request:')&&status==='missing'&&prev?.status==='linked'&&
       prev.linked?.length&&prev.linked.every(t=>old[t]||links.has(t))){
      status='linked';reason=prev.reason;
    }
    if(!rows.length&&key.startsWith('request:')&&status==='missing'&&prev?.status==='withdrawn'){
      status='withdrawn';reason=prev.reason;
    }
    const first=[prev?.first,pin?.first,base?.first,now].filter(validTime).sort((a,b)=>Date.parse(a)-Date.parse(b))[0];
    const hadEvidence=!!(prev?.hadEvidence||rows.some(x=>x.r.proofs?.length));
    records[key]={key,first,checkedAt:now,changedAt:prev?.status===status?prev.changedAt:now,
      status,reason,hadEvidence,amount:prev?.amount||pin?.amount||amounts[0]||null,
      sources:unique([...(prev?.sources||[]),...rows.map(x=>x.r.key)]),
      lastProof:status==='confirmed'?proofs:prev?.lastProof||[],observed:proofs,
      ...(status==='linked'?{linked:[...(signalTrades.get(key.slice(8))||prev.linked)]}:{})};
  }
  const values=Object.values(records),open=values.filter(r=>!['confirmed','excluded','linked','withdrawn'].includes(r.status));
  const openIds=open.map(r=>r.key).filter(idOK);
  return {version:1,requiresControls:!!control.requireTracking,checkedAt:now,count:values.length,openIds,unlinked:open.length-openIds.length,
    confirmed:values.filter(x=>x.status==='confirmed').length,records};
}
export function addTrackingAlerts(report,state) {
  const alerts=new Map(Object.values(state.records).filter(r=>idOK(r.key)&&['missing','manual','conflict','review'].includes(r.status)).map(r=>[r.key,r]));
  const retained=[];
  for(const r of report.pending)if(r.ids.length&&r.ids.every(t=>state.records[t]?.status==='confirmed')){
    Object.assign(r,{reviewed:true,trackingOnly:true,reason:'홈택스 승인 대조 완료 · 재발행 금지'});
  }
  for(const r of report.verified) {
    if(!r.ids.some(t=>alerts.has(t)))retained.push(r);
    else report.pending.push({...r,verified:false,reason:'사업자·증빙 충돌 · 재발행 보류'});
  }
  report.verified=retained;
  for(const [t,v] of alerts) {
    const rows=report.pending.filter(r=>r.ids.includes(t));
    const existing=rows.find(r=>r.ids.length===1);
    if(rows.some(r=>r.ownerHold))continue;
    const row=existing||{key:'tracking:'+t,ids:[t],room:'tracking:'+t,title:'계산서 증빙 대조',
      amount:v.amount,first:v.first,latest:v.first,due:v.first,signals:[],closed:true,verified:false};
    Object.assign(row,{reason:v.reason,reviewed:v.status==='review',urgent:v.status!=='review',waiting:false,overdue:true,trackingOnly:true,paidReview:false});
    if(!existing)report.pending.push(row);
  }
  report.tracking={count:state.count,outstanding:state.openIds.length,unlinked:state.unlinked,confirmed:state.confirmed};
  return report;
}
export function auditFlags(state,control,history) {
  const flags=new Map();
  const add=(id,first)=>{if(idOK(id)&&validTime(first))flags.set(id,{trade_id:id,checkout_at:first})};
  for(const [id,h] of Object.entries(control.holds||{}))add(id,h.first);
  for(const [id,h] of Object.entries(control.readbacks||{}))add(id,h.verifiedAt);
  for(const row of history)if(idsOf(row).length===1)add(row.ids[0],row.first);
  for(const r of Object.values(state?.records||{})){
    if(r.status==='missing'||r.status==='confirmed'||r.lastProof?.length||r.sources?.includes('ledger:'+r.key))add(r.key,r.first);
  }
  return flags.values();
}
