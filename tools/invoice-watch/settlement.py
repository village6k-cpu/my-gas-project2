"""Verify an AI's reconciliation against original evidence. No invoice API writes here."""
import argparse
import datetime as dt
import json
import os
import plistlib
import re
import subprocess
import sys
import uuid
from pathlib import Path
from provider import (tracking_data, guard_recipient, Service, KST, Hold, atomic, load, require, references, proof_ok,
                      simple, valid_number, gross, mgt_key, stamp)

ROOT = Path.home()/'Library/Application Support/Village/invoice-watch'
AGENT = Path.home()/'Library/LaunchAgents/com.village.invoice-watch.plist'
TID = re.compile(r'\d{6}-\d{3}')
FORBID = re.compile('취소|보류|말아|말고|말고요|하지마|다음달|나중|정정|수정|변경|청구|재발|이미발|안해|필요없|카드|현금영수증|환불|빼고|제외|다른|말일|날짜|일자로|한장|합쳐|합산|재전송|아닌|말씀드릴|안돼|거절|아직|미입금|않|입금안|안했|안할|못했|예정|다음에|없어|없습|추가|발[행급]하지|일부|선입금|나눠|따로말|대신|한꺼번에|묶어|다시|@')

def verify_chat(j, work, lines, company):
    ctx=j['local_context']
    ev=ctx['turn_internal']['snapshot']['navigation']['conversation_evidence']
    require(ev['capture_integrity'].get('ok') is True and j['room_key']==work['room_key']
            and ctx['job']['roomKey']==work['room_key'] and re.fullmatch('chat:[0-9]+',j['room_key']),
            '카톡 원문 대조 필요')
    q,a=ev['messages'][-2:]
    def side(m):
        b=m.get('layout') or {}
        width=b.get('viewport_width') or 0
        if width and 0<=b.get('left',-1)<b.get('right',0)<=width:
            if b['right']>=width*.95 and m.get('role')!='customer':return 'shop'
            if b['left']<width*.2 and b['right']<width*.95 and m.get('role') in ('customer','unknown'):return 'buyer'
        return None
    ask,reply=simple(q['text']),simple(a['text'])
    # Do not accept a different company whose name happens to end in ours.
    named=r'(?<![\w])'+r'\s*'.join(map(re.escape,simple(company)))+r'(?=\s*(?:명의|으?로|전자|세금|계산서|발[행급]))'
    require(side(q)=='shop' and side(a)=='buyer' and reply and reply in simple(ctx['job']['previewText'])
            and '세금계산서' in ask and simple(company) in ask
            and re.search('발[급행]',ask) and not FORBID.search(reply)
            and re.search('입금|송금|이체|결제',reply)
            and re.search(named,a['text'].lower()) and len(re.findall('발[행급]',reply))==1
            and re.search(re.escape(simple(company))+r'(?:명의)?(?:으?로)?(?:전자)?(?:세금)?(?:계산서)?발[행급](?:을)?(?:부탁|해주|해줘|요청)',reply),
            '입금 확인·사업자 지정 답변 원문 필요')
    require(set(TID.findall(work['payload']['business_key']))==set(lines)
            and not re.search('취소|보류|수정발행|환불|카드|현금영수증|정정|재발행|재전송|한장으로',
                              simple(work['title']+work['payload']['owner_request_summary'])),
            '대상 거래 또는 증빙 충돌')
    amounts=[x['amount'] for x in lines.values()]
    total=sum(amounts)
    expected=amounts+([total] if len(lines)>1 else [])
    def won(s):return sorted(int(x.replace(',','')) for x in re.findall(r'([0-9][0-9,]*)\s*원',s))
    # The AI summary may report just the total. The shop's actual message
    # must still contain each per-rental charge and the total, with no extras.
    summary=won(work['payload']['owner_request_summary'])
    require(won(q['text'])==sorted(expected) and summary in (sorted(expected),sorted(amounts),[total])
            and (not won(a['text']) or won(a['text']) in (sorted(expected),sorted(amounts),[total])),
            '정산 원문과 AI 해석 금액 불일치')
    for item in lines.values():
        start=stamp(item['checkoutAt'])
        require(item['customerName']==ctx['job']['customerName']
                and any(re.search(rf'(?<!\d)0?{start.month}(?:/|월)0?{start.day}(?!\d)',simple(line))
                        and won(line)==[item['amount']] for line in q['text'].splitlines()),
                '대여일별 청구액 대조 필요')
    require(len({stamp(item['checkoutAt']).date() for item in lines.values()})==len(lines),
            '동일 일자 복수 계약 구분 필요')
    return total

def ledger(args,ids,project=None):
    result=subprocess.run([args[0],str(Path(__file__).with_name('settlement_ledger.mjs'))],
        input=json.dumps(dict(file=args[2],ids=ids,project=project)),text=True,
        capture_output=True,timeout=100)
    require(result.returncode==0,'거래내역 재조회 필요')
    return json.loads(result.stdout)

def amounts_of(lines):
    return {tid:i['amount'] for tid,i in lines.items()}

def verify_sheet(data,ids):
    lines={i['tradeId']:i for i in data['items']}
    require(set(lines)==set(ids) and len(lines)==len(ids)==len(data['items'])==len(data['accounts'])
            and len(data['buyers'])==1,'발행처·거래 단일 연결 필요')
    buyer=lines[ids[0]]['buyer']
    require(valid_number(buyer['corpNum']) and buyer['corpName'] and buyer['ceoName']
            and '폐업' not in buyer['corpName'] and re.fullmatch(r'[^,;\s@]+@[^,;\s@]+\.[^,;\s@]+',buyer['email'])
            and data['buyers'][0]==dict(id=buyer['corpNum'],name=buyer['corpName']),'사업자DB 확인 필요')
    for a in data['accounts']:
        i=lines[a['trade_id']]
        require(i['buyer']==buyer and type(i['amount']) is int and i['amount']>0
                and a['billed_amount']==i['amount']==i['supplyCost']+i['tax']
                and i['tax']==i['amount']//11 and not i['mgtKey'] and not i['issueNote']
                and i['issueStatus'] in ('','미발행') and i['paymentMethod'] in ('','계좌이체','계좌이체(VAT포함)')
                and i['proofType'] in ('','세금계산서') and not set(i['missing'])-{'결제수단 확인 필요'}
                and a['customer_name']==i['customerName'] and a['contract_status']=='반납완료'
                and a['deposit_status'] in ('','미입금','입금완료'),'원장·거래처·청구액 또는 기존 처리 확인')
    return lines,buyer

def verify_history(v,lines,buyer):
    start=min(stamp(i['checkoutAt']).date() for i in lines.values())
    issued=v.sales(min(start,v.today-dt.timedelta(days=95)),'WI').values()
    accepted=[]
    for r in issued:
        detail=v.detail(r)
        refs={'-'.join(pair) for pair in references(detail)}
        require(not refs.intersection(lines),'동일 거래 계산서 이력 확인')
        if r['invoiceeCorpNum']!=buyer['corpNum']:continue
        require(r.get('stateCode') not in (100,305),'동일 사업자 임시저장·반려 확인')
        require(r['writeDate']<start.strftime('%Y%m%d') and (r.get('issueDT') or '9')[:8]<start.strftime('%Y%m%d'),
                '동일 사업자 후속 증빙 확인')
        if proof_ok(r,v.seller) and r.get('stateCode')==304 and gross(r)>0:
            accepted.append((r['issueDT'],detail,r.get('closeDownState')))
    require(accepted,'기존 발행처 이력 확인')
    _,last,last_state=max(accepted,key=lambda x:x[0])
    require(str(last_state)=='1','기존 발행처 사업자 상태 확인 필요')
    require(last['invoiceeCorpName']==buyer['corpName'] and last['invoiceeCEOName']==buyer['ceoName']
            and simple(last['invoiceeEmail1'])==simple(buyer['email']),'기존 발행처와 이메일 충돌')
    receipts=v.pages(lambda n:v.cash.search(v.seller,'T',start.strftime('%Y%m%d'),v.today.strftime('%Y%m%d'),
                    [],[],[],[],n,1000,'D'))
    amounts=list(amounts_of(lines).values())
    require(not any(int(x['totalAmount']) in amounts+[sum(amounts)] or x.get('identityNum')==buyer['corpNum']
                    for x in receipts),'현금영수증 대조 필요')
    for tid in lines:
        require(not (v.log/(tid+'.json')).exists() and not v.api.checkMgtKeyInUse(v.seller,'SELL',mgt_key(tid)),
                '기존 관리번호 또는 시도 확인')

def validate_receipt(p, amounts, payer):
    raw=p['raw']
    require(p['status']=='active' and p['source']=='bank' and not p['review_reason']
            and not p['explicit_trade_id'] and p['amount']==sum(amounts.values())==int(raw['accIn'])
            and raw['remark1']==payer and p['payer_name'].startswith(payer)
            and p['source_id'].endswith(':'+raw['tid']) and raw['tid'] and int(raw['accOut'])==0
            and p['occurred_at'].astimezone(KST).strftime('%Y%m%d%H%M%S')==raw['trdt'],
            '은행 원본이나 입금자 불일치')

def allocation_state(p,links,accounts,amounts):
    require(len(accounts)==len(amounts) and {a['trade_id'] for a in accounts}==set(amounts),
            '배정 대상 거래 불일치')
    full=bool(links)
    require(not full or (len(links)==len(amounts) and all(x['receipt_id']==p['id'] for x in links)
              and {x['trade_id']:x['amount'] for x in links}==amounts),'기존 수납 배정 변경 금지')
    require(p['remaining_amount']==(0 if full else p['amount']),'기존 수납 일부 배정 확인')
    for a in accounts:
        n=amounts[a['trade_id']]
        require(a['billed_amount']==n and a['contract_status']=='반납완료' and not a['review_required']
            and a['opening_paid']==a['credit']==0 and not a.get('supply_adjustment')
            and a['allocated_amount']==a['paid_amount']==(n if full else 0)
            and a['balance']==(0 if full else n)
            and a['status']==('입금완료' if full else '미입금')
            and (full or a['deposit_status'] in ('','미입금')),'기존 잔액·수납 확인')
    return full


def check_work(db,p,lock=True):
    w=db.execute("select * from public.work_items_v2 where id=%s"+(' for update' if lock else ''),(p['parent'],)).fetchone()
    require(w and w['room_key']==p['room'] and w['version']==p['version'] and w['state']=='open'
            and w['work_type']=='tax_invoice' and w['payload'].get('business_key')==p['biz']
            and not w['work_key'].startswith('staff-invoice:')
            and not set(w['resolution_evidence']).intersection({'invoiceDraft','popbill','taxInvoice'}),
            '계산서 업무·요청 변경 확인')
    t=db.execute("""select t.phase,t.kind,t.lane from village.service_links l join village.service_tasks t
                  on l.task_id=t.id where l.active and l.source_id=%s and l.source_version=%s"""
                  +(' for update of t' if lock else ''),(p['parent'],p['version'])).fetchall()
    require(len(t)==1 and t[0]['phase']=='ready' and t[0]['kind']=='tax_invoice' and t[0]['lane'] in ('staff','archive'),
            '다른 담당자 진행 중 · 보류')
    ids=list(p['amounts'])
    require(not db.execute("select 1 from village.service_invoice_attempts where trade_id=any(%s)",(ids,)).fetchone(),
            '발행 선점 이력 확인')
    require(not db.execute("""select 1 from public.work_items_v2 where id<>%s and work_type='tax_invoice'
       and ((room_key=%s and state in ('open','in_progress','snoozed'))
        or payload->>'business_key' ~ %s or resolution_evidence#>>'{taxInvoice,tradeId}'=any(%s)
        or resolution_evidence#>'{popbill,tradeIds}' ?| %s) limit 1""",
        (p['parent'],p['room'],'('+'|'.join(ids)+')',ids,ids)).fetchone(),'계산서 중복 업무 확인')
    require(not db.execute("select 1 from finance.tax_invoices_issued where tid=any(%s)",(ids,)).fetchone(),
            '세무 발행 기록 확인')

def reconcile_money(db,p,accounts):
    ids=list(p['amounts'])
    db.execute("set local lock_timeout='5s'")
    db.execute("select pg_advisory_xact_lock(20261020,90000)")
    check_work(db,p)
    buyer=p['buyer']
    timeline=stamp(p['at'])
    # A same-amount payment is not enough. Use an inbound confirmation, sender,
    # exact statement split, unique bank transaction and the original timestamp.
    incoming=db.execute("""select * from village.payment_receipt_balances where source='bank'
        and amount=%s and occurred_at between %s and %s and raw->>'remark1'=any(%s)""",
        (sum(p['amounts'].values()),timeline-dt.timedelta(minutes=30),timeline+dt.timedelta(minutes=2),
         [p['name'],buyer['ceoName'],buyer['corpName']])).fetchall()
    require(len(incoming)==1,'유일한 계좌 원본 확인 대기')
    r=incoming[0]
    p['payer']=r['raw']['remark1']
    require(p['name']==buyer['ceoName'] or p['payer']==buyer['corpName'],'거래처 입금 명의 확인')
    validate_receipt(r,p['amounts'],p['payer'])
    require(not p.get('receipt') or p['receipt']==str(r['id']),'은행 원본 변경')
    p['receipt']=str(r['id'])
    trades=db.execute('select * from village.trades where trade_id=any(%s) order by trade_id for update',(ids,)).fetchall()
    require(len(trades)==len(ids),'거래 대조 필요')
    for t in trades:
        tid=t['trade_id']
        require(t['customer_name']==p['name'] and t['contract_status']=='반납완료' and t['return_done']
                and t['return_done_at'] and not t['payment_warning'] and not t['issue_status']
                and t['billing_company'] in ('',None,buyer['corpName'])
                and t['proof_type'] in ('',None,'세금계산서')
                and t['payment_method'] in (None,'','계좌이체','계좌이체(VAT포함)')
                and t['checkout_at']==stamp(p['starts'][tid]) and t['return_at']==stamp(p['ends'][tid])
                and t['checkout_at']<=t['return_at']<=r['occurred_at']
                and t['deposit_status'] in (None,'','미입금','입금완료'),'계약·입금 상태 불일치')
        require(t['amount'] is None or int(t['amount']) in (p['amounts'][tid],p['superseded'].get(tid)),
                '원장과 기존 견적 차이 확인')
    db.execute('select village.payment_refresh_accounts(%s::jsonb)',(json.dumps(accounts),))
    def balances():
        return db.execute('select * from village.payment_account_balances where trade_id=any(%s)',(ids,)).fetchall()
    def links():
        return db.execute('select * from village.payment_allocations where receipt_id=%s or trade_id=any(%s)',(r['id'],ids)).fetchall()
    full=allocation_state(r,links(),balances(),p['amounts'])
    if not full:
        require(not any(t['deposit_status']=='입금완료' for t in trades),'기존 완납 대조')
        req=[dict(trade_id=k,amount=n) for k,n in p['amounts'].items()]
        db.execute("select village.payment_set_allocations(%s,%s::jsonb,%s,%s,%s,%s,false)",
            (r['id'],json.dumps(req),r['revision'],'invoice:'+p['parent']+':'+str(r['id']),
             'invoice-watch','고객 최종 정산 안내와 동일인 은행 입금 및 거래별 금액 대조'))
    current=db.execute('select * from village.payment_receipt_balances where id=%s',(r['id'],)).fetchone()
    result=balances()
    require(allocation_state(current,links(),result,p['amounts']),'배정 후 재검증')
    return result,full

def project(db,args,p,accounts):
    ids=list(p['amounts'])
    mapped={a['trade_id']:a for a in accounts}
    batch=[dict(tradeId=t,billedAmount=mapped[t]['billed_amount'],paidAmount=mapped[t]['paid_amount'],
                balance=0,credit=0,status='입금완료',revision=mapped[t]['revision'],reviewRequired=False,method=None)
           for t in ids]
    response=ledger(args,ids,batch)
    require(not response.get('rejected') and {a['tradeId']:a['revision'] for a in response['applied']}==
            {t:mapped[t]['revision'] for t in ids},'입금 상태 원장 반영 재확인')
    live=ledger(args,ids)
    lines,buyer=verify_sheet(live,ids)
    require(amounts_of(lines)==p['amounts'] and buyer==p['buyer']
            and all(i['depositStatus']=='입금완료' for i in lines.values()),'입금 상태 조회 불일치')
    with db.transaction():
        db.execute("select pg_advisory_xact_lock(20261020,90000)")
        check_work(db,p)
        for tid in ids:
            revision=mapped[tid]['revision']
            changed=db.execute("""update village.payment_accounts set projected_revision=%s,projection_error=null
                      where trade_id=%s and revision=%s""",(revision,tid,revision))
            require(changed.rowcount==1,'수납 수정 동시성 확인')
            changed=db.execute("""update village.trades set deposit_status='입금완료',amount=%s
                where trade_id=%s and contract_status='반납완료' and return_done and customer_name=%s
                and coalesce(deposit_status,'') in ('','미입금','입금완료')
                and coalesce(issue_status,'')='' and (amount is null or amount=%s or amount=%s)
                and exists(select 1 from village.payment_account_balances where trade_id=%s
                   and status='입금완료' and not review_required and balance=0 and credit=0 and paid_amount=%s)""",
                (p['amounts'][tid],tid,p['name'],p['amounts'][tid],p['superseded'].get(tid),tid,p['amounts'][tid]))
            require(changed.rowcount==1,'직원용 수납 조회 변경 확인')

def next_issuance(now,calendar):
    # Use the installed calendar so staff deadlines cannot drift away from it.
    here=now.astimezone(KST)
    slots=[here.replace(hour=x['Hour'],minute=x['Minute'],second=0,microsecond=0)
           for x in calendar]
    return min(t if t>here else t+dt.timedelta(days=1) for t in slots)

def queue_parts(db,p,root,today):
    from psycopg.types.json import Jsonb
    with db.transaction():
        db.execute("select pg_advisory_xact_lock(20261020,90000)")
        check_work(db,p)
        parts={}
        upcoming=next_issuance(dt.datetime.now(KST),plistlib.loads(AGENT.read_bytes())['StartCalendarInterval'])
        due=upcoming+dt.timedelta(minutes=15)
        for tid,n in p['amounts'].items():
            end=stamp(p['ends'][tid]).date()
            start=stamp(p['starts'][tid]).date()
            if not (start.replace(day=1)==end.replace(day=1)==today.replace(day=1)==upcoming.date().replace(day=1)):
                continue
            if len(p['amounts'])==1:
                parts[tid]=p['parent']
                continue
            # A source is unique in service_invoice_attempts. Every portion must
            # get its own real task and pass the existing staff/monitor claim.
            title=p['name']+' '+tid+' 정산분 세금계산서'
            payload={'business_key':tid,'action_family':'invoice_issue','follow_up_route':'document',
                'owner_request_summary':title+' '+format(n,',')+'원','settlement_parent':p['parent'],
                'recommended_action':upcoming.strftime('%m/%d %H:%M')+' 자동 발행 대기. 발행 시도 및 증빙을 먼저 확인하세요.'}
            src=db.execute("""insert into public.work_items_v2(work_key,room_key,work_type,title,summary,payload,due_at)
              values(%s,%s,'tax_invoice',%s,%s,%s,%s) returning id""",
              ('invoice-part:'+p['parent']+':'+tid,p['room'],title,payload['owner_request_summary'],Jsonb(payload),due)).fetchone()
            parts[tid]=str(src['id'])
            task=db.execute("""select t.trade_id,t.phase,t.lane from village.service_tasks t
                join village.service_links l on l.task_id=t.id where l.source_id=%s and l.active""",(src['id'],)).fetchall()
            require(len(task)==1 and task[0]['trade_id']==tid and task[0]['phase']=='ready'
                    and task[0]['lane']=='staff','자동 발행 작업대 연결 재확인')
        p['parts']=parts
        p['queuedAt']=dt.datetime.now(KST).isoformat()
        folder=root/'settlements'
        folder.mkdir(mode=0o700,exist_ok=True)
        path=folder/(p['parent']+'.json')
        with path.open('x') as f:
            json.dump(p,f,ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
    return parts


def connection(v):
    import psycopg
    from psycopg.rows import dict_row
    return psycopg.connect(v.finance['FINANCE_DATABASE_URL'],connect_timeout=8,prepare_threshold=None,
                           row_factory=dict_row,autocommit=True)

def changed_after(queue, room, at):
    # Refuse to rely solely on a stale decision if another turn has arrived.
    for f in (Path(queue)/'hermes-gateway').glob('*.json'):
        if f.stat().st_mtime<=stamp(at).timestamp(): continue
        j=load(f)
        if j.get('room_key')==room and stamp(j['created_at'])>stamp(at):
            return True
    return False

def intake_rows(args,root,baseline):
    # The settlement heartbeat may see new requests many hours before issuance.
    # Never update the nightly report or the issuer's authoritative offsets here.
    result=subprocess.run([args[0],str(Path(__file__).with_name('settlement_intake.mjs')),
        args[2],args[3],str(root)],text=True,capture_output=True,timeout=60)
    require(result.returncode==0,'신규 카톡 정산 수집 확인 필요')
    fresh=json.loads(result.stdout)
    linked={k for r in fresh if not r['gap'] for k in r['signals']}
    combined={r['key']:r for r in baseline if not
              (r['gap'] and r['signals'] and set(r['signals'])<=linked)}
    for r in fresh:
        combined[r['key']]=r
    return list(combined.values())

def context(args,root,selected,rows=None):
    if rows is None:
        rows=intake_rows(args,root,load(root/'state.json')['pending'])
    pending={row['key']:row for row in rows if not row['closed'] and not row['gap']
             and (not selected or row['key']==selected)}
    # Use timestamps only to skip files which predate every pending request.
    # A delayed worker must still find older requests after an outage.
    pending={k:r for k,r in pending.items() if r['ids'] and r.get('signals') and not r.get('reviewed')
             and not r.get('ownerHold') and not r.get('trackingOnly')
             and re.fullmatch('[0-9a-f-]{36}',k) and not (root/'settlements'/(k+'.json')).exists()}
    if not pending:return {}
    earliest=min(stamp(r['latest']).timestamp() for r in pending.values())-120
    jobs={}
    for f in (Path(args[3])/'hermes-gateway').glob('*.json'):
        if f.stat().st_mtime<earliest:continue
        j=load(f)
        for k,r in pending.items():
            if j.get('room_key')!=r['room'] or not r['ids']:continue
            if abs((stamp(j['created_at'])-stamp(r['latest'])).total_seconds())>120:continue
            msg=j.get('local_context',{}).get('turn_internal',{}).get('snapshot',{}).get('navigation',{}).get('conversation_evidence',{}).get('messages') or []
            if len(msg)<2:continue
            if '계산서' in msg[-2].get('text','') and re.search('발[행급]',msg[-1].get('text','')):
                jobs.setdefault(k,[]).append((f,j,r))
    return jobs

def pending_report(args,root):
    report=load(root/'report.json')
    ledger=load(root/'state.json')['snapshot']['items']
    def missing(r):
        rows=[i for i in ledger if i['workspaceKey']==r['key'] and i['tradeId'] in r['ids']]
        return (len(rows)!=len(r['ids']) or any(i.get('proofType')!='세금계산서'
                or i.get('issueStatus')!='발행완료' for i in rows))
    candidates=intake_rows(args,root,report['pending'])
    rules,book=tracking_data(root)
    records=book.get('records',{})
    active={k:len(z) for k,z in context(args,root,None,candidates).items()}
    review=[]
    for r in candidates:
        key=r['key']
        history=[records.get(t,{}) for t in r['ids']]
        if history and all(h.get('status')=='confirmed' for h in history) and (
                not r.get('latest') or stamp(r['latest'])<=stamp(book['checkedAt'])):continue
        monitored=bool(r.get('reviewed') or r.get('ownerHold') or r.get('trackingOnly')
            or any(t in rules.get('holds',{}) or t in rules.get('readbacks',{}) for t in r['ids'])
            or any(h.get('hadEvidence') or h.get('status') not in (None,'open','waiting') for h in history))
        queued=bool(re.fullmatch('[a-f0-9-]{36}',key)) and (root/'settlements'/(key+'.json')).exists()
        if queued and r.get('waiting') and not r.get('repeat'):monitored=True
        # Return even incomplete context. The AI must inspect the original thread,
        # and is never allowed to infer clearance from an empty matches list.
        review.append(dict(work=key,ids=r['ids'],pairs=0 if monitored else active.get(key,0),
          queued=queued,trackingOnly=monitored,ownerHold=bool(r.get('ownerHold')),
          waiting=r.get('waiting',False),reason=r['reason']))
    shown={t for r in review for t in r['ids']}
    for tid in book.get('openIds',[]):
        if tid not in shown:
            review.append(dict(work='tracking:'+tid,ids=[tid],pairs=0,queued=False,trackingOnly=True,
                               waiting=False,reason=book['records'][tid]['reason']))
    status={k:book.get(k) for k in ('checkedAt','openIds','unlinked','confirmed')}
    status['unlinkedKeys']=[k for k,v in records.items() if k.startswith('request:')
        and v['status'] not in ('linked','withdrawn','excluded','confirmed')]
    return dict(tracking=status,checkedAt=report['checkedAt'],health=load(root/'health.json')['status'],review=review,
        held=sum(bool(r.get('ownerHold')) for r in report['pending']),
        writeback=[r['ids'] for r in report['verified'] if r.get('auto') and missing(r)
            and r['ids'] and all(records.get(t,{}).get('status')=='confirmed' for t in r['ids'])])

def execute(args,opt):
    partsfile=ROOT/'settlements'/(opt.work+'.json')
    require(not partsfile.exists(),'이미 등록된 건 · 재발행 금지')
    require(not (ROOT/'lock').exists() or opt.mode=='check','운영 점검 진행 중 · 다음 주기 재확인')
    # A hold belongs to a trade even if a second task is created in the same room.
    for path in (ROOT/'settlements').glob('*.json'):
        require(not set(load(path)['amounts']).intersection(opt.amounts),'동일 거래 정산 기록 · 재등록 금지')
    company=opt.buyer
    ids=list(opt.amounts)
    require(1<=len(ids)<=6 and all(TID.fullmatch(t) and type(n) is int and n>0 for t,n in opt.amounts.items())
            and set(opt.superseded)<=set(ids) and all(type(n) is int and n>0 for n in opt.superseded.values()),
            '대상 거래·청구액 확인')
    choices=context(args,ROOT,opt.work).get(opt.work,[])
    require(len(choices)==1,'고객 답변과 정산 안내 한 쌍 확인 필요')
    filename,j,row=choices[0]
    v=Service(load(Path(args[2])),ROOT,opt.mode!='check')
    require(opt.mode=='check' or v.live,'운영 정책 보류')
    require(not any((ROOT/'requests'/(k+'.json')).exists() for k in ids),'기존 발행 시도 확인')
    w=v.one('work_items_v2',id=opt.work)
    require(not load(ROOT/'reviewed.json').get(opt.work) and not row.get('reviewed'),
            '기존 검토·보류 근거 재확인')
    require(w['state']=='open' and len(row['signals'])==1 and set(row['ids'])==set(ids)
            and not row.get('repeat') and not changed_after(args[3],row['room'],j['created_at']),
            '이후 대화·추가 요청 재검토')
    data=ledger(args,ids)
    lines,buyer=verify_sheet(data,ids)
    for tid in ids:
        guard_recipient(ROOT,tid,lines[tid]['customerName'],buyer,row['room'],lines[tid]['amount'])
    require(buyer['corpName']==company and opt.amounts==amounts_of(lines),'AI 제안과 원장 불일치')
    total=verify_chat(j,w,lines,company)
    verify_history(v,lines,buyer)
    p=dict(room=row['room'],parent=opt.work,version=w['version'],signals=sorted(row['signals']),biz=w['payload']['business_key'],
           capture=filename.name,at=j['created_at'],amounts=opt.amounts,superseded=opt.superseded,
           starts={t:a['checkoutAt'] for t,a in lines.items()},ends={t:a['checkinAt'] for t,a in lines.items()},
           buyer=buyer,name=lines[ids[0]]['customerName'])
    with connection(v) as db:
        with db.transaction(force_rollback=opt.mode=='check'):
            result,full=reconcile_money(db,p,data['accounts'])
        print(json.dumps(dict(checked=True,total=total,assignedPreviously=full,mode=opt.mode)),flush=True)
        if opt.mode=='check':return
        project(db,args,p,result)
        print(json.dumps(dict(reconciled=True,allocations=p['amounts'])),flush=True)
        if opt.mode=='queue':
            require(not changed_after(args[3],row['room'],p['at']),'추가 대화 재검토')
            parts=queue_parts(db,p,ROOT,v.today)
            print(json.dumps(dict(queued=list(parts),held=sorted(set(ids)-set(parts)))))

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('mode',choices=['pending','check','allocate','queue'])
    parser.add_argument('--work',type=str)
    parser.add_argument('--buyer',type=str)
    parser.add_argument('--amounts',type=json.loads,default={})
    parser.add_argument('--superseded',type=json.loads,default={})
    opt=parser.parse_args()
    args=plistlib.loads(AGENT.read_bytes())['ProgramArguments']
    if opt.mode=='pending':
        print(json.dumps(pending_report(args,ROOT),ensure_ascii=False))
        return
    require(str(uuid.UUID(opt.work))==opt.work and args[4]==str(ROOT) and args[5:]==['--publish'],'운영 경로 확인')
    execute(args,opt)

if __name__=='__main__':
    os.umask(0o077)
    try:main()
    except Hold as e:
        print('보류 · '+str(e))
        sys.exit(2)
    except Exception as e:
        import traceback
        print('검증 중단',type(e).__name__,getattr(e,'sqlstate',''),[(Path(x.filename).name,x.lineno) for x in traceback.extract_tb(e.__traceback__)[-4:]])
        sys.exit(1)
