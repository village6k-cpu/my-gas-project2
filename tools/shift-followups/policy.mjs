// All schedule arithmetic uses Korean shop time, regardless of the host timezone.
export const MIN = 60000, DAY = 1440 * MIN, KST = 540 * MIN;
export const local = ms => new Date(ms + KST).toISOString().slice(0,16).replace('T',' ');
export const stamp = ms => local(ms).slice(5).replace('-', '/');
export const validId = id => /^\d{6}-\d{3,5}$/.test(id);
export function shiftAt(ms, roster, grace = 0) {
  const d = new Date(ms + KST);
  const midnight = Date.parse(local(ms).slice(0,10) + 'T00:00:00+09:00');
  for (const {days, start, end, person} of roster) {
    if (!days.includes(d.getUTCDay())) continue;
    const from = midnight + start * 60 * MIN, to = midnight + end * 60 * MIN;
    if (ms >= from && ms < to + grace) return {from, to, person, key:local(from)};
  }
  return null;
}

export function nextShift(now, roster) {
  for (let ms = Math.ceil(now / 3600000) * 3600000; ms <= now + 8*DAY; ms += 3600000) {
    const s = shiftAt(ms, roster);
    if (s && s.from >= now) return s;
  }
  throw Error('근무표 오류');
}

const noteCommand = note => String(note || '').split(/\r?\n/).map(v=>v.trim())
  .filter(line=>/^(후속|대표확인)(?:\s|$)/.test(line)).at(-1) || '';
export function parseNote(note, now) {
  const raw = noteCommand(note);
  if (!raw) return {raw};
  const help = raw.match(/^대표확인\s+(.{2,})$/);
  if (help) return {raw, help:help[1]};
  const m = raw.match(/^후속\s+(\d{1,2})[\/-](\d{1,2})\s+(\d{1,2}):(\d{2})\s+(.{2,})$/);
  if (m) {
    const [, month, day, hour, minute, reason] = m;
    const md = [month,day].map(v=>v.padStart(2,'0')).join('-');
    const year = Number(local(now).slice(0,4)) + (local(now).slice(5,7)==='12' && +month===1 ? 1:0);
    const date = year + '-' + md + ' ' + hour.padStart(2,'0') + ':' + minute;
    const at = Date.parse(date.replace(' ','T') + ':00+09:00');
    if (at > now && at <= now + 31 * DAY && local(at)===date) return {raw, at, reason};
  }
  return {raw, invalid:true};
}

function issues(row) {
  const counts = [...Object.values(row.return_counts || {}), ...Object.values(row.packed || {})];
  return ['reportedMissing','damaged','lost'].flatMap((key,i) => {
    const n = counts.reduce((sum,c)=>sum + (Number(c?.[key]) || 0),0);
    return n>0 ? [['미반납 보고','파손','분실'][i]+' '+n+'개'] : [];
  });
}

export function evaluate(row, account, blocked, reviewed, approved, now, settlements) {
  const due = Date.parse(row.return_at);
  if (!(due <= now) || row.contract_status === '취소' || !validId(row.trade_id)) return null;
  const returned = row.return_done || row.contract_status==='반납완료';
  const flags = reviewed ? [] : issues(row);
  const open = !returned;
  const balance = account?.balance;
  const positive = Number.isSafeInteger(balance) && balance > 0;
  const conflict = !account || account.review_required !== false || account.needs_projection !== false || blocked ||
    account.billed_amount !== row.amount || ['계약누락','취소'].includes(account.contract_status) ||
    account.status !== row.deposit_status || !(Date.parse(account.observed_at) >= now - DAY);
  const unpaid = ['미입금','부분입금'].includes(row.deposit_status);
  // Missing/legacy fields and a positive projection are not proof of a debt.
  // The handover applies to money only. A later extension cannot transfer an existing debt.
  const staffSettlement = !settlements?.ownerOnly && (!settlements || (due > settlements.after && !settlements.ownerTrades[row.trade_id]));
  const check = staffSettlement && (positive || unpaid || row.payment_warning) &&
    !(account?.status==='입금완료' && balance===0 && !account.review_required && !account.needs_projection) &&
    row.deposit_status !== '환불';
  const amount = check && positive && !conflict && approved === balance && unpaid ? balance : null;
  if (!open && !flags.length && !check) return null;
  const labels = [];
  if (open) labels.push(row.setup_done || row.contract_status==='반출' ? '반납 미마감 · 실물 확인' : '반출·반납 기록 대조');
  if (flags.length) labels.push(flags.join(' / ')+(staffSettlement?' · 회수·배상 확인':' · 실물과 검수 기록 확인'));
  if (check) labels.push(amount ? '확인 미수 '+amount.toLocaleString('ko-KR')+'원 · 수납 재확인' : '정산 대조 · 미수 미확정');
  return {id:row.trade_id,due,open,check,flags,amount,labels,
    signature:JSON.stringify([due,open,flags,check,check?balance:null]),
    note:row.note_checkin, priority:flags.length ? 0 : open ? 1 : amount ? 2 : 3};
}

const order = (a,b)=>a.priority-b.priority || b.due-a.due || a.id.localeCompare(b.id);
const escape = str => String(str).replace(/[&<>]/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[s]))
  .replace(/\b01[016789][- ]?\d{3,4}[- ]?\d{4}\b/g,'[연락처]').slice(0,75);

// Labels are delivery-only. Do not change the case signature or persist customer names in case history.
const label=value=>String(value||'').normalize('NFC')
  .replace(/https?:\/\/\S+|www\.\S+|\S+@\S+|<[^>]*>|(?:\+?\d[ .()-]*){8,}/gi,' ')
  .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e|<>@&*~_\x60]/gu,' ').replace(/\s+/g,' ').trim().slice(0,24);
function title(c,row) {
  const who=label(row.customer_name).split(/[（(]/)[0].trim()||c.id;
  if (c.flags.length) {
    const items=Object.entries(row.return_counts||{}).filter(([,v])=>v?.reportedMissing>0||v?.damaged>0||v?.lost>0);
    const names=[...new Set(items.map(([key])=>label(row.itemNames?.get(key))).filter(Boolean))];
    const what=names.length?names.slice(0,2).join('·')+(names.length>2?' 외':'')+' ':'';
    const kind=c.flags.map(f=>f.split(' ')[0]).join('·');
    return who+' · '+what+kind+' 확인';
  }
  // Use only a known equipment category, never put check-in memo text in Slack.
  const pending=String(row.note_checkin||'').match(/(?:^|\n)\s*(배터리|충전기|메모리카드|케이블|삼각대|마이크)\s*(?:\d+\s*개)?\s*미반납(?:\s|$)/);
  if(c.open && pending) return who+' · '+pending[1]+' 회수 여부 확인';
  const action=row.setup_done||row.contract_status==='반출'?'실물 확인 후 반납 마감':'반출·반납 기록 대조';
  return who+' · '+(c.open?action:'수납 확인');
}
function link(c,cfg) {
  return '<'+cfg.dashboard+'/?returnTask='+c.id+(c.old?'#internal':'')+'|'+(c.title||c.id)+'>';
}
function rowText(c, cfg, person) {
  const owner = c.owner && c.owner!==person ? ' · 담당 '+cfg.people[c.owner].name+' / 대행' : '';
  const next = c.at ? '\n   ↳ '+stamp(c.at)+' 재확인 · '+escape(c.reason) : '';
  const details=c.labels.filter(l=>!c.title?.endsWith(l) && !l.startsWith('반납 미마감'))
    .map(l=>l.replace(' · 실물과 검수 기록 확인',''));
  return '• '+link(c,cfg)+'\n   '+c.id+' · '+stamp(c.due)+owner+(details.length?' · '+details.join(' / '):'')+next;
}

export function staffText(type, rows, person, cfg, until, now) {
  const titles = {start:'출근 즉시 처리', due:'재확인 기한 도래', reminder:'조치 기록 미확인', close:'퇴근 전 최종 확인', invalid:'기록 형식 수정 필요'};
  const title = '🔴 *[필수 업무] '+titles[type]+'* · '+cfg.people[person].name+'님 · '+rows.length+'건';
  const deadline = '*'+local(until).slice(-5)+'까지* 아래 이름을 눌러 반납 카드에 기록해 주세요.';
  const correction=type==='invalid'?'반납 메모의 날짜·시각·사유를 확인하십시오. 다음 31일 이내의 실제 시각을 입력해야 합니다.':'';
  const hasMoney=rows.some(r=>r.check);
  const normal=rows.filter(r=>!r.old);
  const old=rows.filter(r=>r.old);
  return [title,deadline,...(correction?[correction]:[]),
    ...(normal.length ? ['*우선 조치*',...normal.map(c=>rowText(c,cfg,person))] : []),
    ...(old.length ? ['*과거 기록 · 내부 대조만 · 고객 연락 금지*',...old.map(c=>rowText(c,cfg,person))] : []),
    ...(normal.length ? ['최근 건은 실물과 연장·연락 내역을 확인한 뒤 실제 미회수 건만 연락하세요.'] : []),
    ...(hasMoney ? ['정산 표시가 있는 건만 수납을 대조하십시오. 최종 견적과 입금 확인 전에는 독촉하지 마십시오.'] : []),
    '전부 회수했으면 *반납 완료*를 누르세요. 완료된 건은 품목과 메모만 확인하세요.',
    '택배 대기 등 남은 일은 *다음 확인 남기기*에서 시간과 내용을 저장하세요.'].join('\n');
}

// Run only against a complete snapshot. Keep only the relevant command from the check-in note.
export function plan(state, snapshot, cfg, now, sent) {
  const shift=shiftAt(now,cfg.roster,15*MIN);
  if (!shift) return [];
  const {key,from,to,person}=shift;
  const messages=[];
  const emit=(kind,recipient,rows,text,extra='')=>{
    if (!rows.length) return;
    const id=[key,kind,extra].join('|');
    if (!sent[id]) messages.push({id,kind,recipient,ids:rows.map(c=>c.id),text,
      versions:Object.fromEntries(rows.map(c=>[c.id,JSON.stringify([c.signature,c.raw,c.amount])]))});
  };
  if (state.shift?.key!==key) state.shift={key,old:[],assigned:{}};
  const batch=state.shift, active=[], available=[], old=[], invalid=[], help=[];
  const openIds = new Set(), titles = new Map();
  const display=c=>({...c,title:titles.get(c.id)});
  for (const row of snapshot.trades) {
    const id=row.trade_id;
    const c=evaluate(row,snapshot.money.get(id),snapshot.blocked.has(id),snapshot.reviewed.has(id),cfg.approved?.[id],now,{ownerOnly:true});
    if (!c) {delete state.cases[id]; continue;}
    openIds.add(id);
    const prev=state.cases[id];
    const note=parseNote(c.note,now);
    delete c.note;
    const owner=snapshot.actors.get(id) || prev?.owner || null;
    const item={...c,owner,raw:note.raw,old:c.due < state.cutoff};
    if (prev?.signature === c.signature && prev.closed) {state.cases[id]=prev; continue;}
    if (prev?.raw===note.raw && prev.due===c.due) {
      Object.assign(item,{at:prev.at,reason:prev.reason,help:prev.help,invalid:prev.invalid,noted:prev.noted,reportedHelp:prev.reportedHelp});
    } else if (note.raw) {
      Object.assign(item,{at:note.at,reason:note.reason,help:note.help,invalid:note.invalid,noted:now});
    }
    state.cases[id]=item;
    titles.set(id,title(item,row));
    if (item.help) {help.push(item);continue;}
    if (item.at>now) continue;
    if (item.invalid && batch.assigned[id]) invalid.push(item);
    if (item.old && !item.at && !batch.old.includes(id)) old.push(item);
    else available.push(item);
  }
  // The snapshot includes every previously tracked ID (also on incremental polls).
  for (const id of Object.keys(state.cases)) if (!openIds.has(id)) delete state.cases[id];
  if (!batch.chosen && now<to) {
    const picks=old.sort((a,b)=>Number(b.open)-Number(a.open) || b.due-a.due || order(a,b)).slice(0,3);
    batch.old=picks.map(c=>c.id);
    batch.chosen=true;
    available.push(...picks);
  }
  for (const c of old) if (!batch.old.includes(c.id) && !c.closed) delete state.cases[c.id];
  available.sort((a,b)=>(a.at || Infinity)-(b.at || Infinity)||order(a,b));
  const newlyDue=[];
  for (const c of available) {
    c.owner ||= person;
    let a=batch.assigned[c.id];
    if ((!a || (c.at && c.at>a.at)) && now<to) {
      a=batch.assigned[c.id]={at:now};
      newlyDue.push(c);
    }
    if (a) active.push(c);
  }
  const groups=(rows,cb)=>{
    let group=[],size=0,index=0;
    for (const c of rows) {
      const n=rowText(display(c),cfg,person).length+String(c.help||'').slice(0,75).length+2;
      if (size+n>3050) {cb(group,index++);group=[];size=0;}
      group.push(c);size+=n;
    }
    if (group.length) cb(group,index);
  };
  if (now<to) {
    const staff=(kind,rows,deadline)=>groups(rows,chunk=>{
      const suffix=chunk.map(c=>c.id+'@'+batch.assigned[c.id].at).join(',');
      const id=[key,kind,suffix].join('|');
      for (const c of chunk) {
        const a=batch.assigned[c.id];
        if (kind==='start'||kind==='due') {a.notice=id;a.noticeOwner=c.owner;}
        if (kind==='close'&&!c.old&&c.owner===a.noticeOwner)
          a.final={id,signature:c.signature,raw:c.raw};
      }
      emit(kind,person,chunk,staffText(kind,chunk.map(display),person,cfg,deadline,now),suffix);
    });
    if (newlyDue.length) staff(batch.started?'due':'start',newlyDue,Math.min(now+30*MIN,to));
    batch.started=true;
    const delivered=active.filter(c=>sent[batch.assigned[c.id].notice]);
    const withoutAction=delivered.filter(c=>!c.invalid && now>=sent[batch.assigned[c.id].notice]+30*MIN);
    const unsent=(kind,rows)=>rows.filter(c=>!batch.assigned[c.id][kind]);
    const remind=(kind,rows,deadline)=>{
      const selected=unsent(kind,rows);
      if (!selected.length) return;
      staff(kind,selected,deadline);
      selected.forEach(c=>{batch.assigned[c.id][kind]=true;});
    };
    remind('invalid',invalid.filter(c=>delivered.includes(c)),to);
    if (now>=to-30*MIN) remind('close',delivered.filter(c=>now>=sent[batch.assigned[c.id].notice]+5*MIN),to);
    else remind('reminder',withoutAction,Math.min(now+15*MIN,to));
  }
  const ownerRows=help.filter(c=>!c.reportedHelp);
  groups(ownerRows,chunk=>{
    emit('help','owner',chunk,['🟠 *대표 판단 필요*',...chunk.map(c=>link(display(c),cfg)+' · '+escape(c.help))].join('\n'),chunk.map(c=>c.id+'@'+c.noted).join(','));
    chunk.forEach(c=>{c.reportedHelp=true;});
  });
  return messages;
}
