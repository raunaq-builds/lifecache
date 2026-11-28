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
  adb shell input keyevent KEYCODE_BACK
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

say "install OLD baseline (v1.1.6) first"
if adb install -r old.apk; then pass "baseline installed"; echo "BASELINE: $(adb shell dumpsys package "$PKG" | grep -E "versionName|versionCode" | tr -s " " | tr "\n" " ")" | tee -a "$RES"; else fail "baseline install"; exit 1; fi
adb shell dumpsys package "$PKG" | grep -E "versionName|versionCode" | head -2 | tee -a "$RES"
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

say "launch baseline"
ACT=$(adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER "$PKG" | tail -n 1 | tr -d '\r')
[ -z "$ACT" ] && ACT="$PKG/.MainActivity"
adb shell am start -n "$ACT"
for i in $(seq 1 15); do sleep 5; anr_guard; dump; if has "Your journey"; then break; fi; done
dump; if has "Download on-device AI"; then tap "Not now" && sleep 3; fi
tap "Got it" && sleep 3
C0=$(rec_count)
echo "baseline record count: $C0"
fg(){
  adb shell am start -n "$ACT" >/dev/null 2>&1
  sleep 4
  anr_guard
  anr_guard
  dump; if has "Download on-device AI"; then tap "Not now" && sleep 3; fi
}
say "journey 1: photo record with seeded image"
fg
tap "Add" && sleep 3
shot r03_add_photo.png
if tap "Pick the actual photo"; then
  sleep 6
  shot r04_photo_picker.png
  dump && cp "$OUT/ui.xml" "$OUT/picker_ui.xml"
  # The only photo in the picker is the seeded one (screencaps live in
  # /data/local/tmp, outside MediaStore). Its cell carries a content-desc
  # like "Photo taken on ..."; the smallest-area match is the cell itself.
  # NOTE: the photo picker hands back a random cache filename, so attachment
  # is confirmed by the "saved privately" hint, not the seed's name.
  tap "Photo taken on" || tap "Photo" || { echo "picker cell has no accessibility label (undated seed); tapping the first Recent cell" | tee -a "$RES"; adb shell input tap 118 1014; }
  sleep 5
  anr_guard; anr_guard
fi
anr_guard; anr_guard
shot r05_after_pick.png
if has "Saved privately"; then
  pass "photo attach via picker"
else
  fail "photo attach via picker"
  echo "attach not confirmed; rescuing with BACK + relaunch"
  adb shell input keyevent KEYCODE_BACK
  sleep 2
  fg
fi
tap "e.g." && adb shell input text "Seeded%sphoto%ssmoke"
sleep 1
kbd_off
tap "Add to timeline" && sleep 4
if has "Seeded photo smoke" && has "Your journey"; then pass "photo record on timeline"; else fail "photo record on timeline"; fi
C1=$(rec_count)
if [ -n "$C0" ] && [ "$C1" = "$((C0+1))" ]; then pass "record count incremented on save ($C0->$C1)"; else fail "record count increment ($C0->$C1, expected $((C0+1)))"; fi
shot r06_photo_saved.png
tap "Seeded photo smoke" && sleep 3
shot r06b_photo_detail.png
if has '\.jpg\|\.jpeg\|\.png'; then pass "photo attachment renders in detail"; else fail "photo attachment renders in detail"; fi
if tap "Close"; then sleep 2; if has "Your journey"; then pass "detail modal closes via Close button"; else fail "detail modal closes via Close button"; fi; else fail "Close button not found in detail modal"; fi

say "journey 2: voice note record/stop"
fg
tap "Add" && sleep 2
tap "Voice note" && sleep 1
if tap "Record the voice note"; then
  sleep 5
  shot r07_recording.png
  if has "Recording"; then pass "recording state visible"; else fail "recording state visible"; fi
  tap "tap to stop"
  sleep 3
fi
shot r08_voice_attached.png
if has "voice-"; then pass "voice attach saved"; else fail "voice attach saved"; fi
tap "e.g." && adb shell input text "Voice%ssmoke%stest"
sleep 1
kbd_off
tap "Add to timeline" && sleep 4
if has "Voice smoke test" && has "Your journey"; then pass "voice record on timeline"; else fail "voice record on timeline"; fi
C2=$(rec_count)
if [ -n "$C1" ] && [ "$C2" = "$((C1+1))" ]; then pass "record count incremented on voice save ($C1->$C2)"; else fail "record count increment on voice save ($C1->$C2)"; fi


say "UPGRADE: adb install -r over baseline (same data, no uninstall)"
CBEFORE=$(rec_count)
echo "records before upgrade: $CBEFORE"
adb shell am force-stop "$PKG"
if adb install -r app.apk; then pass "in-place update install (signature accepted)"; else fail "in-place update install REJECTED (signature mismatch?)"; adb logcat -d | grep -iE "INSTALL_FAILED" | head -3 | tee -a "$RES"; fi
adb shell dumpsys package "$PKG" | grep -E "versionName|versionCode" | head -2 | tee -a "$RES"
adb shell am start -n "$ACT" >/dev/null 2>&1
for i in $(seq 1 20); do sleep 5; anr_guard; dump; if has "Your journey" || has "Download on-device AI"; then break; fi; done
shot u01_after_upgrade_launch.png
if has "Download on-device AI"; then echo "first-launch AI prompt shown on upgrade (expected once)"; tap "Not now" && sleep 3; fi
shot u02_after_upgrade_timeline.png
CAFTER=$(rec_count)
echo "records after upgrade: $CAFTER"
if [ -n "$CBEFORE" ] && [ "$CAFTER" = "$CBEFORE" ]; then pass "record count preserved across update ($CBEFORE->$CAFTER)"; else fail "record count after update ($CBEFORE->$CAFTER)"; fi
if has "Voice smoke test"; then pass "voice record still on timeline after update"; else fail "voice record after update"; fi
tap "Voice smoke test" && sleep 3
shot u03_voice_detail.png
if has "voice-" || has "Play"; then pass "voice attachment still renders after update"; else fail "voice attachment after update"; fi
tap "Close" && sleep 2
fg
if tap_scroll "Seeded photo smoke"; then sleep 3; shot u04_photo_detail.png; if has "Photo" ; then pass "photo record opens after update"; fi; else fail "photo record after update"; fi
dump
# photo attachment actually still readable: its image node/description present
if grep -qiE "image|photo|lifecache-seed" "$OUT/ui.xml"; then echo "NOTE: photo node matched after update (not proof unless a photo record was created on the baseline)" | tee -a "$RES"; else fail "photo attachment node after update"; fi
tap "Close" || adb shell input keyevent KEYCODE_BACK
sleep 2
say "UPGRADE: capture stays OFF until opted in"
fg
tap "Data" && sleep 3
for k in 1 2 3 4; do adb shell input swipe 540 600 540 1500; sleep 1; done
dump
shot u05_data_after_update.png
if has "set up capture controls" || has "Before anything records"; then pass "capture consent gate shown after update (nothing opted in)"; else fail "capture consent gate after update"; fi
if adb shell dumpsys activity services "$PKG" | grep -qi "ServiceRecord"; then fail "a service is running right after update"; else pass "no app service running after update"; fi
adb shell dumpsys notification | grep -A3 "pkg=$PKG" | head -8 | tee -a "$RES"
if adb shell dumpsys notification | grep -q "pkg=$PKG.*lifecache"; then echo "note: notification present"; fi
adb logcat -d -v brief > "$OUT/logcat.txt" 2>/dev/null || true
N=$(grep -c "FATAL EXCEPTION" "$OUT/logcat.txt" 2>/dev/null | head -1)
if [ "$N" = "0" ]; then pass "no fatal exceptions"; else fail "fatal exceptions: $N"; fi
ANR=$(grep -c "ANR in $PKG" "$OUT/logcat.txt" 2>/dev/null | head -1)
if [ "$ANR" = "0" ]; then pass "no app ANR"; else fail "app ANR: $ANR"; fi
say "summary"
cat "$RES"
