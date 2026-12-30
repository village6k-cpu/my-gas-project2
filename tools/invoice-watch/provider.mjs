import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

export function jobsFor(rows,report,signals,items,checked,changes={}) {
  const all=[...report.pending,...report.verified];
  return all.map(r=>{
    const w=rows.find(w=>w.id===r.key);
    const item=items.find(i=>i.workspaceKey===r.key&&r.ids.length===1&&i.tradeId===r.ids[0]);
    const events=signals.filter(s=>r.signals.includes(s.key));
    const blocked=Date.parse(changes[r.room])>=Date.parse(r.first)||/재발[행급]|정정|수정|합산|재전송|재송부|현금영수증|카드결제|청구용|취소|환불|발행하지|발행\s*불필요/.test(
      [w?.title,w?.payload?.owner_request_summary].join(' '));
    const special=blocked||events.some(s=>s.special);
    const contextOnly=!blocked && events.length===1 && events[0].contextual===true && events[0].source==='customer';
    // Never authorize an issue from a room preview, a generic task, an inferred trade or a free-form draft.
    const linked=s=>s.room===r.room&&s.source==='customer'&&s.ref===w?.payload?.business_key;
    const explicit=events.some(s=>s.explicit&&linked(s));
    const amounts=new Set([...String(w?.payload?.owner_request_summary||'').matchAll(/([\d,]+)\s*원/g)]
      .map(m=>Number(m[1].replaceAll(',',''))));
    const candidate=!!item && (!amounts.size||amounts.has(item.amount)) && w?.state==='open' && [item.tradeId,'tax-invoice:'+item.tradeId].includes(w.payload?.business_key)
      && !w.resolution_evidence?.taxInvoice && !w.resolution_evidence?.invoiceDraft
      && events.some(linked)
      && all.filter(x=>x.ids.includes(item.tradeId)).length===1
      && !all.some(x=>x.room===r.room&&x.gap);
    return {...r,item,checked,version:w?.version,updatedAt:w?.updated_at,candidate,special,contextOnly,explicit,registered:item?.registered};
  });
}

export function checkProvider({dir,envFile,rows,report,signals,snapshot,live,changes}) {
  const jobs=jobsFor(rows,report,signals,snapshot.items,snapshot.at,changes);
  const python=path.join(os.homedir(),'village-tax/.venv/bin/python');
  const script=fileURLToPath(new URL('./provider.py',import.meta.url));
  const result=JSON.parse(execFileSync(python,[script,envFile,dir,...(live?['--issue']:[])],{
    input:JSON.stringify(jobs),encoding:'utf8',timeout:180000,stdio:['pipe','pipe','pipe']}));
  if (jobs.some(j=>!result[j.key])) throw Error('incomplete_provider_check');
  return result;
}

export function applyProvider(report,results) {
  if (!results) return report;
  const pending=[],verified=[],excluded=[];
  for(const r of [...report.pending,...report.verified]) {
    const x=results[r.key];
    if (x?.proofs?.length) verified.push({...r,...x,verified:true,reason:'팝빌 발행 대조 완료'});
    else if (x?.exclude) excluded.push({...r,reason:x.exclude});
    else pending.push({...r,verified:false,...(x?.ownerHold?{ownerHold:true}:{}),waiting:x?.waiting===true,paidReview:!!x?.paid,ids:x?.covered||r.ids,amount:x?.paid||r.amount,reason:x?.reason||'팝빌 확인 대기'});
  }
  return {pending,verified,excluded,providerChecked:true};
}

export async function recordProofs(db,rows,report,now) {
  const changed=[];
  for(const r of report.verified) {
    const w=rows.find(w=>w.id===r.key);
    if (!w||!r.proofs?.length)continue;
    // A settlement summary links the individual approvals. Each child already
    // creates its delivery task, so do not fire the delivery trigger twice.
    const field=r.group?'settlementProofs':'popbill';
    const current=w.resolution_evidence?.[field];
    const data={proofs:r.proofs,tradeIds:r.ids,auto:!!r.auto};
    if(JSON.stringify(current?.proofs?.map(p=>[p.key,p.state]))===JSON.stringify(r.proofs.map(p=>[p.key,p.state]))) continue;
    const change={resolution_evidence:{...w.resolution_evidence,[field]:{...data,verifiedAt:now}}};
    if(r.resolve && w.state==='open') Object.assign(change,{state:'resolved',resolved_at:now,resolution_kind:'operation_readback'});
    const saved=await db.write(w,change,now);
    if(saved.resolution_evidence?.[field]?.proofs?.map(p=>p.key).join()!==r.proofs.map(p=>p.key).join())throw Error('proof_readback_failed');
    changed.push(w.id);
  }
  return changed;
}
