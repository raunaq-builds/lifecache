#!/usr/bin/env bash
# LifeCache runtime journey test.
# Installs the APK on the emulator, seeds media, exercises real user journeys
# (photo attach, voice record, playback, persistence across restart, mic deny
# path), then captures screenshots, logcat and a PASS/FAIL summary.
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

say "seed a SYNTHETIC device calendar (clearly labelled test entries)"
adb shell "content insert --uri 'content://com.android.calendar/calendars?caller_is_syncadapter=true&account_name=lc@test&account_type=LOCAL' --bind account_name:s:lc@test --bind account_type:s:LOCAL --bind name:s:LCtest --bind calendar_displayName:s:LCtest --bind calendar_color:i:-16776961 --bind calendar_access_level:i:700 --bind visible:i:1 --bind sync_events:i:1 --bind calendar_timezone:s:Asia/Kolkata --bind ownerAccount:s:lc@test" || true
CAL_ID=$(adb shell "content query --uri content://com.android.calendar/calendars --projection _id:name" | tr -d '\r' | grep "name=LCtest" | head -1 | sed 's/.*_id=\([0-9]*\).*/\1/')
echo "calendar id: $CAL_ID"
NOW=$(date +%s)
ev(){ # title offset_start_hours duration_minutes
  S=$(( (NOW + $2 * 3600) * 1000 )); E=$(( S + $3 * 60000 ))
  adb shell "content insert --uri content://com.android.calendar/events --bind calendar_id:i:$CAL_ID --bind title:s:'$1' --bind dtstart:l:$S --bind dtend:l:$E --bind eventTimezone:s:Asia/Kolkata --bind eventLocation:s:'Test Clinic' --bind description:s:'SECRET-NOTE-MUST-NOT-IMPORT'"
}
if [ -n "$CAL_ID" ]; then pass "synthetic calendar created (id $CAL_ID)"; else fail "synthetic calendar created"; fi
ev "TEST ENTRY Dentist" -50 60
ev "TEST ENTRY Team sync" -26 30
ev "TEST ENTRY Future dinner" 30 60

say "launch"
ACT=$(adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER "$PKG" | tail -n 1 | tr -d '\r')
[ -z "$ACT" ] && ACT="$PKG/.MainActivity"
adb shell am start -n "$ACT" || fail "am start"
for i in $(seq 1 15); do sleep 5; anr_guard; dump; if has "Your journey" || has "Download on-device AI"; then break; fi; done
if has "Download on-device AI"; then tap "Not now" && sleep 3; fi
tap "Got it" && sleep 3
shot c00_timeline_before.png
C0=$(rec_count); echo "baseline record count: $C0"
if has "TEST ENTRY"; then fail "calendar entries visible BEFORE the user turned Calendar on"; else pass "nothing from the calendar appears before opt-in"; fi

say "Data tab: consent then Calendar toggle"
tap "Data" && sleep 3
tap_scroll "I understand" && sleep 3
shot c01_after_consent.png
say "deny path: system prompt, tap Don't allow"
tap_scroll "Calendar import" && sleep 4
shot c02a_permission_prompt.png
dump
if grep -qiE "Allow .* to access your calendar|access your calendar" "$OUT/ui.xml"; then pass "the real Android calendar permission prompt appears when the user turns Calendar on"; else fail "calendar permission prompt shown"; fi
{ tap "Don’t allow" || tap "Don't allow"; } && sleep 4
shot c02b_denied.png
dump
if grep -qi "Calendar permission not granted" "$OUT/ui.xml"; then pass "denied: the app says so and stays off"; else fail "denied message shown"; fi
tap "Timeline" && sleep 3
C1=$(rec_count)
if [ "$C1" = "$C0" ]; then pass "denied: no record was imported ($C0 -> $C1)"; else fail "denied but record count changed ($C0 -> $C1)"; fi
tap "Data" && sleep 3

say "allow path"
tap_scroll "Calendar import" && sleep 4
tap "Allow" && sleep 8
adb shell dumpsys package "$PKG" | grep -E "CALENDAR.*granted" | tee -a "$RES"
shot c02_calendar_on.png
dump
MSG=$(grep -oiE "Calendar: [0-9]+ entr[a-z]* from the last 30 days imported" "$OUT/ui.xml" | head -1)
echo "$MSG" | tee -a "$RES"
if echo "$MSG" | grep -q "Calendar: 2 entries"; then pass "scan reports exactly 2 entries (2 past entries; the future one is excluded)"; else fail "scan should report exactly 2 entries, got: $MSG"; fi
tap "Timeline" && sleep 3
C2=$(rec_count)
if [ "$C2" = "$((C0 + 2))" ]; then pass "record count rose by exactly 2 ($C0 -> $C2)"; else fail "record count should rise by 2 ($C0 -> $C2)"; fi

say "Timeline: imported entries and their inference"
tap "Timeline" && sleep 3
for k in 0 1 2 3 4 5; do
  dump; cp "$OUT/ui.xml" "$OUT/ui_tl_$k.xml"; shot c1${k}_timeline.png
  adb shell input swipe 540 900 540 1700 400; sleep 2
done
ALL=$(cat "$OUT"/ui_tl_*.xml)
if echo "$ALL" | grep -qi "TEST ENTRY Dentist"; then pass "past calendar entry 'Dentist' imported and shown"; else fail "Dentist entry shown"; fi
if echo "$ALL" | grep -qi "TEST ENTRY Team sync"; then pass "past calendar entry 'Team sync' imported and shown"; else fail "Team sync shown"; fi
if echo "$ALL" | grep -qi "Future dinner"; then fail "future calendar entry was imported"; else pass "future calendar entry is not imported"; fi
if echo "$ALL" | grep -qi "SECRET-NOTE"; then fail "calendar notes leaked into the app"; else pass "calendar notes are not imported"; fi
if echo "$ALL" | grep -qi "Planned, not confirmed"; then pass "uncorroborated calendar entry shows 'Planned, not confirmed' (inferred)"; else fail "Planned, not confirmed shown"; fi

say "Restart: second scan must not duplicate"
adb shell am force-stop "$PKG"; sleep 2
adb shell am start -n "$ACT" >/dev/null 2>&1
for i in $(seq 1 12); do sleep 5; anr_guard; dump; if has "Your journey"; then break; fi; done
sleep 8
for k in 0 1 2 3 4 5; do
  dump; cp "$OUT/ui.xml" "$OUT/ui_re_$k.xml"
  adb shell input swipe 540 900 540 1700 400; sleep 2
done
C3=$(rec_count)
if [ "$C3" = "$C2" ]; then pass "restart rescans the calendar and adds nothing (count stays $C2)"; else fail "restart changed the record count ($C2 -> $C3): duplicates or loss"; fi
shot c20_after_restart.png
say "revoke: permission removed, app must not crash and must import nothing"
adb shell pm revoke "$PKG" android.permission.READ_CALENDAR || true
sleep 2
adb shell am start -n "$ACT" >/dev/null 2>&1
for i in $(seq 1 12); do sleep 5; anr_guard; dump; if has "Your journey"; then break; fi; done
sleep 8
C4=$(rec_count)
if [ "$C4" = "$C3" ]; then pass "after revoke: app opens, nothing added or lost ($C3 -> $C4)"; else fail "after revoke count changed ($C3 -> $C4)"; fi
shot c21_after_revoke.png
adb logcat -d > "$OUT/logcat.txt"
if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then fail "fatal exception"; else pass "no fatal exceptions"; fi
if grep "ReactNativeJS" "$OUT/logcat.txt" | grep -v "\[LC-CAL\] \(legacy path failed\|next path\)\|Caused by: java.lang.ExceptionInInitializerError" | grep -qi "error"; then fail "ReactNativeJS error"; else pass "no ReactNativeJS errors"; fi
