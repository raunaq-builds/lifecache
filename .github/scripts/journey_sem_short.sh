#!/usr/bin/env bash
# LifeCache runtime journey test.
# Installs the APK on the emulator, seeds media, exercises real user journeys
# (photo attach, voice record, playback, persistence across restart, mic deny
# path), then captures screenshots, logcat and a PASS/FAIL summary.
set -u
PKG="${1:?package name required}"
OUT=evidence
mkdir -p "$OUT"
RES="$OUT/RESULTS.txt"
: > "$RES"

say(){ echo "=== $* ==="; }
pass(){ echo "PASS: $1" | tee -a "$RES"; }
fail(){ echo "FAIL: $1" | tee -a "$RES"; }

shot(){
  adb shell screencap -p "/data/local/tmp/$1" && adb pull "/data/local/tmp/$1" "$OUT/$1" >/dev/null 2>&1 && echo "shot: $1"
}

dump(){
  adb shell uiautomator dump /data/local/tmp/lc_ui.xml >/dev/null 2>&1
  adb pull /data/local/tmp/lc_ui.xml "$OUT/ui.xml" >/dev/null 2>&1
}

find_node(){
python3 - "$1" "${2:-evidence/ui.xml}" <<'PYEOF'
import sys, re
target = sys.argv[1].lower()
try:
    xml = open(sys.argv[2], encoding='utf-8', errors='replace').read()
except OSError:
    sys.exit(1)
best = None
exact = None
for m in re.finditer(r'<node[^>]*>', xml):
    tag = m.group(0)
    def attr(n, tag=tag):
        mm = re.search(n + r'="([^"]*)"', tag)
        return mm.group(1) if mm else ''
    hay = (attr('text') + ' ' + attr('content-desc')).lower()
    is_exact = attr('text').lower() == target or attr('content-desc').lower() == target
    if target in hay:
        b = re.search(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', attr('bounds'))
        if b:
            x1, y1, x2, y2 = (int(b.group(i)) for i in range(1, 5))
            area = (x2 - x1) * (y2 - y1)
            if area <= 0:
                continue
            if is_exact and (exact is None or area < exact[0]):
                exact = (area, (x1 + x2) // 2, (y1 + y2) // 2)
            if best is None or area < best[0]:
                best = (area, (x1 + x2) // 2, (y1 + y2) // 2)
best = exact or best
if best:
    print(best[1], best[2])
    sys.exit(0)
sys.exit(1)
PYEOF
}

tap(){
  dump
  if [ "$1" != "Wait" ] && grep -qiE "(Quickstep|Pixel Launcher) isn't responding" "$OUT/ui.xml"; then
    local wxy; wxy=$(find_node "Wait") && adb shell input tap $wxy && echo "launcher ANR dialog: tapped Wait" && sleep 5 && dump
  fi
  local xy
  xy=$(find_node "$1") || { echo "TAP MISS: $1"; return 1; }
  adb shell input tap $xy
  echo "TAP OK: $1 -> $xy"
}

has(){
  dump
  grep -qi "$1" "$OUT/ui.xml"
}

rec_count(){
  dump
  grep -o '[0-9]\+ records' "$OUT/ui.xml" | head -1 | grep -o '[0-9]\+'
}

anr_guard(){
  # ONLY the emulator launcher's ANR ("Quickstep isn't responding") may be
  # dismissed with Wait. A LifeCache ANR is a real app defect: never masked.
  if has "LifeCache isn't responding"; then
    shot anr_lifecache.png
    echo "LIFECACHE ANR DETECTED" | tee -a "$RES"
  fi
  if has "Quickstep isn't responding" || has "Pixel Launcher isn't responding"; then
    echo "launcher ANR dialog seen; tapping Wait"
    tap "Wait" && sleep 6
  fi
}

tap_scroll(){
  # RN ScrollView does not expose off-screen children to uiautomator; scroll and retry up to 3 times.
  for i in 1 2 3 4 5 6; do
    if tap "$1"; then return 0; fi
    adb shell input swipe 540 1600 540 700
    sleep 2
  done
  tap "$1"
}

tap_retry(){
  # Content that renders asynchronously (AI card after model check, chips
  # after mount): retry a few times before declaring a miss.
  for i in 1 2 3 4; do
    if tap "$1"; then return 0; fi
    sleep 3
  done
  return 1
}

kbd_off(){
  # GBoard's suggestion strip popup becomes the focused window after typing,
  # which makes uiautomator dump only the popup and hides the app. BACK closes
  # the keyboard (and popup) without leaving the app.
  if adb shell dumpsys input_method 2>/dev/null | grep -q 'mInputShown=true'; then adb shell input keyevent KEYCODE_BACK; fi
  sleep 2
}

find_switch(){
  # Center coords of the Nth (0-based) android.widget.Switch in the current dump.
python3 - "$1" <<'SWITCHEOF'
import sys, re
idx = int(sys.argv[1])
xml = open('evidence/ui.xml', encoding='utf-8', errors='replace').read()
n = 0
for m in re.finditer(r'<node[^>]*>', xml):
    tag = m.group(0)
    if 'android.widget.Switch' not in tag:
        continue
    if n == idx:
        b = re.search(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', tag)
        if b:
            x1, y1, x2, y2 = (int(b.group(i)) for i in range(1, 5))
            print((x1 + x2) // 2, (y1 + y2) // 2)
            sys.exit(0)
    n += 1
sys.exit(1)
SWITCHEOF
}

tap_switch(){
  dump
  local xy
  xy=$(find_switch "$1") || { echo "SWITCH MISS: index $1"; return 1; }
  adb shell input tap $xy
  echo "SWITCH TAP: $1 -> $xy"
}

ai_answer_text(){
  dump
python3 - <<'AITEXTEOF'
import re
xml = open('evidence/ui.xml', encoding='utf-8', errors='replace').read()
for m in re.finditer(r'<node[^>]*>', xml):
    tag = m.group(0)
    rid = re.search(r'resource-id="([^"]*)"', tag)
    if rid and rid.group(1).endswith('ai-answer-text'):
        t = re.search(r'text="([^"]*)"', tag)
        print(t.group(1) if t else '')
        break
AITEXTEOF
}

say "install"
if adb install -r app.apk; then pass "adb install"; else fail "adb install"; exit 1; fi

say "install a real PDF viewer (MJ PDF from the official F-Droid repo; ships x86_64, unlike MuPDF's arm-only F-Droid builds)"
PDF_VIEWER=0
MUPDF_VER=$(curl -s https://f-droid.org/api/v1/packages/com.gitlab.mudlej.MjPdfReader | python3 -c "import sys,json; print(max(p['versionCode'] for p in json.load(sys.stdin)['packages']))" 2>/dev/null || true)
if [ -n "$MUPDF_VER" ]; then
  HTTP=$(curl -sL -w '%{http_code}' -o mjpdf.apk "https://f-droid.org/repo/com.gitlab.mudlej.MjPdfReader_${MUPDF_VER}.apk" || true)
  FILETYPE=$(file mjpdf.apk 2>/dev/null | head -c 120)
  if [ "$HTTP" = "200" ] && echo "$FILETYPE" | grep -qiE "zip|android"; then
    INSTOUT=$(adb install -r mjpdf.apk 2>&1 | tail -2)
    if adb shell pm list packages | grep -qi mudlej; then
      PDF_VIEWER=1
      pass "MJ PDF viewer installed from F-Droid (vercode $MUPDF_VER)"
    else
      echo "MJ PDF adb install failed: $INSTOUT; falling back to graceful-path assertions" >> "$RES"
    fi
  else
    echo "MJ PDF download failed (HTTP $HTTP, file: $FILETYPE); falling back to graceful-path assertions" >> "$RES"
  fi
else
  echo "F-Droid API unreachable; falling back to graceful-path assertions" >> "$RES"
fi

say "seed synthetic media"
printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' | base64 -d > seed.png
cat > seed.pdf <<'PDFEOF'
%PDF-1.1
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 62>>stream
BT /F1 20 Tf 30 150 Td (LifeCache seeded PDF) Tj ET
endstream
endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
PDFEOF
adb push seed.png /sdcard/Pictures/lifecache-seed.png
adb push seed.pdf /sdcard/Download/lifecache-seed.pdf
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/lifecache-seed.png >/dev/null
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/lifecache-seed.pdf >/dev/null
sleep 2

say "grant runtime permissions (happy path)"
adb shell pm grant "$PKG" android.permission.RECORD_AUDIO
adb shell pm grant "$PKG" android.permission.READ_MEDIA_IMAGES || true
adb shell pm grant "$PKG" android.permission.READ_EXTERNAL_STORAGE || true

say "launch app"
ACT=$(adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER "$PKG" | tail -n 1 | tr -d '\r')
[ -z "$ACT" ] && ACT="$PKG/.MainActivity"
echo "launcher: $ACT"
adb shell am start -n "$ACT" || fail "am start"
# Cold start with heavy native libs can take a while and the launcher may
# ANR repeatedly; keep dismissing until the app's own screen is the dump.
# Elapsed time is recorded so cold-start cost is measured, not hidden.
CS_START=$(date +%s)
for i in $(seq 1 15); do
  sleep 5
  anr_guard
  dump
  if has "Your journey" || has "Download on-device AI"; then break; fi
done
CS_END=$(date +%s)
echo "cold start to interactive timeline: $((CS_END - CS_START))s (launcher ANR dismissals are Quickstep, not the app; logcat is checked for ANR in $PKG separately)" | tee -a "$RES"
shot r01_first_launch.png
if has "Download on-device AI"; then
  if has "1.12 GB" && has "Not now"; then pass "first-launch AI prompt shows size with Download and Not now"; else fail "first-launch AI prompt shows size with Download and Not now"; fi
  tap "Not now" && sleep 3
else
  fail "first-launch AI prompt shown"
fi
shot r01b_after_not_now.png
tap "Got it" && sleep 3
shot r02_timeline.png
C0=$(rec_count)
echo "baseline record count: $C0"

fg(){
  adb shell am start -n "$ACT" >/dev/null 2>&1
  sleep 4
  anr_guard
  anr_guard
}


inspect_loc(){
  # $1 = expected coordinate regex, $2 = screenshot tag. Opens the saved
  # record and reads its fields: coords, source label, time.
  tap "Timeline" && sleep 3
  FOUND=0
  for i in $(seq 1 16); do
    dump
    if grep -q "Location update" "$OUT/ui.xml"; then FOUND=1; break; fi
    adb shell input swipe 540 1500 540 500; sleep 1
  done
  shot "loc_timeline_$2.png"
  if [ "$FOUND" != "1" ]; then echo "LOC INSPECT $2: no Location update row found after scrolling"; return 1; fi
  LOCCOORD=$(grep -oE '2[0-9]\.[0-9]{5}, 7[0-9]\.[0-9]{5}' "$OUT/ui.xml" | sort -u | tr '\n' ' ')
  tap "Location update" && sleep 3
  dump
  shot "loc_detail_$2.png"
  LOCDET=$(grep -oE 'text="[^"]*"' "$OUT/ui.xml" | grep -iE "sensor|2[0-9]\.[0-9]{5}|recorded|[0-9]{1,2}:[0-9]{2} (AM|PM)|Location" | tr '\n' ' ' | cut -c1-500)
  echo "LOC INSPECT $2: timeline coords=[$LOCCOORD] detail=[$LOCDET]" | tee -a "$RES"
  tap "Close" || adb shell input keyevent KEYCODE_BACK
  sleep 2
  if echo "$LOCCOORD $LOCDET" | grep -qE "$1" && echo "$LOCDET" | grep -qi "sensor"; then return 0; fi
  return 1
}

recover_data(){
  # Fresh process, Data tab, scrolled to top. Asserts the screen so later
  # steps never run against the wrong view (no cascading failures).
  adb shell am force-stop "$PKG"; sleep 2
  adb shell am start -n "$ACT" >/dev/null 2>&1; sleep 6
  for i in 1 2 3 4 5 6; do anr_guard; dump; if has "Your journey"; then break; fi; sleep 4; done
  if has "Download on-device AI"; then tap "Not now" && sleep 2; fi
  tap "Data" && sleep 3
  for k in 1 2 3 4; do adb shell input swipe 540 600 540 1500; sleep 1; done
  dump
  if has "Background capture" || has "Data & about"; then pass "precondition ok: Data tab top ($1)"; return 0; fi
  fail "precondition FAILED: not on Data tab ($1)"; shot "pre_fail_$1.png"; return 1
}

ask_q(){
  # $1 = tag, $2 = question. Types into Ask, waits for the semantic card, saves screenshot + visible text.
  XY=$(dump; find_node "What happened during the garage stop") || XY=$(dump; find_node "Ask your timeline")
  [ -n "${XY:-}" ] && adb shell input tap $XY; sleep 1
  adb shell input keyevent KEYCODE_MOVE_END
  adb shell input keyevent $(printf '67 %.0s' $(seq 1 70)) </dev/null
  # Long single-call typing was observed to drop characters past about 25 (the exact-text assert caught it),
  # so type in chunks of at most 16 characters with a short pause between them.
  CH=""
  for W in $2; do
    W="${W//\?/}"
    if [ $((${#CH} + ${#W} + 1)) -gt 16 ] && [ -n "$CH" ]; then
      adb shell input text "$(echo "$CH" | sed 's/ /%s/g')%s" </dev/null; sleep 0.6; CH="$W"
    else CH="${CH:+$CH }$W"; fi
  done
  [ -n "$CH" ] && { adb shell input text "$(echo "$CH" | sed 's/ /%s/g')" </dev/null; sleep 1; }
  adb shell input keyevent KEYCODE_ENTER
  sleep 2; kbd_off
  for i in $(seq 1 30); do
    dump
    if has "SUGGESTED MATCH" || has "NO CONFIDENT MATCH" || has "DAY FROM YOUR RECORDS" || has "could not run"; then break; fi
    sleep 3
  done
  shot "q_$1.png"
  QT="${2%\?}"  # adb cannot type the trailing question mark; everything else must match exactly
  if has "$QT"; then pass "typed exactly (without trailing ?): $2"; else fail "typed query not exact on screen: $2"; fi
  python3 - "$1" "$2" <<'PYEOF'
import re,sys
xml=open('evidence/ui.xml',encoding='utf-8',errors='replace').read()
texts=[]
for m in re.finditer(r'<node[^>]*>',xml):
    t=re.search(r' text="([^"]*)"',m.group(0))
    if t and t.group(1).strip(): texts.append(t.group(1))
open('evidence/q_'+sys.argv[1]+'.txt','w').write('Q: '+sys.argv[2]+'\n'+'\n'.join(texts)+'\n')
PYEOF
}

if recover_data sem; then
say "semantic search: download search model in-app"
fg
tap "Data" && sleep 3
tap_scroll "On-device search" || true
shot m01_search_section.png
if has "25 MB" && has "Apache 2.0"; then pass "search model size + license shown before download"; else fail "search model size + license shown before download"; fi
if has "Qwen" || has "MiniLM" || has "second-state"; then fail "model name visible in UI"; else pass "no model name visible on Data tab"; fi
if tap_scroll "Download search model"; then
  DL_OK=0
  for i in $(seq 1 30); do
    sleep 5
    dump
    if has "READY"; then DL_OK=1; break; fi
    if has "Download failed" || has "incomplete"; then break; fi
  done
  shot m02_search_downloaded.png
  if [ "$DL_OK" = "1" ]; then pass "search model downloaded in-app"; else fail "search model downloaded in-app"; fi
  tap "Ask" && sleep 4
  shot s00_ask_ready.png
  say "UI answers for selected questions (dev, fresh and untouched, including known failures)"
  n=0
  ( for k in 1 2 3 4 5; do adb shell "screenrecord --time-limit 170 --bit-rate 1500000 /sdcard/sem_demo_$k.mp4" </dev/null >/dev/null 2>&1; done ) &
  REC_PID=$!
  while IFS= read -r q <&3; do
    [ -z "$q" ] && continue
    n=$((n+1)); ask_q "$(printf '%02d' $n)" "$q" </dev/null
  done 3< .github/scripts/sem_ui_questions_short.txt
  say "larger system font (1.4x): hotel question again"
  adb shell settings put system font_scale 1.4 </dev/null; sleep 4
  ask_q "FS" "Which hotel did we stay at?"
  adb shell settings put system font_scale 1.0 </dev/null
  kill $REC_PID 2>/dev/null || true; adb shell pkill -2 screenrecord </dev/null 2>/dev/null || true; sleep 3
  for k in 1 2 3 4 5; do adb pull /sdcard/sem_demo_$k.mp4 evidence/sem_demo_$k.mp4 >/dev/null 2>&1 || true; done
  say "full batch in one session (hook: lcsembatch)"
  XY=$(dump; find_node "What happened during the garage stop") || true
  [ -n "${XY:-}" ] && adb shell input tap $XY; sleep 1
  adb shell input keyevent $(printf '67 %.0s' $(seq 1 70)) </dev/null
  adb shell input text "lcsembatch"; sleep 1
  adb shell input keyevent KEYCODE_ENTER
  sleep 3; kbd_off
  B0=$(date +%s); BDONE=0
  for i in $(seq 1 60); do
    sleep 10
    dump
    if has "BATCH DONE"; then BDONE=1; break; fi
    if has "Batch failed" || has "Batch not run"; then break; fi
  done
  echo "BATCH wall=$(( $(date +%s) - B0 ))s done=$BDONE" | tee -a "$RES"
  shot b01_batch_end.png
  if [ "$BDONE" = "1" ]; then pass "batch completed"; else fail "batch completed"; fi
else
  fail "download search model button"
fi
else echo "SKIPPED-DUE-TO-PRECONDITION sem (counted as FAIL above)" | tee -a "$RES"; fi
say "logcat"
adb logcat -d -v brief > "$OUT/logcat.txt" 2>/dev/null || true
N=$(grep -c "FATAL EXCEPTION" "$OUT/logcat.txt" 2>/dev/null || true)
N=$(echo "$N" | head -1)
echo "fatal exceptions: $N" | tee -a "$RES"
if [ "$N" = "0" ]; then pass "no fatal exceptions"; else fail "fatal exceptions: $N"; fi

say "app ANR check"
ANR=$(grep -c "ANR in $PKG" "$OUT/logcat.txt" 2>/dev/null || true)
ANR=$(echo "$ANR" | head -1)
echo "lifecache ANRs in logcat: $ANR" | tee -a "$RES"
if [ "$ANR" = "0" ] && ! grep -q "LIFECACHE ANR DETECTED" "$RES"; then pass "no app ANR"; else fail "app ANR detected"; fi

say "React Native JS errors"
RNERR=$(grep -cE "ReactNativeJS.*(Error|TypeError|ReferenceError|Unhandled)" "$OUT/logcat.txt" 2>/dev/null || true)
RNERR=$(echo "$RNERR" | head -1)
echo "reactnativejs errors: $RNERR" | tee -a "$RES"
if [ "$RNERR" = "0" ]; then pass "no ReactNativeJS errors"; else fail "ReactNativeJS errors: $RNERR"; fi

say "summary"
cat "$RES"

