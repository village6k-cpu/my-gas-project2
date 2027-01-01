"""Popbill SDK adapter. Request bodies arrive on stdin, never through launch arguments."""
import hashlib
import json
import time
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import re
import sys
from pathlib import Path

CHANNEL = "@카메라빌리지"
TEMPLATE = """안녕하세요. 빌리지 렌탈샵입니다.

대여하신 장비의 반납이 완료되었습니다.
대여번호: #{거래번호}

이용해 주셔서 감사합니다."""


REVISIT_CODE = "027010000030"
REVISIT = """안녕하세요. 빌리지 렌탈샵입니다.

첫 대여의 반납과 결제가 완료되어 재방문 혜택이 지급되었습니다.

대여번호: #{거래번호}
혜택: 다음 대여료 10% 할인 (최대 2만 원)
사용 기한: #{사용기한}까지
사용 조건: 본인 1회, 다른 쿠폰과 중복 불가
적용 방법: 결제 전 직원에게 재방문 할인 요청"""


def service(factory=None):
    from popbill import KakaoService
    path = Path.home() / "village-tax/.env.local"
    cfg = {k.strip(): v.strip().strip("'\"") for k, v in
           (line.split("=", 1) for line in path.read_text().splitlines()
            if line.startswith("POPBILL_") and "=" in line)}
    if cfg.get("POPBILL_IS_TEST") == "1":
        raise ValueError("not production")
    api = (factory or KakaoService)(cfg["POPBILL_LINK_ID"], cfg["POPBILL_SECRET_KEY"])
    api.IsTest = False
    return api, re.sub(r"\D", "", cfg["POPBILL_CORP_NUM"])


def payment_template():
    # Private, pinned Popbill submission. No account number or end-customer data in git.
    path = Path.home() / "Library/Application Support/Village/return-notices/payment-template.json"
    try:
        data = json.loads(path.read_text())
        text = data["body"]
        if (re.fullmatch(r"[0-9]{12}", data["code"]) and text.count("#{거래번호}") == 1
                and text.count("#{잔액}") == 1
                and "#{" not in text.replace("#{거래번호}", "").replace("#{잔액}", "")
                and "장비의 반납이 완료" in text and "결제" in text):
            return data
    except (OSError, KeyError, TypeError, ValueError, AttributeError):
        pass
    return None


def bank_page_digest(page, account, start, end):
    # Compare the entire set of deposits, including transfers not assigned to a rental yet.
    # Only a digest and count leave the adapter. No raw remitter, account or transaction IDs.
    if (str(page.code) != "1" or int(page.pageNum) != 1 or int(page.pageCount) != 1
            or not page.list or len(page.list) != int(page.total) or len(page.list) > 1000):
        raise ValueError("incomplete bank history")
    entries = {}
    for row in page.list:
        tid, stamp, amount = row.tid, row.trdt, str(row.accIn).replace(",", "")
        if (not re.fullmatch(r"[A-Za-z0-9_-]+", tid) or tid in entries
                or not re.fullmatch(r"[0-9]{14}", stamp) or not start <= stamp[:8] <= end
                or not re.fullmatch(r"[0-9]+", amount) or int(amount) <= 0):
            raise ValueError("unverified deposit")
        entries[tid] = f"0020:{account}:{tid}|{int(amount)}|{stamp}"
    content = "\n".join(sorted(entries.values()))
    return {"digest": hashlib.sha256(content.encode()).hexdigest(), "count": len(entries)}


def bank_snapshot(bank, corp, account, now):
    kst = timezone(timedelta(hours=9))
    now = now.astimezone(kst)
    start = (now - timedelta(days=27)).strftime("%Y%m%d")
    end = now.strftime("%Y%m%d")
    job = bank.requestJob(corp, "0020", account, start, end)
    for attempt in range(12):
        if attempt:
            time.sleep(1)
        state = bank.getJobState(corp, job)
        if str(state.jobState) == "3":
            break
    if (str(state.jobState) != "3" or str(state.errorCode) != "1" or state.jobID != job
            or state.startDate != start or state.endDate != end):
        raise ValueError("bank collection failed")
    page = bank.search(corp, job, ["I"], "", 1, 1000, "D")
    proof = bank_page_digest(page, account, start, end)

    # Popbill can complete a new request using an older collection (regDT only).
    # Never treat request time or the timestamp of the latest deposit as live coverage.
    def observation(s):
        if not getattr(s, "jobStartDT", None) or not getattr(s, "jobEndDT", None):
            return None
        begun, finished = [datetime.strptime(ts, "%Y%m%d%H%M%S").replace(tzinfo=kst)
                           for ts in (s.jobStartDT, s.jobEndDT)]
        if begun > finished or begun < now - timedelta(seconds=90) or finished > now + timedelta(seconds=25):
            return None
        return begun.isoformat()

    checked = observation(state)
    if not checked:
        # Another collector can have just refreshed the same account. Only reuse a
        # timed job if its entire 28-day result is identical to our own account.
        for other in bank.listActiveJob(corp):
            if (str(other.jobState) != "3" or str(other.errorCode) != "1"
                    or other.startDate > start or other.endDate != end or not observation(other)):
                continue
            prior = bank.search(corp, other.jobID, ["I"], "", 1, 1000, "D")
            if (str(prior.code) != "1" or int(prior.pageNum) != 1 or int(prior.pageCount) != 1
                    or len(prior.list) != int(prior.total)):
                continue
            recent = [r for r in prior.list if r.trdt[:8] >= start]
            if any(r.accountID != page.list[0].accountID for r in recent):
                continue
            if bank_page_digest(SimpleNamespace(code=1, pageNum=1, pageCount=1, total=len(recent),
                                                list=recent), account, start, end) == proof:
                checked = observation(other)
                break
    return dict(proof, start=start, end=end, checked=checked)


def live_bank():
    from popbill import EasyFinBankService
    pin = payment_template()
    match = pin and re.search(r"^입금 계좌: 우리은행 ([0-9-]+) ", pin["body"], re.M)
    if not match or not re.fullmatch(r"[0-9]{13}", match[1].replace("-", "")):
        raise ValueError("unverified account")
    bank, corp = service(EasyFinBankService)
    return bank_snapshot(bank, corp, match[1].replace("-", ""), datetime.now(timezone.utc))


def matches(t, expected=TEMPLATE):
    return (t.plusFriendID == CHANNEL and str(t.state) == "3"
            and re.fullmatch(r"[0-9]{12}", t.templateCode)
            and t.template.replace("\r\n", "\n").strip() == expected
            and not getattr(t, "btns", None) and not getattr(t, "emphasizeTitle", None)
            and not getattr(t, "emphasizeSubtitle", None))


def revisit_status(api, corp):
    # The list endpoint omits pending and rejected templates. Require the
    # submitted code, exact body and original channel, even on rejection.
    try:
        t = api.getATSTemplate(corp, REVISIT_CODE)
        if (t.templateCode == REVISIT_CODE and t.plusFriendID == CHANNEL and
                t.template.replace("\r\n", "\n").strip() == REVISIT and
                not getattr(t, "btns", None) and not getattr(t, "emphasizeTitle", None)
                and not getattr(t, "emphasizeSubtitle", None) and not getattr(t, "appendix", None)):
            return {"2": "pending", "3": "approved", "4": "rejected"}.get(str(t.state), "unknown")
    except Exception:
        pass
    return "unknown"


def invoke(api, corp, req):
    if req["op"] == "approved":
        templates = api.listATSTemplate(corp)
        candidates = [t.templateCode for t in templates if matches(t)]
        pin = payment_template()
        payment = [t.templateCode for t in templates if pin and t.templateCode == pin["code"]
                   and matches(t, pin["body"])]
        state = revisit_status(api, corp)
        return {"revisitCode": REVISIT_CODE if state == "approved" else None,
                "revisitStatus": state,
                "code": candidates[0] if len(candidates) == 1 else None,
                "paymentCode": payment[0] if len(payment) == 1 else None}
    trade = req["trade"]
    revisit = req.get("kind") == "revisit"
    prefix = "VO1-" if revisit else "VR1-"
    if not re.fullmatch(r"[0-9]{6}-[0-9]{3}", trade) or req["request"] != prefix + trade:
        raise ValueError("binding")
    code = req["code"]
    balance = req.get("balance")
    pin = payment_template()
    if revisit:
        if (balance is not None or code != REVISIT_CODE
                or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", req["until"])):
            raise ValueError("revisit parameters")
        template = REVISIT.replace("#{사용기한}", req["until"])
        if req["op"] == "send":
            today = datetime.now(timezone(timedelta(hours=9)))
            if (revisit_status(api, corp) != "approved" or not 9 <= today.hour < 20
                    or req["until"] < today.date().isoformat()):
                raise ValueError("revisit not approved")
    elif balance is None:
        if pin and pin["code"] == code:
            raise ValueError("missing balance")
        template = TEMPLATE
    else:
        if not pin or pin["code"] != code or type(balance) is not int or not 0 < balance <= 9007199254740991:
            raise ValueError("payment binding")
        template = pin["body"].replace("#{잔액}", format(balance, ","))
    body = template.replace("#{거래번호}", trade)
    if req["op"] == "send":
        if not re.fullmatch(r"010[0-9]{8}", req["phone"]):
            raise ValueError("phone")
        # Deliberately omit alternative sender, text and send type. No SMS.
        receipt = api.sendATS(corp, code, None, body, None, None, None, req["phone"], None,
                              RequestNum=req["request"])
        return {"receipt": str(receipt) if receipt else None}
    if req["op"] != "status":
        raise ValueError("operation")
    receipt = req.get("receipt")
    info = api.getMessages(corp, receipt) if receipt else api.getMessagesRN(corp, req["request"])
    if len(info.msgs) != 1 or info.templateCode != code:
        return {"result": "unknown"}
    msg = info.msgs[0]
    if str(msg.state) != "3":
        return {"result": "waiting"}
    if str(msg.result) != "100":
        if not revisit:
            return {"result": "failed"}
        if (re.sub(r"\D", "", str(msg.receiveNum)) != req["phone"] or
                str(msg.content).replace("\r\n", "\n").strip() != body):
            return {"result": "unknown"}
        # Fail closed on user blocks, ambiguous receipts (including 622),
        # invalid contacts, and undocumented codes. No transport retry.
        if str(msg.result) in {"631", "681"}:
            return {"result": "blocked"}
        if str(msg.result) in {"620", "623", "629", "630", "663", "665", "666", "667"}:
            return {"result": "non_delivery"}
        return {"result": "unknown"}
    if (str(msg.content).replace("\r\n", "\n").strip() != body or
            re.sub(r"\D", "", msg.receiveNum) != req["phone"]):
        return {"result": "unknown"}
    return {"result": "delivered"}


if __name__ == "__main__":
    try:
        req = json.load(sys.stdin)
        print(json.dumps(live_bank() if req["op"] == "bank" else invoke(*service(), req)))
    except Exception:
        # The SDK can include private account or recipient data in its error text.
        print(json.dumps({"error": True}))
        sys.exit(1)
