import datetime as dt
import unittest
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from bank_alerts import parse, body, audit, KST, private_copy


class AlertCoverage(unittest.TestCase):
    def test_private_copy_does_not_duplicate_alerts_or_erase_history(self):
        a,b = self.row(),self.row('출금',1000,who='불필요한 지출처')
        with TemporaryDirectory() as d:
            folder=Path(d)
            result=audit([a,b],[a],[],'20261231','20261231')
            private_copy(folder,[a,b,a],result,'test')
            file,=folder.glob('*.json')
            self.assertEqual(len(json.loads(file.read_text())['events']),2)
            self.assertEqual(file.stat().st_mode & 0o077,0)
            self.assertNotIn('불필요한 지출처',file.read_text())
            self.assertNotIn('123456',file.read_text())
            with self.assertRaises(ValueError):
                private_copy(folder,[a],dict(result,events=1),'test')
            self.assertEqual(len(json.loads(file.read_text())['events']),2)

    def row(self, kind="입금", end=1100, who="예시", amount=100, minute="11:22"):
        raw = f"[Web발신]\n우리 12/31 {minute}\n*123456\n{kind} {amount:,}원\n{who}\n잔액 {end:,}원"
        return parse(raw, "123456", dt.datetime(2027, 1, 1, tzinfo=KST))

    def test_blob_exact_account_and_year(self):
        raw = "[Web발신]\n우리 12/31 11:22\n*123456\n입금 100원\n예시\n잔액 1,100원"
        text = body(None, b"pre\x00" + raw.encode() + b"\x00trailer")
        self.assertEqual(parse(text, "123456", dt.datetime(2027,1,1,tzinfo=KST)), self.row())
        self.assertEqual(self.row().minute,"202612311122")
        self.assertIsNone(parse(text, "123457", dt.datetime(2027,1,1,tzinfo=KST)))

    def test_same_minute_reversed_cancel_and_repeated_amount(self):
        a, b = self.row(), self.row(end=1200)
        debit, refund = self.row("출금",1100), self.row("출금취소",1200)
        prior = self.row(end=1000, minute="11:21")
        rows = [prior,b,a,refund,debit]
        result = audit(rows,[a,b],[], "20261231","20261231")
        self.assertEqual(result['events'],5)
        self.assertEqual(result['deposits'],3)
        self.assertEqual(result['breaks'],[])
        self.assertEqual(result['localOnly'],3)
        self.assertEqual(result['depositLocalOnly'],1)

    def test_bank_direction_is_not_decided_by_name_or_cancel(self):
        self.assertEqual(self.row(who="체크취소").kind, "입금")
        self.assertEqual(self.row("출금취소").delta, 100)
        self.assertEqual(self.row("출금").delta, -100)

    def test_boundary_and_missing_receipts_are_not_silently_dropped(self):
        a = self.row()
        b = type(a)("202701010005","입금",100,1400,"예시")
        report = audit([a,b],[],[],"20270101","20270101")
        self.assertEqual(report["incomingWithoutReceipt"],[b.minute])
        self.assertEqual(report["events"],1)
        self.assertEqual(report["breaks"],[[a.minute,b.minute]])
        later = audit([a,b],[],[b.key],"20261231","20261231")
        self.assertEqual(later['beforeReceiptCoverage'],1)
        self.assertEqual(later['bankMatched'],0)

    def test_stale_import_duplicate_and_real_gap_are_distinct(self):
        a, b = self.row(), self.row(end=2200,minute="11:23")
        result=audit([a,a,b],[a],[a.key],"20261231","20261231")
        self.assertEqual(result['events'],2)
        self.assertEqual(result['localDuplicates'],1)
        self.assertEqual(result['bankMatched'],1)
        self.assertEqual(result['incomingWithoutReceipt'],[b.minute])
        self.assertEqual(len(result['breaks']),1)
        self.assertEqual(audit([a],[],[b.key],"20261231","20261231")['receiptWithoutAlert'],[b.minute])
