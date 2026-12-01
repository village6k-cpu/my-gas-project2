"""Install this check in the active HeyBilly Hermes profile, using its native scheduler."""

import argparse
import json
import os
from pathlib import Path
import re
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from cron.jobs import create_job, list_jobs, update_job


def read_slack(req, timeout=20):
    try:
        return urlopen(req, timeout=timeout)
    except HTTPError as exc:
        if exc.code != 429:
            raise
        time.sleep(max(1, int(exc.headers.get("Retry-After", "60"))))
        return urlopen(req, timeout=timeout)


def install(owner):
    if not re.fullmatch(r"U[A-Z0-9]+", owner):
        raise ValueError("an owner Slack user ID is required")
    auth = {"Authorization": "Bearer " + os.environ["SLACK_BOT_TOKEN"]}
    with read_slack(
        Request(
            "https://slack.com/api/conversations.open",
            data=urlencode({"users": owner, "return_im": "true"}).encode(),
            headers=auth,
        ),
        timeout=20,
    ) as res:
        dm = json.load(res)
    channel = dm.get("channel", {}).get("id", "")
    if not dm.get("ok") or not re.fullmatch(r"D[A-Z0-9]+", channel):
        raise RuntimeError("owner DM unavailable")
    info = dm["channel"]
    if not info.get("is_im") or info.get("user") != owner:
        raise RuntimeError("owner DM recipient mismatch")
    home = Path(os.environ["HERMES_HOME"])
    if not (home / "scripts" / "slack_heybilli_sync.py").is_file():
        raise ValueError("select the active HeyBilly root profile")
    target = home / "scripts" / "accessory-photo-check"
    target.mkdir(exist_ok=True)
    for name in ["vision.py", "sources.py", "inbox.py", "audit.py"]:
        with tempfile.NamedTemporaryFile(dir=target, delete=False) as tmp:
            tmp.write((Path(__file__).parent / name).read_bytes())
        os.replace(tmp.name, target / name)
    skill = home / "skills/productivity/village-return-equipment-check/SKILL.md"
    marker = "## 헤이빌리 반출·반납 사진 자동 점검"
    if skill.is_file() and marker not in skill.read_text():
        with skill.open("a") as f:
            f.write(
                f"\n\n{marker}\n\n대표가 사진 점검 알림에 답하거나 메모리·리더기·배터리 확인 건을 물으면 "
                '운영 프로필에서 `python "$HERMES_HOME/scripts/accessory-photo-check/audit.py" --lookup 거래ID`로 기존 후속조치를 조회한다. '
                "원본 사진과 단계별 수량을 근거로 설명한다. 실물이 확인되면 기존 헤이빌리 거래와 후속조치 처리 절차를 따른다.\n"
            )
    attrs = {
        "name": "반출·반납 사진 점검",
        "schedule": "*/10 * * * *",
        "script": "accessory-photo-check/audit.py",
        "no_agent": True,
        "deliver": "slack:" + channel,
        "workdir": str(target),
        "prompt": "",
    }
    existing = [
        j
        for j in list_jobs(include_disabled=True)
        if j.get("script") == attrs["script"]
    ]
    if len(existing) > 1:
        raise RuntimeError("duplicate photo jobs")
    if (
        existing
        and existing[0].get("enabled")
        and existing[0].get("schedule", {}).get("expr") == attrs["schedule"]
        and all(
            existing[0].get(k) == attrs[k]
            for k in ("name", "script", "workdir", "deliver", "no_agent")
        )
    ):
        result = existing[0]
    elif existing:
        from cron.jobs import parse_schedule

        result = update_job(
            existing[0]["id"],
            {**attrs, "schedule": parse_schedule(attrs["schedule"]), "enabled": True},
        )
    else:
        result = create_job(**attrs)
    print(
        json.dumps(
            {
                k: result.get(k)
                for k in ["id", "name", "enabled", "schedule", "next_run_at"]
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("owner")
    install(parser.parse_args().owner)
