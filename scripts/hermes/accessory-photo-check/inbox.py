"""Publish verified differences to HeyBilly's existing owner inbox and private notification."""

import json
from datetime import datetime, timezone
from html import escape

from vision import digest

DASH = "https://today-dashboard-ten.vercel.app"
ACTIVE = {"open", "in_progress", "snoozed"}


def signature(issues):
    facts = {
        json.dumps(
            [
                x["phase"],
                x["kind"],
                x["reason"],
                x.get("expected"),
                x.get("seen"),
                sorted(x.get("numbers", [])),
            ],
            ensure_ascii=False,
        )
        for x in issues
    }
    return digest(sorted(facts))


def publish(store, tid, name, report, refs, now):
    key = "accessory-photo:" + tid
    filters = {
        "work_key": "eq." + key,
        "select": "id,version,state,payload,source_event_keys",
        "order": "updated_at.desc",
        "limit": 1,
    }
    rows = store.rest("work_items_v2", filters, schema="public")
    prior = rows[0] if rows else None
    issues = report["issues"]
    if not issues and (
        not report["clear"] or not prior or prior["state"] not in ACTIVE
    ):
        return None
    sig = signature(issues)
    if (
        prior
        and prior["payload"].get("photo_signature") == sig
        and prior["state"] not in ACTIVE
    ):
        return None
    reason = " · ".join(x["detail"] for x in issues)
    step = " ".join(dict.fromkeys(x["action"] for x in issues))
    title = f"{name} · 반출반납 사진 확인 ({tid})"
    history = list(
        dict.fromkeys(
            f"누적 반출 사진에서 같은 표기 {h['tag']}번 · {h['trade']}"
            for x in issues
            for h in x.get("history", [])
        )
    )
    if history:
        reason += " / " + " · ".join(history)
    urls = list(
        dict.fromkeys(
            "https://drive.google.com/file/d/" + refs[row] + "/view"
            for x in issues
            for row in x["rows"]
            if row in refs
        )
    )
    urls.extend(
        dict.fromkeys(
            "https://drive.google.com/file/d/" + h["fid"] + "/view"
            for x in issues
            for h in x.get("history", [])
        )
    )
    if (
        prior
        and prior["payload"].get("photo_signature") == sig
        and set(prior["payload"].get("photo_sources", [])) == set(urls)
    ):
        return None
    payload = {
        **(prior["payload"] if prior else {}),
        "requires_human_action": bool(issues),
        "action_family": "accessory_photo_review",
        "owner_case_key": key,
        "owner_case_title": title,
        "owner_task_key": key,
        "owner_case_context_status": "available",
        "owner_request_summary": "반출·반납 사진과 체크 기록 대조",
        "owner_problem_summary": reason[:500],
        "owner_next_action_summary": step[:500],
        "recommended_action": step[:1000],
        "photo_signature": sig,
        "photo_sources": urls,
        "photo_findings": issues,
        "owner_triage": "critical",
        "owner_triage_kind": "media_recovery",
        "owner_triage_reason": reason[:2000],
        "owner_triage_verified_at": now,
    }
    body = {
        "title": title,
        "summary": (reason + "\n" + "\n".join(urls))[:4500],
        "last_activity_at": now,
        "updated_at": now,
        "payload": payload,
        "source_event_keys": list(
            dict.fromkeys(
                (prior or {}).get("source_event_keys", []) + [key + ":" + sig]
            )
        )[-100:],
    }
    if not issues:
        body.update(
            state="resolved",
            resolved_at=now,
            resolved_by="heybilly-photo-check",
            resolution_kind="photo_reconciled",
            resolution_evidence={"trade_id": tid, "reason": "사진과 체크 기록 재대조"},
            automation_state="succeeded",
            summary="새 근거로 사진·체크 대조 완료",
        )
    elif not prior or prior["state"] not in ACTIVE:
        body.update(
            state="open",
            actionable_at=now,
            resolved_at=None,
            resolved_by=None,
            resolution_kind=None,
            resolution_evidence={},
            automation_state="needs_human",
            priority="urgent",
        )
    if prior:
        params = {"id": "eq." + prior["id"], "version": "eq." + str(prior["version"])}
        body["version"] = prior["version"] + 1
        saved = store.rest("work_items_v2", params, body, "PATCH", "public")
    else:
        body.update(work_key=key, room_key=key, work_type="human_review")
        saved = store.rest("work_items_v2", {}, body, "POST", "public")
    if len(saved) != 1:
        raise RuntimeError("owner inbox changed concurrently")
    readback = store.rest("work_items_v2", filters, schema="public")
    if not readback or readback[0]["payload"].get("photo_signature") != sig:
        raise RuntimeError("owner inbox readback failed")
    return readback[0]


def queue_notice(db, store, tid):
    key = "accessory-photo:" + tid
    rows = store.rest(
        "work_items_v2",
        {
            "work_key": "eq." + key,
            "select": "title,state,payload",
            "order": "updated_at.desc",
            "limit": 1,
        },
        schema="public",
    )
    if not rows:
        return
    row = rows[0]
    p = row["payload"]
    sig = p.get("photo_signature")
    old = db.execute("select signature from delivered where tid=?", (tid,)).fetchone()
    if old and old[0] == sig or not sig:
        db.execute("delete from outbox where tid=?", (tid,))
        return
    if row["state"] not in ACTIVE and (
        not old or row["state"] != "resolved" or p.get("photo_findings")
    ):
        db.execute("delete from outbox where tid=?", (tid,))
        return
    msg = escape(row["title"], quote=False) + "\n"
    if row["state"] in ACTIVE:
        msg += (
            "\n".join(
                "• " + escape(x["detail"], quote=False) for x in p["photo_findings"]
            )
            + "\n"
            + escape(p["recommended_action"], quote=False)
        )
    else:
        msg += "새 근거로 대조가 완료됐습니다."
    msg += f"\n{DASH}/?tid={tid}"
    for link in p["photo_sources"][:2]:
        msg += "\n" + link
    db.execute("insert or replace into outbox values(?,?,?)", (tid, sig, msg))


def reconcile_delivery(db, root, job):
    prev = db.execute("select time,body,items from dispatch limit 1").fetchone()
    if (
        not prev
        or job.get("last_status") != "ok"
        or job.get("last_delivery_error")
        or not job.get("last_run_at")
    ):
        return
    at = datetime.fromisoformat(job["last_run_at"]).timestamp()
    if at < prev[0] or not str(job.get("deliver", "")).startswith("slack:"):
        return
    files = (root / "cron" / "output" / job["id"]).glob("*.md")
    if not any(
        prev[0] - 1 <= f.stat().st_mtime <= at + 2 and prev[1] in f.read_text()
        for f in sorted(files, reverse=True)[:3]
    ):
        return
    with db:
        for tid, sig in json.loads(prev[2]):
            db.execute("insert or replace into delivered values(?,?)", (tid, sig))
            db.execute("delete from outbox where tid=? and signature=?", (tid, sig))
        db.execute("delete from dispatch")


def native_delivery(db):
    batch = db.execute(
        "select tid,signature,body from outbox order by rowid limit 3"
    ).fetchall()
    if not batch:
        return ""
    message = (
        "반출·반납 사진 점검\n\n"
        + "\n\n".join(row[2] for row in batch)
        + f"\n\n헤이빌리 후속조치 {DASH}/follow-ups"
    )
    with db:
        db.execute("delete from dispatch")
        db.execute(
            "insert into dispatch values(?,?,?)",
            (
                datetime.now(timezone.utc).timestamp(),
                message,
                json.dumps([r[:2] for r in batch]),
            ),
        )
    return message
