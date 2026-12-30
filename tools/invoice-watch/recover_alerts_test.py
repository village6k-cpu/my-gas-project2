import unittest
import datetime as dt
import json

from bank_alerts import Alert, KST
from recover_alerts import plan, record, Stop


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.at = dt.datetime(2026,12,1,12,tzinfo=KST)
        self.seq = [Alert(f'2026120112{i:02d}', '입금', 100,100*i,'가') for i in range(12)]
        self.local = {x:('raw',self.at,'bank') for x in self.seq}
        self.old = {x:(i,100) for i,x in enumerate(self.seq[:-2])}

    def test_replay_and_grace(self):
        self.assertEqual(plan(self.local,self.old,self.at),self.seq[-2:])
        self.assertEqual(plan(self.local,self.local,self.at),[])
        self.assertEqual(plan(self.local,self.old,self.at-dt.timedelta(minutes=1)),[])

    def test_conflicts_fail_closed(self):
        for extra in (Alert(self.seq[-1].minute,'입금',100,1100,'나'),
                      Alert('202612011212','출금',-1,500,'가')):
            with self.assertRaises(Stop):
                plan({**self.local,extra:('raw',self.at,'bank')},self.old,self.at)
        self.local[self.seq[-1]]=('raw',self.at,'other')
        with self.assertRaises(Stop):
            plan(self.local,self.old,self.at)

    def test_reversal_and_stable_identity(self):
        event = Alert(self.seq[-1].minute,'출금취소',100,1100,'가')
        item = record('000000',event,('raw',self.at,'bank'))
        retry = record('000000',event,('raw',self.at+dt.timedelta(seconds=4),'bank'))
        self.assertEqual(item['fingerprint'],retry['fingerprint'])
        self.assertTrue(json.loads(item['meta'])['withdrawal_reversal'])
        self.assertEqual(item['amount'],100)
        self.assertNotEqual(item['fingerprint'],record('000001',event,('raw',self.at,'bank'))['fingerprint'])


if __name__=='__main__':
    unittest.main()
