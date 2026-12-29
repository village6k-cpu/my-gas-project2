#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
base="$HOME/Library/Application Support/Village/shift-followups"
label=com.village.shift-followups
agent="$HOME/Library/LaunchAgents/$label.plist"
node=${NODE_BIN:-/usr/local/bin/node}
domain="gui/$(id -u)"
export NODE_NO_WARNINGS=1
test -f "$base/settings.json" || { echo "비공개 근무표와 직원 매핑 설정이 필요합니다."; exit 1; }
"$node" --test followups.test.mjs desk.test.mjs
"$node" run.mjs preview "$base"
mkdir -p "$base/bin" "$HOME/Library/LaunchAgents"
chmod 700 "$base" "$base/bin"
chmod 600 "$base/settings.json"
for file in run.mjs policy.mjs sources.mjs desk.mjs; do
  install -m 600 "$file" "$base/bin/$file.new"
done
/usr/bin/python3 - "$node" "$base" "$agent.new" "$label" <<'PY'
import sys,json,plistlib,pathlib
node,base,agent,label=sys.argv[1:]
roster=json.loads((pathlib.Path(base)/"settings.json").read_text())["roster"]
hours=set()
for r in roster:
    for d in r["days"]:
        for hour,minute in [(r['start'],0),(r['start'],30),(r['end']-1,30),(r['end'],0)]:
            hours.add((d,hour,minute))
job=dict(Label=label,ProgramArguments=[node,base+"/bin/run.mjs","tick",base],
    RunAtLoad=True,StartInterval=60,StartCalendarInterval=[dict(Weekday=d,Hour=h,Minute=m) for d,h,m in sorted(hours)],
    StandardOutPath=base+"/worker.log",StandardErrorPath=base+"/errors.log",
    EnvironmentVariables=dict(NODE_NO_WARNINGS="1",TZ="Asia/Seoul"),WorkingDirectory=base)
pathlib.Path(agent).write_bytes(plistlib.dumps(job))
PY
plutil -lint "$agent.new"
if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label"
fi
for file in run.mjs policy.mjs sources.mjs desk.mjs; do
  mv "$base/bin/$file.new" "$base/bin/$file"
done
mv "$agent.new" "$agent"
launchctl bootstrap "$domain" "$agent"
launchctl print "$domain/$label" >/dev/null
"$node" "$base/bin/run.mjs" status "$base"
