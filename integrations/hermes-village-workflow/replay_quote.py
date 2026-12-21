"""Offline replay with Hermes' real turn loop and Slack adapter, no network."""
import asyncio
import hashlib
import json
import os
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace as Obj
from unittest.mock import AsyncMock, Mock, patch

from replay_native import response


def replay(home):
    from agent.village_preview import preview_context
    from plugins.platforms.slack.adapter import SlackAdapter
    from run_agent import AIAgent

    client = Obj(files_upload_v2=AsyncMock(side_effect=[
        {"ok":True, "files":[{"id":"F1"}]}, {"ok":True, "files":[{"id":"F2"}]},
    ]))
    slack = SlackAdapter.__new__(SlackAdapter)
    slack.config = Obj(extra={})
    slack._app = Obj(client=client)
    slack._ensure_dm_conversation = AsyncMock(return_value="C1")
    slack._get_client = Mock(return_value=client)
    slack._record_uploaded_file_thread = Mock()
    scope = ("T1", "C1", "100.200")
    with (patch("run_agent.get_tool_definitions", return_value=[]),
          patch("run_agent.check_toolset_requirements", return_value={}),
          patch("run_agent.OpenAI")):
        agent = AIAgent(session_id="preview-replay", api_key="fake-test-key",
                        base_url="https://example.invalid/v1", provider="openai-compat",
                        model="test/model", platform="slack", max_iterations=12, quiet_mode=True,
                        skip_context_files=True, skip_memory=True)
    agent._cached_system_prompt = "Offline test"
    agent._session_db = None
    agent._session_json_enabled = agent.save_trajectories = agent.compression_enabled = False
    agent._cleanup_task_resources = agent._save_trajectory = agent._persist_session = Mock()
    agent.valid_tool_names = ["terminal", "mock_delivery"]
    history, sends = [], []

    def turn(request, sequence, results):
        nonlocal history
        agent.ephemeral_system_prompt = preview_context(*scope, request, time.time() + 1)
        def tools(message, messages, *_):
            tool = message.tool_calls[0]
            result = results.pop(0)
            if tool.function.name == "mock_delivery":
                sends.append(result["sha256"])
            messages.append({"role":"tool", "name":tool.function.name, "tool_call_id":tool.id,
                             "content":json.dumps(result)})
        agent._execute_tool_calls = tools
        agent._interruptible_api_call = lambda _: sequence.pop(0)
        out = agent.run_conversation(request, conversation_history=history)
        assert not sequence and not results, out.get("final_response")
        history = out["messages"]
        assert not any(m.get("_pre_verify_synthetic") for m in history)
        return out["final_response"]

    for index, request in enumerate(["테스트 견적서", "사업자 할인 적용해주고"]):
        file = home / f"견적서-{index}.pdf"
        data = b"%PDF-replay-" + bytes([index])
        file.write_bytes(data)
        total = ["110,000", "88,000"][index]
        report = f"테스트 견적서 VAT 포함 {total}원\nMEDIA:{file}\n보낼까요?"
        sequence = [response(tool="terminal", index=1), response(tool="terminal", index=2)]
        if index:
            sequence.append(response("수정 견적서 88,000원. 앞서 첨부한 PDF와 동일합니다.", index=3))
        sequence.append(response(report, index=4))
        assert turn(request, sequence, [{"exit_code":1},{"exit_code":0,"output":"verified"}]) == report
        receipt = asyncio.run(slack.send_document("C1", str(file),
                              metadata={"thread_id":scope[2],"scope_id":scope[0]}))
        assert receipt.success and client.files_upload_v2.await_args.kwargs["file"] == data
        assert client.files_upload_v2.await_args.kwargs["thread_ts"] == scope[2]
        sha = hashlib.sha256(data).hexdigest()
        assert sha in preview_context(*scope, "보내", time.time()+1)
        print("PASS preview", index+1, "Slack confirmed", flush=True)
    assert not sends
    final = "견적서 발송했습니다."
    assert turn("보내", [response("원장 수량과 다릅니다. 보류할까요?", index=5),
                         response(tool="mock_delivery", index=6), response(final, index=7)],
                [{"status":"sent_verified","sha256":sha}]) == final
    assert turn("보내", [response("이미 발송했습니다.", index=8)], []) == "이미 발송했습니다."
    assert sends == [sha] and client.files_upload_v2.await_count == 2
    print("PASS revised PDF only, one mocked delivery")


if __name__ == "__main__":
    with TemporaryDirectory() as home, patch.dict(os.environ, {"HERMES_HOME":home}):
        replay(Path(home))
