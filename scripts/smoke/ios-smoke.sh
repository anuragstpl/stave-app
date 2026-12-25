#!/usr/bin/env bash
# iOS walkthrough on the iPhone simulator, made from smoke.sh (Smoke test on an emulator: banner and insets, import two PDFs through the file input,)
# Run by .github/workflows/ios-sim.yml: SMOKE_HEAD=ios-head.sh scripts/smoke/ios-smoke.sh <App.app> <out>
PKG=com.anuragstpl.stave
source "$(dirname "$0")/ios-head.sh"
HERE="$(cd "$(dirname "$0")" && pwd)"
B1=$(base64 < "$HERE/ode-to-joy.pdf" | tr -d '\n'); B2=$(base64 < "$HERE/amazing-grace.pdf" | tr -d '\n')
shot 01-library-empty
connect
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
finish
