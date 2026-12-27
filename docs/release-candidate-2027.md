# OnFlow V1 integrated release candidate

**Status: code-level verification only. Hold public release pending native-device, production integration, coaching quality, and store checks.**

This candidate combines main `e9b0f67`, the zero-tab UX from #51, capped analysis allowances from #58, and the strict evidence / offline catalog / local video storage changes from #50. It also incorporates the existing session-start and attempt logging fixes (78a5b49, a98b4f6) with account-scoped durable queues. None of these changes deploy production services by themselves.

## Integration decisions

- Keep camera-only filming from main and the zero-tab native camera interface. Camera recording never requires microphone permission.
- Start sessions locally, persist their original IDs and synchronize in the background; no request is needed when offline. Save outcomes locally before transport and only call an outcome confirmed after the matching server receipt.
- Use the bundled canonical trick catalog or validated cache immediately; refresh without rearranging a list while someone is selecting a trick. Existing per-account recent tricks are preserved.
- Only permit DeltaSync changes after exact phase-specific evidence, the same pinned comparison pair, both frames rendered and the skater confirms the same moment. Ghost overlay additionally requires compatible native torso-position and scale checks. No native module support means no ghost.
- Reconcile #58's capped allowances with the analyzing screen: quota exhaustion goes to plans/credits, rather than treating a real cap as a stale entitlement. Already subscribed users can load the two credit-pack offers, but cannot buy another subscription.
- Keep local copy cleanup opt-in and preserve queued drafts, in-flight uploads, analysis records, and camera-roll originals.

## Verified in this candidate

- TypeScript, lint, boundaries, release configuration, generated API types, and 292 client tests (47 suites) passed.
- 563 API tests passed, 4 skipped, 3 dependency warnings. Tests use local/mocked provider and payment boundaries; passing CI is not live service acceptance.
- iOS JavaScript bundle exported successfully; this is not a signed native build.
- The Pro credit-pack regression failed before the fix (loading state persisted) and passed after the fix.

## Pending real footage and AI checks

A no-provider preflight decoded eight distinct existing clips (four kickflips and four frontside shove-its) end to end with no decode errors. The existing OpenCV first pass marked all eight usable. Four had more than 420 actual decoded frames, so the first-pass read ceiling omitted their final frames. For these variable-rate clips, estimated duration and motion-window timestamps derived from frame-count/FPS also differed from source timestamps. This is evidence of incomplete first-pass coverage and approximate timing, **not proof of a missed trick or incorrect coach output**. The live provider path must be tested with consent and a capped budget. Do not check footage into Git.

The eight-clip smoke set visually appears to contain only makes, with the same skater in the supplied manifest. This is provisional, not independent ground truth. Before a provider test, freeze anonymized clip IDs and obtain independent outcome, called trick, stance, camera view, source timestamp and visible-event or abstention labels. Expand to include misses, other skaters, stances and framing conditions. Evaluate blind trick recognition separately from called-trick coaching. Compare unsupported or contradictory claims, useful specific cues, timestamp validity, abstentions, retries, actual elapsed time and billed cost. This smoke set is not the 100-clip release evidence gate.

## Remaining gates

1. Integrate/review Apple account lifecycle changes in #48 separately. Do not blindly combine unrelated dependencies or deploy an older branch.
2. Build the exact reviewed native candidate on iOS. Confirm current main, API, worker and client contract/version, using isolated staging; production was not modified. Test capture with sound off, no network, stalled service, account switching, restart, discard and resume, replay and local deletion.
3. Verify actual provider output across independent clips (no unsupported precision) and ensure first-pass coverage/timestamps are honest for high-frame-rate and variable-timing footage.
4. Confirm RevenueCat's exact project, app bundle and live catalog. $9.99 monthly (40 analyses), $39.99 annual (480), 3 lifetime free analyses, $2.99/6 and $4.99/12 credit packs are intended code-level plans, not verified store prices. Pro credit packs now load in code. Keep sandbox events out of the production quota database. Test checkout, cancellation, renewal, expiry, restorations for the same account, separate account isolation and idempotent consumable receipts, including failure/retry and refund policy.
5. Signed physical-device acceptance, TestFlight distribution, and actual deployment / rollback verification. No production data, deployment, store configuration or paid analysis changed in this candidate.
