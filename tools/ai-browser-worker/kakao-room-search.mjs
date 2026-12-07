// Evidence-gated UI search only. No contact cache, fuzzy identity, or message sending.
export class KakaoRoomSearchError extends Error {
  constructor(code, message, {retryable = false, attempts = 0} = {}) {
    super(message);
    this.name = 'KakaoRoomSearchError';
    Object.assign(this, {code, retryable, attempts});
  }
}

export async function findKakaoRoom(page, name, {timeoutMs = 12000, attempts = 2, candidateRoomId} = {}) {
  const exact = new RegExp('^' + RegExp.escape(name) + '$');
  let lastCode = 'search_incomplete';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await page.getByRole('textbox', {name:'채팅방 이름 검색', exact:true}).fill(name, {timeout:8000});
      // Register BEFORE click. A pre-search/stale DOM match is not search evidence.
      const pending = page.waitForResponse(response => {
        try {
          const url = new URL(response.url());
          return url.origin === 'https://business.kakao.com'
            && url.pathname === '/api/profiles/_xhPMls/chats/search'
            && response.request().method() === 'POST'
            && response.request().postDataJSON()?.keyword === name;
        } catch { return false; }
      }, {timeout:timeoutMs}).then(response => ({response}), error => ({error}));
      await page.getByRole('button', {name:'검색', exact:true}).click({timeout:8000});
      const settled = await pending;
      if (settled.error) throw settled.error;
      const response = settled.response;
      if (!response.ok()) { lastCode = 'search_http_error'; continue; }
      const data = await response.json();
      if (!Array.isArray(data?.items) || typeof data.has_next !== 'boolean') {
        lastCode = 'search_invalid_response'; continue;
      }
      const matches = data.items.filter(item => item?.name === name);
      const ids = matches.map(item => String(item.id ?? ''));
      if (ids.some(id => !/^\d+$/.test(id)) || new Set(ids).size !== ids.length) {
        lastCode = 'search_invalid_response'; continue;
      }
      if (candidateRoomId !== undefined) {
        if (!ids.includes(candidateRoomId)) {
          throw new KakaoRoomSearchError('candidate_not_in_search', 'This room ID was not found in the fresh exact-name search; no room was opened', {attempts:attempt});
        }
        return {expectedRoomId:candidateRoomId, searchAttempts:attempt};
      }
      if (ids.length > 1) {
        const error = new KakaoRoomSearchError('ambiguous_room', 'Multiple exact-name rooms were found. Compare the returned candidates by reading their conversations.', {attempts:attempt});
        error.candidateRoomIds = ids;
        error.searchComplete = !data.has_next;
        throw error;
      }
      // A first page or the current status filter cannot establish global absence.
      if (data.has_next) { lastCode = 'search_incomplete'; continue; }
      if (matches.length === 0) { lastCode = 'no_exact_match_in_current_view'; continue; }
      const id = ids[0];
      const roomName = page.locator('strong.tit_info').filter({hasText:exact});
      await roomName.first().waitFor({state:'visible',timeout:4000});
      const count = await roomName.count();
      if (count > 1) throw new KakaoRoomSearchError('ambiguous_room', 'Multiple visible Kakao rooms have that exact name; no room was opened', {attempts:attempt});
      if (count !== 1) { lastCode = 'search_dom_not_ready'; continue; }
      return {roomName, expectedRoomId:id, searchAttempts:attempt};
    } catch (error) {
      if (error instanceof KakaoRoomSearchError) throw error;
      lastCode = error.name === 'TimeoutError' ? 'search_timeout' : 'search_failed';
    }
  }
  throw new KakaoRoomSearchError(lastCode,
    'Kakao room lookup could not be verified after bounded retry. This is NOT evidence that the customer or room does not exist. Do not ask staff to re-provide a known name solely from this result; inspect search scope/status and retry safely.',
    {retryable:true,attempts});
}
