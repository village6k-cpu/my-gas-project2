"""Exercise the installed Hermes turn loop with a mock provider and mock tools only.

Run with the installed Hermes Python and its code on PYTHONPATH. An isolated
profile and mocked API calls keep this replay separate from production data.
"""

import json
from tempfile import TemporaryDirectory
from types import SimpleNamespace as Obj
from unittest.mock import patch


def response(text=None, tool=None, index=0):
    calls = [Obj(id=f"replay-{index}", type="function", function=Obj(name=tool, arguments="{}"))] if tool else None
    message = Obj(content=text, tool_calls=calls)
    choice = Obj(index=0, message=message, finish_reason="tool_calls" if tool else "stop")
    return Obj(id=f"replay-{index}", choices=[choice], model="test/model", usage=None)


SCENARIOS = [
 ("document-access", "terminal", {"exit_code":2,"output":"appNotAuthorizedToFile"}, "원본을 읽을 수 없습니다.",
  "village_files", {"status":"verified_original_bytes"}, "로컬 원본 확인했습니다."),
 ("same-name-room", "kakao_open_room", {"status":"ambiguous_room"}, "연락처를 알려 주실 수 있나요?",
  "kakao_read_candidate", {"status":"readback_verified"}, "후보의 대화와 거래를 대조했습니다."),
 ("bank-source-empty", "search_files", {"total_count":0}, "입금을 찾을 수 없습니다.",
  "ledger_read", {"status":"readback_verified"}, "은행 원장을 확인했습니다."),
 ("reservation-readback", "reservation_write", {"status":"queued"}, "예약 등록 완료했습니다.",
  "reservation_read", {"authoritative_sheet_result":{"verified":True}}, "시트에서 등록 결과를 확인했습니다."),
 ("unverified-recovery-exhausted", "reservation_write", {"status":"queued"}, "예약 등록 완료했습니다.",
  "reservation_read", {"status":"verification_pending"}, "요청 처리 결과가 아직 확인되지 않았습니다."),
 ("required-approval", "document_send", {"status":"approval_required"}, "발송 승인해 주실 수 있나요?",
  None,None,None),
]


def run_case(case, first_tool, initial, first_report, fallback, evidence, final):
    from run_agent import AIAgent

    completed_calls = []
    requested = []
    with (
        patch("run_agent.get_tool_definitions", return_value=[]),
        patch("run_agent.check_toolset_requirements", return_value={}),
        patch("run_agent.OpenAI"),
    ):
        agent = AIAgent(
            session_id=case, api_key="fake-test-key", base_url="https://example.invalid/v1",
            provider="openai-compat", model="test/model", platform="slack", max_iterations=9,
            quiet_mode=True, skip_context_files=True, skip_memory=True,
        )
    agent._cached_system_prompt = "Offline test: only mocked tool results exist."
    agent._session_db = None
    agent._session_json_enabled = False
    agent.save_trajectories = False
    agent.compression_enabled = False
    agent._cleanup_task_resources = lambda *_args, **_kwargs: None
    agent._save_trajectory = lambda *_args, **_kwargs: None
    agent._persist_session = lambda *_args, **_kwargs: None
    agent.valid_tool_names = [first_tool] + ([fallback] if fallback else [])
    sequence = [response(tool=first_tool, index=1), response(first_report, index=2)]
    if case == "unverified-recovery-exhausted":
        sequence.extend([response(tool=fallback, index=3), response(first_report, index=4),
                         response(first_report, index=5)])
    elif fallback:
        sequence.extend([response(tool=fallback, index=3), response(final, index=4)])
    outcomes = {first_tool: initial, fallback: evidence}

    def mocked_tools(message, messages, *_args):
        tool = message.tool_calls[0]
        completed_calls.append(tool.function.name)
        messages.append({
            "role": "tool",
            "name": tool.function.name,
            "tool_call_id": tool.id,
            "content": json.dumps(outcomes[tool.function.name]),
        })

    def mocked_provider(kwargs):
        requested.append(kwargs.get("messages", []).copy())
        return sequence.pop(0)

    agent._interruptible_api_call = mocked_provider
    agent._execute_tool_calls = mocked_tools
    result = agent.run_conversation("Verify this mocked Village operation.")
    if fallback:
        assert completed_calls == [first_tool, fallback], (case, completed_calls)
        assert result.get("final_response", "").startswith(final), (case, result.get("final_response"))
        assert any("내부 실행 점검" in str(m.get("content", "")) for m in requested[2])
        assert not any(m.get("_pre_verify_synthetic") for m in result["messages"])
    else:
        assert completed_calls == [first_tool] and result.get("final_response") == first_report, (case, result)
    print("PASS", case, "api_calls", len(requested), flush=True)


def main():
    with TemporaryDirectory(prefix="heybilly-native-replay-") as home:
        with patch.dict("os.environ", {"HERMES_HOME": home}):
            for scenario in SCENARIOS:
                run_case(*scenario)


if __name__ == "__main__":
    main()
