# Apple sign-in, account deletion and subscription rollout

Use Expo project `@death2alionking/onflowv1` and iOS bundle `com.onflow.lite`. Verify the bundle against App Store Connect and RevenueCat before release. Run `npm run verify:all` locally.

## Simulator verification

In [iOS native compile](../.github/workflows/ios-compile.yml), select the intended branch and enable the sign-in smoke test. The same workflow can be started from that branch with the GitHub CLI.

```sh
gh workflow run ios-compile.yml --ref "$(git branch --show-current)" -f smoke=true
```

The default run compiles Debug. The smoke test compiles Release with local simulator signing for Keychain access, then checks a fresh launch and a relaunch with larger text. Inspect both screenshots in the `onflow-sign-in` artifact within three days. Confirm the native button and account notice are visible without clipping. The workflow stays signed out. Apple authentication, StoreKit and production signing still need separate checks.

## Which credentials go where

| Purpose | Location | Verification |
| --- | --- | --- |
| Sign in with Apple | [Identifiers](https://developer.apple.com/account/resources/identifiers/list) and [Keys](https://developer.apple.com/account/resources/authkeys/list) in Apple Developer | Verify the App ID capability and choose a Sign in with Apple key associated with this app or its primary App ID. |
| Server-side revocation | Protected variables on both the API and ARQ worker | Set the Apple team ID, key ID, private key and independent queue encryption key described below. |
| Store product metadata | [App Store Connect team keys](https://appstoreconnect.apple.com/access/integrations/api) | Configure the App Store Connect API credential in the RevenueCat iOS app. Check the key status and both subscription listings. |
| Subscription validation | [In-App Purchase keys](https://appstoreconnect.apple.com/access/integrations/api/subs) | Configure the In-App Purchase credential and issuer ID in the same RevenueCat app. |
| Distribution | EAS managed credentials for the owning Expo account | Verify the team, App ID, signing certificate, provisioning profile, entitlement and App Store Connect app record before a signed build. |

Use a protected credential manager to transfer private material. Never enter a private key in app configuration, logs, Git, tickets or chat. Keep existing working signing keys and active integrations in place until replacements have been validated.

## Server settings

Use the same settings on the API and worker.

- `ONFLOW_APPLE_BUNDLE_ID` defaults to `com.onflow.lite`.
- `ONFLOW_APPLE_TEAM_ID` and `ONFLOW_APPLE_KEY_ID` are the ten-character Apple Developer identifiers.
- `ONFLOW_APPLE_PRIVATE_KEY` holds the Sign in with Apple PEM. Actual newlines and escaped newlines are accepted. The billing and distribution credentials serve different purposes.
- `ONFLOW_APPLE_REVOCATION_KEY` is a dedicated Fernet key. Generate it once in a secure provisioning environment with `cryptography.fernet.Fernet.generate_key()`. Store the same value in both services. Retain it through all pending work and backups. Changing it before draining the queue makes pending tokens unreadable.
- `ONFLOW_RC_WEBHOOK_SECRET` holds only the secret. RevenueCat must send the matching authorization header with the Bearer scheme.
- `ONFLOW_RC_PRO_PRODUCT_IDS` must include `com.onflow.lite.monthly` and `com.onflow.lite.yearly`. Preserve any valid legacy product IDs. Verify whether any existing lifetime access needs to be honored before changing that list.

From `services/api` in each service environment run `python -m app.apple_preflight`. This checks local formats, signing, encryption and product settings without making network calls. A pass cannot establish that Apple has enabled the key or that secrets match across services.

## Deployment and rollback

1. Compare the actual API and worker revisions with the intended release. Check that both services use the same database and queue. Establish staging with isolated data, object storage, webhook credentials and Redis. The checked-in EAS preview profiles point at the same API as production.
2. Back up and rehearse on a restored database. From `services/api` run `alembic current` then `alembic upgrade head`. This includes the earlier media cleanup and clip direction migrations and adds `20261221_apple_revocation`. The new table and due-time index start empty. No account backfill or rewrite is needed. The new table holds only encrypted pending tokens, random IDs and retry metadata.
3. Roll out the worker first, then the API, then a new iOS binary from the same release. Test the new endpoint before distributing the client. Existing clients retain the original account deletion API. Automatic revocation requires the new client and server. Older deletions cannot be retroactively revoked from an anonymized account.
4. Confirm the app's monthly and annual offerings unlock `onflow-lite Pro`. Route sandbox deliveries to the matching staging API at `/api/v1/webhooks/revenuecat`. Keep sandbox events isolated from live entitlements. Verify a disposable purchase, restore, renewal, cancellation and expiration. Compare RevenueCat delivery history with the signed-in account's server tier. Do not switch or duplicate production deliveries until the receiving service, database and subscriber mapping are verified.
5. On a signed physical iPhone test Apple cancellation, new sign-in, returning sign-in without email, sign-out and revocation. On a disposable account, type DELETE and confirm with the same Apple Account. Verify that the server invalidates the session, the app removes owned media, the worker removes the revocation row and Apple disconnects the app. An App Store subscription must be cancelled separately.
6. For rollback, stop distributing the new client, roll back the API and retain a compatible worker and the encryption key until all pending jobs have drained. Prefer keeping the additive schema. The downgrade guard refuses to drop a nonempty revocation table.

## Failure handling

The new client sends a single-use Apple authorization code to `POST /api/v1/account/apple-deletion` after typed confirmation. The API verifies the identity returned by Apple against the signed-in account and checks that binding again while committing the deletion. It stores the encrypted refresh token in the deletion transaction. The worker calls Apple and removes the row only on HTTP 200.

An invalid or mismatched code leaves the account intact. Cancellation sends no deletion request. When the Apple connection is unavailable the user can retry or explicitly choose OnFlow-only deletion and remove the Apple grant manually in Settings. No automatic fallback sends a second destructive request.

The worker checks up to 20 due rows every two minutes. Failures use increasing delays capped at six hours. Investigate `apple_revocation_configuration_missing` or `apple_revocation_needs_operator` promptly. Inspect counts, oldest creation time and attempt counts only. After 12 failed attempts, fix the credential or connectivity issue and reset only the affected rows' attempt counts and due times through approved database operations. Never export tokens to diagnose a failure.

Before TestFlight distribution, verify the exact signed build ID, App Store Connect processing status and the [physical device release gate](physical-device-release-gate.md).
