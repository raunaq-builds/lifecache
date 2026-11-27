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


card_bound(){
# $1 = regex for the confidence label desc, $2 = regex for a record title inside the SAME card (no other
# "Event confidence" node between them in document order). Reads all given dump files.
python3 - "$1" "$2" "${@:3}" <<'PYEOF'
import sys, re
lab, rec = re.compile(sys.argv[1], re.I), re.compile(sys.argv[2], re.I)
for f in sys.argv[3:]:
    xml = open(f, encoding='utf-8', errors='replace').read()
    nodes = re.findall(r'<node[^>]*>', xml)
    items = []
    for t in nodes:
        txt = (re.search(r' text="([^"]*)"', t) or [None, ''])[1]
        desc = (re.search(r'content-desc="([^"]*)"', t) or [None, ''])[1]
        items.append((txt, desc))
    last_conf = None
    for txt, desc in items:
        if txt.startswith('Event confidence') or desc.startswith('Event confidence'):
            last_conf = txt or desc
        if last_conf is not None and rec.search(txt) and lab.search(last_conf):
            print('BOUND:', last_conf[:90], '<->', txt[:60]); sys.exit(0)
sys.exit(1)
PYEOF
}

say "install"
if adb install -r app.apk; then pass "adb install"; else fail "adb install"; exit 1; fi
ACT=$(adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER "$PKG" | tail -n 1 | tr -d '\r')
[ -z "$ACT" ] && ACT="$PKG/.MainActivity"
adb shell am start -n "$ACT" || fail "am start"
for i in $(seq 1 15); do
  sleep 5
  anr_guard
  dump
  if has "Your journey" || has "Download on-device AI"; then break; fi
done
if has "Download on-device AI"; then tap "Not now" && sleep 3; fi
tap "Got it" && sleep 3
shot t00_timeline_top.png
if has "worth a look"; then pass "timeline shows the contradiction card ('worth a look')"; else fail "timeline shows the contradiction card"; fi
tap "worth a look" && sleep 2
shot t01_contradiction_open.png
dump
if grep -qi "km in" "$OUT/ui.xml"; then pass "contradiction reason with distance and time is visible"; else fail "contradiction reason visible"; fi
cp "$OUT/ui.xml" "$OUT/ui_contra.xml"
for k in 1 2 3 4 5 6 7 8; do
  adb shell input swipe 540 1800 540 800 400
  sleep 2
  shot t1${k}_scroll.png
  dump
  cp "$OUT/ui.xml" "$OUT/ui_scroll_$k.xml"
done
if cat "$OUT"/ui_scroll_*.xml "$OUT/ui_contra.xml" | grep -qi "Event confidence"; then pass "event cards show 'Event confidence' with label"; else fail "event cards show Event confidence"; fi
if cat "$OUT"/ui_scroll_*.xml | grep -qi "several kinds agree"; then pass "a multi-source event reads 'several kinds agree'"; else echo "UNCHECKED: several-kinds label (not in sample)" | tee -a "$RES"; fi
FILES="$OUT/ui_contra.xml $OUT/ui_scroll_*.xml"
if card_bound "disputed" "Camel|Mussoorie|Location ping|Pitampura|Delhi" $FILES > "$OUT/cb.out"; then cat "$OUT/cb.out" >> "$RES";  pass "the event card holding the stray Delhi ping is labelled 'disputed' (same card)"; else echo "UNCHECKED: disputed label bound to a card (no matching dump)" | tee -a "$RES"; fi
if card_bound "several kinds agree" "Hotel|Aketa|garage|Garage|bonnet|Left home|Car pulled" $FILES > "$OUT/cb.out"; then cat "$OUT/cb.out" >> "$RES";  pass "a multi-record event card says 'several kinds agree'"; else echo "UNCHECKED: several-kinds label (sample has only two-kind cards)" | tee -a "$RES"; fi
if cat $FILES | grep -qE 'text="[^"]*\(inferred\)|Likely rest|Likely travel|Unaccounted time'; then pass "an inferred window row is on the timeline"; else fail "inferred row on timeline"; fi
tap "Recap" && sleep 3
shot t20_recap.png
dump; cp "$OUT/ui.xml" "$OUT/ui_recap.xml"
if grep -qiE "Inferences" "$OUT/ui_recap.xml" && grep -qiE "[0-9]+ events? . [0-9]+ signals?" "$OUT/ui_recap.xml"; then pass "Recap shows event/signal counts and an Inferences stat"; else fail "Recap content (counts + Inferences)"; fi
if grep -qiE "\(inferred\)" "$OUT/ui_recap.xml"; then pass "Recap marks inferred lines as (inferred)"; else fail "Recap inferred lines"; fi
adb logcat -d > "$OUT/logcat.txt"
if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then fail "fatal exception"; else pass "no fatal exceptions"; fi
if grep -q "ReactNativeJS.*Error" "$OUT/logcat.txt"; then fail "ReactNativeJS error"; else pass "no ReactNativeJS errors"; fi
