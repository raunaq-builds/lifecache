#!/usr/bin/env bash
# LifeCache headless-path journey: forced job run while the app process is dead (am kill) and, as a contrast, after force-stop.
# Proves the task body runs and imports without UI. Does NOT prove the OS schedules it on a real phone.
set -u
adb(){ timeout 90 "$(command -v adb)" "$@"; }
PKG="${1:?package name required}"
set -u
# Bound every adb call: one hung call must not stall the whole job.
adb(){ timeout 90 "$(command -v adb)" "$@"; }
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
  # Fresh or nothing: a failed dump must never leave the previous screen's XML to be asserted on.
  rm -f "$OUT/ui.xml"; adb shell rm -f /data/local/tmp/lc_ui.xml >/dev/null 2>&1
  adb shell uiautomator dump /data/local/tmp/lc_ui.xml >/dev/null 2>&1
  adb pull /data/local/tmp/lc_ui.xml "$OUT/ui.xml" >/dev/null 2>&1 || echo "DUMP FAILED $(date +%T)" | tee -a "$OUT/RESULTS.txt"
  # The emulator's own System UI can ANR on a 2-core runner. That is an emulator-process
  # problem, not the app: press Wait and dump again (at most 3 times). A LifeCache ANR is never dismissed.
  local n=0
  while [ $n -lt 3 ] && grep -qi "System UI isn't responding" "$OUT/ui.xml" 2>/dev/null; do
    n=$((n+1)); echo "emulator System UI ANR dialog seen; tapping Wait ($n)" | tee -a "$OUT/RESULTS.txt"
    local w; w=$(find_node "Wait") && adb shell input tap $w; sleep 6
    rm -f "$OUT/ui.xml"; adb shell uiautomator dump /data/local/tmp/lc_ui.xml >/dev/null 2>&1; adb pull /data/local/tmp/lc_ui.xml "$OUT/ui.xml" >/dev/null 2>&1
  done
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
  if [ "$1" != "Wait" ] && grep -qiE "(Quickstep|Pixel Launcher|System UI) isn't responding" "$OUT/ui.xml"; then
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
  if has "Quickstep isn't responding" || has "Pixel Launcher isn't responding" || has "System UI isn't responding"; then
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
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS || true
if adb shell dumpsys package "$PKG" | grep -q "android.permission.WRITE_CALENDAR"; then echo "NOTE: manifest declares WRITE_CALENDAR (expo-calendar requests read+write together); app code only calls read APIs" | tee -a "$RES"; else echo "NOTE: manifest does not declare WRITE_CALENDAR" | tee -a "$RES"; fi

say "launch"
ACT=$(adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER "$PKG" | tail -n 1 | tr -d '\r')
[ -z "$ACT" ] && ACT="$PKG/.MainActivity"
adb shell am start -n "$ACT" || fail "am start"
for i in $(seq 1 15); do sleep 5; anr_guard; dump; if has "Your journey" || has "Download on-device AI"; then break; fi; done
if has "Download on-device AI"; then tap "Not now" && sleep 3; fi
tap "Got it" && sleep 3
shot c00_timeline_before.png
C0=$(rec_count); echo "baseline record count: $C0"
if has "LCTEST"; then fail "photo records visible BEFORE the user turned photo scan on"; else pass "nothing from the photo library appears before opt-in"; fi

say "Data tab: consent, then New photos toggle"
tap "Data" && sleep 3
tap_scroll "I understand" && sleep 3
tap_scroll "New photos" || true
if tap_switch 2; then sleep 4; else fail "photo switch found"; fi
shot p02a_permission_prompt.png
dump
if grep -qiE "access photos|photos and videos|access .* media" "$OUT/ui.xml"; then pass "the real Android media permission prompt appears"; else echo "UNCHECKED: media prompt text not matched (may be pre-granted)" | tee -a "$RES"; fi
for n in 1 2 3; do if tap "ALLOW"; then echo "permission dialog $n: tapped ALLOW"; sleep 5; else break; fi; done; sleep 6
say "now add a real JPEG with EXIF GPS and a Screenshots-album PNG (synthetic test files)"
adb push .github/fixtures/LCTEST_gps_photo.jpg /sdcard/Pictures/LCTEST_gps_photo.jpg
adb shell mkdir -p /sdcard/Pictures/Screenshots
adb push .github/fixtures/Screenshot_LCTEST.png /sdcard/Pictures/Screenshots/Screenshot_LCTEST.png
# adb push keeps the source mtime (repo checkout time, before the toggle); a freshly saved file has mtime = now
adb shell touch /sdcard/Pictures/LCTEST_gps_photo.jpg /sdcard/Pictures/Screenshots/Screenshot_LCTEST.png
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/LCTEST_gps_photo.jpg >/dev/null
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/Screenshots/Screenshot_LCTEST.png >/dev/null
sleep 4
echo "MEDIASTORE query (fixtures indexed?):" | tee -a "$RES"
adb shell "content query --uri content://media/external/images/media --projection _display_name:date_added:date_taken:relative_path" | tr -d '\r' | grep -E "LCTEST" | tee -a "$RES" || echo "MEDIASTORE: no LCTEST rows" | tee -a "$RES"
MS=$(adb shell "content query --uri content://media/external/images/media --projection _display_name" | tr -d '\r' | grep -c LCTEST || true)
echo "MEDIASTORE fixture rows: $MS" | tee -a "$RES"
echo "MEDIASTORE rows before date_taken set:" | tee -a "$RES"
adb shell "content query --uri content://media/external/images/media --projection _id:_display_name:date_added:datetaken --where \"_display_name LIKE 'LCTEST%' OR _display_name LIKE 'Screenshot_LCTEST%'\"" 2>&1 | tr -d '\r' | head -8 | tee -a "$RES"
# Real new photos carry date_taken = capture time (now). The app filters and sorts on date_taken
# (expo-media-library), so give the pushed fixtures a date_taken of now, like a fresh capture.
NOWMS=$(( $(date +%s) * 1000 ))
for ID in $(adb shell "content query --uri content://media/external/images/media --projection _id:_display_name" | tr -d '\r' | grep LCTEST | sed -n 's/.*_id=\([0-9]*\),.*/\1/p'); do
  NAME=$(adb shell "content query --uri content://media/external/images/media/$ID --projection _display_name" | tr -d '\r' | sed -n 's/.*_display_name=//p')
  case "$NAME" in
    Screenshot_LCTEST*) echo "screenshot fixture kept UNDATED (date_taken set to NULL on purpose)" | tee -a "$RES"
      adb shell "content update --uri content://media/external/images/media/$ID --bind datetaken:n:" 2>&1 | tee -a "$RES" || true ;;
    *) adb shell "content update --uri content://media/external/images/media/$ID --bind datetaken:l:$NOWMS" 2>&1 | tee -a "$RES" || true ;;
  esac
done
echo "MEDIASTORE rows after date_taken set:" | tee -a "$RES"
adb shell "content query --uri content://media/external/images/media --projection _id:_display_name:datetaken --where \"_display_name LIKE 'LCTEST%' OR _display_name LIKE 'Screenshot_LCTEST%'\"" 2>&1 | tr -d '\r' | head -8 | tee -a "$RES"
sleep 3

dump; if has "Scan now"; then :; else adb shell input swipe 540 1500 540 900; sleep 2; fi
tap "Scan now" && sleep 10
shot p02_photos_on.png
dump
cp "$OUT/ui.xml" "$OUT/ui_photos_on.xml"
if grep -qE "2 new photo" "$OUT/ui_photos_on.xml"; then pass "scan reports exactly 2 new photos"; else echo "SCAN MESSAGE (not matched): $(grep -o 'text="[^"]*photo[^"]*"' "$OUT/ui_photos_on.xml" | head -3)" | tee -a "$RES"; fail "scan reports exactly 2 new photos"; fi
tap "Timeline" && sleep 3
C2=$(rec_count)
if [ -n "$C0" ] && [ "$C2" = "$((C0+2))" ]; then pass "record count rose by exactly 2 ($C0 -> $C2)"; else fail "record count should rise by 2 ($C0 -> $C2)"; fi
for k in 0 1 2 3 4 5 6; do
  dump; cp "$OUT/ui.xml" "$OUT/ui_p_$k.xml"; shot p1${k}_timeline.png
  adb shell input swipe 540 1800 540 800 400; sleep 2
done
if cat "$OUT"/ui_p_*.xml | grep -q "LCTEST_gps_photo"; then pass "record named LCTEST_gps_photo.jpg shown (presence only; GPS extraction is NOT asserted)"; else fail "JPEG record shown"; fi
if cat "$OUT"/ui_p_*.xml | grep -q "Screenshot_LCTEST"; then pass "Screenshots-album PNG shown as a record"; else fail "screenshot record shown"; fi
say "headless: registered jobs for the app"
adb shell dumpsys jobscheduler > "$OUT/jobscheduler_all.txt" 2>&1
grep -n "$PKG" "$OUT/jobscheduler_all.txt" | head -20 | tee -a "$RES"
JOBIDS=$(grep -oE "JOB #[^/]*/[0-9]+: [^ ]+ $PKG|JOB #u0a[0-9]+/[0-9]+" "$OUT/jobscheduler_all.txt" | head -0; adb shell dumpsys jobscheduler | awk -v p="$PKG" '/JOB #/ && index($0,p){print}' | sed -n 's/.*JOB #[^\/]*\/\([0-9]*\).*/\1/p' | sort -u)
echo "job ids for $PKG: $JOBIDS" | tee -a "$RES"
echo "non-system JOB lines in the pre-kill listing (u0a = app uids):" | tee -a "$RES"; grep -n "JOB #u0a" "$OUT/jobscheduler_all.txt" | head -20 | tee -a "$RES"
adb logcat -d | grep "LC-HEADLESS registration" | tail -2 | tee -a "$RES"
if [ -n "$JOBIDS" ]; then pass "app has scheduled job(s) after photo toggle ON: $JOBIDS"; else fail "no scheduled job registered for the app"; fi

kill_and_add(){
  # $1 = kill mode (kill|stop), $2 = fixture suffix
  adb shell input keyevent KEYCODE_HOME; sleep 2
  if [ "$1" = "stop" ]; then adb shell am force-stop "$PKG"; else adb shell am kill "$PKG"; fi
  sleep 3
  if adb shell pidof "$PKG" | grep -q '[0-9]'; then echo "process STILL ALIVE after $1" | tee -a "$RES"; else echo "process dead after $1 (pidof empty)" | tee -a "$RES"; fi
  adb logcat -c
  F="/sdcard/Pictures/Screenshots/Screenshot_LCTEST_$2.png"
  adb push .github/fixtures/Screenshot_LCTEST.png "$F"; adb shell touch "$F"
  adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file://$F" >/dev/null; sleep 4
  NOWMS=$(( $(date +%s) * 1000 ))
  ID=$(adb shell "content query --uri content://media/external/images/media --projection _id:_display_name" | tr -d '\r' | grep "Screenshot_LCTEST_$2" | sed -n 's/.*_id=\([0-9]*\),.*/\1/p' | head -1)
  [ -n "$ID" ] && adb shell "content update --uri content://media/external/images/media/$ID --bind datetaken:n:" >/dev/null 2>&1
  for J in $JOBIDS; do adb shell cmd jobscheduler run -f "$PKG" "$J" 2>&1 | tee -a "$RES"; done
  sleep 25
  adb logcat -d > "$OUT/logcat_$1.txt"
  grep "LC-HEADLESS" "$OUT/logcat_$1.txt" | tee -a "$RES"
  adb shell pidof "$PKG" | grep -q '[0-9]' && echo "process alive after job run (OS started it for the job)" | tee -a "$RES" || echo "process NOT running after job run" | tee -a "$RES"
}

say "variant 1: am kill (process death, app NOT force-stopped), then forced job run, UI never opened"
kill_and_add kill K1
if grep -q "LC-HEADLESS photo-scan scanned=true added=1" "$OUT/logcat_kill.txt"; then pass "forced job ran the scan headless and imported 1 new file with the UI closed (forced run, not OS scheduling)"; else fail "no headless import seen after forced job (see logcat_kill.txt)"; fi

say "variant 2 (contrast): force-stop, then forced job run"
kill_and_add stop K2
if grep -q "LC-HEADLESS photo-scan scanned=true added=1" "$OUT/logcat_stop.txt"; then echo "RESULT: after force-stop the forced job STILL ran (unexpected)" | tee -a "$RES"; else echo "RESULT: after force-stop no headless scan ran (expected: Android blocks jobs until the user opens the app)" | tee -a "$RES"; fi

say "open the app: both files must be present exactly once"
adb shell am start -n "$ACT" >/dev/null 2>&1
for i in $(seq 1 12); do sleep 5; anr_guard; dump; if has "Your journey"; then break; fi; done
sleep 12
C4=$(rec_count); shot h01_after_open.png
echo "records before variants: $C2, after open: $C4" | tee -a "$RES"
for k in 0 1 2 3 4; do dump; cp "$OUT/ui.xml" "$OUT/ui_h_$k.xml"; adb shell input swipe 540 1800 540 800 400; sleep 2; done
for nm in K1 K2; do c=$(cat "$OUT"/ui_h_*.xml | grep -o "Screenshot_LCTEST_$nm" | sort -u | wc -l); echo "RESULT: Screenshot_LCTEST_$nm present=$c (found after the app was OPENED, so this is the app-open scan)" | tee -a "$RES"; done
if grep -q "^PASS: forced job ran the scan headless" "$RES"; then
  echo "SCOPE: emulator, adb-forced job run. Shows the task body imported with the UI closed; does NOT prove the OS schedules it, nor real-phone timing." | tee -a "$RES"
else
  echo "SCOPE: headless import was NOT shown in this run. Any record seen after the final app open came from the app-open scan, not a background task." | tee -a "$RES"
fi
adb logcat -d > "$OUT/logcat.txt"
if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then fail "fatal exception"; else pass "no fatal exceptions"; fi
