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

def receipt(info):
    return dict(key=info['invoicerMgtKey'],amount=gross(info),state=info['stateCode'],
                issuedAt=info['issueDT'],date=info['writeDate'],nts=info.get("ntssendErrCode",""))

def proof_ok(info, seller):
    return (info.get("stateCode") in ACTIVE and info.get('issueDT') and info.get('ntsconfirmNum')
            and info.get('invoicerCorpNum') == seller and info.get('taxType') == '과세'
            and (info['stateCode'] != 304 or info.get('ntssendErrCode') == 'SUC001'))

def eligibility(item, buyer, trade, account, allocation, payment, payer, today, supplement=None):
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
        require(link['trade_id']==tid and link['amount']==receipt['amount']==expected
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
            dict(select=select,limit=3,**{k:'eq.'+str(v) for k,v in filters.items()}))
        key=self.config['SUPABASE_SERVICE_ROLE_KEY']
        head={'apikey':key,'Authorization':'Bearer '+key,'Accept-Profile':'public' if table=='work_items_v2' else 'village'}
        return json.load(urllib.request.urlopen(urllib.request.Request(url,headers=head), timeout=12))

    def one(self,*args,**kwargs):
        rows=self.db(*args,**kwargs)
        require(len(rows)==1,"고유 거래·수납 배정 확인 대기")
        return rows[0]

    def paid(self, job, item, buyer, payer):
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
        require(self.one("payment_allocations",receipt_id=p['id'])==a,"합산 입금 확인")
        w=self.one('work_items_v2','version,state,updated_at',id=job['key'])
        require(w['state']=='open' and w['version']==job['version'] and w['updated_at']==job['updatedAt'],
                "업무 변경 · 다음 회차 재확인")
        return eligibility(item,buyer,t,b,a,p,payer,self.today,supplement)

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

    def duplicate_guard(self, tid, buyer, amount):
        start=self.today.replace(day=1)
        recent=self.sales(start,'WIR')
        for row in recent.values():
            require(row.get("invoiceeCorpNum")!=buyer['corpNum'], "동일 발행처 기존 문서 · 합산·정정 확인")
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

    def issue(self, job, item, buyer, payer):
        tid=item['tradeId']
        file=self.log/(tid+'.json')
        require(not file.exists(), "발행 시도 있음 · 결과 재조회")
        date=self.paid(job,item,buyer,payer)
        self.duplicate_guard(tid,buyer,item['amount'])
        invoice=self.invoice(item,buyer,date)
        if not self.live:
            return dict(ready=True,date=date,reason="입금·거래·발행처 대조 통과")
        require(0<=(dt.datetime.now(KST)-stamp(job['checked'])).total_seconds()<120,"원장 재조회 대기")
        require(date==self.paid(job,item,buyer,payer),"입금·거래 변경")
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
                       amount=portion,verifiedAt=h['verifiedAt'],state='verified')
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

def main():
    os.umask(0o077)
    socket.setdefaulttimeout(18)
    directory=Path(sys.argv[2])
    service=Service(load(Path(sys.argv[1])),directory,sys.argv[3:] == ['--issue'])
    cases=load(directory/'reviewed.json')
    jobs=json.load(sys.stdin)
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
    result={}
    for job in jobs:
        try:
            result[job['key']]=classify(service,job,cases.get(job['key']),sales,index,jobs)
        except Hold as ex:
            result[job['key']]=dict(reason=str(ex))
        except Exception as ex:
            result[job['key']]=dict(reason="대조 오류 · 재발행 보류",error=type(ex).__name__)
    print(json.dumps(result,ensure_ascii=False))

if __name__=='__main__':
    main()
