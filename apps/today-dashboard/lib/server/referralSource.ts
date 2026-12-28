import { gasPost } from "./gasPublic";
import { balance, bookingId, contract, credit, inviteCode, uniqueTrade, type Row } from "./referralLedger";
import { getVillageGasInternalKey } from "./gasInternalKey.mjs";

type Sheet = { headers?:string[]; data?:Row[]; results?:{data:Row}[] };
const headers = ["소개받은 고객 연락처","소개한 고객 연락처","소개받은 고객 적용 건","소개한 고객 적용 건"];
export async function readLedger() {
  const sheet = await gasPost({action:"read"},new URLSearchParams({sheet:"소개할인"})) as Sheet;
  if (!sheet.data || !headers.every((h,i)=>sheet.headers?.[i]===h) ||
      (sheet.headers?.[4] && sheet.headers[4]!=="승인된 소개자 성함")) throw new Error("소개할인 원장 확인 필요");
  return sheet.data.map(credit);
}

// 한 고객의 조회에서는 토큰으로 확인한 거래와 그 고객의 소개 내역에 연결된 거래만 읽는다.
export async function contracts(id?:string) {
  if (id !== undefined && !bookingId(id)) return [];
  const params = id ? new URLSearchParams({sheet:"계약마스터",col:"A",query:id})
    : new URLSearchParams({sheet:"계약마스터",range:"A1:L"});
  const sheet = await gasPost({action:id ? "search" : "read"},params) as Sheet;
  const rows = id ? sheet.results?.map(x=>x.data).filter(r=>r[0]===id) : sheet.data;
  if (!rows || sheet.headers?.[0]!=="거래ID" || sheet.headers?.[2]!=="예약자연락처" ||
      sheet.headers?.[9]!=="계약상태" || sheet.headers?.[11]!=="비고") throw new Error("계약 기준 확인 필요");
  return rows.filter(r=>r[0]).map(contract);
}

export async function personalBenefits(id:string) {
  const [rows,ledger] = await Promise.all([contracts(id),readLedger()]);
  const own = uniqueTrade(rows,id);
  if (!own) return null;
  const code = inviteCode(getVillageGasInternalKey(),own.phone);
  const ids = Array.from(new Set(ledger.filter(c=>c.from===own.phone).flatMap(c=>[c.first,c.usedOn]).filter(bookingId)));
  const linked = [];
  for (let i=0; i<ids.length; i+=4) {
    linked.push(...(await Promise.all(ids.slice(i,i+4).map(x=>contracts(x)))).flat());
  }
  return { code, ...balance(own.phone,ledger,linked).counts };
}
