# Zero-tab closed-beta assessment

**NO-GO.** Device capture, live analysis quality, device persistence, native navigation, account boundaries, consent, purchases and installed builds remain open. A passing automated suite cannot clear those gates. This is a partial migration for review.

## Experience and scope

The tabbed dashboard has moved to Overview. Film opens on the existing Expo camera and presents the active trick, a battle cue when eligible, and actions for the session, tape, account and overview. Permission recovery still allows library selection. A recording or import passes a real file check and video probe before Review. Review carries the filmed trick and session into the existing durable queue. A pending upload can be left without losing the queue entry.

Understand uses the original video. The client selects an observation, a landing-contact view or a practice drill from references to validated mechanics. No model-generated UI executes. Progression Tape merges authenticated history with owned local receipts. Measure uses the most recent eligible prior local clip, matched by owner, trick, selected stance, direction and landing phase. It presents independent playback and distinguishes whole review ratings from physical change. Land records the skater’s call even without a baseline. First-make copy applies only to matching recorded local clips in this session.

See the [implementation ledger](zero-tab-ledger.md) for task status, file lists, inspection scope and commits. The full source diff starts at `33f1525`. No runtime dependencies, migrations, paid builds, infrastructure changes, pricing changes, deployments or merges. The feature branch started two commits behind main. Integration with those changes remains unverified.

## Protected integrations

- Runtime parsing and the clip mapper now admit optional issue identifiers and structured actionable cues from the existing response. Malformed optional coaching cannot invalidate an otherwise usable observation. The API, model prompts, worker and generated OpenAPI contract are unchanged.
- Enqueue consumes the capture snapshot. Outbox rows add optional evidence data for restart recovery, with no signed URLs in that projection. Ownership, sealing, deletion and retention use the existing row lifecycle. Review the extra local evidence retention on a device before release.
- Reconciliation hydrates the outcome queue when no dashboard has mounted. Existing authentication, billing, quota, retry and consent services remain in place. The server accepts immutable attempt replays. The user can override the engine before saving. Editing accepted server outcomes is outside this contract.
- The prior dashboard, manual session logging, trick catalog, onboarding, profile, personalization, account management, history modes and paywall remain reachable in source. Queue removal moved to the processing screen. Remote cancellation is not promised.

## Acceptance matrix

PASS applies to the named automated check only. BLOCKED means live or native evidence is missing. Recheck every blocked row in the [physical device protocol](physical-device-release-gate.md) using this branch’s camera entry and tape.

| Check | Result | Evidence or missing verification |
|---|---|---|
| Real camera capture | BLOCKED | No camera device or installed native client |
| Real video import | BLOCKED | No native picker or supplied test footage |
| Actual analysis integration | BLOCKED | Contract tests stub analyzers. No signed-in live clip run |
| Evidence-qualified coaching | BLOCKED | Eligibility tests pass. No independently labelled clip review |
| Invalid GenUI payload | PASS | coaching.test rejects unknown, extra, missing, stale and version-mismatched fields |
| Moderate evidence | PASS | Limited observations survive without corrections or ratings in coaching.test |
| Unusable evidence | PASS | Mapper truth and coaching tests withhold observations |
| Repeated attempts | PASS | attempts, history and sessionAttempts tests cover order, count and identity |
| Trick switching | PASS | captureContext and history tests pin trick, stance and session |
| Offline preservation | BLOCKED | ownedMedia and durableStorage use test doubles. Physical file recovery outstanding |
| Restart recovery | BLOCKED | Store rehydration tested. Process termination with real media outstanding |
| Interrupted uploads | BLOCKED | upload tests cover resumed PUT. No real interrupted transfer |
| Duplicate requests | PASS | upload and sessionAttempts tests exercise replay and stable receipt IDs |
| Duplicate charging prevention | BLOCKED | Quota and retry tests only. No real credit reconciliation |
| User outcome overrides | PASS | outcome and sessionAttempts test skater call and immutable replay |
| First-attempt make | PASS | experience and history tests require no prior miss |
| Valid comparison | PASS | history tests cover rating direction, ties and latest eligible baseline |
| Invalid comparison | PASS | history tests reject wrong owner, stance, direction, trick, phase, insufficient evidence and self |
| Breakthrough eligibility | PASS | history tests exclude pending, missed, earlier make and missing receipt |
| Authentication | BLOCKED | authStore tests only. Apple login and expiry on device outstanding |
| Account isolation | BLOCKED | sessionIsolation and outbox tests only. Native switch and media purge outstanding |
| Consent | BLOCKED | accountActions tests cover opt-out receipts. Live revocation outstanding |
| Existing feature preservation | BLOCKED | Route inventory and automated regressions only |
| Native build viability | BLOCKED | No installed iOS or Android build. JS exports do not verify native modules |

## Weighted readiness

This scorecard reports verified coverage by category. A category earns its specified weight only when its applicable checks have passed. Blocked categories are unscored. This conservative lower bound is not a prediction of product quality.

| Category | Weight | Evidence |
|---|---:|---|
| Core workflow | 20% | BLOCKED on real clip round trip |
| Evidence integrity | 20% | BLOCKED on labelled media and review of coaching relevance |
| UI and UX | 15% | BLOCKED on HTML comparison, rendered screens and assistive technology |
| Reliability and recovery | 15% | BLOCKED on device restart and interrupted transfer |
| Existing functionality | 10% | BLOCKED on route traversal, purchase restore and credit accounting |
| Security and privacy | 10% | BLOCKED on account switching, deletion and revocation |
| Performance | 5% | NOT TESTED on device |
| Testing and maintainability | 5% | PASS for automated repository gate, contract coverage and recorded maintenance checkpoints |

The automated gate accounts for **5 of 100 weighted points** under this all-checks-required rule. The remaining 95 points lack sufficient evidence. The product’s total readiness is unscored. Of the 24 acceptance checks, 11 pass at the stated automated scope and 13 remain blocked.

## iPhone reference review

The founder supplied a ten-screen image after the initial implementation. iOS is the primary target. The image informs the following native changes. This is a source review, with no claim of pixel parity.

| Reference | Implemented interpretation and gaps |
|---|---|
| Splash / brand | Orange vector mark and wordmark on the dark loading and Apple sign-in surfaces. Original photo and final brand artwork were unavailable. No fabricated skate footage. |
| Film It | Compact menu, trick and stance, torch, Record and Import controls, red shutter, front/back switching. The FLM button opens an iOS action sheet. |
| Processing | In-progress activity indicator and real queue states. The service does not expose separate movement and coaching percentages or a verified 5–10 s estimate. |
| Understand It | Native video controls, observation, optional correction and drill. A drill appears only with a linked suggestion. |
| Measure the Shift | Previous/current selections with local stills and one player. No pop height, flick timing or physical change percentage is inferred from an outcome. |
| Land It | Recorded call, scoped first-make card, repeat and next-trick controls. |
| Battle Mode | Saved clip count, confirmed calls and pending clips. Ring represents fraction with synced calls, independent of success. |
| Progression Tape | Real trick filters over loaded history, scoped make/miss labels and optional owned thumbnails. |
| Trick drawer | Native modal, catalog search, existing stance and direction modifiers. The existing natural stance preference (regular/goofy) stays distinct from attempt modifiers (regular/switch/nollie/fakie). No invented favorites. |
| Profile / settings | Account stats and navigation rows for tape, sessions, plan, preferences and overview. No invented avatar, username or premium status. |

The existing OnflowVideo module adds an optional iOS preview function using AVAssetImageGenerator for contact sheets. It accepts local app-owned queued files and returns a small JPEG in memory. No encoder behavior changes. Missing files and older clients omit the preview. This Swift addition is **uncompiled** here. Test it with an updated native client, including account switching, revoked access and long history lists. The first frame is for identification only.

## Independent final review

Rechecked the diff against the ticket, existing route inventory, server schemas, device protocol and persistence paths. The named HTML was absent from the upload and repository. No comparison to the authoritative prototype or rendered native screens was possible. Small and large layouts, outdoor contrast over footage, accessibility order, reduced motion, safe areas, deep links, Android Back and iOS gestures remain unverified. Legacy modules are retained until replacement behavior can be demonstrated.

The review identified several migration risks. The cold-start outcome queue needed restoration without Overview. Unqualified historical attempt numbers could mislead. A malformed optional cue could suppress an entire result. Long cues and recording controls could overlap. The implementation now restores the queue, omits those numbers, discards malformed optional data and gives the camera controls a separate layout region with scrolling cue text. Re-run the device protocol before retiring old code.

No validated frame selection, timed phases, foot coordinates, axis calibration or alignment exists in the inspected clip contract. PhaseTimeline, GripTapeMap, AxisFrameLock, ghost overlays and synchronized playback remain unavailable. A landing review is not a spatial measurement. The text and issue matching rules are conservative heuristics. They can reject a valid cue or miss a misleading statement. Tested schema integrity cannot establish model accuracy. Historical comparison requires locally saved evidence. Older receipts can acquire it on reopening. Remote footage can be absent after server cleanup.

**Performance** is UNMEASURED for camera response, preflight p95 (target below 500 ms), analysis median (target below 10 s), playback response, rendering overhead and device request counts. Sample size is zero for each. On device, time capture completion to review availability and supported-clip submission to completed analysis separately. Report the device, build, clip properties, connection, sample counts, failures and both distributions. Check foreground and resumed request traces for duplicate work. No production traffic was generated.

## Rollback

Keep the PR in draft. To unwind on a review branch, revert the migration commits newest first, retaining the existing durable clips and queue. The additional outbox property is optional. Older clients may drop the coaching projection when rewriting rows. Exercise upgrade and rollback with pending attempts before rollout. No server rollback is required.

## Verification record

- Clean baseline at 33f1525 passed 204 client tests. The API suite passed 531 with 4 skipped and 3 warnings using the requirements venv.
- Before the final iPhone reference pass, `ONFLOW_PYTHON=/workspace/scratch/env/bin/python npm run verify:all` passed. It ran typecheck, lint, boundary probes, release profile checks, generated API types check, 223 Vitest tests and the API suite with the same counts. The optional live analyzer tests did not run. No backend source changed in the iPhone pass.
- The Android JS export passed before the iPhone pass using a project-local output directory after Expo rejected an external output path. Android was not the final visual target.
- Native installation, Maestro smoke, iOS camera, AVFoundation thumbnail decoding, live uploads, Apple auth, store transactions and native performance are unverified. No Xcode or connected iPhone was available. No paid build requested.
- After the iPhone reference changes at `eb19fd3`, `npm run verify:phase0` passed, including 223 tests in 40 files, and `CI=1 npm run bundle:ios -- --max-workers 2` exported the iOS JavaScript bundle. This verifies Metro packaging only.
