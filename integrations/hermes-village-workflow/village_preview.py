"""Slack PDF receipts. Evidence of an upload is never permission to send."""
import hashlib
import json
import logging
import os
import re
import tempfile
import time
import stat
from pathlib import Path

log = logging.getLogger(__name__)
GUIDANCE = (
    "견적 업무에서는 기존 지침 중 재승인 해석이 충돌하면 이 기준을 따른다. 최초·수정 견적은 "
    "수신자·VAT 총액과 검증한 최신 PDF를 별도 줄 MEDIA:/절대경로.pdf 로 바로 보여준다. "
    "내부 초안·검증·텍스트만으로 첨부를 주장하지 않는다. 가격 수정만 요청하면 수정본을 보여준다. "
    "수량·모델·단가 차이는 최초 제시 전에 대조한다. 최종본을 본 권한자의 명확한 발송 지시는 "
    "해당 수신자와 그 파일에 한해 한 번의 승인이다. 같은 파일을 다시 승인받지 않는다. "
    "당시 이미 존재한 예약 원장과의 차이는 별도 보고하되 승인된 견적을 재해석하거나 원장을 변경하지 않는다. "
    "고객방·파일 해시·최신 요청·기발송을 확인하고, 변경·철회·수신자 불명·다른 파일·중복 위험이 있으면 중단한다. "
    "미확정 발송은 재전송 없이 결과를 조회한다. 파일과 안내문 발송 증빙을 구분한다."
)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def receipt_path(team, channel, thread):
    from hermes_constants import get_hermes_home
    key = digest(json.dumps([team, channel, thread]).encode())
    return Path(get_hermes_home()) / "state" / "slack-pdf" / (key + ".json")


def save(path, data):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as f:
        json.dump(data, f)
    os.replace(f.name, path)


def prepare_pdf(team, channel, thread, filename):
    """Bind the receipt to the exact immutable bytes given to files_upload_v2."""
    if not team or not thread or not str(filename).lower().endswith(".pdf"):
        return filename, None
    path = receipt_path(team, channel, thread)
    data = Path(filename).read_bytes()
    record = dict(sha256=digest(data), source=digest(str(filename).encode()),
                  local=str(Path(filename).absolute()), at=time.time_ns())
    save(path, record)  # invalidates the old revision, including on upload failure
    return data, (path, record)


def uploaded_pdf(pending, result):
    # Receipt errors must never trigger a second Slack upload.
    if pending is None:
        return
    try:
        path, record = pending
        files = result.get("files") or [result.get("file") or {}]
        fid = files[0].get("id")
        if (result.get("ok") and len(files) == 1 and re.fullmatch(r"F[A-Z0-9]+", fid or "")
                and json.loads(path.read_text()) == record):
            save(path, dict(record, file_id=fid, posted=time.time()))
    except Exception:
        log.warning("Slack PDF receipt unavailable after upload", exc_info=True)


def unchanged(receipt):
    local = Path(receipt["local"])
    if not stat.S_ISREG(local.lstat().st_mode):
        return False
    with local.open("rb") as stream:
        actual = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            actual.update(chunk)
    return actual.hexdigest() == receipt["sha256"]


def preview_context(team, channel, thread, text, event_ts):
    if team and thread:
        path = receipt_path(team, channel, thread)
        try:
            receipt = json.loads(path.read_text())
            if (receipt.get("file_id") and float(event_ts) >= receipt["posted"]
                    and re.fullmatch(r"F[A-Z0-9]+", receipt["file_id"])
                    and all(re.fullmatch("[a-f0-9]{64}", receipt[k]) for k in ("sha256", "source"))
                    and unchanged(receipt)):
                return (GUIDANCE + "\n같은 Slack 스레드에서 마지막으로 업로드된 PDF 한 건의 기록이다. "
                        "승인이나 고객 발송 증빙이 아니다. 대상이 여러 개면 범위를 확인한다.\n"
                        f"[slack-pdf {receipt['file_id']} sha256={receipt['sha256']} source={receipt['source']}]")
            return GUIDANCE + "\n최근 PDF 게시가 확인되지 않는다. 이전 파일로 대체하지 않는다."
        except FileNotFoundError:
            if path.exists():
                return GUIDANCE + "\nSlack 게시 후 원본 파일을 찾을 수 없다. 게시본과 동일한지 먼저 확인한다."
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            log.warning("Unreadable Slack PDF receipt")
    return GUIDANCE if "견적" in (text or "") else ""
