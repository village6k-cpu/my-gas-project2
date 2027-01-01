const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fixture = () => ({
  ledger: [['260112-001','26-01-12','검증회원','+82 10 6543 9876',false]],
  contracts: [['260112-001','2026. 1. 12','검증회원','010-6543-9876','반납완료']],
  returns: [], photos: [], visits: [],
});
const load = async input => (await import('../scripts/build-pickup-history.mjs')).buildHistory(input);

test('normalizes mobile and dates and deduplicates the closed visit register without storing contacts',async()=>{
  const src = fixture();
  src.visits.push(['검증회원','1065439876',1],['검증회원','010-6543-9876',3],['이름만','','10'],['예약뿐','010-6543-9999',0]);
  const result = await load(src);
  assert.equal(result.evidence.length,2);
  assert.equal(result.pairs,1);
  assert.equal(result.evidence[0][0],createHash('sha256').update('01065439876:검증회원').digest('hex'));
  assert.equal(result.evidence[0][3],'2026-01-12');
  assert.equal(result.audit.legacyInsufficient,2);
  assert.doesNotMatch(JSON.stringify(result),/검증회원|01065439876/);
});

test('a paid/dated reservation alone, a mismatch, ambiguous ID, cancellation or post-rollout row never grants clearance',async()=>{
  for (const change of [
    f => f.contracts[0][4]='예약',
    f => f.contracts[0][2]='다른사람',
    f => f.contracts[0][3]='010-6543-9999',
    f => f.contracts[0][1]='2026-01-10',
    f => f.ledger[0][1]='2026-02-30',
    f => f.ledger.push([...f.ledger[0]]),
    f => f.ledger[0][4]=true,
    f => {f.contracts[0][4]='취소'; f.photos.push('260112-001');},
    f => {f.ledger[0][1]=f.contracts[0][1]='2027-01-01';},
    f => {f.ledger[0][3]=f.contracts[0][3]='';},
  ]) {
    const input = fixture(); change(input);
    assert.equal((await load(input)).evidence.length,0,String(change));
  }
});

test('a matched actual photo or return is evidence, with no name-only fallback',async()=>{
  const input = fixture();
  input.contracts = [];
  assert.equal((await load(input)).evidence.length,0);
  input.photos = ['260112-001'];
  assert.equal((await load(input)).evidence.length,1);
  input.photos = [];
  input.returns = [['260112-001','2026-01-12','검증회원','1065439876','정상반납']];
  assert.equal((await load(input)).evidence.length,1);
  input.ledger[0][3]='';
  input.returns[0][2]='다른사람';
  assert.equal((await load(input)).evidence.length,0);
});
