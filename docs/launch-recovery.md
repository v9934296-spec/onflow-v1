# OnFlow iOS release candidate

For the subsequent Apple deletion migration and billing checks, follow [Apple rollout](apple-release.md).

**Hold TestFlight distribution until the native build and device gates pass.** This is the local `fix/launch-recovery` branch based on `5954848`. No live migration, deployment, purchase, account deletion or App Store submission took place during verification.

## What changed since the review

| Path | Behavior |
| --- | --- |
| Account deletion | Session revocation, removal of account data and recording of media keys share a database transaction. A five-minute worker sweep retries missed cleanup. The phone seals all rows before deleting files and retries individual failures on later hydration. |
| Upload | Verification reads the size and a short signature. Storage timeouts produce a retryable failure. Failed object cleanup keeps the abandoned clip record available for retry. iOS progress displays observed bytes. |
| Analysis | A validated terminal response updates the local record immediately. History resumes pending work while online. A worker sweep resubmits stale pending jobs and expired leases using the same clip ID. |
| Sessions | The phone can queue new sessions and several independent session ends. A missing session offers explicit reassignment, recreation from a saved snapshot or an unassigned clip. Older rows can lack the snapshot. |
| Results | The manual call stays pending until sync confirms it. Rejected calls no longer appear confirmed after dismissal. |
| History | Clips support pagination and local unread markers. Sessions show synced manual attempts. Trick groups cover the pages loaded so far. |
| Profile | Synced session, attempt and landed totals exclude deleted records. Skaters can withdraw future model-training retention consent. That choice alone does not remove prior retained copies. |
| iOS video | A new native module prepares H.264 MP4 video and audio. It omits source metadata and retries oversized outputs at a lower bitrate. Sending an eligible original requires a separate confirmation because the file may include location data. |

## Verification and build

Run `npm ci`, install `services/api/requirements.txt` into `services/api/.venv` with Python 3.12 and run `npm run verify:all` from the repository root. The suite compares FastAPI's OpenAPI output with the committed snapshot and checks generated TypeScript. Run `npm run bundle:ios` with the intended public environment values.

The isolated PostgreSQL check applied Alembic through head twice. A local Redis instance received two replay requests for the same stalled clip and queued a single job. A real ARQ worker then processed a separate synthetic account deletion using local file storage. The file, job and durable cleanup row were removed. Live object storage, Apple, RevenueCat and Gemini were outside that exercise.

Expo generated the iOS project and located `OnflowVideoModule`. Prebuild warned that the configured native background color needs `expo-system-ui`. The manual [iOS native compile workflow](../.github/workflows/ios-compile.yml) checks the pod and builds the simulator target on macOS. Enable the optional sign-in smoke test to capture both launch screens. The native module requires a rebuilt binary.

## Rollout after approval

1. Confirm the target environment before using a test account. The three EAS profiles currently share one API URL. Use isolated staging resources and disposable media for testing.
2. Back up the database and rehearse on a copy. Run `alembic upgrade head` from `services/api` to add `20261220_media_cleanup` followed by `20261220_clip_direction`. Keep the schema in place during an application rollback. The downgrade guards protect pending cleanup and recorded directions.
3. Update the ARQ worker and API from the same revision before distributing the new iOS build. Confirm the worker schedules both recovery sweeps. An older API can ignore the client session UUID. Verify repeated starts return one ID and the activity and paged history routes respond correctly.
4. Check storage outages, queue loss, upload, manual call sync and deletion end to end. Monitor the oldest pending cleanup and jobs with expired leases. Historical deletions that already lost their storage keys need separate reconciliation from backups or storage inventories.
5. On a physical iPhone, run [EXP-001](exp-001-compression.md), [device verification](physical-device-release-gate.md) and the [launch checklist](launch-qa-checklist.md). Include portrait and landscape footage, audio, GPS metadata inspection, force quit, weak cellular, Apple sign-in and revocation, purchase, restore, account switching and VoiceOver. Validate analysis quality with independently labeled clips.
6. Reconcile privacy policy wording, retention behavior and App Store disclosures. Verify legacy subscriber access and select the exact tested build for release.

After a cold start, History can show the first saved page of up to 50 clips and 50 sessions, up to 20 completed reviews and up to 10 opened session recaps. Each cache is capped at 512,000 serialized characters. Sign-out and deletion clear these snapshots. Temporary media links stay in memory. Offline playback depends on a local file. The upload and attempt queues have separate recovery rules.

The app preserves incompatible queue data for recovery. A dedicated recovery screen remains outstanding. Imported clips fall back to the phone's recorded import time when the source creation date is unavailable.
