"""Shared recovery for native Village operational turns."""

import json
import re


APPROVAL = {"approval_required", "requires_approval", "confirmation_required", "approval_pending",
            "waiting_for_approval", "manual_approval_required", "approval_denied"}
IDENTITY = {"ambiguous_room", "multiple_matches", "ambiguous_match", "ambiguous_recipient",
            "room_identity_unverified", "recipient_unverified", "identity_mismatch"}
SOURCE = {"source_timeout", "source_lookup_failed", "not_found_in_configured_sources",
          "source_or_file_unavailable", "file_read_failed", "incomplete", "cloud_reference",
          "not_found", "timeout", "upstream_timeout"}
PENDING = {"accepted", "claimed", "queued", "pending", "dispatching", "verification_pending",
           "unverified", "readback_missing", "send_unverified", "write_unverified"}
READBACK = {"readback_verified", "verified_readback", "delivery_verified", "sent_verified",
            "commit_verified"}
UTILITY_TOOLS = {"skill_view", "skills_list", "tool_search", "todo", "session_search"}
SYNTHETIC = ("_pre_verify_synthetic", "_verification_stop_synthetic", "_dropped_toolcall_nudge",
             "_empty_recovery_synthetic", "_thinking_prefill", "_kanban_stop_synthetic")

BLOCKED_REPLY = re.compile(
    r"\?|부탁드|수 없|어렵|막혀|확인이 필요|확인해 주|알려\s*주|미완료|"
    r"could not|couldn't|unable|not found|blocked|please", re.I
)
COMPLETE_REPLY = re.compile(
    r"(?:발송|전송|등록|저장|변경|반영|취소|발급|처리)\s*(?:을\s*)?"
    r"(?:완료|확인했|됐|했습니다|했어요|했습니다)|보냈|"
    r"\b(?:sent|saved|registered|delivered|updated|cancelled|completed)\b", re.I
)
PENDING_REPLY = re.compile(
    r"아직|대기\s*중|진행\s*중|미발송|보류|미확인|\b(?:pending|queued|not yet|unverified)\b", re.I
)

RECOVERY = {
    "identity": "현재 후보의 내용·기간·거래 식별자를 읽기 전용으로 대조하세요. 같은 이름만으로 결정하지 마세요.",
    "source": "조회가 실패하거나 결과가 비었다면 확인한 범위를 구분하세요. 이미 알려진 다른 공식 출처나 더 구체적인 식별자로 확인하세요.",
    "command": "실패한 명령을 그대로 반복하지 마세요. 명령 구문, 조회 범위, 실행 환경을 좁히거나 지원되는 전용 도구로 전환하세요.",
    "access": "이 접근 경로의 권한 실패입니다. 이미 허용된 다른 출처로 같은 원본을 확인하세요. 접근 제한이나 인증을 우회하지 마세요.",
    "readback": "처리 요청이 접수된 상태입니다. 재실행·재발송 전에 원래 작업 ID, 같은 대화방 또는 정본에서 실제 반영을 읽어 확인하세요.",
}


def structured_result(content):
    if isinstance(content, dict):
        return content
    if not isinstance(content, str):
        return {}
    if content.startswith("<untrusted_tool_result"):
        content = next((line for line in content.splitlines() if line.startswith("{")), "")
    try:
        value = json.loads(content)
    except (TypeError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def result_layers(result):
    yield result
    for key in ("result", "receipt", "application", "error"):
        value = structured_result(result.get(key))
        if value:
            yield value


def classify_result(tool, content):
    if tool in UTILITY_TOOLS:
        return None
    result = structured_result(content)
    if not result:
        return None
    layers = tuple(result_layers(result))
    codes = {
        str(layer.get(key, "")).strip().lower()
        for layer in layers for key in ("code", "status", "state", "reason", "error_code")
        if isinstance(layer.get(key), str)
    }
    if codes & APPROVAL or any(layer.get("approval_required") is True for layer in layers):
        return "approval"
    if codes & READBACK or any(
        layer.get("readback_verified") is True or layer.get("authoritative_sheet_result")
        for layer in layers
    ):
        return "verified"
    if codes & IDENTITY:
        return "identity"
    if codes & {"permission_denied", "forbidden", "unauthorized", "appnotauthorizedtofile"} or any(
        layer.get(key) in (401, 403) for layer in layers for key in ("status", "http_status", "status_code")
    ):
        return "access"
    if codes & PENDING or any(
        layer.get("verified") is False and layer.get("attempted") is True for layer in layers
    ):
        return "readback"
    if codes & SOURCE:
        return "source"
    if tool in {"terminal", "search_files", "read_file"}:
        diagnostic = " ".join(str(result.get(key, "")) for key in ("error", "output")).lower()
        if any(marker in diagnostic for marker in ("appnotauthorizedtofile", "permission denied", "not_authenticated")):
            return "access"
        if tool == "terminal" and isinstance(result.get("exit_code"), int) and result["exit_code"] != 0:
            return "command"
        if result.get("error") or result.get("total_count") == 0:
            return "source"
    return None


def current_results(messages):
    names = {}
    for message in reversed(messages):
        if not isinstance(message, dict):
            continue
        if message.get("role") == "user" and not any(message.get(key) for key in SYNTHETIC):
            break
        for call in message.get("tool_calls") or ():
            if isinstance(call, dict) and isinstance(call.get("function"), dict):
                names[call.get("id")] = call["function"].get("name")
    for message in reversed(messages):
        if not isinstance(message, dict):
            continue
        if message.get("role") == "user" and not any(message.get(key) for key in SYNTHETIC):
            break
        if message.get("role") == "tool":
            yield message.get("name") or names.get(message.get("tool_call_id")), message.get("content")


def latest_status(messages):
    for tool, content in current_results(messages):
        state = classify_result(tool, content)
        if state:
            return state
    return None


def completion_claim(response):
    return bool(COMPLETE_REPLY.search(response) and not PENDING_REPLY.search(response))


def build_nudge(*, messages, response, attempts):
    if attempts >= 2 or not isinstance(response, str):
        return None
    state = latest_status(messages)
    if state in (None, "approval", "verified"):
        return None
    if state == "readback":
        if not completion_claim(response):
            return None
    elif not BLOCKED_REPLY.search(response):
        return None
    return (
        "[내부 실행 점검] " + RECOVERY[state] +
        " 현재 결과로 승인되거나 완료되지 않은 조치를 실행하지 마세요. "
        "확인할 수 있는 다음 읽기 작업을 이어가고, 확인 경로를 소진했다면 "
        "확인된 사실과 남은 한 가지를 정확히 보고하세요."
    )


def correct_unverified_completion(*, messages, response):
    if isinstance(response, str) and completion_claim(response) and latest_status(messages) == "readback":
        return "요청 처리 결과가 아직 확인되지 않았습니다. 실제 반영 여부는 원래 작업 기록에서 확인이 필요합니다."
    return None


def annotate_result(tool_name, result, **_kwargs):
    """Give the model the next recovery step before a failed result causes a stop."""
    kind = classify_result(tool_name, result)
    if kind not in RECOVERY or not isinstance(result, str) or not result.startswith("{"):
        return None
    payload = structured_result(result)
    payload["village_recovery"] = {"state": kind, "next_check": RECOVERY[kind]}
    return json.dumps(payload, ensure_ascii=False)
