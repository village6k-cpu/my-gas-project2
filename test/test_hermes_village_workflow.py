import importlib.util
import json
from pathlib import Path
import unittest


root = Path(__file__).resolve().parents[1] / "integrations/hermes-village-workflow"


def load(name):
    spec = importlib.util.spec_from_file_location(name, root / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


workflow = load("village_workflow")
patch_loop = load("patch_loop")


def record(tool, result):
    return {"role": "tool", "name": tool, "content": json.dumps(result)}


def nudge(*records, response, attempts=0):
    return workflow.build_nudge(messages=[{"role": "user", "content": "운영 요청"}, *records],
                                response=response, attempts=attempts)


class VillageWorkflowTest(unittest.TestCase):
    def test_shell_failure_routes_to_a_different_check(self):
        outcome = {"exit_code": 2, "output": "unexpected EOF", "error": None}
        self.assertIn("그대로 반복", nudge(record("terminal", outcome), response="확인해 주실 수 있나요?"))
        updated = json.loads(workflow.annotate_result("terminal", json.dumps(outcome)))
        self.assertEqual(updated["exit_code"], 2)
        self.assertEqual(updated["village_recovery"]["state"], "command")

    def test_document_or_provider_access_error_is_route_specific(self):
        denied = record("drive_reader", {"status_code": 403})
        self.assertIn("이미 허용된 다른 출처", nudge(denied, response="원본에 접근할 수 없습니다."))

    def test_ambiguous_kakao_room_requires_candidate_evidence(self):
        response = record("kakao_open_room", {"result": {"reason": "ambiguous_room"}})
        self.assertIn("같은 이름", nudge(response, response="연락처를 알려 주세요."))

    def test_bank_search_empty_result_uses_other_evidence_before_asking(self):
        response = record("search_files", {"total_count": 0})
        self.assertIn("다른 공식 출처", nudge(response, response="입금을 찾을 수 없습니다."))

    def test_unverified_reservation_is_not_complete(self):
        pending = record("reservation_write", {"status": "queued"})
        self.assertIn("정본", nudge(pending, response="예약 등록 완료했습니다."))
        self.assertIsNone(nudge(pending, response="예약 요청이 접수되어 진행 중입니다."))
        correction = workflow.correct_unverified_completion(
            messages=[{"role": "user"}, pending], response="예약 등록 완료했습니다."
        )
        self.assertIn("아직 확인되지 않았습니다", correction)
        readback = record("reservation_read", {"authoritative_sheet_result": {"reservation": "synthetic"}})
        self.assertIsNone(nudge(pending, readback, response="예약 등록 완료했습니다."))

    def test_real_approval_boundary_does_not_start_recovery(self):
        approval = record("document_send", {"status": "approval_required"})
        self.assertIsNone(nudge(approval, response="승인해 주실 수 있나요?"))

    def test_retry_budget_and_previous_turn_boundary(self):
        failure = record("terminal", {"exit_code": 1})
        self.assertIsNone(nudge(failure, response="원본을 열 수 없습니다.", attempts=2))
        self.assertIsNone(nudge(failure, {"role": "user", "content": "새 작업"}, response="추가 정보가 필요합니다."))

    def test_tool_name_resolves_from_assistant_tool_call(self):
        call = {"role": "assistant", "tool_calls": [{"id": "x", "function": {"name": "terminal"}}]}
        failure = {"role": "tool", "tool_call_id": "x", "content": '{"exit_code":1}'}
        self.assertIn("명령", nudge(call, failure, response="진행할 수 없습니다."))

    def test_native_finalization_patch_is_idempotent_and_platform_scoped(self):
        source = ("def main():\n    api_call_count = 0\n"
                  "                try:\n                    from agent.verification_stop import (\n")
        once = patch_loop.patch_loop(source)
        self.assertEqual(once, patch_loop.patch_loop(once))
        self.assertIn('== "slack"', once)
        self.assertIn("final_response = None\n                        continue", once)
        with self.assertRaises(ValueError):
            patch_loop.patch_loop("changed Hermes implementation")


if __name__ == "__main__":
    unittest.main()
