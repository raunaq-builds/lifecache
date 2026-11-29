# LifeCache status

Updated 29 Nov 2026. Working branch: `fix-core` (baseline `6d5efd5`).

## Done and verified

- Read the objective, project report, handoff, checkpoint, and signing custody notes. `main` and `fix-core` initially pointed to the same commit.
- `npm ci` completed on Node 24.13.1. `npx tsc --noEmit` passed. The documented stubbed test script passed 143/143 using Git Bash on Windows.
- `npx expo lint` generated a default configuration and reported 40 errors and 34 warnings in the existing code. The generated configuration and dependency edits were removed; the project did not previously have an ESLint configuration.
- An isolated Android SDK 36 emulator was configured in the temporary directory. Its first boot reached ADB offline; it was stopped to free memory. No app was tested on it.
- Isolated Android prebuild completed. Expo's Windows package-refactor glob stalled on backslash paths; a temporary local normalization workaround let prebuild finish, and the installed file was restored and hash-checked afterward.
- First unminified x86_64 diagnostic build failed after 18 minutes at `:app:buildCMakeRelWithDebInfo[x86_64]`: Ninja could not create a deeply nested `safeareacontext` object directory. This is consistent with a Windows path-length limit, not a proven app defect. No APK resulted.
- A retry with the project at the root of a mapped drive failed because Expo autolinking did not find the root `package.json`. Mapping its parent instead made the standalone autolinking command pass.
- The parent mapping and a shorter `L:\lcw` junction both reached native compilation but failed in Ninja on a long `safeareacontext` object-directory path. No diagnostic APK was produced. Further work needs a different native build approach; do not count these attempts as device verification.
- A different attempt set `CMAKE_OBJECT_PATH_MAX=128` via a config plugin only in the disposable build copy. Prebuild completed, but CMake warned its object directories alone exceed the configured limit and Ninja failed on the same directory creation. The temporary Expo tooling workaround was restored and hash-checked. No APK resulted.
- A fresh diagnostic copy at the physically short `C:\lcdiag`, with `CMAKE_OBJECT_PATH_MAX=200` applied by a scratch-only config plugin, built successfully for x86_64 with prebuilt `llama.rn` and minification disabled (29m 33s). APK SHA-256 `81c3759f0d7f4e08e68bcf4494c1b829d1d657108e0703c1d3383b3396ec4ab1`. Its signature is Android Debug, so it is strictly diagnostic and must not be delivered or installed over the owner's app. Expo's temporary Windows glob workaround was restored and hash-checked.
- On a newly created Android 36 x86_64 emulator, the above APK launched and the synthetic invoice photo was imported, read, and displayed as a quoted, cautioned Recap line with its unknown real-time label. Details and limits: `docs/evidence/2026-11-29-emulator-photo-recap.txt`. The emulator's System UI initially became unresponsive under memory pressure, then recovered. This does not prove scheduled background scanning, physical-phone behavior, or the current source after the consent change.
- Added consent-state groundwork for voice transcription, messages, and app activity: each new flag defaults off, older stored settings retain existing switches while acquiring the new defaults, and pause/revocation gates are covered by tests. Rapid consent-state writes are serialized. The Windows stub test runner uses junctions rather than recursive symlink copies.
- App-activity capture is implemented behind its own Android Usage Access switch: it records foreground events with UTC timestamps, respects pause and consent, retries a bounded overlapping window, and registers a best-effort background task. Unit tests cover its mapping, boundaries, permission/consent withdrawal, storage failures, and watermark advancement. Its local Kotlin module compiled in the diagnostic build copy and matched the repository source, but the complete app with this change has not been built or device-verified.
- Received SMS inbox capture is implemented behind a separate opt-in and Android permission. It stores local sender and message-text evidence, uses an overlap for Android's delayed SMS visibility, and skips paused periods. Its Kotlin module compiled in the diagnostic copy and matched the source; unit tests cover boundaries, revocation and storage failures. Device behavior is UNCHECKED. This does not capture sent SMS, MMS or chat-app messages. Voice transcription remains unimplemented.
- A combined unminified x86_64 diagnostic build with both new capture modules succeeded from the isolated short-path copy (20m 12s). APK SHA-256 `2c99810720368e4c9108d5ca6a4dd65867a2505f2fe69f1c48bc7b1c2a97653b`; certificate SHA-256 `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c` is Android Debug, matching the earlier emulator diagnostic, not the required release certificate. It is not an owner deliverable. Runtime checks of these changes remain UNCHECKED.
- On the current worktree, `npx tsc --noEmit` passed and the stubbed suite passed 155/155. A fresh default Expo lint run reports 40 errors and 34 warnings, the same totals as baseline; its auto-generated config/script were removed afterward.
- Re-read the official LifeCache brief and SNH rules on 29 Nov. Rules require disclosure of significant third-party tools and warn against submitting previously developed work without meaningful modification or disclosure. Review them again before any submission.

## Next action

On the isolated emulator, check the interrupted model download and perform a real model-load and answer check, then test the new combined diagnostic build's app-activity and received-SMS implementations. Implement voice transcription and consider remaining message types. The earlier photo diagnostic uses source from `b3a4266`; the combined diagnostic uses the source at `f4ad08e`. Neither is a release artifact. `L:\lcw` points to the earlier isolated build copy, and the stub test scripts left temporary copies under `%TEMP%`.

## Blockers and unchecked work

- No release-signed latest-source APK has been built or device-verified in this session. Calendar reproduction, mapped R8 diagnosis, upgrade preservation, scheduler, location exactness, lifecycle, storage-full and model inference remain UNCHECKED.
- Voice transcription and sent SMS, MMS and chat-app message capture remain unimplemented; app-activity and received-SMS capture are not yet device-verified.
- Existing handoff evidence describes one synthetic OCR-to-Recap run on a Firebase virtual device, not the current artifact or a physical phone.

## Needs owner

- A usable release keystore and credentials matching certificate SHA-256 `A7:8E:7C:CA:97:AE:82:5F:64:1B:89:0B:46:04:79:8E:7F:C9:67:A9:3E:B1:54:78:48:BC:A2:52:BD:BC:0A:FD` have not been established in this environment. They are required for a signed in-place upgrade. The handoff describes an owner-controlled EAS recovery route; verify the certificate before use. Do not replace the key or uninstall the existing app.
- The locally signed-in Expo account was denied read access to the existing LifeCache project when checked with `eas project:info`. Access to the documented project account or a securely supplied matching keystore is needed to recover its signing credentials; verify the certificate fingerprint above before signing.
