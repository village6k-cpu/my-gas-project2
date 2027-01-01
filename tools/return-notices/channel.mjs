// Local-only queue for the channel agent. No browser driver or direct
// messenger API here. The agent must first verify the existing conversation.
import {realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {connect, mobile} from './worker.mjs';

function validate(row) {
  if (!row || !/^\d{6}-\d{3}$/.test(row.trade_id) || !mobile(row.phone)
      || !/^\d{4}-\d{2}-\d{2}$/.test(row.expires)
      || !['delivery_failed','template_rejected'].includes(row.route_reason)) throw Error('invalid recipient');
  return row;
}

function message(row) {
  return [
    '(광고) 빌리지 | 0507-1487-3114',
    '',
    '첫 대여를 마쳐 주셔서 감사합니다. 다음 대여에 사용하실 수 있는 혜택이 지급되었습니다.',
    '대여번호: '+row.trade_id,
    '혜택: 다음 대여료 10% 할인 (최대 2만 원)',
    '사용 기한: '+row.expires+'까지',
    '본인 1회 사용 가능하며 다른 쿠폰과 중복되지 않습니다. 결제 전 직원에게 말씀해 주세요.',
    '',
    '무료 수신거부: 카카오톡 채널 홈에서 채널 차단'
  ].join('\n');
}

export async function channelAction(db,[action,id,room,verified]) {
  const path='return_offer_channel_jobs';
  if (action==='pending') {
    return db(path+'?select=dispatch_id,trade_id,route_reason,expires&order=expires,trade_id&limit=10');
  }
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id||'')) throw Error('dispatch');
  const key='dispatch_id=eq.'+id;
  if(action==='inspect' || action==='claim') {
    const rows=await db(path+'?'+key);
    if(rows.length!==1) return {eligible:false};
    const job=validate(rows[0]);
    if(action==='inspect') return {eligible:true,trade:job.trade_id,name:job.customer_name,
      phone:job.phone,expires:job.expires,reason:job.route_reason};
    if(!/^chat:\d{5,26}$/.test(room) || verified!=='verified-customer-chat') throw Error('review required');
    const locked=await db('rpc/claim_return_offer_channel',{p_dispatch:id,p_room:room});
    return locked===true ? {claimed:true,room,trade:job.trade_id,body:message(job)} : {claimed:false};
  }
  const states={sent:'channel_delivered',uncertain:'unknown',hold:'held',blocked:'blocked'};
  if(!Object.hasOwn(states,action)) throw Error('status');
  const claimed=action==='sent'||action==='uncertain';
  if(claimed && !/^chat:\d{5,26}$/.test(room)) throw Error('room');
  const filter=claimed?'state=eq.channel_sending&room_key=eq.'+encodeURIComponent(room):'state=eq.channel_ready';
  const next=states[action];
  const saved=await db('return_offer_requests?'+key+'&'+filter+'&select=state,dispatch_id',
    {state:next,finished_at:new Date().toISOString()},'PATCH');
  if(saved.length!==1 || saved[0].state!==next || saved[0].dispatch_id!==id) throw Error('receipt');
  return {state:next};
}
if(process.argv[1] && realpathSync(process.argv[1])===fileURLToPath(import.meta.url)) {
  channelAction(connect(),process.argv.slice(2)).then(result=>console.log(JSON.stringify(result)))
    .catch(()=>{console.error('재방문 안내 처리 상태 확인 필요. 추가 전송 금지.');process.exitCode=1;});
}
