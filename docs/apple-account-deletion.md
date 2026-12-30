# Apple account deletion rollout

This release keeps the existing authenticated `DELETE /api/v1/account` route for
older clients and explicit manual deletion. The new iOS client uses a fresh,
single-use Sign in with Apple authorization code after confirming deletion.
It sends the code to `POST /api/v1/account/apple-deletion`; the API exchanges it
and verifies that Apple's signed ID token matches the account being deleted.
The encrypted refresh token is written in the same transaction as the account
deletion request. The ARQ cron retries Apple's token revocation endpoint and
removes the queue item only on a successful response. The client does not
persist the code. Cancellation or a mismatched Apple account does not delete
anything. When the grant cannot be disconnected programmatically, the user may
explicitly choose OnFlow-only deletion and remove the grant in Apple Settings,
per [Apple TN3194](https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple).

## Before rollout

- Create/use a Sign in with Apple key for the correct Apple Developer team and
  existing iOS bundle identifier. This is separate from App Store billing keys.
- Configure the same protected values in the API and worker:
  `ONFLOW_APPLE_TEAM_ID`, `ONFLOW_APPLE_KEY_ID`, `ONFLOW_APPLE_PRIVATE_KEY`
  (PEM; escaped line breaks accepted), and the dedicated
  `ONFLOW_APPLE_REVOCATION_KEY` (one persistent Fernet key, generated securely).
  Verify the existing `ONFLOW_APPLE_BUNDLE_ID`. Never log or commit credentials.
  Keep encryption key backups protected; changing it before draining pending work
  can make the queued tokens unreadable.
- Rehearse migrations on a backup/restored, isolated database before deploying.
  The migration adds an empty, independent encrypted revocation queue; no
  existing accounts are altered. The downgrade refuses to drop pending work.
- Deploy API and worker with the new schema before distributing the updated iOS
  binary. The old signed binary will not invoke the new endpoint.
- Use a disposable Apple-linked test account on a physical iPhone with a matching
  staged API/worker. Verify cancel, wrong Apple identity, valid exchange/receipt,
  revoked bearer, local copies removed, and eventual grant revoked at Apple.
  Test failure/retry without spending or deleting an actual customer account.
- Legacy deletion still removes OnFlow data; old deleted identities cannot be
  retroactively revoked without a valid Apple token.
- Review and monitor counts/age of queued revocations (never token contents).
  After twelve failures, the worker logs operator attention and leaves the
  encrypted row in place. Resolve configuration/connectivity, then explicitly
  reset attempts and due date only for affected rows. Rollback should retain
  the additive schema and a compatible worker/key until pending work drains.

Provider token exchange and revocation tests use mocked HTTP responses and
generated test-only keys; they do not prove credentials or live Apple connectivity.
