"""Local tests with synthetic SMS only. Run on the configured Studio Mac."""
import datetime as dt
import unittest
from unittest.mock import patch
import onsite_sms as agent

class MirrorTest(unittest.TestCase):
    now = dt.datetime(2027,1,1,0,2,10,tzinfo=agent.KST)

    def row(self, kind="입금", handle="bank", end="73,000", stamp="12/31 23:59"):
        raw = f"[Web발신]\n우리 {stamp}\n*000000\n{kind} 13,000원\n테스트고객\n잔액 {end}원"
        return agent.parse(raw,"000000",self.now), self.now, handle

    def test_identity(self):
        a=self.row()
        items=agent.deposits([a,a,self.row(end="86,000")],"bank",self.now)
        self.assertEqual(len(items),2)
        self.assertTrue(all(fields[0].year==2026 and fields[2:]==(13000,"테스트고객") for fields in items.values()))
        self.assertNotIn("73,000",str(items))

    def test_scope(self):
        rows=[self.row(kind="출금"),self.row(kind="출금취소"),self.row(handle="other"),
              self.row(stamp="12/31 23:30"),self.row(stamp="01/01 00:05")]
        self.assertFalse(agent.deposits(rows,"bank",self.now))

    def test_live_dispatch_without_balance_or_duplicate(self):
        alerts=agent.deposits([self.row(),self.row(),self.row(kind='출금')],"bank",self.now)
        live=agent.LiveNotices()
        try:
            with patch.object(agent, "send_live",return_value={'confirmed':1,'errors':0}) as send:
                live.update('000000',alerts)
                live.pending.result(timeout=2)
                live.update('000000',alerts)
                live.update('000000',alerts)
                send.assert_called_once()
                batch=send.call_args.args[0]
                self.assertEqual(len(batch['deposits']),1)
                msg=batch["deposits"][0]
                self.assertEqual(msg['amount'],13000)
                self.assertEqual(msg['proof'],agent.hashlib.sha256(b'12/31 23:59|13000|73000').hexdigest())
                self.assertEqual(set(msg),{'at','received','amount','sender','proof'})
                self.assertNotIn('73,000',str(batch))
                self.assertNotIn('73000',str(batch))
        finally:
            live.pool.shutdown()

    def test_retry_on_slack_failure(self):
        live=agent.LiveNotices()
        alerts=agent.deposits([self.row()],"bank",self.now)
        try:
            with patch.object(agent, "send_live",side_effect=[RuntimeError(),{'confirmed':1,'errors':0}]) as send:
                live.update('000000',alerts)
                self.assertRaises(RuntimeError,live.pending.result,timeout=2)
                live.update('000000',alerts)
                self.assertEqual(live.failures,1)
                self.assertFalse(live.done)
                live.retry=0
                live.update('000000',alerts)
                live.pending.result(timeout=2)
                live.update('000000',alerts)
                self.assertEqual(live.failures,0)
                self.assertEqual(send.call_count,2)
        finally:
            live.pool.shutdown()

    def test_mirror_only(self):
        with patch.object(agent.psycopg,"connect") as connect:
            conn=connect.return_value.__enter__.return_value
            conn.execute.return_value.fetchone.return_value=[b"test"]
            agent.publish("db","000000",agent.deposits([self.row()],"bank",self.now))
            sql=" ".join(c.args[0] for c in conn.execute.call_args_list)
            self.assertIn("insert into village.service_bank_sms_cache",sql)
            self.assertNotIn("finance.",sql)
            self.assertNotIn("payment_",sql)
            self.assertNotIn("73,000",str(conn.execute.call_args_list))

if __name__=="__main__":
    unittest.main()
