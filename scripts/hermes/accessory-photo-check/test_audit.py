import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from datetime import datetime, timezone

os.environ.setdefault("HERMES_HOME", tempfile.gettempdir())
import audit
import inbox
import vision


class Checks(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.executescript(audit.SCHEMA)

    def test_due_time_is_not_a_return(self):
        trade = {
            "contract_status": "예약",
            "return_at": "2026-12-01",
            "return_done": False,
            "packing": {"entries": []},
            "return_counts": {},
            "setup_done": True,
            "packing_dispatched_at": None,
            "items": [],
        }
        self.assertEqual(
            audit.stage_flags(trade, []), {"checkout": True, "checkin": False}
        )
        self.assertTrue(audit.stage_flags(trade, [{"phase": "checkin"}])["checkin"])

    def test_duplicate_photos_do_not_advance_another_trades_grace(self):
        tid = "261125-009"
        audit.enqueue(self.db, tid, True, 100)
        audit.enqueue(self.db, tid, False, 20)
        self.assertEqual(
            self.db.execute("select photo,ready from jobs").fetchone(), (1, 100)
        )

    def test_revisions_and_deletions_retry_same_trade(self):
        class Store:
            def changed(self, *args):
                return []

        tid = "261125-009"
        row = {"row": 10, "id": "a", "phase": "checkout", "value": "original"}
        audit.discover(self.db, Store(), {tid: [row]}, {}, None)
        self.assertFalse(self.db.execute("select tid from jobs").fetchall())
        audit.discover(self.db, Store(), {tid: [{**row, "value": "new"}]}, {}, None)
        self.assertEqual(self.db.execute("select tid from jobs").fetchall(), [(tid,)])
        self.db.execute("delete from jobs")
        audit.discover(self.db, Store(), {}, {}, None)
        self.assertEqual(self.db.execute("select tid from jobs").fetchall(), [(tid,)])

    def test_model_mismatch_is_not_a_sticker_mismatch(self):
        issue = {
            "phase": "checkout",
            "reason": "number",
            "kind": "card",
            "expected": 6,
            "seen": 6,
            "numbers": ["31"],
            "rows": [1],
            "action": "확인",
            "detail": "대표 규격 차이",
        }
        ctx = {
            "stages": {"checkout": True},
            "photos": [{"row": 1, "phase": "checkout"}],
        }
        with patch.object(
            vision, "infer", return_value={"clear": False, "issues": [issue]}
        ):
            self.assertEqual(audit.asyncio.run(vision.compare(ctx))["issues"], [])

    def test_sticker_alert_needs_visible_differences_on_both_sides(self):
        issue = {"rows": [1, 2], "kind": "card", "numbers": ["28"]}
        photos = {
            1: {
                "phase": "checkout",
                "items": [{"kind": "card", "numbers": ["19", "28"]}],
            },
            2: {"phase": "checkin", "items": [{"kind": "card", "numbers": ["19"]}]},
        }
        self.assertFalse(vision.different_stickers(issue, photos))
        photos[2]["items"].append({"kind": "reader", "numbers": ["32"]})
        self.assertFalse(vision.different_stickers(issue, photos))
        photos[2]["items"].append({"kind": "card", "numbers": ["32"]})
        self.assertTrue(vision.different_stickers(issue, photos))

    def test_notice_needs_completed_matching_gateway_output(self):
        self.db.execute("insert into outbox values('a','b','메모리 확인')")
        msg = inbox.native_delivery(self.db)
        job = {
            "id": "job",
            "deliver": "slack:U1",
            "last_status": "ok",
            "last_delivery_error": "failed",
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / "cron" / "output" / "job"
            folder.mkdir(parents=True)
            (folder / "output.md").write_text(msg)
            job["last_run_at"] = datetime.now(timezone.utc).isoformat()
            inbox.reconcile_delivery(self.db, root, job)
            self.assertEqual(
                self.db.execute("select count(*) from outbox").fetchone()[0], 1
            )
            job["last_delivery_error"] = None
            inbox.reconcile_delivery(self.db, root, job)
            self.assertEqual(
                self.db.execute("select tid,signature from delivered").fetchall(),
                [("a", "b")],
            )
            self.assertEqual(inbox.native_delivery(self.db), "")


if __name__ == "__main__":
    unittest.main()
