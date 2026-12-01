"""HeyBilly Hermes cron entry point. The app's photo workbook is the discovery feed."""

import argparse
import asyncio
from collections import Counter
from datetime import datetime, timedelta, timezone
import fcntl
import json
import re
import os
from pathlib import Path
import sqlite3
import sys
import time

from inbox import native_delivery, publish, queue_notice, reconcile_delivery
from sources import Store, TARGET, TRADE_ID, check_notes, feed
from vision import compare, digest, observe

KST = timezone(timedelta(hours=9))
ROOT = Path(os.environ["HERMES_HOME"])
STATE = ROOT / "cron" / "accessory-photo-check"
SCHEMA = """
create table if not exists settings(k text primary key,v text not null);
create table if not exists feed(tid text primary key,hash text not null);
create table if not exists jobs(tid text primary key,photo integer not null,ready real not null,attempts integer not null default 0,error text);
create table if not exists photos(fid text primary key,body text not null);
create table if not exists sightings(tid text, row integer, phase text, fid text, kind text, model text, tag text,
 primary key(tid,row,kind,model,tag));
create index if not exists sightings_label on sightings(kind,model,tag,row);
create table if not exists decisions(tid text primary key,stamp text not null,result text not null);
create table if not exists delivered(tid text primary key,signature text);
create table if not exists outbox(tid text primary key,signature text,body text);
create table if not exists dispatch(time real,body text,items text);
"""


def setting(db, key):
    row = db.execute("select v from settings where k=?", (key,)).fetchone()
    return row[0] if row else None


def enqueue(db, tid, photo, when):
    if TRADE_ID.fullmatch(tid):
        db.execute(
            """insert into jobs(tid,photo,ready) values(?,?,?) on conflict(tid) do update set
                    photo=max(jobs.photo,excluded.photo), ready=case when excluded.photo=1 then excluded.ready else jobs.ready end""",
            (tid, int(photo), when),
        )


def discover(db, store, all_rows, notes, anchor):
    now = datetime.now(timezone.utc)
    epoch = now.timestamp()
    prior = dict(db.execute("select tid,hash from feed"))
    since = setting(db, "cursor")
    start = (
        datetime.fromisoformat(since) - timedelta(minutes=3)
        if since
        else now.astimezone(KST).replace(hour=0, minute=0, second=0, microsecond=0)
    )
    refresh = epoch - float(setting(db, "last_refresh") or 0) > 7200
    if refresh:
        start = min(
            start,
            now.astimezone(KST).replace(hour=0, minute=0, second=0, microsecond=0),
        )
    changed = set(store.changed(start.isoformat(), now.isoformat()))
    baseline = None
    if anchor and not since:
        baseline = next(
            (p["row"] for rows in all_rows.values() for p in rows if p["id"] == anchor),
            None,
        )
        if baseline is None:
            raise ValueError("initial photo anchor not found")
    with db:
        db.execute(
            "insert or ignore into settings values('started',?)",
            (start.isoformat(),),
        )
        tracked = set(r[0] for r in db.execute("select tid from decisions"))
        for tid in prior.keys() | all_rows.keys() | (notes.keys() & tracked):
            rows = all_rows.get(tid, [])
            stamp = digest(
                [[r["id"], r["phase"], r["value"]] for r in rows] + [notes.get(tid)]
            )
            if prior.get(tid) != stamp:
                if (
                    since
                    or baseline is not None
                    and any(r["row"] > baseline for r in rows)
                ):
                    enqueue(db, tid, True, epoch + (480 if since else 0))
                if not rows and not notes.get(tid):
                    db.execute("delete from feed where tid=?", (tid,))
                else:
                    db.execute("insert or replace into feed values(?,?)", (tid, stamp))
        if refresh:
            changed.update(
                tid
                for tid, result in db.execute("select tid,result from decisions")
                if json.loads(result)["issues"]
            )
            db.execute(
                "insert or replace into settings values('last_refresh',?)",
                (str(epoch),),
            )
        for tid in changed:
            enqueue(db, tid, False, epoch)
        db.execute(
            "insert or replace into settings values('cursor',?)", (now.isoformat(),)
        )


def stage_flags(t, rows):
    phases = {r["phase"] for r in rows}
    received = bool(
        t["return_done"]
        or t["contract_status"] == "반납완료"
        or "checkin" in phases
        or any(
            any(
                (v.get(k) or 0) > 0
                for k in ("good", "damaged", "lost", "reportedMissing")
            )
            for v in (t["return_counts"] or {}).values()
        )
        or any(
            any(
                (v.get("returned") or {}).get(k, 0) > 0
                for k in ("good", "lost", "damaged")
            )
            for v in t["packing"]["entries"]
        )
    )
    dispatched = bool(
        received
        or "checkout" in phases
        or t["setup_done"]
        or t["packing_dispatched_at"]
        or any(
            (i.get("actual_taken_qty") or i.get("taken_qty") or 0) > 0
            for i in t["items"]
        )
    )
    return {"checkout": dispatched, "checkin": received}


def ledger_slice(t):
    selected = []
    for i in t["items"]:
        text = " ".join(
            str(i.get(k) or "")
            for k in (
                "name",
                "actual_name",
                "memo_checkout",
                "memo_checkin",
                "supply_note",
            )
        )
        if TARGET.search(text):
            selected.append(i)
    t["equipment_context"] = [i.get("actual_name") or i["name"] for i in t["items"]]
    t["return_counts"] = (
        {i["schedule_id"]: t["return_counts"].get(i["schedule_id"]) for i in selected}
        if t["return_counts"]
        else {}
    )
    t["items"] = selected
    return t


async def review(db, store, tid, photo_change, rows, notes, earliest):
    t = store.trade(tid)
    if not t or t["contract_status"] == "취소":
        # A cancellation alone is not proof that previously photographed goods were recovered.
        return "취소·거래 없음"
    flags = stage_flags(t, rows)
    prev = db.execute(
        "select stamp,result from decisions where tid=?", (tid,)
    ).fetchone()
    if (
        not photo_change
        and not prev
        and max(
            str(t.get(k) or "")
            for k in (
                "checkout_at",
                "return_at",
                "setup_done_at",
                "return_done_at",
                "packing_dispatched_at",
            )
        )[:10]
        < earliest
    ):
        return "과거 장부 동기화"
    if not any(flags.values()):
        return "인수 전"
    t = ledger_slice(t)
    if not rows and not t["items"] and not t["packing"]["entries"] and not prev:
        return "대상 없음"
    inputs = {"ledger": t, "staff_notes": notes.get(tid, []), "stages": flags}
    stamp = digest([2, inputs, [(p["phase"], p["id"], p["value"]) for p in rows]])
    if prev and prev[0] == stamp and not json.loads(prev[1]).get("unavailable_rows"):
        return "동일"
    # A missing photo can be noticed at actual completion, but avoid a false alarm
    # while a just-finished checkout/checkin and its upload are still converging.
    recent = [
        datetime.fromisoformat(t[k]).timestamp()
        for k in ("setup_done_at", "return_done_at", "packing_dispatched_at")
        if t[k]
    ]
    if recent and time.time() - max(recent) < 480:
        return "업로드 대기"
    photos = store.photos(tid, rows)
    unavailable = [
        {"row": p["row"], "phase": p["phase"]} for p in photos if not p["fid"]
    ]
    photos = [p for p in photos if p["fid"]]
    observations = await observe(photos, db)
    inputs["unavailable_rows"] = unavailable
    inputs["photos"] = [
        {"row": p["row"], "phase": p["phase"], "items": observations[p["row"]]}
        for p in photos
    ]
    inputs["previous_findings"] = json.loads(prev[1])["issues"] if prev else []
    if (
        not inputs["previous_findings"]
        and not t["items"]
        and not t["packing"]["entries"]
        and not any(observations.values())
    ):
        report = {"clear": True, "issues": []}
    else:
        report = await compare(inputs)
    if unavailable:
        report["clear"] = False
        report["unavailable_rows"] = unavailable
    if report["issues"] or prev and inputs["previous_findings"]:
        # Uploads and staff checks can arrive while the vision model is running.
        fresh_rows = feed().get(tid, [])
        fresh = store.trade(tid)
        if not fresh:
            return "업로드 대기"
        current = {
            "stages": stage_flags(fresh, fresh_rows),
            "staff_notes": check_notes().get(tid, []),
            "ledger": ledger_slice(fresh),
        }
        latest = digest(
            [2, current, [(p["phase"], p["id"], p["value"]) for p in fresh_rows]]
        )
        if latest != stamp:
            return "업로드 대기"
    refs = {p["row"]: p["fid"] for p in photos}
    with db:
        db.execute("delete from sightings where tid=?", (tid,))
        for photo in photos:
            for item in observations[photo["row"]]:
                model = re.sub(r"[^a-z0-9가-힣]", "", item["model"].lower())
                if len(model) < 4 or model in {"unknown", "미확인", "알수없음"}:
                    continue
                for tag in item["numbers"]:
                    db.execute(
                        "insert or ignore into sightings values(?,?,?,?,?,?,?)",
                        (
                            tid,
                            photo["row"],
                            photo["phase"],
                            photo["fid"],
                            item["kind"],
                            model,
                            tag,
                        ),
                    )
        for issue in report["issues"]:
            if issue["reason"] not in {"number", "extra"}:
                continue
            history = []
            for tag in issue["numbers"]:
                for row in issue["rows"]:
                    match = db.execute(
                        """select old.tid,old.fid from sightings cur join sightings old
                        on old.kind=cur.kind and old.model=cur.model and old.tag=cur.tag
                        where cur.tid=? and cur.row=? and cur.tag=? and cur.kind=?
                        and old.tid<>cur.tid and old.phase='checkout' and old.row<cur.row order by old.row desc limit 1""",
                        (tid, row, tag, issue["kind"]),
                    ).fetchone()
                    if match:
                        history.append({"tag": tag, "trade": match[0], "fid": match[1]})
                        break
            issue["history"] = history
    publish(
        store,
        tid,
        t["customer_name"],
        report,
        refs,
        datetime.now(timezone.utc).isoformat(),
    )
    db.execute(
        "insert or replace into decisions values(?,?,?)",
        (tid, stamp, json.dumps(report, ensure_ascii=False)),
    )
    db.commit()
    if unavailable:
        return "원본 재확인"
    return "확인 필요" if report["issues"] else "검토 완료"


async def run(args):
    os.umask(0o077)
    STATE.mkdir(parents=True, exist_ok=True)
    lock = (STATE / "run.lock").open("a")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return ""
    db = sqlite3.connect(STATE / "state.sqlite", timeout=15)
    db.executescript(SCHEMA)
    store = Store()
    rows = feed()
    notes = check_notes()
    discover(db, store, rows, notes, args.after_photo)
    earliest = (
        datetime.fromisoformat(setting(db, "started") or setting(db, "cursor"))
        .astimezone(KST)
        .date()
        .isoformat()
    )
    from cron.jobs import list_jobs

    job = next(
        (
            j
            for j in list_jobs()
            if j["name"] == "반출·반납 사진 점검"
            and j.get("script") == "accessory-photo-check/audit.py"
        ),
        None,
    )
    if job:
        reconcile_delivery(db, ROOT, job)
    if args.probe:
        return "대기 " + str(db.execute("select count(*) from jobs").fetchone()[0])
    if (
        not args.only
        and db.execute("select 1 from outbox limit 1").fetchone()
        and not db.execute("select 1 from dispatch").fetchone()
    ):
        return native_delivery(db)
    stats = Counter()
    started = time.monotonic()
    params = [time.time()]
    sql = "select tid,photo,attempts from jobs where ready<=?"
    if args.only:
        if not TRADE_ID.fullmatch(args.only):
            raise ValueError("invalid trade ID")
        with db:
            enqueue(db, args.only, True, 0)
        sql += " and tid=?"
        params.append(args.only)
    sql += " order by attempts,ready,photo desc,tid"
    for tid, photo, attempts in db.execute(sql, params).fetchall():
        if time.monotonic() - started > 150:
            break
        try:
            result = await review(
                db, store, tid, photo, rows.get(tid, []), notes, earliest
            )
            if result == "업로드 대기":
                db.execute(
                    "update jobs set ready=? where tid=?", (time.time() + 480, tid)
                )
            else:
                queue_notice(db, store, tid)
                db.execute("delete from outbox where tid=?", ("coverage:" + tid,))
                db.execute("delete from delivered where tid=?", ("coverage:" + tid,))
                if result == "원본 재확인":
                    db.execute(
                        "update jobs set ready=?,error=? where tid=?",
                        (time.time() + 14400, result, tid),
                    )
                else:
                    db.execute("delete from jobs where tid=?", (tid,))
            stats[result] += 1
        except Exception as exc:
            # Keep every failed trade queued independently of the ingestion cursor.
            error = type(exc).__name__ + " " + str(exc)[:150]
            if "http" in error.lower() and not error.startswith("HTTPError"):
                error = type(exc).__name__
            db.execute(
                "update jobs set attempts=attempts+1,ready=?,error=? where tid=?",
                (time.time() + min(900, 90 * 2 ** min(attempts, 4)), error, tid),
            )
            if attempts >= 1:
                message = f"{tid} 반출·반납 사진 자동 대조가 지연되어 원본 확인이 필요합니다. 헤이빌리가 다시 조회합니다."
                health_key = "coverage:" + tid
                alerted = db.execute(
                    "select 1 from delivered where tid=?", (health_key,)
                ).fetchone()
                if not alerted:
                    db.execute(
                        "insert or ignore into outbox values(?,?,?)",
                        (health_key, "coverage-gap", message),
                    )
            stats["재시도"] += 1
            print(tid, error, file=sys.stderr, flush=True)
        db.commit()
    with db:
        db.execute(
            "insert or replace into settings values('last_cycle',?)",
            (
                json.dumps(
                    {
                        "at": datetime.now(timezone.utc).isoformat(),
                        "summary": dict(stats),
                    },
                    ensure_ascii=False,
                ),
            ),
        )
    message = native_delivery(db) if not args.only else ""
    db.close()
    lock.close()
    return message


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--after-photo")
    parser.add_argument("--only")
    parser.add_argument("--lookup")
    parser.add_argument("--probe", action="store_true")
    args = parser.parse_args()
    if args.lookup:
        if not TRADE_ID.fullmatch(args.lookup):
            parser.error("invalid trade ID")
        rows = Store().rest(
            "work_items_v2",
            {
                "work_key": "eq.accessory-photo:" + args.lookup,
                "select": "state,title,updated_at,payload",
                "order": "updated_at.desc",
                "limit": 1,
            },
            schema="public",
        )
        record = rows[0] if rows else None
        print(
            json.dumps(
                {
                    "trade_id": args.lookup,
                    "review": None
                    if not record
                    else {
                        "state": record["state"],
                        "title": record["title"],
                        "updated_at": record["updated_at"],
                        "findings": record["payload"].get("photo_findings", []),
                        "sources": record["payload"].get("photo_sources", []),
                    },
                },
                ensure_ascii=False,
            )
        )
        sys.exit(0)
    msg = asyncio.run(run(args))
    if msg:
        print(msg)
