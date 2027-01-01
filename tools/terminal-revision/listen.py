"""Session-mode LISTEN only. A notification is a wake-up, never authorization."""
import re
import sys
from pathlib import Path

import psycopg


def listen():
    settings = Path.home() / "village-tax" / ".env.local"
    url = next(s.split("=", 1)[1].strip().strip("'\"") for s in settings.read_text().splitlines()
               if s.startswith("FINANCE_DATABASE_URL="))
    with psycopg.connect(url, autocommit=True, connect_timeout=6, prepare_threshold=None,
                         sslmode="require", keepalives_idle=15, keepalives_interval=5,
                         keepalives_count=3, application_name="terminal-revision-listener") as conn:
        conn.execute("set default_transaction_read_only = on")
        conn.execute("listen village_terminal_revision")
        print("ready", flush=True)
        while True:
            for event in conn.notifies(timeout=25):
                if event.channel == "village_terminal_revision" and re.fullmatch(r"[a-f0-9-]{36}", event.payload):
                    print(event.payload, flush=True)
            conn.execute("select 1")


if __name__ == "__main__":
    try:
        listen()
    except Exception:
        sys.exit(1)
