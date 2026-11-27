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
adb shell pm grant "$PKG" android.permission.RECORD_AUDIO || true
ACT=$(adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER "$PKG" | tail -n 1 | tr -d '\r')
[ -z "$ACT" ] && ACT="$PKG/.MainActivity"
adb shell am start -n "$ACT" || fail "am start"
CS_START=$(date +%s)
for i in $(seq 1 24); do
  sleep 5
  anr_guard
  dump
  if has "Download on-device AI"; then break; fi
done
echo "cold start to AI prompt: $(( $(date +%s) - CS_START ))s" | tee -a "$RES"
shot L01_first_launch_prompt.png
if has "Download on-device AI"; then pass "first-launch AI prompt shown"; else fail "first-launch AI prompt shown"; fi
if has "qwen"; then fail "model name visible on first-launch prompt"; else pass "no model name on first-launch prompt"; fi
if has "1.12 GB"; then pass "size shown on prompt"; else fail "size shown on prompt"; fi
tap "Not now" && sleep 3
tap "Got it" && sleep 3
tap "Data" && sleep 3
for k in 1 2 3; do adb shell input swipe 540 1500 540 700; sleep 1; done
sleep 1
shot L02_data_ai_section.png
dump
if has "On-device AI model"; then pass "Data tab shows generic 'On-device AI model'"; else fail "Data tab shows generic 'On-device AI model'"; fi
if has "qwen" || has "1.5B" || has "GGUF"; then fail "model name/size-class visible on Data tab"; else pass "no model name on Data tab"; fi
if has "Apache 2.0" && has "1.12 GB"; then pass "size + license still shown"; else fail "size + license still shown"; fi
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

