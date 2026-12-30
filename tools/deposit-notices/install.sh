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
mkdir -p "$base" "$HOME/Library/LaunchAgents"
chmod 700 "$base"
"$node" --disable-warning=ExperimentalWarning --test worker.test.mjs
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
if launchctl print "$domain/$job" >/dev/null 2>&1; then launchctl bootout "$domain/$job"; fi
mv "$base/staged.mjs" "$base/worker.mjs"
mv "$agent.new" "$agent"
launchctl bootstrap "$domain" "$agent"
launchctl print "$domain/$job" >/dev/null
