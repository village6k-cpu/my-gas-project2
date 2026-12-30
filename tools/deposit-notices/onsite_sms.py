"""Studio Mac backup for the on-site deposit dialog. Never write to either ledger."""
from collections import Counter
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import plistlib
import sqlite3
import subprocess
import sys
import time

import psycopg

HOME = Path.home()
STATE = HOME / "Library/Application Support/Village/deposit-notices"
DB = HOME / "Library/Messages/chat.db"
# Reuse the installed business account config and SMS parser. No keys in this job.
watch = plistlib.loads((HOME / "Library/LaunchAgents/com.village.invoice-watch.plist").read_bytes())
sys.path.insert(0, str(Path(watch["ProgramArguments"][1]).parent))
from recover_alerts import config, KST, BODY, body, parse

def messages(suffix, since, trusted=None):
    key = "*" + suffix
    epoch = int((since.timestamp() - 978307200) * 1e9)
    with closing(sqlite3.connect(DB.as_uri()+"?mode=ro", uri=True, timeout=3)) as con:
        con.execute("pragma query_only=on")
        for when, text, blob, handle in con.execute("""
          select m.date,m.text,m.attributedBody,h.id from message m join handle h on h.rowid=m.handle_id
          where m.is_from_me=0 and m.date>=? and (? is null or h.id=?)
          and (instr(m.text,?)>0 or instr(m.attributedBody,cast(? as blob))>0)
          """, (epoch, trusted, trusted, key, key)):
            raw = body(text, blob).strip()
            received = dt.datetime.fromtimestamp(when/1e9 + 978307200, KST)
            if handle and BODY.fullmatch(raw):
                item = parse(raw, suffix, received)
                if item:
                    yield item, received, handle

def trusted_sender(url, suffix, now):
    # Use independent phone-forwarded messages as anchors, never the Mac backfill.
    since = now - dt.timedelta(days=120)
    with psycopg.connect(url, connect_timeout=6, prepare_threshold=None) as conn:
        conn.execute("set transaction read only")
        anchor = set()
        for raw, received in conn.execute("""
          select s.raw_text,s.received_at from finance.sms_inbox s
          join finance.transactions f on f.id=s.txn_id
          where s.received_at>=%s and s.status='parsed' and f.source='bank'
            and f.source_subtype='SMS속보' and strpos(s.raw_text,%s)>0
            and strpos(f.raw_data,'mac_bank_alert_v1')=0
        """, (since, "*"+suffix)):
            anchor.add(parse(raw, suffix, received.astimezone(KST)))
    counts = Counter(handle for item, _, handle in set(messages(suffix, since)) if item in anchor)
    if len(counts) != 1 or max(counts.values()) < 10:
        raise RuntimeError("trusted sender unavailable")
    return next(iter(counts))

def deposits(rows, trusted, now):
    out = {}
    for item, received, handle in rows:
        if handle != trusted or item.kind != "입금" or item.delta <= 0 or not 1 <= len(item.payer) <= 64:
            continue
        minute = dt.datetime.strptime(item.minute,"%Y%m%d%H%M").replace(tzinfo=KST)
        if not now - dt.timedelta(minutes=30) < minute <= received <= now:
            continue
        # Exact same identity as service_bank_sms. No raw message or account
        # balance is copied. Two deposits with the same name and amount survive.
        key = f"{minute:%m/%d %H:%M}|{item.delta}|{item.end}".encode()
        out[hashlib.sha256(key).digest()] = (minute, received, item.delta, item.payer)
    return out

def publish(url, suffix, alerts):
    with psycopg.connect(url, connect_timeout=6, prepare_threshold=None) as conn:
        conn.execute("set local statement_timeout='5s'")
        row = conn.execute("""
          select sha256(convert_to(bank_prefix,'UTF8')) from village.service_bank_policy
          where enabled_at<=now() and right(split_part(bank_prefix,':',2),6)=%s
        """, (suffix,)).fetchone()
        if not row:
            raise RuntimeError("bank policy")
        bank = row[0]
        conn.execute("""delete from village.service_bank_sms_cache
          where bank_minute<=now()-interval '30 minutes' or bank_key<>%s""", (bank,))
        for proof, fields in alerts.items():
            conn.execute("""insert into village.service_bank_sms_cache
              (proof,bank_key,bank_minute,received_at,amount,sender) values(%s,%s,%s,%s,%s,%s)
              on conflict(proof) do nothing""", (proof,bank,*fields))
        conn.execute("""insert into village.service_bank_sms_health(checked_at) values(now())
          on conflict(singleton) do update set checked_at=excluded.checked_at""")

def send_live(batch):
    # Pipe is private. No SMS body, balance, bank account or customer data
    # in subprocess arguments, temp files, exceptions or health logs.
    result = subprocess.run(
        ["/usr/local/bin/node", "--disable-warning=ExperimentalWarning", str(STATE / "worker.mjs"), "sms"],
        cwd=STATE, input=json.dumps(batch).encode(), stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, timeout=100, check=True)
    counts = json.loads(result.stdout)
    if counts["errors"]:
        raise RuntimeError("delivery pending")
    return counts


class LiveNotices:
    """Never make the shop's SMS lookup wait for Slack I/O or vice versa."""
    def __init__(self):
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.done = set()
        self.sending = set()
        self.pending = None
        self.retry = 0
        self.failures = 0
        self.last = None

    def update(self, suffix, alerts):
        if self.pending is not None:
            if not self.pending.done():
                return
            try:
                self.last = self.pending.result()
                self.done.update(self.sending)
                self.retry = self.failures = 0
            except Exception:
                self.failures += 1
                self.retry = time.monotonic() + min(60, 5 * self.failures)
            self.pending = None
        self.done.intersection_update(alerts)
        if time.monotonic() < self.retry:
            return
        self.sending = set(alerts) - self.done
        if not self.sending:
            return
        deposits = [dict(proof=k.hex(), at=int(at.timestamp()*1000), received=int(received.timestamp()*1000),
                         amount=amount, sender=sender)
                    for k, (at, received, amount, sender) in sorted(alerts.items(), key=lambda p:p[1][1])
                    if k in self.sending]
        self.pending = self.pool.submit(send_live, dict(suffix=suffix, deposits=deposits))


def run(preview=False):
    suffix, url = config()
    trusted = trusted_sender(url, suffix, dt.datetime.now(KST))
    last, previous = 0, None
    live = LiveNotices() if not preview else None
    delivery_state = None
    while True:
        try:
            now = dt.datetime.now(KST)
            rows = list(messages(suffix, now-dt.timedelta(minutes=30), trusted))
            alerts = deposits(rows, trusted, now)
            if preview:
                print(json.dumps(dict(trusted=True, recent=len(rows), incoming=len(alerts))))
                return
            live.update(suffix, alerts)
            changed = previous != alerts or time.monotonic()-last >= 60
            current = (live.pending is not None, live.failures)
            if changed:
                publish(url, suffix, alerts)
                last, previous = time.monotonic(), alerts
            if changed or current != delivery_state:
                health = STATE / "onsite-health.tmp"
                health.write_text(json.dumps(dict(checked=now.isoformat(), pid=os.getpid(),
                                                  slackLive=True, sending=current[0], failures=current[1],
                                                  last=live.last)))
                health.replace(STATE / "onsite-health.json")
                delivery_state = current
            time.sleep(2)
        except Exception:
            if preview:
                raise
            # Never print SQL parameters, message contents or connection strings.
            time.sleep(10)

def healthy():
    try:
        state = json.loads((STATE / "onsite-health.json").read_text())
        os.kill(state["pid"], 0)
        return 0 <= time.time()-dt.datetime.fromisoformat(state["checked"]).timestamp() < 120
    except (OSError, ValueError, KeyError):
        return False

def ensure():
    if not healthy():
        subprocess.Popen([sys.executable, "-B", str(Path(__file__).resolve()), "watch"],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            cwd=STATE, start_new_session=True)
        for _ in range(30):
            if healthy():
                break
            time.sleep(.5)
    if not healthy():
        raise RuntimeError("unavailable")
    print('{"onsite_sms":"active"}')

if __name__ == "__main__":
    os.umask(0o077)
    mode = sys.argv[1] if len(sys.argv)>1 else "preview"
    try:
        if mode == "ensure":
            ensure()
        elif mode == "watch":
            with (STATE / "onsite.lock").open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                run()
        elif mode == "preview":
            run(preview=True)
        else:
            sys.exit(2)
    except Exception as exc:
        print(json.dumps(dict(onsite_sms="failed", error=type(exc).__name__)))
        sys.exit(1)
