import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/server/authCache';
import { InvoiceRequestError, listInvoiceRequests, processInvoiceRequest, searchInvoiceTrades } from '@/lib/server/invoiceRequests';

import { serviceAccess, invoiceAvailable } from '@/lib/server/serviceAccess';
export const preferredRegion = 'icn1';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
function failure(error: unknown) {
  return json({ ok: false, error: error instanceof Error ? error.message : '계산서 작업을 처리하지 못했습니다' }, error instanceof InvoiceRequestError ? error.status : 503);
}
export async function GET(req: NextRequest) {
  const user=await getAuthedUser(req);
  if (!user) return json({ ok: false, error: '인증 필요' }, 401);
  try {
    const actor=await serviceAccess(user.id);
    if (!actor) throw new InvoiceRequestError('근무 명부를 확인하세요',403);
    const search = req.nextUrl.searchParams.get('search');
    const view = req.nextUrl.searchParams.get('view');
    return json(search !== null ? await searchInvoiceTrades(search) : await listInvoiceRequests(
      req.nextUrl.searchParams.get('count') === '1', actor.manager,
      view === 'history' || view === 'preview' ? view : 'active', req.nextUrl.searchParams.get('id'),
    ));
  } catch (error) { return failure(error); }
}
export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return json({ ok: false, error: '인증 필요' }, 401);
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new InvoiceRequestError('요청 형식 오류');
    const actor=await serviceAccess(user.id);
    if (!actor?.manager && !actor?.onDuty) throw new InvoiceRequestError('현재 근무자와 대표만 처리할 수 있습니다',403);
    if (typeof body.id!=='string'||!Number.isSafeInteger(body.expectedVersion)||
      !(await invoiceAvailable(body.id,body.expectedVersion,actor.manager))) {
      throw new InvoiceRequestError('후속업무에서 최신 배정·대표 대조·재확인 상태를 확인해 주세요. 대기 중인 요청은 처리할 수 없습니다.',409);
    }
    return json(await processInvoiceRequest(body, `heybilli:${user.id}`));
  } catch (error) { return failure(error); }
}
