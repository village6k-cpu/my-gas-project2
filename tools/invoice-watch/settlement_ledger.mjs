import fs from 'node:fs';
import {getVillageGasInternalKey} from '../../apps/today-dashboard/lib/server/gasInternalKey.mjs';
const {file,ids,project}=JSON.parse(fs.readFileSync(0,'utf8'));
const env=JSON.parse(fs.readFileSync(file));
const url=fs.readFileSync(env.VILLAGE_FINANCE_ENV,'utf8').match(/^VILLAGE2_API_URL\s*=\s*["']?([^"'\s]+)/m)?.[1];
if(!url||new URL(url).origin!=='https://script.google.com'||!ids.length||ids.some(id=>!/^\d{6}-\d{3}$/.test(id)))throw Error('settings');
async function gas(action,extra){
 const res=await fetch(url,{method:'POST',signal:AbortSignal.timeout(80000),headers:{'Content-Type':'text/plain;charset=UTF-8'},
 body:JSON.stringify({key:getVillageGasInternalKey(env),action,...extra})});
 if(!res.ok)throw Error('ledger');
 const r=await res.json();if(r.success!==true)throw Error('ledger');return r;
}
if (project) {
 if(project.length!==ids.length||project.some((p,i)=>p.tradeId!==ids[i]||p.status!=='입금완료'||p.paidAmount!==p.billedAmount||p.balance||p.credit||p.reviewRequired))throw Error('balance');
 console.log(JSON.stringify(await gas('paymentLedgerProjection',{items:project})));
} else {
 const [snap,inv]=await Promise.all(['paymentLedgerSnapshot','taxInvoiceWorkspace'].map(a=>gas(a,{tids:ids})));
 if(snap.duplicateTradeIds?.length||[snap.accounts,inv.items].some(rr=>rr.length!==ids.length||ids.some(t=>rr.filter(x=>(x.trade_id||x.tradeId)===t).length!==1)))throw Error('source');
 console.log(JSON.stringify({accounts:snap.accounts,items:inv.items,buyers:inv.buyers.filter(b=>inv.items.some(i=>i.buyer.corpNum===b.id||i.buyer.corpName===b.name))}));
}
