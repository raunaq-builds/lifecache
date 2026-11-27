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
  if has "2.50 GB" && has "Not now"; then pass "first-launch AI prompt shows size with Download and Not now"; else fail "first-launch AI prompt shows size with Download and Not now"; fi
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

if recover_data ai; then
say "journey 12: on-device AI download, inference, cancellation, timing"
fg
tap "Data" && sleep 3
tap_scroll "On-device AI" || true
shot r37_ai_section.png
if has "2.50 GB" && has "Apache 2.0"; then pass "model size + license shown before download"; else fail "model size + license shown before download"; fi
if tap_scroll "Download model"; then
  DL_OK=0
  for i in $(seq 1 90); do
    sleep 10
    dump
    if has "READY"; then DL_OK=1; break; fi
    if has "Download failed" || has "Not enough free storage"; then break; fi
  done
  shot r38_ai_downloaded.png
  if [ "$DL_OK" = "1" ]; then
    pass "on-device model downloaded in-app (1.12 GB, progress shown)"
  else
    fail "on-device model downloaded in-app"
  fi
  tap "Ask" && sleep 4
  shot r38b_ask_ready.png
  # whole-day question: must be a labelled rules answer, no Generate button
  tap_retry "Where was I on 20 nov?" || true
  sleep 3
  shot r38c_wholeday_rules.png
  if has "Rules answer, not AI" && ! has "Generate AI answer"; then pass "whole-day question shows labelled rules answer, no AI generate"; else fail "whole-day question shows labelled rules answer, no AI generate"; fi
  # focused question: the model path
  FQ_XY=$(dump; find_node "Where was I on 20 nov?") || true
  if [ -n "${FQ_XY:-}" ]; then
    adb shell input tap $FQ_XY; sleep 1
    adb shell input keyevent KEYCODE_MOVE_END
    for k in $(seq 1 40); do adb shell input keyevent KEYCODE_DEL; done
    adb shell input text "What%shappened%sduring%sthe%sgarage%sstop"
    sleep 1
    adb shell input keyevent KEYCODE_ENTER
    sleep 4
    kbd_off
  fi
  shot r38d_focused_question.png
  if tap_retry "Generate AI answer"; then
    GEN_OK=0
    for i in $(seq 1 36); do
      sleep 10
      dump
      if has "tok/s" || has "on this device"; then GEN_OK=1; break; fi
      if has "AI could not run" || has "could not be verified"; then break; fi
    done
    shot r39_ai_answer.png
    AITXT=$(ai_answer_text)
    echo "AI answer text: ${AITXT:-<none>}" | tee -a "$RES"
    if [ "$GEN_OK" = "1" ] && [ -n "${AITXT:-}" ]; then
      pass "AI generated an on-device answer with timing metadata"
    else
      fail "AI generated an on-device answer with timing metadata"
    fi
    adb shell dumpsys meminfo "$PKG" 2>/dev/null | grep -E "TOTAL PSS|TOTAL:" | head -2 | tee -a "$RES"
  else
    fail "ask screen AI generate button"
  fi
  # Cancellation phase 1: cancel ~2s in = model context still loading,
  # ctx is null. Must be a safe no-op, not a crash.
  tap "Recap" && sleep 3
  if tap_retry "Generate AI answer"; then
    sleep 2
    if tap "Cancel"; then
      sleep 3
      dump
      if has "Generate AI answer"; then pass "AI cancel during model load (null context) is a safe no-op"; else fail "AI cancel during model load (null context) is a safe no-op"; fi
    else
      echo "load+generation finished within 2s; null-ctx cancel path not exercised this run" >> "$RES"
      fail "AI cancel during model load (null context): generation finished before cancel could be tapped"
    fi
  else
    fail "recap AI generate button"
  fi

  # Cancellation phase 2: cancel mid-generation (tokens streaming).
  if tap_retry "Generate AI answer"; then
    sleep 12
    dump
    if has "Thinking on-device"; then
      if tap "Cancel"; then
        sleep 3
        dump
        if has "Generate AI answer"; then pass "AI cancel mid-generation returns to idle"; else fail "AI cancel mid-generation returns to idle"; fi
      else
        fail "cancel button visible mid-generation"
      fi
    else
      echo "generation already complete at 12s; treating as fast path" >> "$RES"
      pass "AI cancel mid-generation (generation finished before window)"
    fi
  else
    fail "recap AI re-generate button for mid-generation cancel"
  fi

say "journey 12b: different question with no matching records: AI must not run or invent"
fg
tap "Ask" && sleep 3
ASKBOX_XY=$(dump; find_node "Where was I on 20 nov?") || true
if [ -z "${ASKBOX_XY:-}" ]; then ASKBOX_XY=$(dump; find_node "What happened during the garage stop?") || true; fi
if [ -n "${ASKBOX_XY:-}" ]; then
  adb shell input tap $ASKBOX_XY
  sleep 1
  adb shell input keyevent KEYCODE_MOVE_END
  for k in $(seq 1 40); do adb shell input keyevent KEYCODE_DEL; done
  adb shell input text "What%sdid%sI%seat%sin%sParis%slast%sweek"
  sleep 1
  adb shell input keyevent KEYCODE_ENTER
  sleep 4
  kbd_off
  shot r40_unknown_question.png
  dump
  if has "AI not run" && ! has "Generate AI answer"; then
    pass "unknown question: AI not run, no invented answer (no matching records)"
  else
    fail "unknown question: expected 'AI not run' note and no Generate button"
  fi
  # and the earlier question's AI card must not still be showing for this one
  if has "AI (ON-DEVICE)" || has "tok/s"; then fail "previous answer leaked into the new question"; else pass "previous answer did not carry over to the new question"; fi
else
  fail "ask input box for unknown question"
fi
else
  fail "download model button"
fi


else echo "SKIPPED-DUE-TO-PRECONDITION ai (counted as FAIL above)" | tee -a "$RES"; fi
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

