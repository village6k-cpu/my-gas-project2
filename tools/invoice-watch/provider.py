"""Production seller API. Only --issue AND an installed, seller-bound policy permit issuance."""
import datetime as dt
import json
import os
from pathlib import Path
import re
import socket
import sys
import urllib.parse
import urllib.request

KST = dt.timezone(dt.timedelta(hours=9))
ACTIVE = (300, 301, 302, 303, 304)
EMPTY = (None, "")
class Hold(Exception):
    pass

def require(ok, reason):
    if not ok:
        raise Hold(reason)

def stamp(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(KST)

def atomic(file, data):
    temp = file.with_suffix(".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False))
    temp.replace(file)

def load(file):
    return json.loads(file.read_text())

def simple(value):
    return re.sub(r'\s+', '', value or '').lower()

def valid_number(number):
    if not re.fullmatch(r"[0-9]{10}", number) or number == "0000000000":
        return False
    digits = list(map(int, number))
    return (sum(x*y for x,y in zip(digits,[1,3,7,1,3,7,1,3,5,1])) + digits[8]*5//10) % 10 == 0

def gross(d):
    return int(d["supplyCostTotal"]) + int(d["taxTotal"])

def references(detail):
    text = ' '.join(str(d.get(k) or '') for d in [detail]+detail.get('detailList',[])
                    for k in ['invoicerMgtKey','remark1','remark2','remark3','itemName','spec','remark'])
    return set(re.findall(r'(?<!\d)(\d{6})-?(\d{3})(?!\d)',text))

def tracking_data(root):
    path=root/'proof-tracking.json'
    policy=root/'tracking-controls.json'
    rules=load(policy) if policy.exists() else {}
    book=load(path) if path.exists() else {}
    if not policy.exists() and not path.exists():
        require(not (root/'state.json').exists() or not load(root/'state.json').get('trackingVersion'),
                '추적 기록 누락 · 발행 보류')
    if policy.exists() or book.get('requiresControls'):
        require(rules.get('version')==1 and isinstance(rules.get('holds'),dict),'추적 보류 설정 확인')
    if path.exists() or rules.get('requireTracking'):
        require(book.get('version')==1 and isinstance(book.get('records'),dict)
                and len(book['records'])==book.get('count') and isinstance(book.get('openIds'),list)
                and all(k==v.get('key') and v.get('status') for k,v in book['records'].items()),
                '추적 기록 확인')
    return rules,book

def guard_recipient(root,tid,customer,buyer,room=None,amount=None):
    rules,book=tracking_data(root)
    old=book.get('records',{}).get(tid,{})
    require(tid not in rules.get('holds',{}) and tid not in rules.get('readbacks',{})
            and not old.get('lastProof') and not old.get('observed') and not old.get('hadEvidence')
            and old.get('status') in (None,'open','waiting')
            and (not old.get('amount') or old['amount']==amount),'기존 발행·보류 또는 금액 변경 확인')
    number=buyer.get('corpNum','')
    require(valid_number(number) and number not in rules.get('blockedBuyerNumbers',[]),'사업자등록증 충돌 · 발행 보류')
    def same_customer(b):
        return simple(customer) in [simple(n) for n in [b['customer'],*b.get('aliases',[])]]
    matches=[b for b in rules.get('bindings',[]) if
             (room and b.get('room')==room) or same_customer(b)
             or (b.get('email') and simple(b['email'])==simple(buyer.get('email'))) or b['corpNum']==number]
    if matches:
        require(len(matches)==1 and matches[0].get('verifiedAt') and matches[0].get('evidence')=='registration'
                and same_customer(matches[0]) and (not matches[0].get('room') or matches[0]['room']==room)
                and all(simple(buyer.get(k))==simple(matches[0].get(k)) for k in
                        ('corpNum','corpName','ceoName','email')), '등록증과 대여자·수취인 불일치')
    else:
        require(customer and simple(customer)==simple(buyer.get('ceoName')),
                '대여자와 대표자가 다름 · 거래별 사업자등록증 대조 필요')

def receipt(info):
    return dict(key=info['invoicerMgtKey'],amount=gross(info),state=info['stateCode'],
                approval=info.get('ntsconfirmNum'),recipient=info.get('invoiceeCorpNum'),
                issuedAt=info['issueDT'],date=info['writeDate'],nts=info.get("ntssendErrCode",""))

def proof_ok(info, seller):
    return (info.get("stateCode") in ACTIVE and info.get('issueDT') and info.get('ntsconfirmNum')
            and info.get('invoicerCorpNum') == seller and info.get('taxType') == '과세'
            and (info['stateCode'] != 304 or info.get('ntssendErrCode') == 'SUC001'))

def eligibility(item, buyer, trade, account, allocation, payment, payer, today, supplement=None, group=None):
    tid = item["tradeId"]
    require(re.fullmatch(r'\d{6}-\d{3}',tid) and all(x['trade_id']==tid for x in (trade,account,allocation)),
            "거래 연결 불일치")
    n = item["amount"]
    require(type(n) is int and n>0 and item['tax']==n//11 and item['supplyCost']==n-n//11
            and str(trade['amount'])==str(n) and account['billed_amount']==n, "청구액 불일치")
    require(trade["contract_status"]=="반납완료" and trade["return_done"] is True
            and trade.get("return_done_at") and trade["payment_warning"] is False
            and trade["customer_name"]==item["customerName"], "반납·계약 확인 대기")
    start, end = stamp(item["checkoutAt"]), stamp(item["checkinAt"])
    require(start==stamp(trade["checkout_at"]) and end==stamp(trade["return_at"])
            and start<=end and end.date()<=today and end.date().replace(day=1)==today.replace(day=1)
            and start.date().replace(day=1)==end.date().replace(day=1), "공급일·월 경계 확인")
    require(item.get("issueStatus") in (*EMPTY,'미발행') and trade.get('issue_status') in (*EMPTY,'미발행')
            and item.get("proofType") in (*EMPTY,'세금계산서') and trade.get('proof_type') in (*EMPTY,'세금계산서')
            and not item.get('mgtKey') and not item.get('issueNote')
            and all(x in (*EMPTY,'계좌이체','계좌이체(VAT포함)') for x in (item['paymentMethod'], trade['payment_method']))
            and not set(item["missing"])-{'결제수단 확인 필요','사업자등록번호 10자리 필요','발행처 상호 필요','대표자명 필요','수신 이메일 확인 필요'},
            "기존 증빙·발행 시도 또는 원장 확인")
    require(item["depositStatus"]==trade["deposit_status"]==account["status"]=="입금완료"
            and account["payment_method"]=="계좌이체" and account["review_required"] is False
            and account["balance"]==account["credit"]==account['opening_paid']==0
            and account["paid_amount"]==account["allocated_amount"]==n and not account.get('supply_adjustment'),
            "계좌 입금·전액 배정 대기")
    originals = [(allocation, payment, n)]
    if group:
        require(supplement is None and group['amounts'][tid]==n and payment['amount']==sum(group['amounts'].values())
            and allocation['amount']==n and payment['id']==group['receipt']
            and payment['raw']['remark1']==payer==group['payer'] and buyer==group['buyer'],
            "정산 금액·입금자 변경 확인")
        originals=[(allocation,payment,payment['amount'])]
    if supplement is not None:
        second, vat, proof = supplement
        require(proof.get('stage')=='confirmed' and proof.get('automatic') is True
                and proof['trade_id']==tid and proof['principal']==payment['id']
                and proof['supplement']==vat['id'] and proof['tax']==item['tax']>0
                and item['supplyCost']==10*item['tax'] and payment['id']!=vat['id']
                and payment['source_id'].rsplit(':',1)[0]==vat['source_id'].rsplit(':',1)[0]
                and stamp(payment['occurred_at'])<stamp(vat['occurred_at'])
                and payment['raw']['remark1']==vat['raw']['remark1']
                and not account.get('needs_projection') and not account.get('projection_error'),
                "공급가액과 부가세의 원본 대조 필요")
        originals = [(allocation,payment,item['supplyCost']),(second,vat,item['tax'])]
    for link, receipt, expected in originals:
        require(link['trade_id']==tid and link['amount']==(n if group else expected) and receipt['amount']==expected
                and link['receipt_id']==receipt['id'] and receipt['source']=='bank'
                and receipt['status']=='active' and not receipt.get('review_reason'),"계좌별 전액 배정 확인")
        raw = receipt['raw']
        require(raw.get('tid') and receipt['source_id'].endswith(':'+raw['tid']) and int(raw["accIn"])==expected
                and int(raw["accOut"])==0 and stamp(receipt["occurred_at"]).strftime('%Y%m%d%H%M%S')==raw["trdt"]
                and start.date()<=stamp(receipt["occurred_at"]).date()<=today and raw['remark1']
                and receipt['payer_name'].startswith(raw['remark1']),"은행 원본 불일치")
    require(valid_number(buyer.get('corpNum','')) and buyer.get('corpName') and buyer.get('ceoName')
            and '폐업' not in buyer['corpName'] and re.fullmatch(r'[^,\s@]+@[^,\s@]+\.[^,\s@]+',buyer.get('email',''))
            and all(not item['buyer'].get(k) or item['buyer'][k]==buyer.get(k) for k in item['buyer'])
            and trade.get('billing_company') in (*EMPTY,buyer['corpName']), "사업자등록증·수신처 충돌")
    require(raw["remark1"]==payer if payer else simple(raw["remark1"]) in
            [simple(buyer['corpName']),simple(buyer['ceoName']+'('+buyer['corpName']+')')],
            "입금자와 발행처 확인")
    return end.strftime("%Y%m%d")

class Service:
    def __init__(self, config, directory, live):
        from popbill import TaxinvoiceService, CashbillService
        self.config = config
        self.directory = directory
        self.finance = f = {k:v.strip().strip('"\'') for k,v in re.findall(
            r'^([\w]+)\s*=\s*(.*?)$',Path(config['VILLAGE_FINANCE_ENV']).read_text(),re.M)}
        self.seller = f['POPBILL_CORP_NUM'].replace('-','')
        self.today = dt.datetime.now(KST).date()
        self.policy = load(directory/'policy.json')
        self.live = live and self.policy.get("issue") is True
        require(self.seller==self.policy['seller'] and valid_number(self.seller),"공급자 확인")
        self.api, self.cash = [cls(f['POPBILL_LINK_ID'],f['POPBILL_SECRET_KEY']) for cls in (TaxinvoiceService,CashbillService)]
        self.api.IsTest = self.cash.IsTest = False
        self.log = directory/'requests'
        self.log.mkdir(mode=0o700,exist_ok=True)
        self.details = directory/'details'
        self.details.mkdir(mode=0o700,exist_ok=True)

    def db(self,table,select='*',**filters):
        url=self.config["SUPABASE_URL"]+'/rest/v1/'+table+'?'+urllib.parse.urlencode(
            dict(select=select,limit=7 if table=="payment_allocations" else 3,**{k:'eq.'+str(v) for k,v in filters.items()}))
        key=self.config['SUPABASE_SERVICE_ROLE_KEY']
        head={'apikey':key,'Authorization':'Bearer '+key,'Accept-Profile':'public' if table=='work_items_v2' else 'village'}
        return json.load(urllib.request.urlopen(urllib.request.Request(url,headers=head), timeout=12))

    def one(self,*args,**kwargs):
        rows=self.db(*args,**kwargs)
        require(len(rows)==1,"고유 거래·수납 배정 확인 대기")
        return rows[0]

    def paid(self, job, item, buyer, payer, group=None):
        tid=item['tradeId']
        t=self.one("trades",trade_id=tid)
        b=self.one("payment_account_balances",trade_id=tid)
        links=self.db("payment_allocations",trade_id=tid)
        require(len(links) in (1,2),"고유 거래·수납 배정 확인 대기")
        a=links[0]
        supplement=None
        if len(links)==2:
            rows=self.invoice_rpc("service_vat_status",dict(p_trades=[tid]))
            require(len(rows)==1 and rows[0].get('automatic') is True and rows[0].get('stage')=='confirmed',
                    "분할 입금 · 부가세 연결 근거 확인")
            proof=rows[0]
            indexed={link['receipt_id']:link for link in links}
            require(set(indexed)=={proof['principal'],proof['supplement']},"입금 배정 변경")
            a,second=indexed[proof['principal']],indexed[proof['supplement']]
            vat=self.one("payment_receipts",id=second['receipt_id'])
            require(self.one("payment_allocations",receipt_id=vat['id'])==second,"부가세 합산 확인")
            supplement=(second,vat,proof)
        p=self.one("payment_receipts",id=a['receipt_id'])
        if group:
            require(len(links)==1 and not b.get('needs_projection') and not b.get('projection_error'),
                    "정산 입금 및 원장 동기화 필요")
            from settlement import changed_after, AGENT, verify_chat
            import plistlib
            args=plistlib.loads(AGENT.read_bytes())['ProgramArguments']
            gateway=Path(args[3])
            require(re.fullmatch('[a-f0-9]{64}'+r'\.json',group['capture']) and not changed_after(gateway,group['room'],group['at']),
                    "정산 후 대화 변경 확인")
            parent=self.one('work_items_v2',id=group['parent'])
            require(parent['state']=='open' and parent['version']==group['version']
                    and tid not in parent['resolution_evidence'].get('ownerInvoiceHold',{})
                    and parent['room_key']==group['room'] and not set(parent['resolution_evidence']).intersection({'taxInvoice','invoiceDraft','popbill'}),
                    "정산 요청 변경 확인")
            lines={k:dict(customerName=group['name'],checkoutAt=group['starts'][k],amount=v)
                   for k,v in group['amounts'].items()}
            verify_chat(load(gateway/'hermes-gateway'/group['capture']),parent,lines,buyer['corpName'])
            settlement_share(group,tid,self.db('payment_allocations',receipt_id=p['id']),p)
            for sibling,amount in group['amounts'].items():
                other=self.one('payment_account_balances',trade_id=sibling)
                require(other['billed_amount']==other['allocated_amount']==other['paid_amount']==amount
                        and other['status']=='입금완료' and other['balance']==other['credit']==0
                        and not other['review_required'] and not other.get('supply_adjustment'),
                        '다른 정산분 수납 변경')
        else:
            require(self.one("payment_allocations",receipt_id=p['id'])==a,"합산 입금 확인")
        w=self.one('work_items_v2','version,state,updated_at',id=job['key'])
        require(w['state']=='open' and w['version']==job['version'] and w['updated_at']==job['updatedAt'],
                "업무 변경 · 다음 회차 재확인")
        return eligibility(item,buyer,t,b,a,p,payer,self.today,supplement,group)

    def pages(self,fn):
        page=fn(1)
        rows=list(page.list)
        for n in range(2,page.pageCount+1):
            rows.extend(fn(n).list)
        require(len(rows)==page.total,"팝빌 조회 불완전")
        return [vars(r) for r in rows]

    def sales(self, since, types):
        docs={}
        for kind in types:
            start=since
            while start<=self.today:
                stop=min(start+dt.timedelta(days=82),self.today)
                rows=self.pages(lambda n:self.api.search(self.seller,"SELL",kind,start.strftime('%Y%m%d'),
                    stop.strftime('%Y%m%d'),[],[],[],None,None,None,None,n,1000,'D'))
                for row in rows:
                    require(row['invoicerCorpNum']==self.seller,"공급자 불일치")
                    docs[row['itemKey']]=row
                start=stop+dt.timedelta(days=1)
        return docs

    def detail(self,row):
        key=row['itemKey']
        require(re.fullmatch('[a-zA-Z0-9_-]+',key),"문서키 확인")
        file=self.details/(key+'.json')
        if file.exists() and row['stateCode'] in (304,600):
            d=load(file)
        else:
            d=json.loads(json.dumps(self.api.getDetailInfoByItemKey(self.seller,key),default=vars))
            if row['stateCode'] in (304,600):
                atomic(file,d)
        require(d['invoicerCorpNum']==self.seller and (d['invoiceeCorpNum']==row['invoiceeCorpNum'] or (d.get('invoiceeType')=='개인' and len(row.get('invoiceeCorpNum',''))==13))
                and gross(d)==gross(row),"팝빌 상세 불일치")
        return d

    def duplicate_guard(self, tid, buyer, amount, group=None):
        start=self.today.replace(day=1)
        recent=self.sales(start,'WIR')
        for row in recent.values():
            if row.get('invoiceeCorpNum')==buyer['corpNum']:
                sib=next((s for s in (group or {}).get('parts',{}) if s!=tid and mgt_key(s)==row.get('invoicerMgtKey')),None)
                require(sib and (self.log/(sib+'.json')).exists() and proof_ok(row,self.seller)
                    and load(self.log/(sib+'.json'))['work']==group['parts'][sib]
                    and gross(row)==group['amounts'][sib]
                    and references(self.detail(row))=={tuple(sib.split('-'))},
                    '동일 발행처 기존 문서 · 합산·정정 확인')
            require(tuple(tid.split('-')) not in references(self.detail(row)), "다른 발행처·기존 문서 확인")
        cash=self.pages(lambda n:self.cash.search(self.seller,'T',start.strftime('%Y%m%d'),
                    self.today.strftime('%Y%m%d'),[],[],[],[],n,1000,'D'))
        require(not any(int(x['totalAmount'])==amount or x.get('identityNum')==buyer['corpNum'] for x in cash),
                "현금영수증 대조")
        require(not self.api.checkMgtKeyInUse(self.seller,'SELL',mgt_key(tid)),"기존 관리번호 확인")

    def invoice(self,item,buyer,date):
        from popbill import Taxinvoice,TaxinvoiceDetail
        f=self.finance
        tid=item['tradeId']
        name='촬영장비 대여료 ('+tid+')'
        cost,tax=str(item['supplyCost']),str(item['tax'])
        return Taxinvoice(issueType='정발행',taxType='과세',chargeDirection='정과금',writeDate=date,purposeType='영수',
            invoicerCorpNum=self.seller,invoicerCorpName=f['POPBILL_CORP_NAME'],invoicerCEOName=f['POPBILL_CEO_NAME'],
            invoicerAddr=f['POPBILL_ADDR'],invoicerMgtKey=mgt_key(tid),invoiceeType='사업자',
            invoiceeCorpNum=buyer['corpNum'],invoiceeCorpName=buyer['corpName'],invoiceeCEOName=buyer['ceoName'],
            invoiceeEmail1=buyer['email'],invoiceeAddr=buyer.get('addr',''),invoiceeBizType=buyer.get('bizType',''),
            invoiceeBizClass=buyer.get('bizClass',''),invoiceeSMSSendYN=False,invoicerSMSSendYN=False,
            taxTotal=tax,supplyCostTotal=cost,totalAmount=str(item['amount']),remark1='빌리지 거래 '+tid,
            detailList=[TaxinvoiceDetail(serialNum=1,purchaseDT=date,itemName=name,qty='1',unitCost=cost,supplyCost=cost,tax=tax)])

    def claim_invoice(self, job, tid):
        # Shared durable reservation with the staff workbench. No provider call
        # on a timeout, an existing claim, or an unresolved desk decision.
        payload=dict(p_trade=tid,p_source=job['key'],p_version=job['version'],p_actor=None,p_path='monitor')
        return self.invoice_rpc('service_claim_invoice',payload) is True

    def invoice_rpc(self, name, payload):
        key=self.config["SUPABASE_SERVICE_ROLE_KEY"]
        url=self.config["SUPABASE_URL"]+'/rest/v1/rpc/'+name
        headers={'apikey':key,'Authorization':'Bearer '+key,'Content-Type':'application/json',
                 'Accept-Profile':'village','Content-Profile':'village'}
        req=urllib.request.Request(url,data=json.dumps(payload).encode(),headers=headers)
        with urllib.request.urlopen(req,timeout=12) as response:
            return json.load(response)

    def issue(self, job, item, buyer, payer, group=None):
        tid=item['tradeId']
        file=self.log/(tid+'.json')
        require(not file.exists(), "발행 시도 있음 · 결과 재조회")
        def guard():
            guard_recipient(getattr(self,'directory',self.log.parent),tid,item.get('customerName'),
                            buyer,job.get('room'),item['amount'])
        guard()
        date=self.paid(job,item,buyer,payer,group)
        self.duplicate_guard(tid,buyer,item['amount'],group)
        invoice=self.invoice(item,buyer,date)
        if not self.live:
            return dict(ready=True,date=date,reason="입금·거래·발행처 대조 통과")
        require(0<=(dt.datetime.now(KST)-stamp(job['checked'])).total_seconds()<120,"원장 재조회 대기")
        require(date==self.paid(job,item,buyer,payer,group),"입금·거래 변경")
        if group:
            from settlement import connection
            with connection(self) as db:
                require(not db.execute('select 1 from finance.tax_invoices_issued where tid=%s limit 1',
                                       (tid,)).fetchone(), '정산 후 발행 기록 발견 · 확인 필요')
        guard()
        require(self.claim_invoice(job,tid), "기존 발행 시도 또는 근무자 대조 중 · 재발행 보류")
        record=dict(work=job['key'],signals=sorted(job['signals']),amount=item['amount'],date=date,
                    buyer=buyer,key=mgt_key(tid),status="attempt")
        # Record before calling. A timeout, interrupted write or an NTS rejection never authorizes a retry.
        with file.open('x') as stream:
            json.dump(record,stream,ensure_ascii=False)
            stream.flush()
            os.fsync(stream.fileno())
        try:
            self.api.registIssue(self.seller,invoice)
        except Exception as exc:
            record['error']=getattr(exc,'code',None)
            atomic(file,record)
        return self.review_attempt(job,file,tid)

    def review_attempt(self,job,file,tid):
        r=load(file)
        require(r['work']==job['key'] and sorted(job['signals'])==r['signals']
                and r['amount']==job['amount'], "추가 요청·금액 변경 확인")
        key=r['key']
        require(self.api.checkMgtKeyInUse(self.seller,'SELL',key),"발행 응답 미확인 · 재발행 잠금")
        info=vars(self.api.getInfo(self.seller,'SELL',key))
        require(proof_ok(info,self.seller),"팝빌 상태 확인 · 재발행 잠금")
        d=self.detail(info)
        require(d['invoicerMgtKey']==key and d['invoiceeCorpNum']==r['buyer']['corpNum']
                and simple(d.get('invoiceeEmail1') or '')==simple(r['buyer']['email']) and d['writeDate']==r['date']
                and d['purposeType']=='영수' and gross(d)==r['amount'] and tuple(tid.split('-')) in references(d),
                "발행 결과 불일치 · 재발행 잠금")
        proof=receipt(info)
        if self.live and (r.get("proof")!=proof or r["status"]!="issued"):
            atomic(file,dict(r,status="issued",proof=proof))
        return dict(proofs=[proof],auto=True,resolve=True)

def mgt_key(tid):
    return 'VIL-AUTO-'+tid.replace('-','')

def direct_amount(h, tid, jobs, index):
    if 'tradeAmounts' not in h:
        return h['total']
    # One approval can cover several separately monitored ledger rows.
    # Recheck the whole group before treating even one of its rows as matched.
    parts=h['tradeAmounts']
    reason="홈택스 합산 거래·총액·발행처 재확인"
    require(isinstance(parts,dict) and tid in parts and len(parts)>1 and
            all(re.fullmatch(r'\d{6}-\d{3}',t) and type(n) is int and n>0 for t,n in parts.items())
            and sum(parts.values())==h['total'],reason)
    for t,n in parts.items():
        siblings=[j for j in jobs if j.get('ids')==[t]]
        require(len(siblings)==1 and not index.get(t),reason)
        row=siblings[0].get('item') or {}
        require(row.get('tradeId')==t and row.get('amount')==n==siblings[0].get('amount')
                and row.get('proofType')=='세금계산서' and row.get('issueStatus')=='발행완료'
                and row.get('mgtKey') in EMPTY
                and (row.get('buyer') or {}).get('corpNum') in (*EMPTY,h['buyer']),reason)
    return parts[tid]

def classify(service, job, case, sales, index, jobs=()):
    ids=job["ids"]
    tid=ids[0] if len(ids)==1 and re.fullmatch(r"\d{6}-\d{3}",ids[0]) else None
    item=job.get('item')
    if tid and (service.log/(tid+'.json')).exists():
        result=service.review_attempt(job,service.log/(tid+'.json'),tid)
        expected=result['proofs'][0]['key']
        # The legacy checkTaxInvoiceStatus trigger replaces O after a successful notification.
        # The marker alone is never evidence of issue. Keep the key in the request log.
        if item and item.get('mgtKey')=='알림톡발송완료':
            buyer=load(service.log/(tid+'.json'))['buyer']
            ledger=item.get('buyer') or {}
            # The recipient on a particular sale may differ from the master contact.
            # Accept only an independently reviewed pair for this exact issued document.
            contact=(case or {}).get('confirmedContact') or {}
            original=contact.get('issuedEmail')
            reviewed=bool(original and contact.get('ledgerEmail') and contact.get('key')==expected
                    and contact.get('verifiedAt') and contact.get('tradeId')==tid
                    and contact.get('corpNum')==buyer.get('corpNum')
                    and simple(original)==simple(buyer['email'])
                    and simple(contact['ledgerEmail'])==simple(ledger.get('email'))
                    and ledger.get('corpName')==buyer.get('corpName'))
            require(item.get('tradeId')==tid and item.get('amount')==job['amount']
                    and item.get('proofType')=='세금계산서' and item.get('issueStatus')=='발행완료'
                    and item.get('status')=='issued' and ledger.get('corpNum')==buyer['corpNum']
                    and (simple(ledger.get('email'))==simple(buyer['email']) or reviewed)
                    and [x.get('invoicerMgtKey') for x in index.get(tid,[])]==[expected],
                    "알림톡 발송 후 원장·팝빌 대조 필요")
        else:
            require(not item or item.get('mgtKey') in (*EMPTY,expected), "발행 후 원장 관리번호 충돌")
        require(not any(x.get('invoicerMgtKey')!=expected for x in index.get(tid,[])),
                "추가 발행·수정 내역 확인")
        return result
    if case:
        require(all(case[k]==job[k] for k in ['room','title','ids','first']) and
                case['signals']==sorted(job['signals']),"새 요청 또는 업무 변경 확인")
        # A reviewed HomeTax original has no Popbill management key. Never send it
        # through issue(), even if the sheet still says "failed" or "unissued".
        if 'directHometax' in case:
            h=case['directHometax']
            approval=h.get('approval','')
            portion=direct_amount(h,tid,jobs,index)
            require(tid and h.get('tradeId')==tid and not index.get(tid)
                    and h.get('seller')==service.seller and valid_number(h.get('buyer',''))
                    and portion==job.get('amount') and portion>0
                    and h.get('verifiedAt') and re.fullmatch(r'\d{8}-\d{8}-\d{8}',approval)
                    and approval[:8]==h.get('writeDate'), "홈택스 직접 발급 증빙 변경 확인")
            require(item and item.get('tradeId')==tid and item.get('amount')==portion
                    and (item.get('buyer') or {}).get('corpNum') in (*EMPTY,h['buyer']),
                    "홈택스 직접 발급 거래·금액·사업자 확인")
            proof=dict(source='hometax',key='hometax:'+approval,date=h['writeDate'],
                       amount=portion,verifiedAt=h['verifiedAt'],recipient=h['buyer'],state='verified')
            if 'tradeAmounts' in h:
                proof.update(invoiceTotal=h['total'],tradeAmounts=h['tradeAmounts'])
            return dict(proofs=[proof],external=True,resolve=False)
        if case.get("exclude"):
            return dict(exclude=case['exclude'])
        if case.get("proofs"):
            if 'expectedAmount' in case:
                require(job.get('amount')==case['expectedAmount'],"기존 대조 후 금액 변경 확인")
            expected_keys={v["invoicerMgtKey"] for v in case["proofs"]}
            require(not any(x['stateCode']!=600 and x.get('invoicerMgtKey') not in expected_keys
                    for id in ids for x in index.get(id,[])), "팝빌 후속 문서 확인")
            proofs=[]
            external=any('hometax' in p for p in case['proofs'])
            for p in case['proofs']:
                row=sales.get(p['invoicerMgtKey'])
                if 'hometax' in p:
                    # A separately reconciled HomeTax sale is never a Popbill approval.
                    # Keep checking the cancelled original and any newer documents.
                    h=p['hometax']
                    require(row and row['stateCode']==600 and row['invoicerCorpNum']==service.seller
                        and row['invoiceeCorpNum']==p['invoiceeCorpNum']==h['invoiceeCorpNum']
                        and row['writeDate']==p['writeDate'] and gross(row)==int(p['totalAmount'])==h['total']>0
                        and h.get('original')==p['invoicerMgtKey'] and h.get('tradeIds')==p.get('tradeIds')
                        and p.get('tradeIds') and h.get('checksum') and h.get('verifiedAt')
                        and re.fullmatch(r'\d{8}',h.get('writeDate','')), "홈택스 재발급 증빙 확인")
                    proofs.append(dict(source='hometax',key='hometax-snapshot:'+str(h['checksum']),
                        date=h['writeDate'],amount=h['total'],verifiedAt=h['verifiedAt'],state='verified'))
                    continue
                require(row and proof_ok(row,service.seller) and gross(row)==int(p['totalAmount'])
                    and row['invoiceeCorpNum']==p['invoiceeCorpNum'] and row['writeDate']==p['writeDate'],
                    "팝빌 증빙 변경 확인")
                proofs.append(receipt(row))
            # An inbox reference may be empty or mention only the last rental in a group.
            # Keep its original identity check above, then audit each reviewed document's own lines.
            if any('tradeIds' in p for p in case['proofs']):
                covered=[]
                for p in case['proofs']:
                    require(p.get('tradeIds'), "합산 계산서 거래번호 확인")
                    for trade in p['tradeIds']:
                        matches=[r.get('invoicerMgtKey') for r in index.get(trade,[]) if r['stateCode']!=600]
                        if 'hometax' in p:
                            require([r['invoicerMgtKey'] for r in index.get(trade,[])]==[p['invoicerMgtKey']],
                                    "홈택스 재발급 거래 변경 확인")
                        require(trade not in covered and matches==([] if 'hometax' in p else [p['invoicerMgtKey']]), "합산 계산서 거래별 발행 내역 확인")
                        covered.append(trade)
                require(set(ids).issubset(covered), "기존 요청과 합산 거래 대조")
                return dict(proofs=proofs,external=external,resolve=not external and case['resolve'],ids=covered,amount=sum(p['amount'] for p in proofs))
            return dict(proofs=proofs,resolve=case['resolve'])
        if case.get('hold'):
            refs=case.get('covered') or ids
            if any(index.get(id) for id in refs):
                return dict(reason='신규 팝빌 기록 발견 · 합산·금액·수신처 대조')
            return dict(reason=case['hold'],covered=refs,paid=case.get('paid'))
    if not tid or not item:
        return dict(reason=job["reason"])
    matches=index.get(tid,[])
    if matches:
        row=matches[0]
        require(len(matches)==1 and proof_ok(row,service.seller) and gross(row)==item['amount']
                and not job['special'] and item['buyer'].get('corpNum')==row['invoiceeCorpNum']
                and item['mgtKey'] in (*EMPTY,row.get('invoicerMgtKey')) and row.get('invoicerMgtKey')
                and not any(x.get("invoiceeCorpNum")==row["invoiceeCorpNum"] and gross(x)<0
                    and x["writeDate"]>=row["writeDate"] for x in sales.values()),"기존 발행·정정 내역 대조 필요")
        return dict(proofs=[receipt(row)],resolve=False)
    if item.get('checkoutAt') and stamp(item['checkoutAt']).date()>service.today:
        return dict(reason="대여 예정 · 반납과 입금 대기",waiting=True)
    if item.get('depositStatus') in ('미입금','부분입금'):
        return dict(reason="미입금·부분입금 · 전액 입금 대기",waiting=True)
    require(job["candidate"] and not job['special'] and item['tradeId']==tid and job['amount']==item['amount'],
            job['reason'])
    if case:
        require(item['amount']==case['amount'] and case['end']==item['checkinAt'],"거래 금액·기간 변경 확인")
    buyer=case['buyer'] if case else item['buyer']
    require(case or job.get('explicit'), "발행 의사 확인 필요")
    require(buyer.get('corpNum') and buyer.get('email') and (case or job['registered']), "사업자등록증·수신처 확인 대기")
    require(not any(x.get('invoiceeCorpNum')==buyer['corpNum'] and x.get('writeDate','')>=stamp(item['checkoutAt']).strftime('%Y%m%d')
                for x in sales.values()),"동일 발행처 문서 확인")
    require(not any(r.get('invoiceeCorpNum')==buyer['corpNum'] and r.get('stateCode') in (100,305)
                    for r in sales.values()),"같은 발행처 임시저장·반려 기록 확인")
    return service.issue(job,item,buyer,case.get('payer') if case else None)

def settlement_share(p,tid,links,receipt):
    """Use the real bank total for source verification, the portion for this trade."""
    amounts=p['amounts']
    require(tid in amounts and all(re.fullmatch(r'\d{6}-\d{3}',k) and type(n) is int and n>0
            for k,n in amounts.items()),'정산 거래 구성 변경')
    require(receipt['id']==p['receipt'] and receipt['amount']==sum(amounts.values())
            and len(links)==len(amounts) and all(a['receipt_id']==receipt['id'] for a in links)
            and {a['trade_id']:a['amount'] for a in links}==amounts,'합산 입금 배정 충돌')
    return receipt['amount']

def settlement_job(service,job,p,index,jobs):
    tid=job['ids'][0]
    parent=next((j for j in jobs if j['key']==p['parent']),None)
    require(parent and parent['room']==p['room']==job['room'] and not parent['closed']
          and parent['version']==p['version'] and sorted(parent['signals'])==p['signals']
          and set(parent['ids'])==set(p['amounts']) and not parent['repeat']
          and not any(j['room']==job['room'] and j.get('gap') for j in jobs),
          '정산 요청·대화 변경 확인')
    contextual=job['key']==p['parent'] and job.get('contextOnly') is True
    require(not job['closed'] and (not job['special'] or contextual) and len(job['ids'])==1
          and job['key']==p['parts'][tid] and job['amount']==p['amounts'][tid]
          and set(j['key'] for j in jobs if tid in j['ids'])=={p['parent'],job['key']}
          and (job['key']==p['parent'] or not job['signals'])
          and not index.get(tid) and job.get('registered')
          and job.get('item') and job['item']['buyer']==p['buyer']
          and job['item']['customerName']==p['name'] and job['item']['checkinAt']==p['ends'][tid]
          and job['item']['checkoutAt']==p['starts'][tid],
          '정산분 업무·거래처·기발행 대조 필요')
    # A request queued just after 23:50 must survive until 21:00 the next day.
    # This is a maximum queue age, never a cached permission. All payment,
    # contact, return, conversation, month and duplicate checks still run live.
    require(dt.timedelta()<=dt.datetime.now(KST)-stamp(p['queuedAt'])<dt.timedelta(days=1),
            '정산 근거 재확인 필요')
    return service.issue(job,job['item'],p['buyer'],p['payer'],group=p)

def settlement_parent(service,job,p,index,jobs):
    require(job['room']==p['room'] and set(job['ids'])==set(p['amounts'])
            and sorted(job['signals'])==p['signals'] and not job['repeat'],'정산 이후 요청 변경 확인')
    proofs=[]
    held=[]
    for tid,amount in p['amounts'].items():
        part=p['parts'].get(tid)
        if not part:
            if index.get(tid):
                raise Hold('미연결 정산분 발행 기록 발견 · 확인 필요')
            held.append(tid)
            continue
        child=next((j for j in jobs if j['key']==part and j['ids']==[tid]),None)
        require(child is not None,'정산분 업무 조회 누락')
        file=service.log/(tid+'.json')
        if file.exists():
            proof=service.review_attempt(child,file,tid)['proofs'][0]
            require(proof['amount']==amount and load(file)['buyer']==p['buyer']
                    and len(index.get(tid,[]))==1 and index[tid][0]['invoicerMgtKey']==proof['key'],
                    '정산분 발급 결과 불일치')
            proofs.append(proof)
    if len(proofs)==len(p['amounts']):
        return dict(proofs=proofs,amount=sum(p['amounts'].values()),resolve=True,group=True)
    # Alert only on the unresolved portion. Never count siblings as unpaid.
    if held and len(proofs)+len(held)==len(p['amounts']):
        decisions=p.get('ownerHolds') or {}
        remaining=[tid for tid in held if tid not in decisions]
        for tid,decision in decisions.items():
            require(tid in held and decision['amount']==p['amounts'][tid]
                and decision['end']==p['ends'][tid] and decision['reason']=='no_late_issue',
                '대표 보류 기록 충돌')
        if not remaining:
            return dict(reason='대표 지시 · 지연발급 보류',covered=held,waiting=True,ownerHold=True,
                        paid=sum(p['amounts'][t] for t in held))
        return dict(reason='작성일 판단 필요 · '+' / '.join(remaining),covered=remaining,
                    paid=sum(p['amounts'][t] for t in remaining))
    return dict(reason='합산 입금 배정 완료 · 거래별 발행 확인 중',waiting=True)

def load_settlements(directory):
    plans={}
    parents={}
    for path in (directory/'settlements').glob('*.json'):
        p=load(path)
        require(path.stem==p['parent'] and p['parent'] not in parents,'정산 업무 식별 확인')
        holds=set(p.get('ownerHolds') or {})
        require(holds<=set(p['amounts']) and not holds.intersection(p['parts']),'대표 보류 기록 충돌')
        parents[p['parent']]=p
        for source in p['parts'].values():
            require(source not in plans,'정산 업무 중복')
            plans[source]=p
    return plans,parents


def check_correction(service,job,rule,index,docs):
    """Check one recorded correction chain. This branch can only read existing documents."""
    reason='수정발급 원본·차감·정정 불일치 · 재발행 금지'
    tid=job['ids'][0]
    item=job.get('item') or {}
    amount=rule['amount']
    require(job['key']=='ledger:'+tid and item.get('tradeId')==tid
            and item.get('amount')==amount==job.get('amount') and amount>0
            and item.get('customerName')==rule['customer'] and item.get('proofType')=='세금계산서'
            and item.get('issueStatus')=='발행완료' and rule['before']!=rule['after']
            and (item.get('buyer') or {}).get('corpNum')==rule['after'],reason)
    ids=[rule[k] for k in ('original','reversal','replacement')]
    require(len(set(ids))==3 and all(ids),reason)
    rows=index.get(tid,[])
    require(len(rows)==3 and {r.get('ntsconfirmNum') for r in rows}==set(ids),reason)
    # Detect subsequent corrections even if their remarks omitted the rental ID.
    extra=[r for r in docs.values() if r.get('ntsconfirmNum') not in ids and
           (r.get('orgNTSConfirmNum') in ids or
            (r.get('invoiceeCorpNum') in (rule['before'],rule['after']) and
             service.detail(r).get('orgNTSConfirmNum') in ids))]
    require(not extra,reason)
    by_id={r['ntsconfirmNum']:r for r in rows}
    originals=[]
    for i,(approval,buyer,n) in enumerate(zip(ids,[rule['before'],rule['before'],rule['after']],
                                             [amount,-amount,amount])):
        row=by_id[approval]
        doc=service.detail(row)
        require(proof_ok(row,service.seller) and row.get('invoiceeCorpNum')==doc.get('invoiceeCorpNum')==buyer
                and doc.get('writeDate')==rule['date'] and gross(row)==gross(doc)==n
                and doc.get('ntsconfirmNum')==approval and doc.get('purposeType')=='영수'
                and (not doc.get('modifyCode') and not doc.get('orgNTSConfirmNum') if i==0 else
                     str(doc.get('modifyCode'))=='1' and doc.get('orgNTSConfirmNum')==ids[0]),reason)
        originals.append(doc)
    require(all(int(z[k])==(-1 if i==1 else 1)*int(originals[0][k])
                for i,z in enumerate(originals) for k in ('supplyCostTotal','taxTotal')),reason)
    if not all(r['stateCode']==304 for r in rows):
        return dict(reason='수정발급 완료 · 국세청 전송 결과 대기',waiting=True)
    return dict(proofs=[receipt(by_id[ids[2]])],resolve=False)

def main():
    os.umask(0o077)
    socket.setdefaulttimeout(18)
    directory=Path(sys.argv[2])
    service=Service(load(Path(sys.argv[1])),directory,sys.argv[3:] == ['--issue'])
    cases=load(directory/'reviewed.json')
    jobs=json.load(sys.stdin)
    rules,_=tracking_data(directory)
    # Re-read status from the provider, even for tasks already closed in the inbox.
    since=min([service.today.replace(month=1,day=1)]+[stamp(j['first']).date() for j in jobs]+[
        stamp(j['item']['checkoutAt']).date() for j in jobs if j.get('item') and j['item'].get('checkoutAt')]+[
        dt.datetime.strptime(p['writeDate'],'%Y%m%d').date() for case in cases.values() for p in case.get('proofs',[])])
    docs=service.sales(since,'WI')
    sales={r.get('invoicerMgtKey') or r['itemKey']:r for r in docs.values()}
    index={}
    for row in docs.values():
        for pair in references(service.detail(row)):
            index.setdefault('-'.join(pair),[]).append(row)
    # An owner hold always blocks issuing. Independently recheck a previously
    # observed HomeTax original without passing it through the issue path.
    readbacks={}
    for tid,h in rules.get('readbacks',{}).items():
        rows=index.get(tid,[])
        active=[d for d in rows if d['stateCode']!=600]
        if h.get('otherApproval'):
            if not (len(active)==1 and proof_ok(active[0],service.seller)
                    and active[0]['ntsconfirmNum']==h['otherApproval']
                    and active[0]['invoiceeCorpNum']!=h['buyer']):continue
        elif active:continue
        if (h.get('seller')==service.seller and h.get('tradeId')==tid and valid_number(h.get('buyer',''))
                and h.get('approval','')[:8]==h.get('writeDate') and h.get('verifiedAt')):
            readbacks[tid]=h['approval']
    result={'_readbacks':readbacks}
    plans,parents=load_settlements(directory)
    blocked={tid for p in parents.values() for tid in p.get('ownerHolds',{})}
    # Resolve only with the provider index read before this pass. Group
    # completion is therefore never inferred from a claim or partial response.
    for job in sorted(jobs,key=lambda x:x['key'] not in parents):
        try:
            key=job['key']
            corrected=[t for t in job['ids'] if rules.get('holds',{}).get(t,{}).get('correction')]
            if corrected:
                t=corrected[0]
                if job['ids']!=[t] or key!='ledger:'+t:
                    raise Hold('기존 수정발급 거래와 새 요청 충돌 · 재발행 금지')
                result[key]=check_correction(service,job,rules['holds'][t]['correction'],index,docs)
                continue
            if key not in parents and blocked.intersection(job['ids']):
                raise Hold('대표 보류 거래와 신규 요청 충돌')
            if key in plans and not any((service.log/(t+'.json')).exists() for t in job['ids']):
                require(not cases.get(key) and not cases.get(plans[key]['parent']),'기존 검토 기록 충돌')
                result[key]=settlement_job(service,job,plans[key],index,jobs)
            elif key in parents and key not in plans:
                require(not cases.get(key),'기존 검토 기록 충돌')
                result[key]=settlement_parent(service,job,parents[key],index,jobs)
            else:
                result[key]=classify(service,job,cases.get(key),sales,index,jobs)
        except Hold as ex:
            result[job['key']]=dict(reason=str(ex))
        except Exception as ex:
            result[job['key']]=dict(reason="대조 오류 · 재발행 보류",error=type(ex).__name__)
    print(json.dumps(result,ensure_ascii=False))

if __name__=='__main__':
    sys.modules['provider']=sys.modules[__name__]
    main()
