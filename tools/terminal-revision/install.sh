#!/bin/bash
# Studio Mac. Use existing local connections, never put keys in a plist or a deployment.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
job=com.village.terminal-revision
base="$HOME/Library/Application Support/Village/terminal-revision"
domain="gui/$(id -u)"
agent="$HOME/Library/LaunchAgents/$job.plist"
node=/usr/local/bin/node
python="$HOME/village-tax/.venv/bin/python"
test -r "$HOME/my-gas-project2/apps/today-dashboard/.env.local.bak"
test -r "$HOME/village-tax/.env.local"
test -r "$HOME/.clasprc.json"
"$python" -I -c 'import psycopg'
"$node" --check worker.mjs
"$node" --test ../../test/terminal-revision.behavior.test.js
mkdir -p "$base" "$HOME/Library/LaunchAgents"
chmod 700 "$base"
install -m 600 ../../apps/today-dashboard/lib/server/gasInternalKey.mjs "$base/gasInternalKey.mjs"
install -m 600 listen.py "$base/listen.py"
install -m 600 worker.mjs "$base/worker.mjs"
/usr/bin/python3 - "$node" "$base" "$agent.new" "$job" <<'PY'
from pathlib import Path
import sys,plistlib
node,base,plist,label=sys.argv[1:]
config=dict(Label=label,ProgramArguments=[node,base+'/worker.mjs'],
    WorkingDirectory=base,RunAtLoad=True,KeepAlive=True,ThrottleInterval=15,
    StandardOutPath=base+'/worker.log',StandardErrorPath=base+'/errors.log')
Path(plist).write_bytes(plistlib.dumps(config))
PY
plutil -lint "$agent.new"
if launchctl print "$domain/$job" >/dev/null 2>&1; then launchctl bootout "$domain/$job"; fi
mv "$agent.new" "$agent"
launchctl bootstrap "$domain" "$agent"
launchctl print "$domain/$job" >/dev/null
