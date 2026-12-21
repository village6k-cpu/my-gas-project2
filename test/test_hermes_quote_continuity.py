import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from test_hermes_village_workflow import workflow as wf, record, nudge

FAILED = record("terminal", {"exit_code": 1, "error": "failed"})
GOOD = record("terminal", {"exit_code": 0, "output": "PDF verified"})
PREVIEW = "수신자 테스트 견적서 VAT 포함 110,000원\nMEDIA:/tmp/수정본.pdf\n이대로 보낼까요?"


class QuoteContinuity(unittest.TestCase):
    def test_recovered_error_is_not_current(self):
        self.assertIsNone(wf.latest_status([FAILED, GOOD]))
        self.assertIsNone(nudge(FAILED, GOOD, response=PREVIEW))
        self.assertIsNone(nudge(FAILED, GOOD, response="둘 중 어느 쪽인가요?"))

    def test_preview_is_not_a_failed_lookup(self):
        self.assertIsNone(nudge(FAILED, response=PREVIEW))
        self.assertIsNone(nudge(FAILED, response="검증했습니다. 이대로 보낼까요?"))
        self.assertIsNotNone(nudge(FAILED, response="자료가 없어 확인해 주실 수 있나요?"))

    def test_pending_and_identity_are_not_cleared_by_shell(self):
        for status in ("queued", "ambiguous_room", "approval_required"):
            issue = record("action", {"status": status})
            self.assertEqual(wf.latest_status([issue, GOOD]), wf.latest_status([issue]))
        self.assertIn("정본", nudge(record("send", {"status":"queued"}), FAILED, GOOD,
                                  response="발송 완료했습니다."))

    def test_no_phantom_attachment_when_summary_replaces_preview(self):
        summary = "수정 견적서는 앞서 첨부한 PDF와 동일합니다. 110,000원입니다. 발송 승인만 남았습니다."
        self.assertIn("MEDIA:", nudge(GOOD, response=summary))
        self.assertNotIn("앞서 첨부", wf.correct_unverified_completion(messages=[GOOD], response=summary))
        self.assertIsNone(nudge(GOOD, response="견적서를 고객에게 발송했습니다."))
        self.assertIsNone(nudge(GOOD, response="지난번 견적서 금액을 조회했습니다."))

    def test_unrelated_questions_do_not_spin(self):
        self.assertIsNone(nudge(FAILED, response="내일 일정도 볼까요?"))
        self.assertIsNone(nudge(record("search_files", {"total_count": 0}),
                                record("search_files", {"total_count": 1}), response="어떤 건인가요?"))


class SlackReceipts(unittest.TestCase):
    def setUp(self):
        import sys
        from types import SimpleNamespace
        from unittest.mock import patch
        from test_hermes_village_workflow import load
        self.api = load("village_preview")
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        home = Path(self.tmp.name)
        constants = SimpleNamespace(get_hermes_home=lambda: home)
        mock = patch.dict(sys.modules, {"hermes_constants": constants})
        mock.start()
        self.addCleanup(mock.stop)
        self.scope = ("T1", "C1", "100.200")
        self.file = home / "견적서.pdf"
        self.file.write_bytes(b"%PDF-v1")

    def context(self, scope=None):
        import time
        return self.api.preview_context(*(scope or self.scope), "", time.time() + 1)

    def upload(self):
        data, receipt = self.api.prepare_pdf(*self.scope, str(self.file))
        self.api.uploaded_pdf(receipt, {"ok": True, "files": [{"id": "F1234"}]})
        return data

    def test_same_thread_and_exact_bytes_only(self):
        data = self.upload()
        self.assertIn(self.api.digest(data), self.context())
        for scope in (("T2","C1","100.200"),("T1","C2","100.200"),("T1","C1","100.201")):
            self.assertNotIn("F1234", self.context(scope))
        self.file.write_bytes(b"%PDF-v2")
        self.assertNotIn("F1234", self.context())
        _, pending = self.api.prepare_pdf(*self.scope, str(self.file))
        self.assertNotIn("F1234", self.context())
        self.api.uploaded_pdf(pending, {"ok":False})
        self.assertNotIn("F1234", self.context())
        data2 = self.upload()
        self.api.uploaded_pdf(pending, {"ok":True, "files":[{"id":"FOLD"}]})
        self.assertIn(self.api.digest(data2), self.context())
        self.assertNotIn(self.api.digest(data), self.context())
        self.assertNotIn("FOLD", self.context())

    def test_repeated_question_requires_matching_recent_preview_and_current_instruction(self):
        self.upload()
        prev = PREVIEW.replace("/tmp/수정본.pdf", str(self.file))
        def check(user, previous=prev, extra=(), ctx=None):
            return wf.build_nudge(messages=[{"role":"assistant","content":previous},
                                            {"role":"user","content":user}, *extra],
                                  response="원장과 다릅니다. 발송 보류 중입니다. 몇 개인가요?",
                                  attempts=0, context=self.context() if ctx is None else ctx)
        self.assertIn("동일본", check('[Replying to: "견적서"]\n\n[U1 | Slack user <@U1>] 보내'))
        self.assertIn("동일본", check("보내"))
        for text in ("할인 적용해주고", "보내지 마", "이 예시를 검토해\n보내", "보내?", '“보내”라고 했나?', "견적서 보여줘"):
            self.assertIsNone(check(text))
        self.assertIsNone(check("보내", ctx=""))
        self.assertIsNone(check("보내", prev + "\nMEDIA:/tmp/other.pdf"))
        self.assertIsNone(check("보내", PREVIEW))
        self.assertIsNone(check("보내", "견적서 발송했습니다.\nMEDIA:" + str(self.file)))
        for status in ("approval_required","queued","readback_verified","ambiguous_room"):
            self.assertIsNone(check("보내", extra=[record("send", {"status":status})]))

    def test_pre_upload_event_cannot_reference_newer_file(self):
        self.upload()
        for ts in (1,):
            self.assertNotIn("F1234", self.api.preview_context(*self.scope, "보내", ts))
