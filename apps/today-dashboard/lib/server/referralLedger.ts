import { createHmac } from "node:crypto";

export type Row = unknown[];
export type Contract = { id:string; phone:string; name:string; status:string; fixed:boolean; start:string };
export type Credit = { first:string; usedOn:string; from:string; to:string; approvedName:string };
export const confirmed = (s: string) => /^(예약|반출|반납완료)$/.test(s);
export const bookingId = (s:string) => /^\d{6}-\d{3}$/.test(s);
const field = (v:unknown) => String(v ?? "").trim();
export function mobile(v:unknown) {
  let d = field(v).replace(/[^0-9]/g,"");
  if (/^821[016789]\d{7,8}$/.test(d)) d = "0" + d.slice(2);
  if (/^1[016789]\d{7,8}$/.test(d)) d = "0" + d;
  return /^01[016789]\d{7,8}$/.test(d) ? d : "";
}
export function inviteCode(secret:string, phone:string) {
  if (!mobile(phone)) throw new Error("연락처 확인 필요");
  return createHmac("sha256",secret).update("village:invite:v1:"+mobile(phone)).digest("hex").slice(0,20);
}
export function contract(row:Row):Contract {
  // GAS readSheet는 날짜/시각을 한국 시간 yyyy-MM-dd HH:mm:ss로 직렬화한다.
  const day = field(row[4]).match(/^\d{4}-\d\d-\d\d/)?.[0];
  const time = field(row[5]).match(/(?:^|\s)(\d{1,2}:\d\d)/)?.[1];
  return {id:field(row[0]),name:field(row[1]),phone:mobile(row[2]),status:field(row[9]),
    fixed:field(row[11]).includes("[기간확정견적"),start:day && time ? day+" "+time.padStart(5,"0") : ""};
}
export function credit(row:Row):Credit {
  return { to:mobile(row[0]),from:mobile(row[1]),first:field(row[2]),usedOn:field(row[3]),approvedName:field(row[4]) };
}
export function uniqueTrade(list:Contract[], id:string) {
  const rows = list.filter(r => r.id === id && confirmed(r.status));
  return bookingId(id) && rows.length === 1 && rows[0].phone ? rows[0] : null;
}
export function balance(phone:string, ledger:Credit[], list:Contract[]) {
  const available:Credit[] = [];
  let used = 0, pending = 0;
  for (const entry of ledger) {
    if (!phone || entry.from !== phone) continue;
    const first = uniqueTrade(list,entry.first);
    if (!entry.to || entry.to === phone || !first || first.phone !== entry.to || first.fixed ||
        ledger.filter(c => c.to === entry.to).length !== 1) { pending++; continue; }
    if (!entry.usedOn) { available.push(entry); continue; }
    const spent = uniqueTrade(list,entry.usedOn);
    if (spent && spent.phone === phone && !spent.fixed && ledger.filter(c=>c.usedOn===entry.usedOn || c.first===entry.usedOn).length === 1) used++;
    else pending++;
  }
  return { counts:{earned:available.length+used, used, remaining:available.length, pending}, available };
}

export class ReferralIssue extends Error {}
export function prepare(mode:"new"|"use", id:string, code:string, list:Contract[], ledger:Credit[], secret:string) {
  const target = uniqueTrade(list,id);
  if (!target || target.status === "반납완료" || target.fixed) throw new ReferralIssue("일반 요금으로 예약 또는 반출 중인 거래를 확인하세요.");
  if (ledger.some(c=>c.usedOn===id)) throw new ReferralIssue("이미 소개 할인이 연결된 거래입니다.");
  if (mode === "use") {
    if (ledger.some(c=>c.first===id)) throw new ReferralIssue("이 거래에는 이미 신규 고객 할인이 연결돼 있습니다.");
    const {counts,available} = balance(target.phone,ledger,list);
    const entry = available[0];
    if (!entry) throw new ReferralIssue("현재 사용할 수 있는 소개 할인이 없습니다. 이름으로만 접수된 내역은 별도 확인해 주세요.");
    return {target,entry:{...entry,usedOn:id}, remaining:counts.remaining, sourceName:target.name};
  }
  if (!/^[a-f0-9]{20}$/.test(code)) throw new ReferralIssue("소개 코드 20자리를 확인하세요.");
  const sources = list.filter(r => bookingId(r.id) && confirmed(r.status) && r.phone && inviteCode(secret,r.phone) === code);
  if (new Set(sources.map(r=>r.phone)).size !== 1) throw new ReferralIssue("유효한 소개 코드를 찾을 수 없습니다.");
  const source = sources[sources.length-1];
  if (source.phone === target.phone) throw new ReferralIssue("본인을 소개할 수 없습니다.");
  const prior = ledger.filter(c=>c.to===target.phone);
  const old = prior[0];
  if (prior.length && (prior.length !== 1 || old.first !== id || old.from || old.usedOn || !old.approvedName ||
      !sources.some(s=>s.name === old.approvedName))) throw new ReferralIssue("이미 등록된 소개 이력과 첫 대여 건을 확인하세요.");
  if (!target.start || list.some(c=>c.phone===target.phone && c.id!==id && !/^(예약취소|취소|폐기)/.test(c.status) &&
      (!c.start || c.start < target.start || (c.start === target.start && c.id < id)))) {
    throw new ReferralIssue("첫 대여 일시와 이전 대여 이력을 확인하세요. 신규 고객 할인은 첫 대여 1회만 적용됩니다.");
  }
  return {target,sourceName:old?.approvedName || source.name, remaining:0,
    entry:{from:source.phone,to:target.phone,first:id,usedOn:"",approvedName:old?.approvedName || ""}};
}
