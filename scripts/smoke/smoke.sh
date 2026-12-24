#!/usr/bin/env bash
# Smoke test on an emulator: banner and insets, import two PDFs through the file input,
# open one on the music stand, turn pages, annotate, metronome, then a setlist.
set -u
APK="$1"; OUT="${2:-smoke-out}"
PKG=com.anuragstpl.stave
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT"
shot() { adb exec-out screencap -p > "$OUT/$1.png"; }
js() { python3 "$HERE/cdp.py" "$1" | tee -a "$OUT/js.log"; }
calm() {
  for _ in 1 2 3; do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml "$OUT/ui.xml" >/dev/null 2>&1
    if grep -q "isn't responding" "$OUT/ui.xml" 2>/dev/null; then
      xy=$(python3 -c "
import re,xml.etree.ElementTree as E
for n in E.parse('$OUT/ui.xml').getroot().iter('node'):
  if n.get('text')=='Wait':
    a=list(map(int,re.findall(r'\d+',n.get('bounds'))));print((a[0]+a[2])//2,(a[1]+a[3])//2);break")
      [ -n "$xy" ] && adb shell input tap $xy; sleep 2
    else return 0; fi
  done
}
B1=$(base64 -w0 "$HERE/ode-to-joy.pdf"); B2=$(base64 -w0 "$HERE/amazing-grace.pdf")
adb shell settings put global hide_error_dialogs 1   # no "isn't responding" dialogs over the test
adb shell settings put system screen_off_timeout 600000
adb shell svc power stayon true
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard || true
adb install -r -g "$APK"
sleep 45; calm
adb shell input keyevent KEYCODE_HOME; sleep 2; calm
adb shell am start -W -n "$PKG/.MainActivity"
sleep 15; calm; shot 01-library-empty
PID=$(adb shell pidof "$PKG" | tr -d '\r')
SOCK=$(adb shell cat /proc/net/unix | grep -o "webview_devtools_remote_$PID" | head -1)
echo "pid=$PID sock=$SOCK"
adb forward tcp:9222 "localabstract:$SOCK"; sleep 2
js "JSON.stringify({banner: getComputedStyle(document.documentElement).getPropertyValue('--banner'), top: getComputedStyle(document.documentElement).getPropertyValue('--top'), bottom: getComputedStyle(document.documentElement).getPropertyValue('--bottom')})"
js "(async()=>{const mk=(b,n)=>new File([Uint8Array.from(atob(b),c=>c.charCodeAt(0))],n,{type:'application/pdf'}); const dt=new DataTransfer(); dt.items.add(mk('$B1','Ode to Joy - Beethoven (D).pdf')); dt.items.add(mk('$B2','Amazing Grace - Newton (G).pdf')); const i=document.getElementById('file-pdf'); i.files=dt.files; i.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,9000)); return document.getElementById('songs').innerText.slice(0,300)})()"
sleep 2; shot 02-library-songs
js "(async()=>{document.querySelector('#songs .row button').click(); await new Promise(r=>setTimeout(r,6000)); return JSON.stringify({stand: !document.getElementById('screen-stand').hidden, song: document.getElementById('stand-song').innerText, label: document.getElementById('pg-label').innerText, canvases: document.querySelectorAll('#stage canvas.music').length})})()"
shot 03-stand
adb shell input swipe 900 1200 150 1200 150; sleep 3
js "document.getElementById('pg-label').innerText"
shot 04-page-turned
js "(async()=>{document.getElementById('screen-stand').classList.remove('chrome-off'); document.getElementById('btn-ink').click(); await new Promise(r=>setTimeout(r,800)); return 'inking='+document.getElementById('screen-stand').classList.contains('inking')})()"
adb shell input swipe 300 1000 800 1050 400; sleep 3
js "(async()=>{await new Promise(r=>setTimeout(r,500)); return 'marks drawn'})()"
shot 05-annotated
js "(async()=>{document.getElementById('ink-done').click(); document.getElementById('btn-metro').click(); document.getElementById('m-play').click(); await new Promise(r=>setTimeout(r,3000)); const v=document.getElementById('m-value').innerText; document.getElementById('m-play').click(); return 'bpm='+v})()"
shot 06-metronome
js "(async()=>{history.back(); await new Promise(r=>setTimeout(r,2500)); document.getElementById('tab-setlists').click(); return 'setlists'})()"
shot 07-setlists
adb logcat -d | grep -v AppsFilter | grep -iE "stave|mobilekit|Tauri|AndroidRuntime|chromium|FATAL|crash|died|ActivityManager|libc|DEBUG" | tail -600 > "$OUT/logcat.txt" 2>/dev/null || true
adb logcat -d -b crash > "$OUT/crash.txt" 2>/dev/null || true
ls -la "$OUT"
