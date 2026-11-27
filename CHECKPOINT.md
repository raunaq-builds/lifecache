# LifeCache checkpoint (27 Nov 2026, ~23:20 IST)

Pre-hackathon prototype, NOT a contest entry. Not complete. Emulator evidence only (no physical phone). Sample data (20-22 Nov) is synthetic and labelled SAMPLE.

## Candidate builds (exact)
| Candidate | Source commit | APK = | Status |
|---|---|---|---|
| Baseline interim | `6e731ee` (tag `interim-candidate-6e731ee`) | js-swap run 46019991019 on native base 45968099442 | upgrade test 20/20 (rt75); location journey rt74 passed EXCEPT the exact-coordinate assertion, which FAILED; free-form on-device AI Ask path with record verifier (rejected a hallucinated year in rt71) |
| Generic-label | `7fd14dd` app code (branch `cand-label`, journey-script fix `267f841`) | js-swap run 46040321121 on native base 45968099442 | = baseline + generic "On-device AI model" label, Apache 2.0, NOTICE.md. Rendered: first-launch prompt and Data tab, 10 PASS/0 FAIL (runs 46040788161 partial script flaw, 46041529074 fixed). Post-download Ask screens NOT rendered on this build |
Both APKs are signed with the same certificate, SHA-256 A7:8E:7C:CA:97:AE:82:5F:64:1B:89:0B:46:04:79:8E:7F:C9:67:A9:3E:B1:54:78:48:BC:A2:52:BD:BC:0A:FD. That this equals the EAS-stored keystore certificate was NOT re-verified after the Expo token was revoked.
APK file SHA-256: baseline ec8642538d4bdb496f81b5152be29979e1c128be0a7e809af5f1088641455ad9; generic-label d31a00021f1d4372e9a26a93ae6467b04f0c16856f565c609a936f8913829cad (178,859,329 bytes each).
GitHub artifacts (name lifecache-native-apk, ~77 MB zipped) expire 2026-12-04. Durable private copies: Google Drive of the connected account raunaq.works@gmail.com, folder "LifeCache checkpoint 2026-11-27 (private)" (not shared; https://drive.google.com/drive/folders/1C8u-h2IBvTkA_KaTk4hpbVF_kFFWlDtS). Each APK is stored as gzip split into 24 MB parts (upload tool limit 25 MB); RESTORE.txt and SHA256SUMS.parts are in the folder. Restore: `cat lifecache-<name>.apk.gz.part* | gunzip > lifecache-<name>.apk`, then check the sha256 above. Round trip verified: parts downloaded back from Drive were byte-identical and the reassembled APKs matched both checksums. The folder also holds lifecache.bundle (git bundle) and evidence-key.tgz.

## Experiments (not candidates, not merged)
- `exp-select` ef07183/76ca651: model picks record numbers, code quotes. rt77: 2 of 5 correct records shown, 3 rejected (out-of-range numbers), model added nothing beyond retrieval. Rejected as final design.
- `exp-parse` 6a06945: model parses question to {from,to,kw}. rt78 (19 questions, one session, SAMPLE): strict pass rules 7/19, model-assisted 8/19.
- `exp-qwen3`: 4B-class run too slow/large (1.2 tok/s, 2.5 GB). Not merged.

## Metric definitions (rt78)
- Per question each method gets PASS (all must-have records, no extra), PART (some must-have records, or extras), or FAIL (no must-have records, or records for an unanswerable question).
- "Strict pass" = count of PASS: rules 7, assisted 8.
- "Better/worse" compares the graded outcome per question: assisted better on 2 (petrol FAIL->PASS, voice note 3 days ago PART->PASS), worse on 4 (photos on saturday, car break down, 5 days ago: PART->FAIL; boss call: PASS->FAIL), equal on 13.
- 7 -> 8 reconciles as +2 (the two better) -1 (boss call lost its PASS); the other three worse cases were PART->FAIL and do not change the strict count.
- Single run, temperature 0, one prompt, 19 questions: indicative, not statistical. Ground truth was written before reading results (`score_pb.py`). Device timezone was Etc/UTC.
- Date resolution by the model: about 3 of 8 correct. Latency 10-20 s per parse after a 125 s first call (emulator).

## Missing / open
- No working reliable AI Q&A. The original free-form AI outcome is NOT met. Demonstrated model value is limited to keyword synonym expansion (2 wins), untested beyond this set.
- Deterministic date gaps in rules (weekend, N days ago, "the 21st", Hinglish N din pehle) not fixed.
- Exact-coordinate assertion in the location journey failed on baseline (reported as failed).
- No physical-phone testing; no phone speed figure.
- No verified delivery route to the user for a 178 MB APK (not attachable in chat).

## Evidence
Run URL pattern: https://github.com/raunaq-builds/lifecache/actions/runs/<id>. Key runs: 46019991019, 46040321121, 46041529074 (label), 46037444123 (rt77), 46041475758 (rt78), 45968099442 (native base).

## Restoring signing after cleanup
After closeout the repo secrets (LC_KS_B64, LC_KS_PASS, LC_KS_ALIAS, LC_KEY_PASS) and the build tokens are deleted. The authoritative release keystore stays in EAS (project @raunaq-adlakha/lifecache, Build Credentials Sgw5PCvMBO). To sign again: sign in to Expo as the project owner (or create a new Expo access token), run `eas credentials -p android`, pick the production/apk build credentials, download the keystore (it shows the store password, key alias and key password), then set the four repo secrets again: LC_KS_B64 = base64 of the .jks, LC_KS_PASS = store password, LC_KS_ALIAS = key alias, LC_KEY_PASS = key password. Compare the new keystore's certificate SHA-256 with A7:8E:7C:CA:...:BC:0A:FD above before publishing anything: the same certificate is what lets the candidate APKs upgrade over each other. Installing the saved APKs needs no key.

## Access for future work
Needs: repo access (private repo raunaq-builds/lifecache), the EAS project @raunaq-adlakha/lifecache (keystore Build Credentials Sgw5PCvMBO, untouched). Cleanup done at closeout: GitHub PAT revoked, the four repo secrets deleted, Expo token revoked, local copies shredded. The repo and the EAS keystore are preserved. Without the repo secrets the build workflows cannot sign until restored as above.
