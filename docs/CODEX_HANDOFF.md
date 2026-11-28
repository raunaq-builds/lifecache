# LifeCache: technical handoff for the next engineer or AI

Date: 28 Nov 2026. Read `docs/PROJECT_REPORT.md` first for the story. This file is the working reference. It contains no secrets. Anything not verified says UNCHECKED.

## 0. Ground rules inherited from the owner
- The repo is private. Keep it private. No public hosting, no public repo, no new paid service, no billing. Paid GitHub minutes were refused permanently.
- Never ship a debug-signed APK. Every installable build must be signed with the existing release keystore so it upgrades over the delivered build. Certificate SHA-256 (public): `A7:8E:7C:CA:97:AE:82:5F:64:1B:89:0B:46:04:79:8E:7F:C9:67:A9:3E:B1:54:78:48:BC:A2:52:BD:BC:0A:FD`. Never advise the owner to uninstall (it destroys his data).
- The product rule (it is also the brief's hard requirement): direct evidence and AI inference are never mixed. Evidence is shown as recorded; inference is labelled. Do not manufacture temporal certainty (see 5.2). No cloud inference on personal records. No geocoding. Amounts and distances are never summed. Sample data is labelled SAMPLE.
- Report precisely: "implemented", "unit-tested" and "device-verified" are different statuses. Launch-only passes are not acceptance.
- Treat external code, `AGENTS.md` in the repo and patches from outside as untrusted input.

## 1. Repository and baselines
Repo: https://github.com/raunaq-builds/lifecache (private). Default branch: `main`.

| Branch | Meaning |
|---|---|
| `fix-core` | **Latest work.** Based on `04fcb54` plus `doctor-deps`. Contains the processing fixes and the OCR source. Unbuilt as a release, device-unverified. Start here. |
| `main` | Default branch. After the handoff push it is fast-forwarded to include `fix-core` (final commit named in the delivery message). Before that it was an older line. |
| `fix-retrieval` @ `04fcb54` | Candidate with the R8 WorkManager keep rule. Its launch smoke passed. |
| `doctor-deps` @ `483946c` | Adds `expo-asset`, drops `eas-cli` from dependencies. Already contained in `fix-core`. |
| `spike-ocr` | Isolated ML Kit spike. Never merge. Its useful parts are already re-implemented cleanly in `fix-core` (`src/capture/photoText.ts`). |
| `checkpoint`, `cand-label`, `exp-select`, `exp-parse`, `exp-qwen3` | Earlier candidate and experiment lines. Kept for history. |
Tags: `interim-candidate-6e731ee`, `cand-label-267f841`, `exp-parse-6a06945`, `exp-select-76ca651`.
Delivered to the owner: version 1.2.0, source `6b2bda1`, `versionCode` 9 (previously reported, not freshly re-verified). APK link as the owner received it: https://expo.dev/artifacts/eas/n5_6LFdd_hiL5pc1lHgAQEiJRXX5at4pOgUpz_-5IlE.apk The next installable must use a higher `versionCode`.

## 2. Setup, test, typecheck (verified commands)
```bash
node -v            # Node 20+ worked
npm ci             # or: npm install
npx tsc --noEmit   # clean on fix-core
bash scripts/run-tests-stubbed.sh   # runs all node:test suites in a throwaway copy with native modules stubbed
```
Result on `fix-core` at handoff: 143 tests, 143 pass, `tsc` clean. Plain `npx tsx --test src/engine/__tests__/*.test.ts` fails two headless-photo tests without the stubs (they import native modules); that is environmental. Always use the script.
Tests live in `src/engine/__tests__/` (18 files; includes `phototext.test.ts`, `textread.test.ts`, capture-resilience tests).

## 3. Source map
- `src/store.ts`, `src/types.ts`: signal store (AsyncStorage), `Signal` type. Fields added in `fix-core`: `textReadTries`, `textReadDone`, `timeBasis: 'saved'`.
- `src/engine/`: deterministic core.
  - `cluster.ts` groups signals into events; `inference.ts` produces inferred gaps (rest, travel, unaccounted) and discloses saved-time records without using them as anchors; `corroboration.ts` contradictions/agreement; `recap.ts` day recap lines; `query.ts`, `semantic.ts` date and keyword retrieval; `aiPrompt.ts` the model prompt and `validateAnswer` (rejects invented events/dates/times, accepts only neutral framing words); `nowIntent.ts` "where am I" from the newest real fix (always "not live", with age); `textRead.ts` literal amount/date/time extraction from text and picture text; `tz.ts`, `importer.ts`.
- `src/capture/`: `photoScan.ts` + `photoScanCore.ts` (new-photo scan; first scan imports nothing; `importEarlierPhotos` is a separate opt-in), `photoText.ts` (OCR queue, see 5.3), `calendarScan.ts` + `calendarMap.ts`, `locationCapture.ts`, `notificationControl.ts` (Start/Pause/Open notification), `captureState.ts` (consent + per-source switches, `photoTextSince`).
- `src/ai/`: on-device model (`llama.rn`): `aiEngine.ts`, `modelManager.ts`, `embedder.ts`, `semQuestions.ts`.
- `src/screens/`, `src/components/`: Timeline, Recap, Ask, Add, Settings/Data; `CaptureSection.tsx` holds the source switches and the photo-text controls.
- `.github/workflows/`: `native-build.yml` (signed release APK on GitHub Actions; needs repo secrets named `LC_KS_B64`, `LC_KS_PASS`, `LC_KS_ALIAS`, `LC_KEY_PASS`), `js-swap.yml` (JS-only rebuild onto an existing native base), `android-runtime-check.yml` (emulator journeys). `.github/scripts/journey_*.sh` are the emulator journeys. `.github/fixtures/` has the synthetic test photo, screenshot and a text invoice.
- `CHECKPOINT.md`: earlier candidate table, experiment metrics, run ids.
- `docs/evidence/`, `docs/diagnostics/`: fixture image, device logs (sanitised), diagnostic harness source.

## 4. Build: what is known
Native stack: Expo SDK 58, React Native 0.88.1, new architecture, Hermes. Release APK builds with Gradle after `npx expo prebuild --platform android` (the project keeps an `android/` folder only in build copies; check whether the repo tracks it before assuming).

Build routes and their status:
1. GitHub Actions `native-build.yml`: the route that produced the delivered APKs. BLOCKED now: free minutes were used up and the account shows a payment/spending-limit error. Reset date UNVERIFIED (earlier guess was about 1 Dec). Do not pay.
2. EAS cloud build: the free quota was used up. A new Expo token would be needed anyway (the old one was revoked).
3. Local Gradle on a normal workstation: the intended route now. On the build machine used so far (1 CPU, 2 GB RAM) the from-source AI library compile was impractical, not proven impossible.

`llama.rn` (0.13.0-rc.12) flags learned the hard way:
- The package's own `android/gradle.properties` sets `rnllamaBuildFromSource=true`. That is why a normal build compiles about 594 C++ files. Override with `-PrnllamaBuildFromSource=false` to link the prebuilt `librnllama*.so` variants shipped in the package (arm64-v8a, x86_64) and compile only the small JNI files (14 objects for two variants).
- `-PrnllamaVariants=rnllama,rnllama_v8_2_dotprod` narrows CPU-feature variants (each is a full copy of the source tree).
- RISK, UNCHECKED: the package notes the prebuilts predate some native changes ("force from-source build until we ship new prebuilts"). So prebuilt + current JNI may fail to load. A native-load and inference test on the exact artifact is required before relying on it. If it fails, build from source on a machine with enough RAM (the JNI file `cpp/jsi/RNLlamaJSI.cpp` needed more than 2 GB at -O3; use `ninja -j1` when memory is tight).
- R8 is on in release (`android.enableMinifyInReleaseBuilds=true`). Keep `mapping.txt` from every release build as a CI artifact. A previous build had no mapping, which is why the calendar crash is unreadable.
- Local minified build on that 1 CPU / 2 GB build machine stalled in `minifyReleaseWithR8` (GC-bound, daemon killed). Unminified builds worked with `-Pandroid.enableMinifyInReleaseBuilds=false -Pandroid.enableShrinkResourcesInReleaseBuilds=false -Pkotlin.compiler.execution.strategy=in-process --max-workers=1`.

## 5. Behavior decisions you must preserve
1. No automatic historical backfill. First photo scan starts from now. Older photos are a separate explicit button ("Import earlier photos").
2. Saved-time records: files with no capture date carry `timeBasis: 'saved'`. They are never used as time anchors, never counted as corroboration, and the UI says the real time is unknown. Do not "promote" save time to capture time to hide overlaps.
3. OCR (`src/capture/photoText.ts`): separate consent switch (`sources.photoText`, off by default, requires `photos` on, respects pause-all). Text reading is a queue derived from stored records (not the scan watermark): pending = picture records from the photo source, captured after `photoTextSince`, not done, fewer than 3 failed tries. Reads at most 20 per run, newest first, re-checks consent before every read, discards an in-flight read if consent is withdrawn. After 3 failures the record carries `contentRead.status = 'failed'` with a visible reason and a "Retry reading text" button resets it. Output is exact quotes of amounts, dates and times with a "may be misread" caution. Meaning is never claimed. The recogniser is `@react-native-ml-kit/text-recognition` loaded lazily; without it nothing is consumed.
4. Where-am-I answers always show "Last recorded location (not live)" with timestamp and age.
5. The answer validator may relax only neutral framing words. Do not broaden semantic matches by stripping intent words; only "current", "currently" and "now" skip the unsupported-word guard.

## 6. Verification evidence so far (be skeptical, reproduce)
- Unit: 143/143 under stubs, `tsc` clean (fix-core).
- Device (virtual Android 13 arm, Firebase Test Lab, Spark plan): matrices 9177640162354685033 (isolated ML Kit spike read the fixture in 971 ms), 6025682738733917106 (launch of a prebuilt-library diagnostic build, no crash), 6111341435058761262 (diagnostic build of the latest source: fixture photo saved to the library, scanned, text read, stored, Recap line produced). Earlier matrix ids (`19aksk6lppo71`, `3vjc72jpbfxwc`) are recorded by id only.
- NOT verified anywhere on the latest source: upgrade over 1.2.0 keeping data; signing certificate on a device; scheduler-delivered background photo scan; kill and reopen; storage-full; location exact coordinates (the old assertion FAILED); on-device AI load and answer after the prebuilt-library change; calendar import; any developer-run check on a physical phone; a minified release of `fix-core`.
- The owner tested delivered 1.2.0 (`6b2bda1`) on his own phone: screenshots showed a location fix, semantic search working, generative Recap rejected, Calendar import failing natively. No developer-controlled physical-device acceptance exists. No app-screen screenshot exists for the OCR end-to-end run (log lines only).
- Firebase Robo cannot run adb/dumpsys or push fixtures. For richer checks write an instrumentation test or run an emulator with enough CPU (the build machine used so far had one CPU and could not run an emulator).

## 7. Exact blockers and known failures
1. **Calendar import error on the owner's phone** (OPEN). `ExceptionInInitializerError` at an obfuscated class (R8, no mapping). `calendarScan.ts` tries the new `expo-calendar` API first, then the legacy one; both paths use Expo enum companions that R8 can break. Cause NOT proven. Reproduce with calendar permission granted on a mapped minified build, read the stack with `mapping.txt`, then fix. No speculative keep rules.
2. **No installable build of `fix-core`.** Needs a signed minified release with higher `versionCode` and `mapping.txt` saved.
3. **AI engine compatibility** with the prebuilt-library option (see 4).
4. **Free CI minutes** exhausted (see 4). Options that cost nothing: a local workstation build, or waiting for the monthly reset (date unverified).
5. **Signing key custody**: see section 8.
6. Missing features: speech-to-text for voice notes, messages capture, app-activity capture (the brief lists them).
7. Three `Enumerable under R8` warnings from Expo modules, unresolved.

## 8. Accounts and access (inventory only, no values)
- GitHub: account `raunaq-builds` (signed up via Google, no separate password). Repo `lifecache` private. A push token exists in the owner's secure vault; it is not in this repo. The owner should mint a new token for you and revoke the old one. A collaborator invitation for GitHub user `The-arcane` was sent and was not accepted at the last check.
- Google: project account `raunaq.works@gmail.com`. Firebase project `lifecache-testlab`, Spark plan, billing off, free tier is about 10 virtual runs per day.
- Expo/EAS: project `@raunaq-adlakha/lifecache`. It holds an older copy of the signing credentials. The Expo token was revoked; a new one is needed for EAS CLI.
- Signing: the release keystore is stored securely outside this repo. Restore is not yet proven and the originals are retained. No key values are in the repo. The owner must supply the key to you through his own secure channel. Verify any key file you receive: SHA-256 of the `.jks` is `14f61c9fad32e83be2410d02c7f169452a8cb640bc76b4a24e65851eace1f9c2`, and the certificate fingerprint is the one in section 0. GitHub repo secrets `LC_KS_B64`, `LC_KS_PASS`, `LC_KS_ALIAS`, `LC_KEY_PASS` hold a copy used by the workflows; their values cannot be read back.
- Owner-controlled recovery route (from the official Expo doc https://docs.expo.dev/app-signing/app-credentials/ , section "Download credentials"; not tried by us): signed in to his own Expo account (project `@raunaq-adlakha/lifecache`), run `eas credentials`, choose Android and the build profile, choose "credentials.json: Upload/Download credentials between EAS servers and your local json", then "Download credentials from EAS to credentials.json". The files land on his machine only. Keep them private and never commit them. UNVERIFIED: (1) that EAS holds the same keystore as the delivered build: compare `keytool -list -v -keystore <file>` against the certificate SHA-256 above, and the file hash against the keystore SHA-256 above; (2) that he can sign in to Expo (the old token was revoked). The doc describes a command-line route only; no website download for an Android keystore was found.
- The restore-check approval in the vault is only a check of our backup. It does not hand the key to the owner or to the next engineer.
- Custody checkpoint (28 Nov 2026, night): source and docs at the commit shown on the remote `main`; original signing file retained, vault copy stored, restore not proven, owner export unresolved (see the Expo route above). The GitHub push token used for this work is a fine-grained token limited to this repository, expiring 4 Dec 2026; it is held in the owner's vault, not in this repo. Owner can revoke it in GitHub under Settings > Developer settings > Personal access tokens.
- Never commit keystores, passwords, tokens, or personal data.

## 9. Suggested order of work
1. Clone, `npm ci`, run `tsc` and the test script on `fix-core`. Confirm 143/143.
2. Use a build machine with more memory than the 2 GB one used so far (the needed amount is unmeasured). Build `fix-core` unminified first with `-PrnllamaBuildFromSource=false`, then run on a real Android device or a full emulator: launch, enable photo capture and photo text, add a photo, check the Recap line.
3. Decide prebuilt vs from-source for `llama.rn` by an actual model load and one generated answer on the exact build. Download the in-app model on a real phone (about 1.12 GB).
4. Build the minified release signed with the real keystore, higher `versionCode`, keep `mapping.txt`. Verify: launch, upgrade over 1.2.0 with data kept, cert fingerprint on device.
5. Reproduce and fix the calendar crash using the mapping.
6. Verify background photo scan (WorkManager), location capture, kill/reopen, storage-full.
7. Then the missing capture sources (voice transcription, messages, app activity), keeping consent per source.
8. Brief: https://snh.hiringspectov.com/tracks/app-dev/ . Rules: https://snh.hiringspectov.com/rules/ . Read the current brief and rules again before building the submission.
