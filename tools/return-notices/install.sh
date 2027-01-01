#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
app=../../apps/today-dashboard
node=${NODE_BIN:-/usr/local/bin/node}
base="$HOME/Library/Application Support/Village/return-notices"
job=com.village.return-notices
agent="$HOME/Library/LaunchAgents/$job.plist"
domain="gui/$(id -u)"
mkdir -p "$base" "$HOME/Library/LaunchAgents"
chmod 700 "$base"
stage=$(mktemp -d "$base/build.XXXXXX")
trap 'rm -rf "$stage"' EXIT
"$app/node_modules/.bin/tsc" --skipLibCheck --module commonjs --target es2022 --outDir "$stage/domain-build" \
  "$app/lib/domain/fieldQuality.ts" "$app/lib/data/mappers.ts"
install -m 600 worker.mjs provider.py channel.mjs "$stage/"
RETURN_BUILD="$stage/domain-build" "$node" --test worker.test.mjs
"$HOME/village-tax/.venv/bin/python" -B provider_test.py
"$node" "$stage/worker.mjs" preview
/usr/bin/python3 - "$node" "$base" "$agent.new" "$job" <<'PY'
from pathlib import Path
import sys, plistlib
node,base,plist,label = sys.argv[1:]
job = dict(Label=label, ProgramArguments=[node,base+"/bin/worker.mjs","tick"],
    StartInterval=60,RunAtLoad=True,WorkingDirectory=base,
    EnvironmentVariables=dict(TZ="Asia/Seoul"),
    StandardOutPath=base+"/worker.log",StandardErrorPath=base+"/errors.log")
Path(plist).write_bytes(plistlib.dumps(job))
PY
plutil -lint "$agent.new"
if launchctl print "$domain/$job" >/dev/null 2>&1; then launchctl bootout "$domain/$job"; fi
if [ -d "$base/bin" ]; then mv "$base/bin" "$base/previous.$(date +%s)"; fi
mv "$stage" "$base/bin"
mv "$agent.new" "$agent"
launchctl bootstrap "$domain" "$agent"
launchctl print "$domain/$job" >/dev/null
