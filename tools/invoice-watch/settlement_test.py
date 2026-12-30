import copy
import unittest
from unittest.mock import Mock
from settlement import allocation_state,verify_chat,validate_receipt
from provider import Hold,settlement_share,settlement_job,mgt_key,eligibility
import datetime as dt

class Settlement(unittest.TestCase):
    def setUp(self):
        self.ids=['261103-001','261205-002']
        self.work={'room_key':'chat:123456789','title':'예시 정산',
            'payload':{'business_key':'+'.join(self.ids),'owner_request_summary':'11,000원 22,000원 합계 33,000원'}}
        self.lines={tid:{'amount':n,'customerName':'고객','checkoutAt':t} for tid,n,t in zip(self.ids,
            [11000,22000],['2026-11-04T11:00:00+09:00','2026-12-06T10:00:00+09:00'])}
        ask='11/4 장비 11,000원\n12/6 촬영 22,000원\n총 33,000원 세금계산서는 제작사로 발행할까요?'
        self.answer='방금 입금했습니다. 제작사로 발행부탁드립니다!'
        self.pair=[dict(role='unknown',layout=dict(left=l,right=r,viewport_width=900),text=t)
                   for l,r,t in [(120,899,ask),(40,551,self.answer)]]
        self.job={'room_key':self.work['room_key'],'local_context':{
            'job':{'roomKey':self.work['room_key'],'customerName':'고객','previewText':self.answer},
            'turn_internal':{'snapshot':{'navigation':{'conversation_evidence':{
                'capture_integrity':{'ok':True},'messages':self.pair}}}}}}
        self.parts={t:i['amount'] for t,i in self.lines.items()}
        self.receipt=dict(id='r',amount=33000,remaining_amount=0,status='active',source='bank',
            source_id='sms:tid',review_reason=None,explicit_trade_id=None,payer_name='고객',
            raw=dict(tid='tid',remark1='고객',accIn='33000',accOut='0',trdt='20261230100501'),
            occurred_at=dt.datetime.fromisoformat('2026-12-30T10:05:01+09:00'))
        self.links=[dict(trade_id=t,receipt_id='r',amount=n) for t,n in self.parts.items()]
        self.balances=[dict(trade_id=t,billed_amount=n,allocated_amount=n,paid_amount=n,opening_paid=0,
            balance=0,credit=0,review_required=False,status='입금완료',contract_status='반납완료') for t,n in self.parts.items()]

    def test_context_is_evidence_not_permission(self):
        verify=lambda:verify_chat(self.job,self.work,self.lines,'제작사')
        self.assertEqual(verify(),33000)
        for text in ('입금했습니다. 발행해주세요','제작사로 발행 부탁합니다 입금했지만 나중에요',
                     '입금했습니다. 제작사로 발행부탁드립니다! 다른 명의로 변경',
                     '입금했습니다. 제작사로 발행부탁드립니다! 합산 한 장으로'):
            self.pair[-1]['text']=self.job['local_context']['job']['previewText']=text
            self.assertRaises(Hold,verify)
        self.pair[-1]['text']=self.job['local_context']['job']['previewText']=self.answer
        self.pair[0]['text']=self.pair[0]['text'].replace('12/6','12/7')
        self.assertRaises(Hold,verify)
        self.pair[0]['text']=self.pair[0]['text'].replace('12/7','12/6')
        self.pair[-1]['role']='staff'
        self.assertRaises(Hold,verify)

    def test_company_boundary_and_total_only_summary(self):
        self.work['payload']['owner_request_summary']='두 건 33,000원'
        self.assertEqual(verify_chat(self.job,self.work,self.lines,'제작사'),33000)
        for text in ['입금했습니다. 다른제작사로 발행부탁드립니다!', '입금했습니다. 제일제작사로 발행부탁드립니다!',
                     '22,000원 입금했습니다. 제작사로 발행부탁드립니다!',
                     '입금했습니다. 제작사로 발행부탁드립니다! A로 발행해주세요']:
            self.pair[-1]['text']=self.job['local_context']['job']['previewText']=text
            self.assertRaises(Hold,verify_chat,self.job,self.work,self.lines,'제작사')

    def test_history_requires_active_consistent_buyer(self):
        from settlement import verify_history
        v=Mock(seller='seller',today=dt.date(2026,12,30))
        v.pages.return_value=[]
        v.api.checkMgtKeyInUse.return_value=False
        v.log.__truediv__=Mock(return_value=Mock())
        v.log.__truediv__.return_value.exists.return_value=False
        buyer=dict(corpNum='buyer',corpName='제작사',ceoName='고객',email='abc@example.org')
        d=dict(invoiceeCorpName='제작사',invoiceeCEOName='고객',invoiceeEmail1='abc@example.org')
        r=dict(stateCode=304,writeDate='20261010',issueDT='20261010144000',ntsconfirmNum='test',
               invoicerCorpNum='seller',invoiceeCorpNum='buyer',taxType='과세',ntssendErrCode='SUC001',
               taxTotal=1000,supplyCostTotal=10000,closeDownState=1)
        v.detail.return_value=d
        v.sales.return_value={'a':r}
        verify_history(v,self.lines,buyer)
        for state in (None,2,3):
            v.sales.return_value={'a':dict(r,closeDownState=state)}
            self.assertRaises(Hold,verify_history,v,self.lines,buyer)
        v.sales.return_value={'a':r}
        d['invoiceeEmail1']='other@example.org'
        self.assertRaises(Hold,verify_history,v,self.lines,buyer)

    def test_full_bank_proof(self):
        p=self.receipt
        validate_receipt(p,self.parts,'고객')
        for key,val in [('status','cancelled'),('amount',22000),('source','card'),('review_reason','충돌'),
                        ('source_id','sms:other'),('explicit_trade_id',self.ids[0])]:
            self.assertRaises(Hold,validate_receipt,dict(p,**{key:val}),self.parts,'고객')
        self.assertRaises(Hold,validate_receipt,p,self.parts,'다른고객')

    def test_no_double_or_partial_allocations(self):
        check=lambda:allocation_state(self.receipt,self.links,self.balances,self.parts)
        self.assertTrue(check())
        for row,key,value in [(self.links[0],'amount',10000),(self.links[1],'receipt_id','other'),
                             (self.receipt,'remaining_amount',1),(self.balances[0],'credit',1),
                             (self.balances[1],'review_required',True),(self.balances[1],'balance',1)]:
            old=row[key];row[key]=value
            self.assertRaises(Hold,check)
            row[key]=old
        self.links.pop()
        self.assertRaises(Hold,check)
        empty=[dict(a,status='미입금',allocated_amount=0,paid_amount=0,balance=a['billed_amount'],
                    deposit_status='미입금') for a in self.balances]
        self.assertFalse(allocation_state(dict(self.receipt,remaining_amount=33000),[],empty,self.parts))

    def test_exact_group_only(self):
        plan={'receipt':'r','amounts':self.parts}
        self.assertEqual(settlement_share(plan,self.ids[0],self.links,self.receipt),33000)
        self.assertRaises(Hold,settlement_share,plan,self.ids[0],self.links+[self.links[0]],self.receipt)
        self.assertRaises(Hold,settlement_share,plan,self.ids[0],self.links[1:],self.receipt)
        self.assertRaises(Hold,settlement_share,plan,self.ids[0],self.links,dict(self.receipt,id='other'))

    def test_claim_only_exact_child_and_unchanged_parent(self):
        v=Mock()
        tid=self.ids[1]
        parent=dict(key='root',ids=self.ids,room='chat:123',version=3,signals=['a'],closed=False,repeat=False)
        child=dict(key='child',ids=[tid],room='chat:123',amount=22000,signals=[],registered=True,
            closed=False,special=False,item=dict(buyer={'corpName':'제작사'},customerName='고객',
            checkinAt='b',checkoutAt='a'))
        plan=dict(parent='root',parts={tid:'child'},amounts=self.parts,room='chat:123',version=3,
            signals=['a'],buyer=child['item']['buyer'],payer='고객',name='고객',starts={tid:'a'},
            ends={tid:'b'},queuedAt=dt.datetime.now(dt.timezone.utc).isoformat())
        for change in [dict(version=4),dict(closed=True),dict(repeat=True),dict(signals=['b'])]:
            self.assertRaises(Hold,settlement_job,v,child,plan,{},[dict(parent,**change),child])
        self.assertRaises(Hold,settlement_job,v,child,plan,{tid:[{}]},[parent,child])
        v.issue.assert_not_called()
        now=dt.datetime.now(dt.timezone.utc)
        for age in [dt.timedelta(hours=25),dt.timedelta(minutes=-1)]:
            plan['queuedAt']=(now-age).isoformat()
            self.assertRaises(Hold,settlement_job,v,child,plan,{},[parent,child])
        plan['queuedAt']=(now-dt.timedelta(hours=21,minutes=10)).isoformat()
        settlement_job(v,child,plan,{},[parent,child])
        v.issue.assert_called_once()

    def test_prior_month_is_not_silently_redated(self):
        from provider_test import Evidence
        e=Evidence();e.setUp()
        p=dict(amounts={e.tid:11000,self.ids[0]:22000},buyer=e.buyer,payer='테스트',receipt='r')
        pay=dict(e.pay,amount=33000,raw=dict(e.pay['raw'],accIn=33000))
        check=lambda day:eligibility(e.item,e.buyer,e.trade,e.account,e.alloc,pay,'테스트',day,group=p)
        self.assertEqual(check(e.today),'20261221')
        self.assertRaises(Hold,check,dt.date(2027,1,1))
        pay['raw']['accIn']=11000
        self.assertRaises(Hold,check,e.today)


    def test_cannot_authorize_contradictions(self):
        for suffix in (' 입금 예정입니다', ' 아직 입금 안 했어요', ' 일부만 입금', ' 대신 카드', ' 발행하지 마세요'):
            self.pair[-1]['text']=self.job['local_context']['job']['previewText']=self.answer+suffix
            self.assertRaises(Hold,verify_chat,self.job,self.work,self.lines,'제작사')

    def test_reviewed_single_context_requires_plan_and_no_veto(self):
        v=Mock()
        tid=self.ids[1]
        item=dict(buyer={'corpName':'제작사'},customerName='고객',checkinAt='b',checkoutAt='a')
        job=dict(key='root',ids=[tid],room='chat:123',version=3,signals=['a'],closed=False,repeat=False,
            amount=22000,registered=True,special=True,item=item)
        p=dict(parent='root',parts={tid:'root'},amounts={tid:22000},room='chat:123',version=3,
            signals=['a'],buyer=item['buyer'],payer='고객',name='고객',starts={tid:'a'},
            ends={tid:'b'},queuedAt=dt.datetime.now(dt.timezone.utc).isoformat())
        self.assertRaises(Hold,settlement_job,v,job,p,{},[job])
        job['contextOnly']=True
        settlement_job(v,job,p,{},[job])
        v.issue.assert_called_once()
        job['item']['customerName']='다른고객'
        self.assertRaises(Hold,settlement_job,v,job,p,{},[job])

    def test_hold_only_open_part_and_require_sibling_proof(self):
        import tempfile,json
        from pathlib import Path
        from provider import settlement_parent
        v=Mock()
        parent=dict(key='par',ids=self.ids,room='chat:123',signals=['s'],repeat=False)
        tid=self.ids[1]
        child=dict(key='c',ids=[tid])
        plan=dict(parent='par',room='chat:123',signals=['s'],amounts=self.parts,parts={tid:'c'},buyer={'corpName':'예시'})
        idx={tid:[dict(invoicerMgtKey='key')]}
        run=lambda:settlement_parent(v,parent,plan,idx,[parent,child])
        with tempfile.TemporaryDirectory() as temp:
            v.log=Path(temp)
            self.assertTrue(run()['waiting'])
            (v.log/(tid+'.json')).write_text(json.dumps({'buyer':plan['buyer']}))
            v.review_attempt.return_value=dict(proofs=[dict(key='key',amount=22000)])
            out=run()
            self.assertEqual(out['covered'],[self.ids[0]])
            self.assertEqual(out['paid'],11000)
            held=self.ids[0]
            plan['ends']={held:'b'}
            plan['ownerHolds']={held:dict(amount=11000,end='b',reason='no_late_issue')}
            self.assertTrue(run()['ownerHold'])
            self.assertTrue(run()['waiting'])
            idx[held]=[dict(invoicerMgtKey='another')]
            self.assertRaises(Hold,run)
            del idx[held]
            plan['ownerHolds'][held]['amount']=9999
            self.assertRaises(Hold,run)
            del plan['ownerHolds']
            idx[tid].append(idx[tid][0])
            self.assertRaises(Hold,run)

    def test_nightly_cutoffs_use_installed_seoul_calendar(self):
        from provider import KST
        from settlement import next_issuance
        slots=[dict(Hour=21,Minute=0),dict(Hour=23,Minute=50)]
        def at(s):
            return dt.datetime.fromisoformat(s).replace(tzinfo=KST)
        for before,expected in [('2026-12-30T07:50','2026-12-30T21:00'),
                ('2026-12-30T21:00','2026-12-30T23:50'),
                ('2026-12-30T23:49','2026-12-30T23:50'),
                ('2026-12-30T23:50','2026-12-31T21:00'),
                ('2026-12-31T23:59','2027-01-01T21:00')]:
            self.assertEqual(next_issuance(at(before).astimezone(dt.timezone.utc),slots),at(expected))
