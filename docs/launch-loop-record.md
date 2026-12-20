# Launch loop and record

This branch implements every remaining P0 item that can be closed in code. Main already landed the overlapping P1 History, Profile, and offline-session work in the launch-recovery merge. Device, store, and cohort gates stay operator work. P2 spectacle is intentionally absent: no skeleton overlay, no phase scores, no EvidenceTag.

## Closed in this change

| Item | What landed |
| --- | --- |
| Location stripping | Client strips GPS atoms on the owned copy before `initiate-upload`. The API strips again on complete-upload. Removed boxes are replaced with equal-sized `free` padding so media offsets stay valid. |
| Policy / retention | Completed and failed analysis blobs stay until account deletion. Playback URLs use a 1-hour operational TTL when clips are retained. |
| Crash reporting | Client queues scrubbed fatal/nonfatal errors and posts them to `POST /api/v1/client-crashes`. |
| Lifetime IAP | Paywall shows `$rc_lifetime` only when RevenueCat returns a live package with a price. Prices are never hardcoded. Existing lifetime buyers already receive Pro through the entitlement. |

## Already on main

History clips/sessions/tricks, session recap, cursor pagination, unread markers, Profile identity and synced stats, and offline session creation with a client-minted id are on `main` from the launch-recovery merge. This branch keeps that work and adds the P0 items above.

## Still requires an operator

These cannot be proven from this Linux environment:

1. **Physical QA** on an iPhone using [physical-device-release-gate.md](./physical-device-release-gate.md) and [launch-qa-checklist.md](./launch-qa-checklist.md).
2. **Signed device build** (`eas build --profile device-preview --platform ios`). A Metro export is not a substitute.
3. **Same SHA on API and worker.** `GET /health` `release_sha` on both Railway services must match the commit under test.
4. **EXP-001 compression.** A native encoder now exists on main. [exp-001-compression.md](./exp-001-compression.md) is still unmeasured on a physical iPhone. Do not treat 6 Mbps as closed.
5. **Labeled 20–30 clip quality set.** Consented footage only. The regression fixture registry is still empty.
6. **Hosted privacy policy publish.** The repo now retains clips until deletion. The live page at `https://onflow-legal.pages.dev/privacy` is outside this repository and still needs an owner publish if its wording differs.
7. **Lifetime App Store product.** RevenueCat must return a connected iOS lifetime package. This environment cannot create App Store products.
8. **TestFlight, 5–10 skaters, second-session return.** After the loop is proven on device.

## P2

Per-component evidence stays next-release. Skeleton or phase scores before calibration would copy competitors and spend the honesty advantage. Do not add them until the labeled set and EXP-001 exist.
