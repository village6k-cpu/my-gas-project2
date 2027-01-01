import hashlib
import unittest
from datetime import datetime, timezone
from types import SimpleNamespace as Obj
from unittest.mock import Mock, patch
from provider import CHANNEL, TEMPLATE, REVISIT, REVISIT_CODE, bank_snapshot, invoke


class AdapterTest(unittest.TestCase):
    def setUp(self):
        self.api = Mock()
        self.tpl = Obj(templateCode="026120000123", template=TEMPLATE, plusFriendID=CHANNEL, state=3)
        self.api.listATSTemplate.return_value = [self.tpl]
        self.req = dict(trade="261230-123", code=self.tpl.templateCode, phone="01000004321", request="VR1-261230-123")

    def op(self, op, **kw):
        return invoke(self.api, "corp", dict(self.req, op=op, **kw))

    def test_exact_approval(self):
        self.assertEqual(self.op("approved")["code"], self.req["code"])
        for key, other in [("state", 2), ("template", TEMPLATE + " 결제"), ("plusFriendID", "@다른채널"),
                           ("btns", ["button"]), ("emphasizeTitle", "문구")]:
            restore = getattr(self.tpl, key, None)
            setattr(self.tpl, key, other)
            self.assertIsNone(self.op("approved")["code"])
            setattr(self.tpl, key, restore)
        self.api.listATSTemplate.return_value = [self.tpl, self.tpl]
        self.assertIsNone(self.op("approved")["code"])

    @patch("provider.datetime")
    def test_revisit_explicit_template_and_original_receipt(self, clock):
        clock.now.return_value = datetime(2027, 1, 1, 11, 0)
        self.req["code"] = REVISIT_CODE
        self.tpl.templateCode = REVISIT_CODE
        self.api.getATSTemplate.return_value = self.tpl
        args = dict(kind="revisit", until="2027-01-31", request="VO1-" + self.req["trade"])
        self.assertIsNone(self.op("approved")["revisitCode"])
        with self.assertRaises(ValueError):
            self.op("send", **args)
        self.tpl.template = REVISIT
        for n, status in [(2, "pending"), (4, "rejected"), (5, "unknown"), (3, "approved")]:
            self.tpl.state = n
            self.assertEqual(self.op("approved")["revisitStatus"], status)
        self.assertEqual(self.op("approved")["revisitCode"], self.req["code"])
        for bad in [dict(request=self.req["request"]), dict(until="2026-12-31"), dict(balance=100)]:
            with self.assertRaises(ValueError):
                self.op("send", **{**args, **bad})
        clock.now.return_value = datetime(2027, 1, 1, 21, 0)
        with self.assertRaises(ValueError):
            self.op("send", **args)
        clock.now.return_value = datetime(2027, 1, 1, 11, 0)
        self.api.sendATS.assert_not_called()
        self.api.sendATS.return_value = "receipt"
        self.assertEqual(self.op("send", **args)["receipt"], "receipt")
        sent = self.api.sendATS.call_args.args
        self.assertEqual(sent[4:7], (None, None, None))
        self.assertNotIn("신청", sent[3])
        self.assertIn("반납과 결제가 완료", sent[3])
        self.assertIn("2027-01-31", sent[3])
        self.assertNotIn("#", sent[3])
        msg = Obj(state=3, result=100, receiveNum=self.req["phone"], content=sent[3])
        self.api.getMessagesRN.return_value = Obj(templateCode=self.req["code"], msgs=[msg])
        self.assertEqual(self.op("status", **args)["result"], "delivered")
        for n, expected in [(622, "unknown"), (623, "non_delivery"), (624, "unknown"),
                            (631, "blocked"), (681, "blocked"), (999, "unknown")]:
            msg.result = n
            self.assertEqual(self.op("status", **args)["result"], expected)
        msg.result = 623
        msg.receiveNum = "01000009999"
        self.assertEqual(self.op("status", **args)["result"], "unknown")
        self.api.sendATS.assert_called_once()

    def test_only_return_and_no_sms(self):
        self.api.sendATS.return_value = "receipt"
        self.assertEqual(self.op("send")["receipt"], "receipt")
        args, kw = self.api.sendATS.call_args
        self.assertNotRegex(args[3], "결제|증빙|계산서|정산|마무리|거래 종료|#")
        self.assertIn(self.req["trade"], args[3])
        self.assertEqual(args[4:7], (None, None, None))
        self.assertEqual(kw["RequestNum"], self.req["request"])

    @patch("provider.payment_template")
    def test_combined_receipt(self, local):
        code = "026120000456"
        body = TEMPLATE + "\n결제 안내 #{잔액}원"
        local.return_value = {"code": code, "body": body}
        pay = Obj(templateCode=code, template=body, plusFriendID=CHANNEL, state="2")
        self.api.listATSTemplate.return_value = [self.tpl, pay]
        self.assertIsNone(self.op("approved")["paymentCode"])
        pay.state = "3"
        self.assertEqual(self.op("approved")["paymentCode"], code)
        pay.template += "다른 계좌"
        self.assertIsNone(self.op("approved")["paymentCode"])
        for value in [None, 0, -1, 0.01, True, "3200"]:
            with self.assertRaises(ValueError):
                self.op("send", code=code, balance=value)
        with self.assertRaises(ValueError):
            self.op("send", balance=3200)
        self.api.sendATS.assert_not_called()
        pay.template = body
        self.op("send", code=code, balance=3200)
        self.api.sendATS.assert_called_once()
        sent = self.api.sendATS.call_args.args
        self.assertEqual(sent[1], code)
        self.assertIn("3,200원", sent[3])
        self.assertNotIn("#{", sent[3])
        msg = Obj(state=3, result=100, receiveNum=self.req["phone"], content=sent[3])
        self.api.getMessagesRN.return_value = Obj(msgs=[msg], templateCode=code)
        self.assertEqual(self.op("status", code=code, balance=3200)["result"], "delivered")
        self.assertEqual(self.op("status", code=code, balance=4200)["result"], "unknown")

    def test_verified_receipt(self):
        msg = Obj(state=2, result=100, receiveNum=self.req["phone"], content=TEMPLATE.replace("#{거래번호}", self.req["trade"]))
        self.api.getMessagesRN.return_value = Obj(msgs=[msg], templateCode=self.req["code"])
        self.assertEqual(self.op("status")["result"], "waiting")
        msg.state = "3"
        self.assertEqual(self.op("status")["result"], "delivered")
        msg.receiveNum = "01000000000"
        self.assertEqual(self.op("status")["result"], "unknown")
        msg.result = 400
        self.assertEqual(self.op("status")["result"], "failed")
        self.api.sendATS.assert_not_called()


class BankTest(unittest.TestCase):
    def setUp(self):
        self.api = Mock()
        self.now = datetime(2026, 12, 30, 5, 0, tzinfo=timezone.utc)
        self.state = Obj(jobID="job", jobState=3, errorCode=1, startDate="20261203", endDate="20261230",
                         jobStartDT="20261230140000", jobEndDT="20261230140002")
        self.api.requestJob.return_value = "job"
        self.api.getJobState.return_value = self.state
        self.api.listActiveJob.return_value = []
        self.page = Obj(pageNum=1, pageCount=1, total=2, code=1, list=[
            Obj(accIn="500", trdt="20261230120000", tid="b", accountID="test"),
            Obj(accIn="1,500", trdt="20261230122500", tid="a", accountID="test")])
        self.api.search.return_value = self.page

    def snapshot(self):
        return bank_snapshot(self.api, "corp", "test", self.now)

    def test_exact_window_and_no_private_fields(self):
        data = self.snapshot()
        self.api.requestJob.assert_called_with("corp", "0020", "test", "20261203", "20261230")
        self.api.search.assert_called_with("corp", "job", ["I"], "", 1, 1000, "D")
        self.assertEqual(data, dict(checked="2026-12-30T14:00:00+09:00", count=2,
           start="20261203", end="20261230",
           digest=hashlib.sha256(b"0020:test:a|1500|20261230122500\n0020:test:b|500|20261230120000").hexdigest()))

    def test_cached_bank_job_not_current(self):
        old = Obj(**vars(self.state))
        del self.state.jobStartDT
        self.state.regDT = "20261230140000"
        self.assertIsNone(self.snapshot()["checked"])
        old.jobID = "other"
        self.api.listActiveJob.return_value = [old]
        self.assertIsNotNone(self.snapshot()["checked"])
        old.jobStartDT = "20261230135000"
        self.assertIsNone(self.snapshot()["checked"])
        old.jobStartDT = "20261230140000"
        other = Obj(**vars(self.page))
        other.list = [Obj(**vars(item)) for item in self.page.list]
        other.list[0].accountID = "different"
        self.api.search.side_effect = [self.page, other]
        self.assertIsNone(self.snapshot()["checked"])

    def test_incomplete_bank_results(self):
        for obj, key, invalid in [(self.state, "errorCode", -1), (self.state, "jobID", "other"),
                (self.state, "startDate", "20261211"), (self.page, "total", 1001),
                (self.page, "pageCount", 2), (self.page.list[0], "tid", "a"),
                (self.page.list[0], "accIn", "0"), (self.page.list[0], "trdt", "20261201100000")]:
            with patch.object(obj, key, invalid), self.assertRaises(ValueError):
                self.snapshot()


if __name__ == "__main__":
    unittest.main()
