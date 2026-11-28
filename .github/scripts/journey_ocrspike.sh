#!/usr/bin/env bash
# SPIKE: OCR on a synthetic image with the network OFF from before first launch.
set -u
adb(){ timeout 90 "$(command -v adb)" "$@"; }
PKG="${1:?package}"
OUT=evidence; mkdir -p "$OUT"; RES="$OUT/RESULTS.txt"; : > "$RES"
echo "APK_BYTES: $(stat -c %s app.apk)" | tee -a "$RES"
unzip -l app.apk | grep -iE "mlkit|text_recog|ocr|\.tflite|\.binarypb|\.mlmodel" | head -20 | tee -a "$RES"
adb install -r app.apk 2>&1 | tail -1 | tee -a "$RES"
adb shell cmd connectivity airplane-mode enable; adb shell svc wifi disable; adb shell svc data disable; sleep 5
if adb shell ping -c1 -W3 8.8.8.8 >/dev/null 2>&1; then echo "NETWORK: still reachable (offline UNCHECKED)" | tee -a "$RES"; else echo "NETWORK: unreachable during run (ping failed)" | tee -a "$RES"; fi
adb logcat -c
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
sleep 45
adb shell screencap -p /data/local/tmp/ocr.png && adb pull /data/local/tmp/ocr.png "$OUT/ocr.png" >/dev/null 2>&1
adb logcat -d > "$OUT/logcat.txt"
grep -E "LC-OCR" "$OUT/logcat.txt" | tee -a "$RES"
grep -q "FATAL EXCEPTION" "$OUT/logcat.txt" && echo "FAIL: fatal exception" | tee -a "$RES"
echo "SCOPE: emulator, synthetic image, network disabled" | tee -a "$RES"
