import base64
import csv
import hashlib
import hmac
import io
import json
import os
import re
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

BOOK = "1ssb6EyuRRCU04Zf4UAtdbpYYkWcseGqnhWVONdrqol8"
GAS = "https://script.google.com/macros/s/AKfycbyRff4-lLXmne-iPIEf87x4-CH_5wb-Uv5dCGymELLrpiKluhg2gDdLdVP4Y0MmxnnT/exec"
TRADE_ID = re.compile(r"^\d{6}-\d{3,}$")
TRADE_FIELDS = "trade_id,customer_name,checkout_at,return_at,return_done,return_done_at,setup_done,setup_done_at,packing_dispatched_at,contract_status,packing_manifest,return_counts,note_checkout,note_checkin"
ITEM_FIELDS = "schedule_id,name,actual_name,qty,actual_taken_qty,taken_qty,checkout_state,onsite,removed_at,set_name,is_set_header,memo_checkout,memo_checkin,supply_note"
TARGET = re.compile(
    r"메모리|리더|카드|배터리|밧데리|건전지|batter|reader|CF\s*(?:express|[- ]?[AB]|\d)|\b(?:CFAST|CF|SDXC|SDHC|XQD|SD|TF)\b|(?:micro)?SD\s*\d|NP[- ]?[FVBZ]|LP[- ]?E|BP[- ]?[AU]|EN[- ]?EL|V[- ]?(?:mount|마운트)|골드마운트|18650|AV PRO",
    re.I,
)


def read_sheet(gid, headers, cols):
    url = f"https://docs.google.com/spreadsheets/d/{BOOK}/gviz/tq?" + urlencode(
        {"gid": gid, "tqx": "out:csv", "range": "A:" + cols, "headers": "1"}
    )
    if gid == 2106257001:
        # The visualization feed elides empty rows, breaking the GAS row lookup.
        url = (
            f"https://docs.google.com/spreadsheets/d/{BOOK}/export?format=csv&gid={gid}"
        )
    with urlopen(url, timeout=35) as res:
        if res.headers.get_content_type() != "text/csv":
            raise RuntimeError("photo workbook unavailable")
        rows = list(csv.reader(io.StringIO(res.read().decode("utf-8-sig"))))
    if not rows or rows[0][: len(headers)] != headers:
        raise RuntimeError("unexpected workbook headers")
    return rows[1:]


def feed():
    raw = read_sheet(2106257001, ["사진ID", "거래ID", "구분", "사진"], "D")
    grouped = {}
    for n, row in enumerate(raw, 2):
        if not row or not any(row):
            continue
        if len(row) < 4 or not row[3] or not row[1]:
            continue
        tid = row[1].strip()
        if not TRADE_ID.fullmatch(tid):
            # Legacy rows may contain an equipment line suffix.
            match = re.fullmatch(r"(\d{6}-\d{3,})-\d+", tid)
            if not match:
                continue
            tid = match[1]
        phase = {"반출": "checkout", "반납": "checkin"}.get(row[2], "other")
        grouped.setdefault(tid, []).append(
            {"row": n, "id": row[0], "phase": phase, "value": row[3]}
        )
    if not grouped:
        raise RuntimeError("photo feed unexpectedly empty")
    return grouped


def check_notes():
    rows = read_sheet(
        1913429839, ["거래ID", "계약자명", "반납상태", "특이사항", "처리내용"], "E"
    )
    return {r[0]: r[2:5] for r in rows if len(r) > 2 and any(r[2:5])}


def call(url, body=None, headers=None, method=None, timeout=40):
    h = dict(headers or {})
    if body is not None:
        h["Content-Type"] = "application/json"
    request = Request(
        url,
        data=json.dumps(body, ensure_ascii=False).encode()
        if body is not None
        else None,
        headers=h,
        method=method,
    )
    with urlopen(request, timeout=timeout) as r:
        return json.load(r)


class Store:
    def __init__(self):
        cfg = {}
        for line in Path(os.environ["VILLAGE_DASHBOARD_ENV"]).read_text().splitlines():
            k, sep, v = line.partition("=")
            if sep:
                cfg[k.strip()] = v.strip().strip("\"'").replace("\\n", "").strip()
        self.base = cfg["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/") + "/rest/v1/"
        self.key = cfg["SUPABASE_SERVICE_ROLE_KEY"]

    def rest(self, table, params, body=None, method=None, schema="village"):
        headers = {
            "apikey": self.key,
            "Authorization": "Bearer " + self.key,
            "Accept-Profile": schema,
            "Content-Profile": schema,
            "Prefer": "return=representation",
        }
        return call(self.base + table + "?" + urlencode(params), body, headers, method)

    def changed(self, since, until):
        ids = set()
        for table, cols in [
            (
                "trades",
                [
                    "updated_at",
                    "setup_done_at",
                    "return_done_at",
                    "packing_dispatched_at",
                    "checkout_at",
                    "return_at",
                ],
            ),
            ("schedule_items", ["updated_at"]),
        ]:
            window = ",".join(f"and({c}.gte.{since},{c}.lte.{until})" for c in cols)
            offset = 0
            while True:
                rows = self.rest(
                    table,
                    {
                        "select": "trade_id",
                        "or": "(" + window + ")",
                        "order": "trade_id,"
                        + (
                            "schedule_id" if table == "schedule_items" else "updated_at"
                        ),
                        "limit": 500,
                        "offset": offset,
                    },
                )
                ids.update(r["trade_id"] for r in rows)
                if len(rows) < 500:
                    break
                offset += len(rows)
        return ids

    def trade(self, tid):
        res = self.rest("trades", {"trade_id": "eq." + tid, "select": TRADE_FIELDS})
        if not res:
            return None
        items = self.rest(
            "schedule_items",
            {"trade_id": "eq." + tid, "select": ITEM_FIELDS, "order": "schedule_id"},
        )
        t = res[0]
        t["items"] = [
            {k: v for k, v in i.items() if v is not None}
            for i in items
            if not i["is_set_header"]
            and (not i["removed_at"] or (i["taken_qty"] or 0) > 0)
        ]
        pack = t.pop("packing_manifest") or {}
        t["packing"] = {
            "note": pack.get("note"),
            "phase": pack.get("phase"),
            "entries": [
                {
                    **{
                        k: e.get(k)
                        for k in [
                            "id",
                            "sourceId",
                            "ownerId",
                            "device",
                            "name",
                            "qty",
                            "checked",
                        ]
                    },
                    "returned": (pack.get("counts") or {}).get(e.get("partId")),
                }
                for e in (pack.get("entries") or [])
                if TARGET.search(e.get("name") or "")
            ],
        }
        return t

    def photos(self, tid, rows):
        if not rows:
            return []
        key = (
            base64.urlsafe_b64encode(
                hmac.new(
                    self.key.encode(), b"village-gas-internal-v1", hashlib.sha256
                ).digest()
            )
            .decode()
            .rstrip("=")
        )
        result = call(
            GAS,
            {"action": "dashboardPhotosBatch", "key": key, "tids": [tid]},
            timeout=100,
        )
        if not result.get("success"):
            raise RuntimeError("photo index failed")
        phases = result["photosByTrade"][tid]
        if phases.get("warning"):
            raise RuntimeError("partial photo index")
        by_row = {
            (p["row"], phase): p for phase, photos in phases.items() for p in photos
        }
        out = []
        for row in rows:
            p = by_row.get((row["row"], row["phase"]), {})
            if p and p.get("sheetValue") != row["value"]:
                raise RuntimeError("photo feed changed during review")
            out.append({**row, "fid": p.get("fileId") or None})
        return out
