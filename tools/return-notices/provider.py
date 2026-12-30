"""Popbill SDK adapter. Request bodies arrive on stdin, never through launch arguments."""
import json
import re
import sys
from pathlib import Path

CHANNEL = "@카메라빌리지"
TEMPLATE = """안녕하세요. 빌리지 렌탈샵입니다.

대여하신 장비의 반납이 완료되었습니다.
대여번호: #{거래번호}

이용해 주셔서 감사합니다."""


def service():
    from popbill import KakaoService
    path = Path.home() / "village-tax/.env.local"
    cfg = {k.strip(): v.strip().strip("'\"") for k, v in
           (line.split("=", 1) for line in path.read_text().splitlines()
            if line.startswith("POPBILL_") and "=" in line)}
    if cfg.get("POPBILL_IS_TEST") == "1":
        raise ValueError("not production")
    api = KakaoService(cfg["POPBILL_LINK_ID"], cfg["POPBILL_SECRET_KEY"])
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


def matches(t, expected=TEMPLATE):
    return (t.plusFriendID == CHANNEL and str(t.state) == "3"
            and re.fullmatch(r"[0-9]{12}", t.templateCode)
            and t.template.replace("\r\n", "\n").strip() == expected
            and not getattr(t, "btns", None) and not getattr(t, "emphasizeTitle", None)
            and not getattr(t, "emphasizeSubtitle", None))


def invoke(api, corp, req):
    if req["op"] == "approved":
        templates = api.listATSTemplate(corp)
        candidates = [t.templateCode for t in templates if matches(t)]
        pin = payment_template()
        payment = [t.templateCode for t in templates if pin and t.templateCode == pin["code"]
                   and matches(t, pin["body"])]
        return {"code": candidates[0] if len(candidates) == 1 else None,
                "paymentCode": payment[0] if len(payment) == 1 else None}
    trade = req["trade"]
    if not re.fullmatch(r"[0-9]{6}-[0-9]{3}", trade) or req["request"] != "VR1-" + trade:
        raise ValueError("binding")
    code = req["code"]
    balance = req.get("balance")
    pin = payment_template()
    if balance is None:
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
        return {"result": "failed"}
    if (str(msg.content).replace("\r\n", "\n").strip() != body or
            re.sub(r"\D", "", msg.receiveNum) != req["phone"]):
        return {"result": "unknown"}
    return {"result": "delivered"}


if __name__ == "__main__":
    try:
        print(json.dumps(invoke(*service(), json.load(sys.stdin))))
    except Exception:
        # The SDK can include private account or recipient data in its error text.
        print(json.dumps({"error": True}))
        sys.exit(1)
