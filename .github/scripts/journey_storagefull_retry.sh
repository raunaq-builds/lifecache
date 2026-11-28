#!/usr/bin/env bash
# LifeCache storage-full journey: fills the emulator data partition, saves a record,
# asserts the persistent save-failure banner, frees space, asserts recovery and durability.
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
APKSHA=$(sha256sum app.apk | cut -c1-64); echo "APK_SHA256_UNDER_TEST: $APKSHA" | tee -a "$RES"
fg(){ adb shell am start -n "$ACT" >/dev/null 2>&1; sleep 4; anr_guard; }
add_note(){
  fg; tap "Add" && sleep 3
  tap "e.g. Photo" && adb shell input text "$1"; sleep 1; kbd_off; dump; if grep -q "$(echo "$1" | sed "s/%s/ /g")" "$OUT/ui.xml" && ! grep -q "A title is needed" "$OUT/ui.xml"; then echo "add_note: title typed into the title field for $1" | tee -a "$RES"; else echo "add_note: TITLE NOT CONFIRMED for $1" | tee -a "$RES"; fi
  tap "Add to timeline" && sleep 5
  # the save is only real once the form closed and the timeline shows; retry the tap once if still on the form
  if has "Add a record"; then echo "add_note: still on the form, retrying the save tap" | tee -a "$RES"; tap "Add to timeline" && sleep 5; fi
  if has "Add a record"; then echo "add_note: FORM STILL OPEN for $1 (save did not happen)" | tee -a "$RES"; fi
}
BANNER="could not save your latest"

say "baseline: no banner on a healthy phone"
if has "$BANNER"; then fail "banner shown on a healthy phone"; else pass "no save-failure banner when storage is healthy"; fi
add_note "Healthy%sNote%sA"
if has "Healthy Note A"; then pass "healthy save shows record"; else fail "healthy save shows record"; fi
D0=$(rec_count); echo "count after healthy save: $D0" | tee -a "$RES"

say "fill the data partition"
adb root >/dev/null 2>&1; sleep 3
echo "df before:"; adb shell df /data | tee -a "$RES"
for i in $(seq 1 40); do
  out=$(adb shell "dd if=/dev/zero of=/data/local/tmp/fill$i bs=1M 2>&1" | tail -1); echo "dd $i: $out" | tail -1
  case "$out" in *"No space"*|*"error"*) break;; esac
  adb shell "df /data | tail -1" | awk '{print $4}' | grep -qE '^[0-9]{1,3}$' && break
done
echo "df after fill:"; adb shell df /data | tee -a "$RES"
add_note "Full%sNote%sB"
shot f01_after_full_save.png
if has "Full Note B"; then pass "record still visible in-memory after failed write"; else fail "record still visible in-memory after failed write"; fi
dump; cp "$OUT/ui.xml" "$OUT/ui_full.xml"
if grep -qi "$BANNER" "$OUT/ui_full.xml"; then pass "BANNER shown after storage-full save"; else fail "BANNER not shown after storage-full save (UNCHECKED whether the write really failed; see df above)"; fi
D1=$(rec_count); echo "count while failing: $D1" | tee -a "$RES"
say "banner must persist while storage stays full"
tap "Timeline" && sleep 3
if has "$BANNER"; then pass "banner still present after navigating (not dismissed by itself)"; else fail "banner vanished while storage still full"; fi

say "retry while the disk is STILL full: the banner must stay"
tap "Try saving again" && sleep 4
shot f01b_retry_while_full.png
if has "$BANNER"; then pass "banner stays after Try saving again while storage is still full"; else fail "banner vanished although storage is still full"; fi
say "free the space; recover ONLY via the Try saving again button (no new record)"
adb shell 'rm -f /data/local/tmp/fill*'; sleep 3
echo "df after free:"; adb shell df /data | tee -a "$RES"
CB=$(rec_count); echo "count before retry: $CB" | tee -a "$RES"
if has "Try saving again"; then pass "Try saving again button is visible with the failure banner"; else fail "Try saving again button not visible"; fi
tap "Try saving again" && sleep 4
shot f02_after_retry.png
if has "$BANNER"; then fail "banner still shown after Try saving again with space freed"; else pass "banner cleared by Try saving again (no new record created)"; fi
CA=$(rec_count); echo "count after retry: $CA" | tee -a "$RES"
if [ "$CA" = "$CB" ]; then pass "retry created no extra record ($CB -> $CA)"; else fail "retry changed the record count ($CB -> $CA)"; fi
say "durability: kill and reopen"
adb shell am force-stop "$PKG"; sleep 2
adb shell am start -n "$ACT" >/dev/null 2>&1
for i in $(seq 1 12); do sleep 5; anr_guard; dump; if has "Your journey"; then break; fi; done
shot f03_after_reopen.png
dump; cp "$OUT/ui.xml" "$OUT/ui_re.xml"
for k in 1 2 3; do adb shell input swipe 540 1800 540 800 400; sleep 2; dump; cat "$OUT/ui.xml" >> "$OUT/ui_re.xml"; done
for nm in "Healthy Note A" "Full Note B"; do
  if grep -q "$nm" "$OUT/ui_re.xml"; then echo "RESULT: '$nm' present after reopen" | tee -a "$RES"; else echo "RESULT: '$nm' ABSENT after reopen" | tee -a "$RES"; fi
done
if grep -q "Full Note B" "$OUT/ui_re.xml"; then pass "note saved during failure is durable after the Try saving again action and a restart"; else fail "failed-write record NOT durable after retry and restart"; fi
adb logcat -d > "$OUT/logcat.txt"
if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then fail "fatal exception"; else pass "no fatal exceptions"; fi
echo "SCOPE: emulator, synthetic notes, forced by filling /data. Not a real phone." | tee -a "$RES"
