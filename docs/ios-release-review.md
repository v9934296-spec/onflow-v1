# OnFlow iOS release review

This review records an earlier revision. See the [updated implementation and outstanding release checks](launch-recovery.md).

**Hold TestFlight and public release.** The branch incorporates the API settings and fresh installation migrations from the deployed beta revision `969b383`. It keeps the original bundle ID, Apple-only sign-in, live monthly and annual offerings and existing Pro entitlement.

## What changed

- `src/store` moves pending work to SQLite and imports existing queues by key. Account changes invalidate requests, cached results and old upload continuations. Sealed media expires on a subsequent app launch or authentication check after 30 days. Only verified OnFlow copies are eligible for removal.
- `app/capture.tsx`, `app/review.tsx` and `src/store/inspectVideo.ts` separate camera controls from the preview, require audio permission and use a native take ID. Upload initiation reads dimensions and duration from the file.
- `src/api`, `app/analyzing.tsx` and the domain mappers validate receipts, distinguish session conflicts from duplicate submissions and suppress unsupported assessments. The OpenAPI snapshot was regenerated from local FastAPI.
- Result and History use the original trick, session and capture time. A server-only result without a verified local attempt association is read-only. Offline attempt batches are limited to 100.
- Profile requires typed deletion and checks export ownership. Paywall handles delayed entitlement updates, restore and subscription management. Renewal text uses the reference client wording adapted for monthly and annual plans.
- The API links billing identities without overwriting a concurrent webhook tier change. The deletion worker accepts both legacy and current job arguments and retries incomplete object cleanup.

## Remaining release work

1. Confirm policy accuracy with the owner. The linked policy describes retention that differs from the worker's default behavior. Check consent recording, App Store privacy disclosures and client crash reporting. Check existing lifetime subscribers separately. The connected lifetime package lacked an iOS product.
2. Complete the physical compression experiment in [EXP-001](exp-001-compression.md). The current implementation checks ceilings but does not provide a verified transcoder or strip location metadata. Use only consented test footage without sensitive metadata.
3. Complete offline session creation and missing-session reconciliation, durable handling of multiple offline session ends, History session and trick views, recap, pagination, unread state, Profile statistics, and saved-outcome confirmation. Confirm imported clip timestamps and modifier fidelity. Verify rejection recovery and partial queue migration on device. Unsupported queue payloads are retained for recovery but still need a user-facing recovery flow.
4. Run [physical QA](physical-device-release-gate.md) and the [launch checklist](launch-qa-checklist.md), including application termination, loss of cellular coverage, Apple revocation, StoreKit purchase and restore, export and deletion on a disposable account, VoiceOver, small screens, Dynamic Type and labeled video quality. Automated tests use simulated native storage and store calls. The PostgreSQL exercise used isolated synthetic accounts, local object storage and ARQ serialization with a mocked Redis pipeline.
5. Verify a signed simulator and device build with the correct Expo account. A Metro export is insufficient for this gate. Establish the minimum compatible client and test the same release SHA on staging, API and worker. Never submit an unrelated latest build.

## Deployment and rollback after approval

Back up the database and record the current deployment IDs. Review migrations on a disposable PostgreSQL copy first. The inherited Alembic bootstrap creates legacy tables only on an empty schema. No new columns, indexes or data backfill are required for the billing or worker fixes. Roll out the worker before the API so previously queued deletion jobs remain compatible. Reconcile previously failed deletions separately. Confirm health, worker throughput and one controlled upload before distributing to a test cohort.

If verification fails, stop distribution, pause affected jobs and restore the known working service versions together. Do not downgrade the database or erase local storage. An old app version cannot read queues migrated to SQLite. Preserve device data and ship a forward-compatible client fix before resuming tests. Recheck billing grants and queued deletions before restarting workers.

## Automated checks

At client revision `35e99e2`, the phase 0 checks passed with 187 tests. The backend passed 517 tests with four live Gemini tests skipped. Expo prebuild generated the iOS project and the production-profile export produced a Hermes bundle. No signed archive, device QA, App Store submission or service deployment was performed.
