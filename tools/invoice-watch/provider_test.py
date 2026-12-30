import datetime as dt
import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from unittest.mock import Mock
from provider import Service, Hold, eligibility, proof_ok, references, mgt_key, classify

class Evidence(unittest.TestCase):
    def setUp(self):
        tid='261221-123'
        self.tid=tid
        t='2026-12-21T12:00:00+09:00'
        self.item=dict(tradeId=tid,amount=11000,tax=1000,supplyCost=10000,customerName='예시',buyer={},
            checkoutAt=t,checkinAt=t,depositStatus='입금완료',paymentMethod='',missing=[])
        self.buyer=dict(corpNum='1234567891',corpName='테스트',ceoName='예시',email='test@example.org')
        self.trade=dict(trade_id=tid,customer_name='예시',contract_status='반납완료',return_done=True,return_done_at=t,
            payment_warning=False,checkout_at=t,return_at=t,amount='11000',deposit_status='입금완료',payment_method=None)
        self.account=dict(trade_id=tid,billed_amount=11000,status='입금완료',payment_method='계좌이체',review_required=False,
          credit=0,balance=0,opening_paid=0,allocated_amount=11000,paid_amount=11000)
        self.alloc=dict(trade_id=tid,amount=11000,receipt_id='r')
        self.pay=dict(id='r',source='bank',source_id='bank:abc',amount=11000,status='active',payer_name='테스트',
          occurred_at=t,raw=dict(tid='abc',trdt='20261221120000',accIn=11000,accOut=0,remark1='테스트'))
        self.today=dt.date(2026,12,30)
    def check(self):
        return eligibility(self.item,self.buyer,self.trade,self.account,self.alloc,self.pay,None,self.today)
    def test_only_verified_supply_plus_vat_is_eligible(self):
        main=dict(self.alloc,amount=10000)
        supply=dict(self.pay,amount=10000,raw=dict(self.pay['raw'],accIn=10000))
        second=dict(main,receipt_id='v',amount=1000)
        vat=dict(self.pay,id='v',amount=1000,source_id='bank:def',occurred_at='2026-12-22T08:00:00+09:00',
                 raw=dict(self.pay['raw'],tid='def',accIn=1000,trdt='20261222080000'))
        proof=dict(stage='confirmed',automatic=True,trade_id=self.tid,principal='r',supplement='v',tax=1000)
        svc=Service.__new__(Service)
        svc.today=self.today
        svc.db=Mock(return_value=[second,main])
        svc.invoice_rpc=Mock(return_value=[proof])
        def one(table,*args,**kw):
            if table=='payment_receipts': return {'r':supply,'v':vat}[kw['id']]
            if table=='payment_allocations': return {'r':main,'v':second}[kw['receipt_id']]
            return dict(trades=self.trade,payment_account_balances=self.account,
                        work_items_v2=dict(state='open',version=2,updated_at='now'))[table]
        svc.one=one
        check=lambda:svc.paid(dict(key='task',version=2,updatedAt='now'),self.item,self.buyer,None)
        self.assertEqual(check(),'20261221')
        svc.invoice_rpc.assert_called_once_with('service_vat_status',{'p_trades':[self.tid]})
        for obj,key,bad in [(proof,'stage','pending'),(proof,'automatic',False),(proof,'principal','other'),
                              (proof,'tax',999),(second,'amount',999),(vat,'status','cancelled'),
                              (vat['raw'],'remark1','다른회사'),(supply['raw'],'accIn',9999),
                              (vat['raw'],'accOut',1000),(vat,'source_id','other:def'),(vat,'source','card')]:
            old=obj[key]; obj[key]=bad
            with self.subTest(field=key), self.assertRaises(Hold): check()
            obj[key]=old
        svc.invoice_rpc.return_value=[]
        with self.assertRaises(Hold): check()

    def test_gates(self):
        self.assertEqual(self.check(),'20261221')
        for target,k,v in [(self.account,'balance',1),(self.account,'review_required',True),(self.pay,'source','card'),
            (self.alloc,'amount',2200),(self.pay,'source_id','bank:def'),(self.pay,'status','void'),(self.pay['raw'],'accOut',1),
            (self.pay['raw'],'trdt','20261221120001'),(self.pay['raw'],'remark1','동명이인'),(self.item,'mgtKey','doc'),
            (self.item,'proofType','현금영수증'),(self.item,'issueStatus','발행완료'),(self.trade,'contract_status','취소'),
            (self.buyer,'email',''),(self.buyer,'corpNum','1234567890'),(self.item,'buyer',dict(email='other@example.com'))]:
            old=target.get(k)
            target[k]=v
            with self.subTest(k=k), self.assertRaises(Hold):
                self.check()
            target[k]=old
        self.today=dt.date(2027,1,1)
        with self.assertRaises(Hold):
            self.check()
    def test_status(self):
        row=dict(stateCode=300,issueDT='now',ntsconfirmNum='ref',invoicerCorpNum='s',taxType='과세')
        self.assertTrue(proof_ok(row,'s'))
        for state in (301,302,303):
            self.assertTrue(proof_ok(dict(row,stateCode=state),'s'))
        for state in (600,100,304,305):
            self.assertFalse(proof_ok(dict(row,stateCode=state),'s'))
        self.assertTrue(proof_ok(dict(row,stateCode=304,ntssendErrCode='SUC001'),'s'))
        self.assertEqual(references(dict(detailList=[dict(itemName='대여 (261221-123)')])),{('261221','123')})
        self.assertTrue(('261221','123') in references(dict(invoicerMgtKey=mgt_key(self.tid))))
    def test_new_registered_client_without_backfill(self):
        job=dict(ids=[self.tid],item=dict(self.item,buyer=self.buyer),candidate=True,explicit=True,
                 registered=True,amount=11000,special=False,reason='hold')
        with TemporaryDirectory() as temp:
            svc=Mock(log=Path(temp),today=self.today)
            svc.issue.return_value={'ready':True}
            self.assertTrue(classify(svc,job,None,{}, {})['ready'])
            svc.issue.assert_called_once()
            for k,v in [('explicit',False),('special',True),('candidate',False),('registered',False)]:
                with self.subTest(k=k), self.assertRaises(Hold):
                    classify(svc,dict(job,**{k:v}),None,{}, {})
            with self.assertRaises(Hold):
                classify(svc,job,None,{}, {self.tid:[dict(stateCode=600)]})
            svc.issue.assert_called_once()

    def test_notification_marker_requires_original_proof_and_unique_matching_ledger(self):
        import json
        with TemporaryDirectory() as temp:
            svc=Mock(log=Path(temp))
            key=mgt_key(self.tid)
            (svc.log/(self.tid+'.json')).write_text(json.dumps(dict(buyer=self.buyer)))
            result=dict(proofs=[dict(key=key)],auto=True)
            svc.review_attempt.return_value=result
            item=dict(self.item,mgtKey='알림톡발송완료',status='issued',proofType='세금계산서',
                      issueStatus='발행완료',buyer=self.buyer)
            job=dict(ids=[self.tid],item=item,amount=item['amount'])
            row=dict(invoicerMgtKey=key)
            index={self.tid:[row]}
            self.assertEqual(classify(svc,job,None,{},index),result)
            alt=dict(job,item=dict(item,buyer=dict(self.buyer,email='office@example.org')))
            contact=dict(key=key,verifiedAt='2026-12-23',tradeId=self.tid,corpNum=self.buyer['corpNum'],
                         issuedEmail=self.buyer['email'],ledgerEmail='office@example.org')
            self.assertEqual(classify(svc,alt,dict(confirmedContact=contact),{},index),result)
            for change in [dict(key='other'),dict(tradeId='other'),dict(issuedEmail='new'),
                           dict(ledgerEmail='new'),dict(corpNum='other'),dict(verifiedAt='')]:
                with self.subTest(change=change), self.assertRaises(Hold):
                    classify(svc,alt,dict(confirmedContact=dict(contact,**change)),{},index)
            for change in [dict(mgtKey='other'),dict(status='needs_info'),dict(proofType='현금영수증'),
                           dict(amount=1),dict(issueStatus='발행요청'),dict(tradeId='261222-002'),
                           dict(buyer=dict(self.buyer,corpNum='other')),dict(buyer=dict(self.buyer,email=''))]:
                with self.subTest(change=change), self.assertRaises(Hold):
                    classify(svc,dict(job,item=dict(item,**change)),None,{},index)
            for rows in ([],[row,row],[dict(invoicerMgtKey='other')]):
                with self.assertRaises(Hold):
                    classify(svc,job,None,{},{self.tid:rows})
            svc.review_attempt.side_effect=Hold('팝빌 원본 확인 불가')
            with self.assertRaises(Hold):
                classify(svc,job,None,{},index)
            svc.issue.assert_not_called()

    def test_unknown_result_is_never_retried(self):
        with TemporaryDirectory() as temp:
            svc=Service.__new__(Service)
            svc.seller='seller'
            svc.log=Path(temp)
            svc.api=Mock()
            svc.api.registIssue.side_effect=TimeoutError()
            svc.api.checkMgtKeyInUse.return_value=False
            svc.invoice=Mock()
            svc.paid=Mock(return_value='20261221')
            svc.duplicate_guard=Mock()
            svc.live=False
            job=dict(key='job',amount=11000,signals=['event'],checked=dt.datetime.now(dt.timezone.utc).isoformat())
            self.assertTrue(svc.issue(job,self.item,self.buyer,None)['ready'])
            svc.api.registIssue.assert_not_called()
            svc.live=True
            svc.claim_invoice=Mock(return_value=False)
            with self.assertRaises(Hold):
                svc.issue(job,self.item,self.buyer,None)
            svc.api.registIssue.assert_not_called()
            svc.claim_invoice.return_value=True
            for _ in range(2):
                with self.assertRaises(Hold):
                    svc.issue(job,self.item,self.buyer,None)
            svc.api.registIssue.assert_called_once()
    def test_monthly_proofs_cover_every_rental_even_when_inbox_has_one_id(self):
        job=dict(ids=[self.tid],room='chat:1',title='대여',signals=[],first='1')
        ids=[self.tid,'261222-456','261122-789']
        proofs=[dict(invoicerMgtKey=k,invoiceeCorpNum='buyer',writeDate=day,totalAmount=11000*len(ts),tradeIds=ts)
                for k,day,ts in [('a','20261222',ids[:2]),('b','20261122',ids[2:])]]
        rows={p['invoicerMgtKey']:dict(p,issueDT='now',stateCode=300,ntsconfirmNum='ok',invoicerCorpNum='seller',
            supplyCostTotal=p['totalAmount']*10//11,taxTotal=p['totalAmount']//11,taxType='과세') for p in proofs}
        case=dict(job,proofs=proofs,resolve=True)
        index={t:[r] for r in rows.values() for t in r['tradeIds']}
        with TemporaryDirectory() as temp:
            svc=Mock(log=Path(temp),seller='seller')
            self.assertEqual(classify(svc,job,case,rows,index)['ids'],ids)
            for bad in ([],[rows['b']],[rows['a'],dict(rows['a'],invoicerMgtKey='other')]):
                with self.assertRaises(Hold):
                    classify(svc,job,case,rows,{**index,ids[1]:bad})
            svc.issue.assert_not_called()

    def test_changed_request_cannot_inherit_proof(self):
        job=dict(ids=[self.tid],room='chat:1',title='test',signals=['new'],first='1')
        with TemporaryDirectory() as temp:
            with self.assertRaises(Hold):
                classify(Mock(log=Path(temp)),job,dict(job,signals=['old'],exclude='cash'),{},{})


class ExternalSale(unittest.TestCase):
    def test_direct_sale_is_a_snapshot_not_a_popbill_call(self):
        with TemporaryDirectory() as folder:
            service=Mock(log=Path(folder),seller="seller")
            tid="261221-123"
            job=dict(ids=[tid],room="r",title="t",signals=[],first="1",amount=11000,
                     item=dict(tradeId=tid,amount=11000,buyer={}))
            sale=dict(approval="20261230-10261230-12345678",seller="seller",buyer="1234567891",
                      tradeId=tid,writeDate="20261230",total=11000,verifiedAt="2026-12-30T13:00:00+09:00")
            case=dict(job,directHometax=sale)
            result=classify(service,job,case,{}, {})
            self.assertTrue(result['external'])
            self.assertFalse(result['resolve'])
            self.assertEqual(result['proofs'][0]['source'],'hometax')
            for bad in (dict(job,amount=10000),dict(job,signals=['new']),
                        dict(job,item=dict(job['item'],buyer={'corpNum':'8888888888'}))):
                with self.assertRaises(Hold):
                    classify(service,bad,case,{}, {})
            for change in (dict(seller='other'),dict(total=9000),dict(tradeId='261221-124'),
                           dict(approval='invalid'),dict(writeDate='20261220')):
                with self.assertRaises(Hold):
                    classify(service,job,dict(case,directHometax=dict(sale,**change)),{}, {})
            with self.assertRaises(Hold):
                classify(service,job,case,{}, {tid:[{'stateCode':304}]})
            service.issue.assert_not_called()

    def test_direct_group_is_one_approval_with_verified_portions(self):
        with TemporaryDirectory() as folder:
            service=Mock(log=Path(folder),seller="seller")
            parts={'261001-001':11000,'261002-002':22000}
            jobs=[dict(ids=[t],room=t,title=t,signals=[],first='x',amount=n,
                       item=dict(tradeId=t,amount=n,buyer={},proofType='세금계산서',issueStatus='발행완료'))
                  for t,n in parts.items()]
            sale=dict(approval='20261230-10261230-12345678',seller='seller',buyer='1234567891',
                      writeDate='20261230',total=33000,tradeAmounts=parts,verifiedAt='2026-12-30')
            def match(job,group,index=None,**overrides):
                case=dict(job,directHometax=dict(sale,tradeId=job['ids'][0],**overrides))
                return classify(service,job,case,{},index or {},group)['proofs'][0]
            receipts=[match(job,jobs) for job in jobs]
            self.assertEqual(len({p['key'] for p in receipts}),1)
            self.assertEqual(sum(p['amount'] for p in receipts),sale['total'])
            for altered in [jobs[:1],jobs+jobs[1:],[jobs[0],dict(jobs[1],amount=1)],
                            [jobs[0],dict(jobs[1],item=dict(jobs[1]['item'],mgtKey='other'))]]:
                with self.assertRaises(Hold):match(jobs[0],altered)
            with self.assertRaises(Hold):match(jobs[0],jobs,total=11000)
            with self.assertRaises(Hold):match(jobs[0],jobs,{'261002-002':[{'stateCode':304}]})
            service.issue.assert_not_called()

    def test_snapshot_needs_cancelled_original_and_no_newer_sale(self):
        with TemporaryDirectory() as folder:
            service=Mock(log=Path(folder),seller="seller")
            t="261221-123"
            case=dict(room="room",title="request",signals=[],ids=[t],first="first")
            job=dict(case)
            p=dict(invoicerMgtKey="old",tradeIds=[t],invoiceeCorpNum="buyer",writeDate="20261221",totalAmount="11000")
            h=dict(original="old",tradeIds=[t],invoiceeCorpNum="buyer",total=11000,checksum=123456,
                   writeDate="20261222",verifiedAt="2026-12-22T14:00:00+09:00")
            case.update(proofs=[dict(p,hometax=h)],resolve=True)
            row=dict(p,invoicerCorpNum="seller",supplyCostTotal="10000",taxTotal="1000",stateCode=600)
            def check(r,extra=None):
                return classify(service,job,case,{'old':r},{t:[r]+(extra or [])})
            verified=check(row)
            self.assertTrue(verified['external'])
            self.assertFalse(verified['resolve'])
            self.assertEqual(verified['proofs'][0]['source'],'hometax')
            for change in [dict(stateCode=304),dict(invoiceeCorpNum='other'),dict(taxTotal='2000'),dict(invoicerCorpNum='other')]:
                with self.assertRaises(Hold):
                    check(dict(row,**change))
            with self.assertRaises(Hold):
                check(row,[dict(row,stateCode=304,invoicerMgtKey='new')])
            h['tradeIds']=['other']
            with self.assertRaises(Hold):
                check(row)
            service.issue.assert_not_called()

if __name__=='__main__':
    unittest.main()
