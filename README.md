# LifeCache

Personal experience reconstruction, on-device. A pre-hackathon prototype
exploring the SpectoV SNH'26 App Development challenge **SNH-AD-05
(LifeCache)**.

> Built ahead of the official SNH'26 build window (Dec 1-6, 2026) as an
> exploration prototype. **Not a contest submission.**

## What it does

LifeCache turns scattered personal records - photos, screenshots, voice
notes, locations, calendar entries, messages, documents, app activity -
into a calm, readable reconstruction of your days:

- **Timeline** - your journey grouped into events, with inferred windows
  (rest, unlogged travel, unaccounted time) shown as intervals, always
  visually separated from real records.
- **Recap** - a rule-based summary of any day: events, places, distance,
  evidence/inference split.
- **Ask** - deterministic date + keyword questions over your own stored
  records ("what happened last friday", "garage"). No language model, no
  cloud: if nothing matches, it says so.
- **Add / Edit / Delete** - every record is real input and becomes evidence
  everywhere. Import JSON (validated, 500 records per import, bad rows
  reported), export everything, reset the sample journey, or clear all.
- **Honesty layer** - evidence and inference never mix. Contradictions
  (physically impossible travel, overlapping calendar commitments) are
  flagged for review, never silently resolved. Confidence percentages are
  labeled heuristics: `src %` = source reliability, `inf %` = inference
  strength. Neither is verified fact.

Everything is stored on-device (AsyncStorage). No account, no cloud, no
tracking.

## Stack

- Expo SDK 58 / React Native 0.88 / TypeScript (strict)
- Deterministic engine: clustering (time-gap + location-proximity),
  gap inference (overnight rest, travel legs, unaccounted windows),
  contradiction detection (impossible travel > 250 km/h, calendar
  overlap), rule-based recap and query.
- Animations: React Native `Animated`, honoring the OS reduced-motion
  setting.

## Run it

```bash
npm install
npx expo start          # Expo Go / dev build
npx expo export --platform web   # static web build (same codebase)
```

Android APK: built with EAS (`eas.json` profile `apk`,
`npx eas-cli build -p android --profile apk`).

## Tests

```bash
npx tsx --test src/engine/__tests__/*.test.ts   # 45 tests
npx tsc --noEmit                                 # strict, clean
```

Covers: clustering splits/merges, overnight-rest and travel inference,
impossible-travel and calendar-overlap contradictions (including
plausible-speed false-positive check), chronological day merging,
recap line ordering, date/keyword queries, empty-dataset honesty,
store CRUD persistence across restart, corrupted-storage recovery,
and import validation (bad JSON, schema, size bound), timezone-safe
day grouping (DST, travel, midnight), open-error classification.

## Runtime verification (Android emulator, GitHub Actions)

`.github/workflows/android-runtime-check.yml` installs the release APK on
an API-level emulator and drives real user journeys with uiautomator:
photo pick from the system picker, voice record/stop/playback, document
pick/cancel/open (a real third-party PDF viewer, MJ PDF from F-Droid, is
installed first; the handoff is verified by window focus plus a
rendered-page screenshot), edit, delete, export, clear/reset, JSON import
via the paste box, font-scale 1.3 layout checks, mic-permission deny,
record-count assertions, persistence across force-stop, gesture and
3-button navigation, 150-event monkey, logcat scans. Latest result:
38/38 checks pass in a single run, 0 fatal exceptions, 0 app ANRs,
0 React Native JS errors, with screenshots archived as run artifacts.

## Demo data

First launch seeds a 3-day Delhi-Dehradun road trip (with a car
breakdown and a deliberately contradictory stray location ping) so every
feature is visible immediately. Reset or clear it from the Data tab.

## Honest limits

- **On-device AI (v1.2.0):** Ask and Recap can run a real language model
  fully on the device: Qwen2.5-1.5B-Instruct (Q4_K_M GGUF, 1.12 GB,
  Apache 2.0, downloaded on demand from the official Qwen HuggingFace
  repo - nothing is bundled in the APK and it can be deleted any time).
  AI answers are generated only from the records passed to the model and
  are labeled "AI (on-device)"; the deterministic rules engine remains
  the labeled fallback. Quality is that of a small model: good at
  restating its records, not a general assistant. Generation speed and
  memory use depend on the phone; low-RAM devices may fail to load the
  model, in which case the app falls back to rules and says so.
- **Background capture (v1.2.0):** location recording and new-photo
  import run only after in-app consent plus the matching Android system
  permissions, with per-source toggles and a pause-all that actually
  stops the background tasks. While capture is active a persistent
  notification shows the real status with Pause / Resume / Open controls.
  Background operation is best-effort: Android battery savers and some
  OEM skins can stop the service, and the app shows the stopped state
  instead of pretending. Auto-restart after reboot is attempted but not
  guaranteed. Continuous mic/camera capture is not implemented in this
  milestone.
- Photo scan imports new photos' metadata (name, time, GPS when present)
  as records labeled source "sensor"; the image files stay in the
  library. Background re-scan cadence is decided by the OS.
- Verified on an Android emulator, not a physical device. Voice notes use
  the emulator's virtual mic: the record/attach/playback path is proven,
  real-world audio quality is not. Gesture navigation is verified via the
  AOSP gestural overlay. Import is verified by entering JSON into the
  paste box through injected input events, not an actual clipboard
  gesture.
- The export is records-only JSON: attachment metadata travels, the photo,
  voice and document files do not. Clearing records deletes those files
  permanently, and the export cannot bring them back. Re-importing an
  export restores the record fields and reports how many attachment
  references were skipped.
- The app never uploads records to a server: there is no account, no
  backend, no analytics, and the AI model runs locally. Android cloud
  backup is disabled in the manifest (`allowBackup=false`). Deliberate
  actions share selected data as indicated: export copies records-only
  JSON to the clipboard, and opening an attachment hands that one file to
  a viewer app you choose. OS-level device migration tools that copy
  whole apps between phones are outside the app's control.

## AI tooling disclosure

Built with an AI assistant (Instinct) doing design and implementation
under human direction, per SNH'26 rules allowing AI tools with
disclosure.
