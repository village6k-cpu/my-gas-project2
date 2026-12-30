#!/bin/bash
# The first successful tick fixes the activation time. Reinstallation keeps receipts.sqlite.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
base="$HOME/Library/Application Support/Village/deposit-notices"
job=com.village.deposit-notices
agent="$HOME/Library/LaunchAgents/$job.plist"
domain="gui/$(id -u)"
node=/usr/local/bin/node
python="$HOME/village-tax/.venv/bin/python"
mkdir -p "$base" "$HOME/Library/LaunchAgents"
chmod 700 "$base"
"$node" --disable-warning=ExperimentalWarning --test worker.test.mjs
"$python" -B -m unittest onsite_sms_test
"$python" -B onsite_sms.py preview
install -m 600 ../../apps/today-dashboard/lib/server/gasInternalKey.mjs "$base/gasInternalKey.mjs.new"
mv "$base/gasInternalKey.mjs.new" "$base/gasInternalKey.mjs"
install -m 600 worker.mjs "$base/staged.mjs"
"$node" --disable-warning=ExperimentalWarning "$base/staged.mjs" preview
/usr/bin/python3 - "$node" "$base" "$agent.new" "$job" <<'PY'
from pathlib import Path
import sys, plistlib
node,base,plist,label = sys.argv[1:]
job = dict(Label=label, ProgramArguments=[node,'--disable-warning=ExperimentalWarning',base+"/worker.mjs","tick"],
    StartInterval=60,RunAtLoad=True,WorkingDirectory=base,
    StandardOutPath=base+"/worker.log",StandardErrorPath=base+"/errors.log")
Path(plist).write_bytes(plistlib.dumps(job))
PY
plutil -lint "$agent.new"
install -m 600 onsite_sms.py "$base/onsite_sms.py.new"
"$node" --disable-warning=ExperimentalWarning "$base/staged.mjs" enable-sms
# The scheduled worker starts a fresh process every minute. Replace the file
# atomically and keep the existing schedule if its definition hasn't changed.
mv "$base/staged.mjs" "$base/worker.mjs"
if cmp -s "$agent.new" "$agent" && launchctl print "$domain/$job" >/dev/null 2>&1; then
  mv "$agent.new" "$agent"
else
  if launchctl print "$domain/$job" >/dev/null 2>&1; then launchctl bootout "$domain/$job"; fi
  mv "$agent.new" "$agent"
  launchctl bootstrap "$domain" "$agent"
  launchctl print "$domain/$job" >/dev/null
fi
# Only replace the exact detached reader that owns this installation.
"$python" -B - "$base" <<'PY'
from pathlib import Path
import fcntl, json, os, signal, subprocess, sys, time
base=Path(sys.argv[1])
script=base/'onsite_sms.py'
with (base/'onsite.lock').open('a') as lock:
    try:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError:
        pid=int(json.loads((base/'onsite-health.json').read_text())['pid'])
        assert pid > 1
        command=subprocess.check_output(['/bin/ps','-p',str(pid),'-o','command='],text=True).strip()
        if command != f'{sys.executable} -B {script} watch':
            sys.exit('Existing listener is not the expected worker.')
        os.kill(pid,signal.SIGTERM)
        for _ in range(50):
            try:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                break
            except BlockingIOError:
                time.sleep(.1)
        else:
            sys.exit('Existing listener did not exit.')
    if (base/'onsite-health.json').exists():
        (base/'onsite-health.json').replace(base/'onsite-health.previous')
    (base/'onsite_sms.py.new').replace(script)
PY
"$python" -B "$base/onsite_sms.py" ensure
