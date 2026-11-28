# LifeCache: full project report

Written 28 Nov 2026 for Raunaq. This is the honest account: what was supposed to be built, what was actually built, what was tested, what is broken, and what is left. Nothing here claims more than the evidence supports. Where something was not checked, it says "UNCHECKED".

Repository (private): https://github.com/raunaq-builds/lifecache
Technical handoff for the next engineer or AI: `docs/CODEX_HANDOFF.md` in the same repo.

---

## 1. What was supposed to be built

### 1.1 The official brief
SNH'26 (SpectoV National Hackathon), App Development track, challenge **SNH-AD-05, LifeCache: Personal Experience Reconstruction Engine**.
Source: https://snh.hiringspectov.com/tracks/app-dev/ (page title "App Development Track | SpectoV National Hackathon"; read again on 28 Nov 2026).

What the brief says, in short:
- Problem: people produce fragmented personal data (photos, screenshots, voice notes, locations, calendar events, messages, documents, app activity) stored as disconnected files.
- Challenge: build an **on-device** system that reconstructs an event from those fragments into a temporally ordered "experience graph".
- Example: "What happened during my college presentation last Thursday?" should produce a timeline such as 09:12 arrived at campus, 09:40 opened presentation, 10:03 recorded audio, 10:21 captured photograph, 10:45 shared document.
- The one hard requirement we treated as the core: **direct evidence must be separated from AI inference**. Every statement should be visibly either "recorded" or "inferred".
- Official build window: 1 to 6 Dec 2026. Everything below was built before that window as a private pre-hackathon prototype. It is not a contest submission and nothing has been submitted.

### 1.2 What you asked for (your words, 27 Nov 2026, paraphrased)
- Pick the challenge and the stack, build it fully, new GitHub and Expo accounts (not your own).
- A real installable APK, "production level", not a demo.
- On-device AI, with a first-open popup to download the model inside the app.
- Always-on background capture with a persistent notification that has Start / Pause / Open buttons.
- Smooth, calm, animated UI.
- Status updates every 30 minutes without spoilers.
- Your acceptance test, in your words: the app must process data from the moment it starts ("jabse app chaalu karenge tabse data process karega"). Showing photos and locations without interpreting them is "kisi kaam ka nahi" (useless).

### 1.3 Decisions made
- Challenge chosen: LifeCache. Stack: TypeScript, React Native, Expo SDK 58 (React Native 0.88).
- Accounts: private GitHub repo `raunaq-builds/lifecache`, Expo/EAS project `@raunaq-adlakha/lifecache`, Firebase project `lifecache-testlab` (free Spark plan, no billing). All created via the project Google account.
- Money: you refused every paid route (paid GitHub minutes, billing). No spend was made.

---

## 2. What exists today (honest inventory)

Status words used throughout:
- **Implemented**: code exists.
- **Unit-tested**: automated tests pass on a computer.
- **Device-verified**: observed working on an Android device or emulator, on the exact build named.
- **UNCHECKED**: not tested.

### 2.1 Features in the code

| Feature | Implemented | Unit-tested | Device-verified |
|---|---|---|---|
| Timeline (signals grouped into events, inferred gaps drawn separately from real records) | yes | yes | yes, on emulator, earlier builds only |
| Recap (rule-based day summary with evidence/inference split) | yes | yes | yes, emulator, earlier builds |
| Ask (question over your own records: date + keyword matching, optional on-device model answers checked against records) | yes | yes | partly (see 4) |
| Add / edit / delete / import / export records, text-file reading (.txt) | yes | yes | yes, emulator |
| Manual photo, document, voice note attachments | yes | partly | yes, emulator |
| Background location capture with persistent notification (Start / Pause / Open) | yes | partly | partly: one test run passed except the exact-coordinate check, which FAILED |
| New-photo scan (from now onward, background best-effort) | yes | yes | UNCHECKED on the current code; earlier version registered with Android but no scheduler-delivered run was ever observed |
| Calendar import | yes | yes | **BROKEN on your phone** (see 4.1). Cause not proven |
| Reading text inside photos/screenshots (on-device OCR, separate opt-in) | yes, on branch `fix-core` only | yes (11 tests for the queue/retry logic) | **yes, once, on a virtual Android 13 device, one synthetic fixture** (see 3.4). Not yet on a real phone |
| "Where am I now" answers | yes | yes | UNCHECKED. Always answers "Last recorded location (not live)" with time and age, never as current |
| On-device AI (llama.rn, model download in app) | yes | n/a | model never loaded in any test I ran after the latest changes (UNCHECKED); on emulator earlier it answered but cut off |
| Voice note transcription (speech to text) | NO | no | no |
| Messages and app-activity capture | NO | no | no |

### 2.2 Your delivered build vs latest code
- The build you installed is version 1.2.0, source commit `6b2bda1` (Nov 28). Its calendar import shows a crash/error on your phone (see 4.1).
- The latest source is branch `fix-core` (final commit shown in the repo and in the delivery message). **No installable APK exists for the latest source.** I built only diagnostic APKs from it and they must not be installed (see 3.5).

---

## 3. What was done, in order, with evidence

### 3.1 Timeline
- 26 Nov: shortlisted, registered for SNH, App Dev track.
- 27 Nov early morning: you told me to pick and build. First APK sent about 10:17 AM (timeline, photo/doc/voice, import/export; Recap and Ask were rule-based then).
- 27 Nov: on-device AI (llama.rn), background location, notification buttons, candidate builds `6e731ee` (baseline) and `7fd14dd` (generic model label). Both signed with the same certificate SHA-256 `A7:8E:7C:CA:97:AE:82:5F:64:1B:89:0B:46:04:79:8E:7F:C9:67:A9:3E:B1:54:78:48:BC:A2:52:BD:BC:0A:FD`.
- 27 Nov evening: AI experiments (see 3.2). Free EAS build quota ran out; moved to GitHub Actions native builds signed with the existing keystore so APKs install as updates.
- 28 Nov: photo scan moved to Android WorkManager (`expo-background-task`). That build (commit `3b27582`) crashed at launch because the code shrinker (R8) removed a WorkManager database constructor. Fixed with a keep rule in `04fcb54`. Your delivered 1.2.0 is `6b2bda1`.
- 28 Nov: GitHub Actions free minutes ran out (message: "The job was not started because recent account payments have failed or your spending limit needs to be increased"). You refused any paid route. Switched to Firebase Test Lab (free Spark) for device runs.
- 28 Nov afternoon: you said the fix must process data properly ("fix kar bhai use dhang seh bana"). Work after that is branch `fix-core` (section 3.3).
- 28 Nov 3:52 PM: you asked for this report and a handoff to Codex.

### 3.2 AI experiments (all private, none merged)
Details are in `CHECKPOINT.md` in the repo. Summary:
- `exp-select` (model picks record numbers, code quotes the record): in the rt77 run 2 of 5 correct records were shown and 3 rejected. Rejected as a final design.
- `exp-parse` (model turns a question into date/keyword filters): rt78 on 19 sample questions: strict pass 7/19 for rules, 8/19 with model help. The model resolved dates correctly about 3 times out of 8. Indicative only (one run, one prompt).
- `exp-qwen3` (bigger 4B-class model): about 1.2 tokens/s and 2.5 GB. Too slow. Not merged.
- Conclusion: a reliable free-form AI question answerer was **not** achieved. What works reliably is rule-based retrieval plus a verifier that rejects any answer naming a date or event not in your records.

### 3.3 The "fix LifeCache" work (branch `fix-core`)
All unit-tested (143 of 143 tests pass in a stub copy, `tsc` clean). Not built into an installable APK.
1. Evidence vs inference: gaps disclose "N saved-time record(s), real time unknown". A file with no capture date is never used as a time anchor and never counted as agreeing with another record.
2. Answer validator accepts neutral framing words but still rejects invented events, dates and times.
3. "Where am I now" uses only the newest real recorded location fix and always says "Last recorded location (not live)" with its age.
4. No automatic backfill of old photos. The first photo scan starts from "now". Importing the newest 60 earlier photos is a separate button.
5. Picture-text reading (OCR) with its own switch, its own consent, a retry queue that is derived from stored records (so photos beyond the 20-per-run cap, failed reads, or reads skipped while paused are retried later), a 3-failure limit that then shows "could NOT be read (retryable)" instead of pretending the picture was processed, and a "Retry reading text" button. Only exact quoted amounts, dates and times are kept, always labelled "may be misread", never interpreted.
6. Recap lines quote text read from files/pictures literally ("text read from a picture: Rs 4,250.00 ... (quoted, may be misread, meaning not checked)").

### 3.4 The one real end-to-end proof
Run on Firebase Test Lab, virtual Android 13 phone (arm), free plan, matrix 6111341435058761262, outcome Passed:
https://console.firebase.google.com/project/lifecache-testlab/testlab/histories/bh.39043a18233f491c/matrices/6111341435058761262
What the diagnostic build did on the device: granted photo permission, turned on photo capture and text reading, saved the synthetic invoice image (`docs/evidence/ocr-fixture-synthetic-invoice.png`) into the photo library, scanned, read the text on the phone, stored it, and produced this Recap line (from the device log, `docs/evidence/e2e-photo-to-recap-first-run.txt`):
`Screenshot · text read from a picture: Rs 4,250.00, 12 Mar 2026, 6:30 PM (quoted, may be misread, meaning not checked) · 1 saved-time record (real time unknown)`
Read the limits: one synthetic image, a virtual device, a diagnostic build with a test harness (`docs/diagnostics/e2eDiag.tsx.txt`), the time shown is the file-save time (so it says "real time unknown"), and the harness ran 3 times because the test crawler relaunched the app (each run found the fixture; later runs show duplicates of the same fixture, which is the harness saving it again, not a scan bug). Not a real phone, not a real photo, not a minified release. No screenshot of the app screen exists for this run: the claim rests on the device log lines and stored-record output only. The on-screen Recap appearance is NOT verified in pixels.

Earlier, a separate isolated test app read the same fixture (matrix 9177640162354685033, 971 ms): `SAMPLE INVOICE 1042 | Total due: Rs 4,250.00 | Date: 12 Mar 2026 6:30 PM | Cafe Blue, Sector 7`. https://console.firebase.google.com/project/lifecache-testlab/testlab/histories/bh.39043a18233f491c/matrices/9177640162354685033

### 3.5 Diagnostic builds (private, not installable for you)
These exist only on the build machine used so far, not on GitHub, not for installing. They are signed with a throwaway/debug-class key, not your upgrade certificate, so installing one over 1.2.0 would be refused or would break updates.
- Prebuilt-native-library variant, launch smoke only (matrix 6025682738733917106, Passed, no crash lines). Whether the AI engine loads in that variant is UNCHECKED.
- Same plus the latest source and the test harness (matrix 6111341435058761262, section 3.4).
- Both are unminified. They say nothing about the R8 crash on your phone.

### 3.6 Other test runs
- `04fcb54`: Firebase Robo run 1 (matrix id `19aksk6lppo71`): launch OK, 26 screens, no crash. Run 2 (`3vjc72jpbfxwc`): background task registered with Android ("LC-HEADLESS registration ok"). Registration only. No scheduler-delivered run seen.
- GitHub Actions emulator journeys (earlier builds): upgrade over earlier APK 20/20 (run 46019991019 area, rt75), location journey rt74 passed except exact-coordinate assertion, plus text-read, lifecycle, storage-full journeys. Run ids are listed in CHECKPOINT.md.; ids kept in `CHECKPOINT.md`. Artifacts expire 2026-12-04.

---

## 4. Errors, causes, and what is NOT known

### 4.1 Calendar import crashes on your phone (OPEN)
- What you saw: an error from the app's calendar section, an `ExceptionInInitializerError` at an obfuscated class (`yd2.l`) with no readable name.
- Why it is unreadable: the release build is shrunk by R8 and the mapping file that translates names was not kept.
- Known: code calls the new calendar API first, then the old one. Both paths use Expo enum classes that R8 can break.
- NOT known: the actual cause. Nobody has reproduced it with permission granted on a mapped build. Do not add speculative R8 keep rules without the mapping.

### 4.2 Launch crash on `3b27582` (FIXED in `04fcb54`)
R8 removed `WorkDatabase_Impl.<init>` (WorkManager). A keep rule fixed it. Evidence: launch smoke on the fixed build passes.

### 4.3 Location exact-coordinate check failed on the baseline
The journey asserting the exact saved coordinate failed (reported as failed). Not investigated further.

### 4.4 Other open warnings
Three "Enumerable under R8" warnings from Expo modules (obfuscated names) are unresolved. Expo doctor: 18/20 on the delivered tree, 20/20 on `doctor-deps`.

### 4.5 Things that went wrong in the process
- Build route: free EAS quota used up, GitHub Actions blocked (payments), and the build machine used so far has 1 CPU and 2 GB RAM, so compiling the AI library from source (about 594 C++ files) is impractical there (measured: one file killed by memory at the highest optimisation; the lower-optimisation attempt was stopped after 8 files in about 110 s). That is "impractical in the measured setup", not proven impossible.
- A major discovery late: the AI library ships a setting that forces a from-source build (`rnllamaBuildFromSource=true` in its own `android/gradle.properties`). Overriding it with `-PrnllamaBuildFromSource=false` drops the compile to 14 files. Whether the prebuilt libraries match the current code is UNCHECKED.
- Too many launch-only test runs were reported as progress. A launch pass proves the app opens, nothing more. The acceptance you gave (process data from app start) was not reached in the delivered build.
- Time was spent on build plumbing instead of the processing logic for too long. The processing pipeline (OCR into Recap) was the last thing done and is only proven on one synthetic photo.

### 4.6 Failed approaches (do not repeat)
- Letting the language model choose or parse (exp-select, exp-parse): not reliable enough.
- Bigger on-device model: too slow.
- Promoting file-save times to capture times to hide overlaps: rejected, it manufactures certainty.
- Local from-source compile of the AI library on that 1 CPU / 2 GB build machine: impractical in the measured configuration.
- Paid GitHub minutes: refused permanently.

---

## 5. Pending work (nothing here is done)
1. A signed, minified release build of `fix-core` with mapping file kept, verified to launch, upgrade over 1.2.0 with data kept, and keep the signing certificate above.
2. Diagnose and fix the calendar crash using the mapping file with permission granted.
3. Prove the on-device AI loads and answers after the prebuilt-library change (needs a model file; the in-app model is a 1.12 GB download).
4. Prove background photo scan runs from the scheduler, location capture exactness, kill/reopen, storage-full on the new build.
5. Developer-controlled acceptance on a physical phone. None has been done by the developer side. The owner did test the delivered build 1.2.0 (source `6b2bda1`) on his own phone and his screenshots showed: a location fix, semantic search working, the generative Recap being rejected, and the Calendar import failing natively. Those are user observations, not a repeatable test run.
6. Voice transcription, messages, app-activity capture are not started.
7. Package-lock/native dependency check for the ML Kit text reader in a release build.
8. SNH submission requirements: not started; nothing was submitted.

---

## 6. Accounts, access and signing (no secrets in this document)
- GitHub: user `raunaq-builds`, private repo `lifecache`. A personal access token for pushes exists in the secure vault (entry named "GitHub push token - lifecache build"). A collaborator invite for `The-arcane` was sent; at the last live check (2:50 PM) it was still not accepted.
- Google: project login `raunaq.works@gmail.com` (vault entry "Google works login"). Firebase project `lifecache-testlab`, Spark plan, no billing.
- Expo/EAS: project `@raunaq-adlakha/lifecache` holds an older copy of the signing credentials. The Expo token used earlier was revoked, so a new token would be needed for EAS CLI work.
- Signing: the release keystore signs every APK that must upgrade over earlier installs. Certificate SHA-256 (public, safe to share): `A7:8E:7C:CA:97:AE:82:5F:64:1B:89:0B:46:04:79:8E:7F:C9:67:A9:3E:B1:54:78:48:BC:A2:52:BD:BC:0A:FD`. Keystore file SHA-256: `14f61c9fad32e83be2410d02c7f169452a8cb640bc76b4a24e65851eace1f9c2`.
  - Copies: (a) the original file on the build machine, (b) stored in the secure vault as two write-only entries (file and passwords), (c) as GitHub repository secrets (names `LC_KS_B64`, `LC_KS_PASS`, `LC_KS_ALIAS`, `LC_KEY_PASS`, values not readable), (d) in EAS build credentials.
  - **Restore from the vault has NOT been proven.** Proving it needs the owner's approval of two vault requests; that approval is PENDING (not yet given). Until the restore is proven the original file must be kept. Passwords and the keystore can never be placed in this document or GitHub, and the vault does not let anyone, including you, read stored values back; it only allows controlled use.
  - Owner-controlled recovery route (from the official Expo doc https://docs.expo.dev/app-signing/app-credentials/ , section "Download credentials"; not tried by us): signed in to his own Expo account (project `@raunaq-adlakha/lifecache`), run `eas credentials`, choose Android and the build profile, choose "credentials.json: Upload/Download credentials between EAS servers and your local json", then "Download credentials from EAS to credentials.json". The files land on his machine only. Keep them private and never commit them. UNVERIFIED: (1) that EAS holds the same keystore as the delivered build: compare `keytool -list -v -keystore <file>` against the certificate SHA-256 above, and the file hash against the keystore SHA-256 above; (2) that he can sign in to Expo (the old token was revoked). The doc describes a command-line route only; no website download for an Android keystore was found.
  - The restore-check approval in the vault is only a check of our backup. It does not hand the key to the owner or to the next engineer.
- Not in the repo and never will be: tokens, keystore, passwords, personal data.

---

## 7. References
- SNH brief: https://snh.hiringspectov.com/tracks/app-dev/ (site root: https://snh.hiringspectov.com/). Official rules page: https://snh.hiringspectov.com/rules/ (opened and confirmed on 28 Nov 2026, title "Official Rules | SpectoV National Hackathon").
- Delivered APK link, exactly as the owner received it (resent to him earlier on 28 Nov): https://expo.dev/artifacts/eas/n5_6LFdd_hiL5pc1lHgAQEiJRXX5at4pOgUpz_-5IlE.apk . Which build or source commit it is was previously reported as 1.2.0 / `6b2bda1` but was NOT freshly re-verified against build metadata for this document.
- Repo: https://github.com/raunaq-builds/lifecache (branches listed in `docs/CODEX_HANDOFF.md`)
- Firebase matrices: see sections 3.4 and 3.6.
- Libraries used (versions in `package.json`): Expo SDK 58, React Native 0.88.1, `llama.rn` 0.13.0-rc.12 (on-device language model runtime), `@react-native-ml-kit/text-recognition` 2.0.0 (on-device text reader), `expo-background-task`, `expo-calendar`, `expo-location`, `expo-media-library`. I read their package files locally; I did not copy external documentation into this report, so I give no documentation links I did not open.
- Repo files: `CHECKPOINT.md` (candidate builds, experiment metrics), `README.md`, `NOTICE.md`, `.github/workflows/*`, `.github/scripts/journey_*.sh`.
- Evidence files: `docs/evidence/` and `docs/diagnostics/`.
