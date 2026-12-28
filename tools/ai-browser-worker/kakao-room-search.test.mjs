import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('./hermes-browser.mjs', import.meta.url), 'utf8');
const body = source.slice(source.indexOf('async function openKakaoRoom('), source.indexOf('\nconst server ='));
const helper = source.includes("from './kakao-room-search.mjs'")
  ? await import('./kakao-room-search.mjs') : {};

// Small Playwright boundary double: virtual response delay, not wall-clock sleeps.
function fixture({ delay = 10000, count = 1, statuses = [200], hasNext = false, wrongKeyword = false } = {}) {
  let searched = false, completed = false, closed = false, clicked = false, attempts = 0;
  let candidateUrl;
  let release;
  const clickSignal = () => new Promise(resolve => { release = resolve; });
  let signal = clickSignal();
  const response = () => ({
    url: () => 'https://business.kakao.com/api/profiles/_xhPMls/chats/search?size=20',
    request: () => ({ postDataJSON: () => ({ keyword: wrongKeyword ? '다른사람' : '최원우' }), method: () => 'POST' }),
    ok: () => statuses[Math.min(attempts - 1, statuses.length - 1)] === 200,
    status: () => statuses[Math.min(attempts - 1, statuses.length - 1)],
    json: async () => ({items: Array.from({length:count}, (_,i) => ({name:'최원우',id:String(100+i)})),has_next:hasNext})
  });
  const room = {
    filter: () => room, first: () => room,
    waitFor: async ({timeout}) => {
      if (!completed && delay > timeout) { const e = new Error('timed out'); e.name = 'TimeoutError'; throw e; }
      if (count === 0) { const e = new Error('no visible element'); e.name = 'TimeoutError'; throw e; }
      completed = true;
    },
    count: async () => completed ? count : 0,
    click: async () => { clicked = true; }
  };
  const page = {
    getByRole: (_role, {name}) => name === '검색' ? { click: async () => { searched=true;attempts++;release(); } } : {fill:async () => {}},
    locator: selector => selector === 'strong.tit_user' ? {filter: () => ({waitFor:async () => {}})} : room,
    waitForResponse: async (predicate, {timeout}) => {
      await signal; signal=clickSignal();
      if (delay > timeout || !predicate(response())) {const e=new Error('response timeout');e.name='TimeoutError';throw e;}
      completed = response().ok(); return response();
    },
    goto: async url => { candidateUrl = url; },
    url: () => candidateUrl || (clicked ? 'https://business.kakao.com/space/353491/channel/_xhPMls/chats/100' : 'https://business.kakao.com/space/353491/channel/_xhPMls/chats'),
    close: async () => { closed = true; }
  };
  return {page, read:()=>({searched,closed,clicked,attempts})};
}
function opener(page) {
  const args = ['openBackgroundPage','browser','KAKAO_CHAT_LIST','own','state','BrowserTargetError','findKakaoRoom'];
  return new Function(...args, body + '\nreturn openKakaoRoom;')(
    async()=>page, {}, 'https://business.kakao.com/space/353491/channel/_xhPMls/chats',
    ()=> 'owned-test-handle', async (handle, page)=>({ handle, url: page.url(), snapshot: 'latest conversation' }),
    class BrowserTargetError extends Error {}, helper.findKakaoRoom);
}
test('a real room delayed beyond legacy 6s must not be reported missing', async () => {
  const f=fixture();
  const result=await opener(f.page)({},'최원우',{});
  assert.equal(result.verifiedRoom,true);
  assert.equal(f.read().clicked,true);
});

test('a completed empty search is scoped, never global customer absence', async () => {
  const f=fixture({delay:0,count:0});
  await assert.rejects(opener(f.page)({},'최원우',{}), e => e.code==='no_exact_match_in_current_view' && e.retryable);
  assert.deepEqual(f.read(),{searched:true,closed:true,clicked:false,attempts:2});
});
test('exhausted slow search stays a retryable timeout and closes only its task page', async () => {
  const f=fixture({delay:30000});
  await assert.rejects(opener(f.page)({},'최원우',{}),e=>e.code==='search_timeout' && e.retryable && e.attempts===2);
  assert.equal(f.read().clicked,false); assert.equal(f.read().closed,true);
});
test('a transient HTTP failure is retried before opening', async () => {
  const f=fixture({delay:0,statuses:[500,200]});
  assert.equal((await opener(f.page)({},'최원우',{})).verifiedRoom,true);
  assert.equal(f.read().attempts,2);
});
test('a response for another keyword is not accepted', async () => {
  const f=fixture({delay:0,wrongKeyword:true});
  await assert.rejects(opener(f.page)({},'최원우',{}),e=>e.code==='search_timeout');
  assert.equal(f.read().clicked,false);
});
test('duplicate exact names return verified search candidate IDs without clicking', async () => {
  const f=fixture({delay:0,count:2});
  await assert.rejects(opener(f.page)({},'최원우',{}), e => {
    assert.equal(e.code, 'ambiguous_room');
    assert.deepEqual(e.candidateRoomIds, ['100', '101']);
    assert.equal(e.searchComplete, true);
    return true;
  });
  assert.equal(f.read().clicked,false);
});
test('a paginated response cannot prove uniqueness or absence', async () => {
  const f=fixture({delay:0,hasNext:true});
  await assert.rejects(opener(f.page)({},'최원우',{}),e=>e.code==='search_incomplete');
  assert.equal(f.read().clicked,false);
});
test('duplicate candidates on a later-paginated search are marked incomplete', async () => {
  const f = fixture({delay:0,count:2,hasNext:true});
  await assert.rejects(opener(f.page)({}, '최원우', {}), error =>
    error.code === 'ambiguous_room' && error.candidateRoomIds.length === 2 && error.searchComplete === false);
});
test('reading a matched candidate verifies the exact room and closes its read tab', async () => {
  const f = fixture({delay:0,count:2});
  const output = await opener(f.page)({}, '최원우', { action:'kakao_read_candidate', room_id:'101' });
  assert.equal(output.verifiedRoom, true);
  assert.equal(output.roomId, '101');
  assert.equal(output.handle, undefined);
  assert.equal(output.snapshot, 'latest conversation');
  assert.deepEqual(f.read(), { searched:true, closed:true, clicked:false, attempts:1 });
});
test('unlisted and redirected candidates cannot yield conversation evidence', async () => {
  const f = fixture({delay:0,count:2});
  await assert.rejects(opener(f.page)({}, '최원우', { action:'kakao_read_candidate', room_id:'102' }),
    error => error.code === 'candidate_not_in_search');
  assert.equal(f.read().closed, true);
  const redirected = fixture({delay:0,count:2});
  redirected.page.url = () => 'https://business.kakao.com/space/353491/channel/_xhPMls/chats/100';
  await assert.rejects(opener(redirected.page)({}, '최원우', { action:'kakao_read_candidate', room_id:'101' }),
    /not a verified/);
  assert.equal(redirected.read().closed, true);
});
test('a stale clicked room ID cannot become a verified room', async () => {
  const f=fixture({delay:0});
  f.page.url=()=> 'https://business.kakao.com/space/353491/channel/_xhPMls/chats/999';
  await assert.rejects(opener(f.page)({},'최원우',{}),/not a verified/);
  assert.equal(f.read().closed,true);
});

export {fixture,opener};
