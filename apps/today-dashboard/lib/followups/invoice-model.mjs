const TRADE_ID = /\b\d{6}-\d{3}\b/g;
export function invoiceWorkReferences(work) {
  const payload = work.payload || {};
  const primary = String(payload.business_key || '').match(TRADE_ID) || [];
  const text = [work.title, work.summary, payload.owner_request_summary, payload.recommended_action, payload.owner_task_key].filter(Boolean).join(' ');
  const originalIds = [...new Set(primary.length ? primary : text.match(TRADE_ID) || [])];
  const evidence = work.resolution_evidence || {};
  const verified = evidence.taxInvoice?.mgtKey && /^\d{6}-\d{3}$/.test(evidence.taxInvoice.tradeId) ? evidence.taxInvoice : null;
  const draft = /^\d{6}-\d{3}$/.test(evidence.invoiceDraft?.tradeId || '') ? evidence.invoiceDraft : null;
  // The old picker wrote a single draft even for requests containing several trades.
  // A reviewed list or explicit multi-selection takes precedence over that draft.
  const review = work.state === 'resolved' ? evidence.invoiceReview?.trades : null;
  const selected = Array.isArray(review) ? review.map(t => t.tradeId) : evidence.invoiceDraft?.tradeIds;
  const group = Array.isArray(selected) && selected.length && selected.every(id => /^\d{6}-\d{3}$/.test(id)) ? [...new Set(selected)] : null;
  const prepared = verified || (!group && originalIds.length <= 1 ? draft : null);
  const ids = prepared ? [prepared.tradeId] : group || originalIds;
  const requiredIds = originalIds.length > 1 ? originalIds : [];
  const multiple = ids.length > 1 || originalIds.length > 1;
  const complexReason = /현금영수증/.test(text) ? '현금영수증 건입니다. 세금계산서를 새로 발행하지 마세요.' : /정정|재발행|수정\s*계산서|계산서.*취소|취소.*계산서/.test(text)
    ? '정정·취소 요청입니다. 기존 계산서를 확인한 뒤 처리해주세요.'
    : /합산|여러\s*건|[2-9]\s*건.*(?:계산서|발행)|(?:두|세)\s*(?:건|대여건)/.test(text) || multiple
      ? /합산/.test(text) ? '합산 요청입니다. 발행 대상과 금액을 확인해주세요.' : '여러 거래가 포함된 요청입니다. 거래별 발행 내역을 확인해주세요.' : null;
  return { ids, requiredIds, complexReason, ...(prepared?.buyer ? { buyer: prepared.buyer } : {}), ...(verified ? { expectedAmount: verified.amount } : {}) };
}
/** @param {any} work @param {any} snapshot */
export function invoiceRequestRow(work, snapshot = null) {
  const { ids, requiredIds, complexReason } = invoiceWorkReferences(work);
  const closed = ['resolved', 'dismissed'].includes(work.state);
  const proven = Array.isArray(work.resolution_evidence?.popbill?.proofs) && work.resolution_evidence.popbill.proofs.length>0;
  const blockers = [...(snapshot?.missing || []), ...(complexReason ? [complexReason] : [])];
  if(proven) blockers.unshift('팝빌에 기존 발행 증빙이 있습니다. 재발행하지 마세요. 원문과 전달 결과를 확인하고 후속업무에 기록하세요.');
  if (!ids.length) blockers.unshift('계산서에 연결할 거래를 선택해주세요');
  const ledgerIssued = snapshot?.proofType === '세금계산서' && snapshot.issueStatus === '발행완료';
  if (ledgerIssued && snapshot.status !== 'issued') blockers.unshift('원장에 발행완료로 기록되어 있습니다. 재발행하지 마세요.');
  // 기존 계산서가 있어도 정정·합산 요청 자체가 완료된 것은 아니다.
  const issued = snapshot?.status === 'issued' && !complexReason;
  const roomId = String(work.room_key || '').match(/^(?:chat:)?(\d+)$/)?.[1];
  return { id: work.id, version: work.version, title: work.title, summary: work.payload?.owner_request_summary || work.summary,
    requestedAt: work.first_opened_at, priority: work.priority, workState: work.state,
    customerLabel: snapshot?.customerName || String(work.title || '').split(' ')[0] || '고객',
    tradeIds: ids, requiredIds, item: snapshot, complexReason, blockers,
    completionNote: closed ? work.resolution_evidence?.serviceAudit?.note : undefined,
    status: issued ? 'issued' : !ledgerIssued && !proven && !closed && snapshot?.canIssue && !complexReason ? 'ready' : 'needs_info',
    canIssue: !ledgerIssued && !proven && !closed && !!snapshot?.canIssue && !complexReason,
    conversationUrl: roomId ? 'https://business.kakao.com/space/353491/channel/_xhPMls/chats/' + roomId : null };
}
export function invoiceRequestSummary(rows) {
  const pending = rows.filter(r => !r.followOnly && !['resolved', 'dismissed'].includes(r.workState) && r.status !== 'issued');
  return { total: rows.length, pending: pending.length, ready: pending.filter(r => r.status === 'ready').length,
    needsInfo: pending.filter(r => r.status === 'needs_info').length, issued: rows.filter(r => r.status === 'issued').length };
}
