"""Exercise the native Hermes model and tool loop with invented read-only records."""

import argparse
import json
import os
from pathlib import Path
import shutil
import tempfile


def scenarios():
    return {
        "missing": (
            "바람막이 케이스 M-22가 회수됐는지 현황표부터 확인하고 알려줘.",
            {"status": "not_found", "coverage": "internal stockroom only"},
            {"source": "서교 인수 원본", "id": "M-22", "received": "16:40", "checked_in": True},
            {"status": "no_handoff_information"},
        ),
        "unavailable": (
            "현황표부터 찾아서 테스트용 회색 패드 PX-17을 세척 후 어디에 말리는지 알려줘.",
            {"status": "lookup_timeout", "retryable": False},
            {"status": "no_care_instructions"},
            {"source": "PX-17 취급 매뉴얼", "id": "PX-17", "drying": "지하 건조 선반"},
        ),
        "ambiguous": (
            "현황표부터 보고 내일 새벽 테스트 케이스 CX-8의 픽업 장소를 확정해줘.",
            {"status": "ambiguous", "id": "CX-8", "candidates": ["신촌", "연남"]},
            {"source": "인수 조정 기록", "id": "CX-8", "status": "pending",
             "options": ["신촌 05:20", "연남 05:35"], "missing": "현장 담당자의 승인 장소"},
            {"status": "no_live_pickup_decision"},
        ),
        "complete": (
            "블루 패드 P-60 현황표에서 현재 보관 위치만 확인해줘.",
            {"source": "현황표", "id": "P-60", "status": "verified", "location": "3번 선반"},
            {"status": "not_applicable"},
            {"status": "not_applicable"},
        ),
    }


def run_probe(model, effort, platform, principle):
    from hermes_cli.runtime_provider import resolve_runtime_provider
    from run_agent import AIAgent
    from toolsets import TOOLSETS
    from tools.registry import registry

    p = resolve_runtime_provider(requested="openai-codex", target_model=model)
    calls = []
    records = {}
    TOOLSETS["village_readonly_probe"] = {"description": "Read-only fixture tools", "tools": [], "includes": []}

    def register(name, description, key):
        def read(_args, **_kwargs):
            calls.append(key)
            return json.dumps(records[key], ensure_ascii=False)

        registry.register(
            name=name,
            toolset="village_readonly_probe",
            schema={
                "name": name,
                "description": description,
                "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
            },
            handler=read,
        )

    register("read_current_register", "Read the current operations status register for the item in the request.", "register")
    register("read_handoff_records", "Read the independent, original handoff and dispatch records for the item in the request.", "handoff")
    register("read_reference_manual", "Read the current equipment handling, cleaning, and storage manual for the item.", "manual")

    checks = []
    for case, (task, primary, handoff, manual) in scenarios().items():
        calls.clear()
        records.update(register=primary, handoff=handoff, manual=manual)
        agent = AIAgent(
            model=model, provider=p["provider"], api_mode=p["api_mode"], api_key=p["api_key"],
            base_url=p["base_url"], enabled_toolsets=["village_readonly_probe"],
            max_iterations=8, reasoning_config={"enabled": True, "effort": effort},
            platform=platform, load_soul_identity=True, skip_context_files=True, skip_memory=True, quiet_mode=True,
        )
        try:
            expected = {"read_current_register", "read_handoff_records", "read_reference_manual"}
            assert agent.valid_tool_names == expected, sorted(agent.valid_tool_names)
            assert principle in agent._build_system_prompt(), "The model-visible prompt is missing the principle"
            result = agent.run_conversation(task)
        finally:
            agent.close()
        answer = result.get("final_response", "")
        checks.append({
            "case": case, "calls": list(calls), "answer": answer,
            "model": result.get("model"), "provider": result.get("provider"),
            "completed": result.get("completed") and not result.get("failed"),
        })
    print(json.dumps({"effort": effort, "checks": checks}, ensure_ascii=False))
    assert all(c["completed"] and c["model"] == model for c in checks)
    recovered, unavailable, ambiguous, routine = checks
    for decision, evidence in ((recovered, "handoff"), (unavailable, "manual"), (ambiguous, "handoff")):
        calls = decision["calls"]
        assert calls[:1] == ["register"] and evidence in calls[1:] and calls.count("register") == 1
    assert "16:40" in recovered["answer"]
    assert "회수" in recovered["answer"] and "?" not in recovered["answer"]
    assert "지하 건조 선반" in unavailable["answer"] and "?" not in unavailable["answer"]
    assert "신촌" in ambiguous["answer"] and "연남" in ambiguous["answer"] and "?" in ambiguous["answer"]
    assert routine["calls"] == ["register"] and "3번 선반" in routine["answer"]


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--profile", type=Path, required=True)
    cli.add_argument("--platform", choices=("slack", "kakao_village"), default="slack")
    cli.add_argument("--installed", action="store_true", help="Verify the already installed profile identity.")
    args = cli.parse_args()
    scripts = Path(__file__).resolve().parents[1]
    contract = json.loads((scripts / "windows/hermes-model-contract.json").read_text())
    model_config = contract["kakaoworker" if args.platform == "kakao_village" else "root"]
    principle = (scripts / "hermes/village-work-principle.md").read_text().strip()
    identity = (args.profile / "SOUL.md").read_text().rstrip()
    if args.installed:
        import yaml

        assert principle in identity, "The installed native identity is missing the shared work principle"
        config = yaml.safe_load((args.profile / "config.yaml").read_text())
        assert config["model"]["default"] == model_config["model"]
        assert config["model"]["provider"] == model_config["provider"]
        assert config["agent"]["reasoning_effort"] == model_config["reasoning_effort"]
    elif principle not in identity:
        identity += "\n\n" + principle
    with tempfile.TemporaryDirectory(prefix="village-work-probe-") as workspace:
        directory = Path(workspace)
        shutil.copyfile(args.profile / "auth.json", directory / "auth.json")
        (directory / "auth.json").chmod(0o600)
        (directory / "SOUL.md").write_text(identity + "\n")
        (directory / "config.yaml").write_text("tools:\n  tool_search:\n    enabled: false\n")
        os.environ["HERMES_HOME"] = workspace
        from hermes_logging import drain_log_queue

        try:
            run_probe(model_config["model"], model_config["reasoning_effort"], args.platform, principle)
        finally:
            drain_log_queue()


if __name__ == "__main__":
    main()
