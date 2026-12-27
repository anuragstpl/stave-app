#!/usr/bin/env bash
# Launches the release simulator build on an iPhone and an iPad simulator, in portrait and then
# landscape, checks it keeps running, and copies any crash report (.ips) for the app.
# Usage: scripts/ios-crash-check.sh [output-dir]
set -uo pipefail
OUT="${1:-out}"; mkdir -p "$OUT"
BUNDLE=$(python3 -c "import json;print(json.load(open('src-tauri/tauri.conf.json'))['identifier'])")
APP=$(find src-tauri/gen/apple/build -maxdepth 5 -type d -name "*.app" 2>/dev/null | head -1)
[ -z "$APP" ] && { echo "FAIL: no .app"; exit 1; }
EXE=$(/usr/libexec/PlistBuddy -c "Print :CFBundleExecutable" "$APP/Info.plist")
echo "app: $APP ($EXE)" | tee "$OUT/summary.txt"
/usr/libexec/PlistBuddy -c "Print" "$APP/Info.plist" | grep -A8 -E "UISupportedInterfaceOrientations|UIDeviceFamily" > "$OUT/orientations.txt" || true
lipo -info "$APP/$EXE" >> "$OUT/summary.txt" 2>&1
pick() {  # $1 = iPhone | iPad
  xcrun simctl list devices available -j | python3 -c "
import json,sys
d=json.load(sys.stdin)['devices']
rts=sorted([r for r in d if 'iOS' in r], reverse=True)
want={'iPhone':('Pro Max','Pro',''),'iPad':('iPad Air','iPad Pro','iPad')}['$1']
for w in want:
    for r in rts:
        for dev in d[r]:
            if dev['name'].startswith('$1') and w in dev['name']:
                print(dev['udid']); sys.exit()"
}
running() {
  local jobs; jobs=$(xcrun simctl spawn "$1" launchctl list 2>/dev/null)
  [[ "$jobs" == *"UIKitApplication:$BUNDLE"* ]] && return 0
  pgrep -f "$1/.*/$EXE.app/$EXE" > /dev/null 2>&1
}
rotate() {  # best effort: Simulator's Rotate Left menu shortcut
  osascript -e 'tell application "Simulator" to activate' \
    -e 'delay 1' -e 'tell application "System Events" to key code 123 using command down' >/dev/null 2>&1 || echo "  (rotate not available)"
}
for KIND in iPhone iPad; do
  UDID=$(pick $KIND); [ -z "$UDID" ] && { echo "$KIND: no simulator" | tee -a "$OUT/summary.txt"; continue; }
  NAME=$(xcrun simctl list devices | grep "$UDID" | sed 's/ (.*//' | xargs)
  echo "== $KIND: $NAME" | tee -a "$OUT/summary.txt"
  xcrun simctl boot "$UDID" 2>/dev/null || true
  xcrun simctl bootstatus "$UDID" -b > /dev/null 2>&1
  open -a Simulator --args -CurrentDeviceUDID "$UDID" 2>/dev/null || true
  sleep 5
  xcrun simctl uninstall "$UDID" "$BUNDLE" 2>/dev/null || true
  xcrun simctl install "$UDID" "$APP" || { echo "  install failed" | tee -a "$OUT/summary.txt"; continue; }
  touch /tmp/start-$KIND
  xcrun simctl launch "$UDID" "$BUNDLE" >> "$OUT/launch-$KIND.txt" 2>&1
  ok=0; for i in $(seq 1 12); do sleep 5; if running "$UDID"; then ok=1; break; fi; done
  sleep 20
  xcrun simctl io "$UDID" screenshot "$OUT/$KIND-1-portrait.png" >/dev/null 2>&1
  if running "$UDID"; then echo "  portrait: running after launch" | tee -a "$OUT/summary.txt"; else echo "  portrait: NOT RUNNING (up=$ok)" | tee -a "$OUT/summary.txt"; fi
  rotate; sleep 12
  xcrun simctl io "$UDID" screenshot "$OUT/$KIND-2-landscape.png" >/dev/null 2>&1
  if running "$UDID"; then echo "  after rotating: running" | tee -a "$OUT/summary.txt"; else echo "  after rotating: NOT RUNNING" | tee -a "$OUT/summary.txt"; fi
  rotate; sleep 8
  # relaunch while rotated
  xcrun simctl terminate "$UDID" "$BUNDLE" 2>/dev/null; sleep 2
  xcrun simctl launch "$UDID" "$BUNDLE" >> "$OUT/launch-$KIND.txt" 2>&1; sleep 25
  xcrun simctl io "$UDID" screenshot "$OUT/$KIND-3-relaunch.png" >/dev/null 2>&1
  if running "$UDID"; then echo "  relaunch: running" | tee -a "$OUT/summary.txt"; else echo "  relaunch: NOT RUNNING" | tee -a "$OUT/summary.txt"; fi
  xcrun simctl spawn "$UDID" log show --last 3m --style compact --predicate "process == \"$EXE\" OR eventMessage CONTAINS \"$BUNDLE\"" > "$OUT/log-$KIND.txt" 2>/dev/null || true
  find ~/Library/Logs/DiagnosticReports -newer /tmp/start-$KIND \( -name "*$EXE*" -o -name "*.ips" \) -print 2>/dev/null | while read -r f; do
    grep -q "$EXE" "$f" 2>/dev/null && cp "$f" "$OUT/crash-$KIND-$(basename "$f")" && echo "  CRASH REPORT: $(basename "$f")" | tee -a "$OUT/summary.txt"
  done
  xcrun simctl shutdown "$UDID" 2>/dev/null || true
done
cat "$OUT/summary.txt"
