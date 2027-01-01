/**
 * One-time pre-2027 evidence. Subsequent pickups use village.trades and the
 * verified checkout receipt directly. Never run this on the card request path.
 *
 * Feed a private JSON projection (displayed values, no headers, no document URLs):
 * ledger     거래내역 [E ID, A date, B name, F phone, cancellation flag from N]
 * contracts  계약마스터 [A ID, E date, B name, C phone, J status]
 * returns    장비체크 [A ID, K date, B name, I phone, C status]
 * photos     distinct 거래ID from 반출반납 사진 with a nonempty 반출/반납 photo
 * visits     노션임시 [A name, B phone, C pre-migration visit count]
 * The current 고객DB counter can include uncollected orders. Never use it.
 * node scripts/build-pickup-history.mjs INPUT.json OUTPUT.json
 * Keep both files outside the repository. Only aggregates go to the console.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const digest = value => createHash('sha256').update(value).digest('hex');
const text = value => String(value ?? '').trim();
const tradeId = /^\d{6}-\d{3,5}$/;
const returned = new Set(['정상반납','반납완료','정상','파손','분실']);
const invalidNames = new Set(['미정','미상','고객','테스트','예약자']);
const validName = n => n.length >= 2 && n.length <= 80 && !invalidNames.has(n);
function mobile(raw) {
  const s = text(raw).replace(/[ ().-]/g,'').replace(/^(0|[+]?82)?10/,'010');
  return /^010[0-9]{8}$/.test(s) && !/^010([0-9])\1{7}$/.test(s)
    && !['01012345678','01000001234'].includes(s) ? s : '';
}
function day(raw) {
  const m = text(raw).match(/^(\d{4}|\d\d)[./-]\s*(\d{1,2})[./-]\s*(\d{1,2})\.?$/);
  if (!m) return '';
  const d = [m[1].length === 2 ? '20' + m[1] : m[1], m[2].padStart(2,'0'), m[3].padStart(2,'0')].join('-');
  const parsed = new Date(d+'T00:00:00Z');
  return Number.isFinite(+parsed) && parsed.toISOString().startsWith(d) ? d : '';
}
function group(rows) {
  const byId = new Map();
  for (const r of rows) {
    const id = text(r[0]);
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(r);
  }
  return byId;
}

export function buildHistory(input) {
  const rows = new Map(), audit = {};
  const count = key => { audit[key] = (audit[key] ?? 0) + 1; };
  const save = (name, phone, ref, date) => {
    const key = digest(phone + ':' + name);
    rows.set(key + '/' + ref, [key, digest('pickup-mobile:' + phone), ref, date]);
  };
  for (const [a,b,c] of input.visits) {
    const name = text(a), phone = mobile(b);
    if (!validName(name) || !phone || !Number.isSafeInteger(+c) || +c < 1) {
      count('legacyInsufficient'); continue;
    }
    save(name, phone, 'visits', null);
    count('legacyMatched');
  }
  const ledgers = group(input.ledger), master = group(input.contracts);
  const equipment = group(input.returns), photos = new Set(input.photos);
  function classify(row) {
    const id = text(row[0]), date = day(row[1]), name = text(row[2]);
    const contracts = master.get(id) ?? [], returns = equipment.get(id) ?? [];
    if (!tradeId.test(id) || !date || !validName(name)) return 'invalid';
    if (date >= '2027-01-01') return 'live';
    if (ledgers.get(id).length !== 1 || contracts.length > 1) return 'duplicate';
    if (row[4] !== false || contracts.some(r => text(r[4]) === '취소')) return 'cancelled';
    const phones = new Set();
    for (const r of [row, ...contracts, ...returns]) {
      if (text(r[2]) !== name || (text(r[1]) && day(r[1]) !== date)) return 'conflict';
      if (text(r[3])) {
        const normalized = mobile(r[3]);
        if (!normalized) return 'badPhone';
        phones.add(normalized);
      }
    }
    if (phones.size !== 1) return phones.size ? 'conflict' : 'missingPhone';
    if (!photos.has(id) && !contracts.some(r => ['반출','반납완료'].includes(text(r[4])))
        && !returns.some(r => returned.has(text(r[4])))) return 'unconfirmed';
    save(name, [...phones][0], id, date);
    return 'ledgerMatched';
  }
  for (const row of input.ledger) count(classify(row));
  const evidence = [...rows.values()].sort((a,b) => a[0].localeCompare(b[0]) || a[2].localeCompare(b[2]));
  const pairs = new Set(evidence.map(r => r[0])).size;
  return { evidence, audit, pairs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source, output] = process.argv.slice(2);
  const input = JSON.parse(readFileSync(source,'utf8'));
  for (const field of ['ledger','contracts','returns','photos','visits']) {
    if (!Array.isArray(input[field]) || !input[field].length) throw new Error('Empty source: ' + field);
  }
  const {evidence, audit, pairs} = buildHistory(input);
  if (!audit.ledgerMatched || !audit.legacyMatched) throw new Error('Incomplete historical sources');
  writeFileSync(output, JSON.stringify(evidence), { mode: 0o600, flag: 'wx' });
  console.log(JSON.stringify({audit, pairs, evidence: evidence.length}));
}
