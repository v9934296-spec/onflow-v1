# OnFlow V1 · Earned progression

## Scope and release decision

The starting point was `v9934296-spec/onflow-v1` main at `33f1525`. The supplied directive ends in section 8 at “Reuse existing”. The HTML prototype and separately named V1 audit were unavailable. The review used the checked-in build specification, implementation guardrails, phase 0 and redesign audits, launch recovery notes, code and tests. The visible brief supersedes the old tab layout and signal green palette.

**Hold distribution for physical device and model validation.** Expo export checks JavaScript and assets. A native build, camera and network transitions on a real phone, and review against independently annotated footage are outstanding. No external release, migration or production operation is part of this change.

## Audit and implementation

| Area | Starting behavior and decision |
| --- | --- |
| Navigation | Expo SDK 53, React Native 0.79, Expo Router and Zustand were already installed. Replace the tab navigator with a camera entry and a stack. Menu keeps manual session logging, tape, overview, billing and profile reachable. Preserve Apple authentication, onboarding, SecureStore, profile hydration and account deletion. |
| Capture | CameraView and ImagePicker already returned real files. The review draft lived in a module variable and enqueue read mutable session state. Probe the selected file with expo-video, copy to Documents, verify bytes and store a review row in the existing SQLite outbox. Freeze account, trick, modifiers, battle and take at capture. The native iOS encoder still strips metadata. Fallback approval for the original applies to one take. |
| Synchronization | Existing MMKV preferences, SQLite mutation queues, backend session UUIDs and account seals remain. New review rows have no upload eligibility. Accepting changes the row to pending under the same ID. A completed response is stored without signed URLs. The camera observes queue changes without redirecting. Only a focused processing screen can navigate to a result. |
| Transport | An optional owner-scoped attempt key produces the same server clip ID on a lost initiation reply. Reusing the key with different metadata gives a conflict. The database primary key arbitrates racing creates. The storage PUT, completion, job polling and outcome receipt remain separate. Existing quota reservation, refunds, claim leases, ARQ retries, trial and RevenueCat entitlements remain server-owned. |
| Evidence | Previously a readable clip could expose generic advice without a verified moment. A typed, optional observation now travels through the current Gemini call. OpenCV checks the target time, duration and frame decode. The worker binds the observation to the uploaded bytes. A matching mechanics dimension and independent text checks are required at the native boundary. Model interpretation can still be wrong. |
| Comparison | Old summary logic inferred progress from changes in readiness, issue labels and landing status. Historical endpoints retain their shapes and descriptive records but abstain from mechanics comparisons. DeltaSync uses the frozen local pair. Score, outcome, provider confidence and upload order are excluded. |
| Consent | A training opt-in must be active at completion and have started by server submission. A later grant cannot retroactively include queued server jobs. Revocation does not erase copies already retained. Ordinary analysis, upload of an original file, optional playback storage and training retention have different scopes. |
| Deployment and cost | Keep FastAPI, Pydantic, Postgres, object storage, Redis and the existing Railway API and worker services. No schema migration, dependency, second inference request or new hosted service for the canvas. Insufficient or motionless footage skips inference and releases its reservation. The optional frame check performs one local seek and a streaming file digest. Prompt size increases. Actual provider cost, latency and battery impact have not been measured. |

The iOS export included every variant of three font families. Importing only the four faces used by the design reduced uncompressed font assets from 2,385,004 to 288,356 bytes in consecutive local exports. This does not predict App Store download size or startup time.

## Acceptance rules

- A battle is the active persisted skate session. A trick switch changes the visible tape. Returning to that trick restores its eligible cue. Reassigning a clip to recover from a missing session preserves its original battle ID and excludes cross-battle comparisons.
- A pending or unapproved clip cannot supply a cue, instrument or breakthrough. Unusable footage offers a recording correction. A service outage offers a separate recovery message. A grounded detail from an unrelated visible phase may still appear when another phase is limited.
- The native registry accepts nine strict variants. The model never selects components. Validated events cover flip catches, foot zones at touchdown, shoulder orientation on straight ollies and step-offs at first contact. The board and axis diagrams are categorical guides. They do not report coordinates or angles. Cue wording comes from local event-specific copy. Tap a cue with a screen reader enabled to announce it.
- The previous submitted take in capture order is pinned at acceptance. There is no search for a more flattering baseline. DeltaSync requires two distinct sources, known chronology, matching owner, session, battle, trick, explicit stance, direction, event family, camera view and dimensions. A change between two different step-off feet remains unverified. A skater confirms matching moments for synchronized playback and matching scale and position for ghost mode. Spatial registration is manual. Re-encoded duplicates with different bytes cannot be recognized reliably.
- A confirmed make requires an acknowledged skater outcome. A mechanical breakthrough requires a compatible observed transition. Neither is evidence that coaching caused a change. An older install or a reinstall may have account history without local video, battle IDs or the pinned pair. Such history cannot earn a comparison.
- Reconciliation runs on sign-in, network return and foregrounding. While active, the app also checks due clip work every eight seconds. Native iOS transfers may continue during suspension. JavaScript timers, including the three-minute PUT cancellation timer, resume when the OS schedules the app. Force quit or reboot requires relaunch. Cancellation stops local tracking and the active PUT. A job already accepted by the server may finish and consume usage.

## Verification and rollout

Local validation passed 242 tests across 37 client suites and 542 API tests with four skipped and three dependency warnings. Type checking, lint, boundary checks, release profiles and generated API types passed. The iOS export produced a 4,987,856-byte Hermes bundle. The worker round trip used a real test MP4 with a stubbed analysis provider. These results do not cover a signed native build or live model evaluation.

Use `npm ci`, install `services/api/requirements.txt` into `services/api/.venv` with Python 3.12, then run `npm run verify:all` and `npm run bundle:ios`. The API contract has additive `attempt_key` and `frame_observation` fields. Deploy the API and worker together before clients rely on replay protection. Legacy clients can omit the key. A rollback to an older client that does not recognize review rows needs a queue compatibility check before distribution.

| Regression | Tests |
| --- | --- |
| False progress, unsupported comparison, invented baseline and contaminated evidence | `src/domain/__tests__/canvas.test.ts`, `services/api/tests/test_attempt_compare_logic.py`, `test_stats_routes.py`, `test_trick_clip_compare.py` |
| Schema and frame gates, provider cost, consent timing and repeated completion | `services/api/tests/test_canvas.py` and the client canvas suite |
| Cold restart, scoped approval, later imports and session isolation | `src/store/__tests__/reviewDraft.test.ts`, `sessionIsolation.test.ts`, `outboxStore.test.ts` |
| Upload replay, failed media preflight, ownership, deadlines, stale replies and rate limits | `src/store/__tests__/upload.test.ts`, `nativeTransfers.test.ts`, `prepareVideo.test.ts`, `ownedMedia.test.ts` |

Run the [physical device checklist](physical-device-release-gate.md) against isolated staging. Include these additional cases.

1. Deny camera access, import a clip, kill the app before approval and reopen the draft. Verify no upload, then discard it and check the library original.
2. Record in airplane mode, approve, relaunch, switch tricks, reconnect and film while the earlier job completes. Inspect the database for one clip, one job and one quota decision. Check cancellation during PUT, logout and a second account.
3. Use two labeled recordings for each event. Check the indicated time against the source frame, including variable frame rate, portrait rotation and slow motion. Reject changed viewpoints, swapped stance, cropped feet and repeated files. Confirm that a mismatched pair cannot advance through a synced make.
4. Check split playback drift and ghost alignment with a fixed tripod, then try moving the camera. Check a small iPhone, large text, reduced motion, VoiceOver and low storage. Confirm resumed results, per-clip metadata warnings, Apple revocation, purchase and restore.
5. Measure end-to-end latency, bytes, inference cost and abstention rate by event on real clips before release. The checked-in live regression registry is empty. Offline fixtures and provider stubs cannot establish coaching accuracy.
