import { mapScore } from "../mappers/score";
import { selectBaseline } from "../delta";
import { battle } from "../battle";
import facts from "../../../services/api/app/schemas/event_facts.json";
import { describe, expect, it } from "vitest";
import { battleRows, breakthrough, compare, evidenceFor, readEvidence, safeInstrument, type Frame } from "../canvas";
import { mintLocalId, mintSessionId, mintTrickId, mintUserId } from "../mappers/ids";
import { mapClipJob } from "../mappers/clipJob";
import type { OutboxRow } from "../models";

const sessionId = mintSessionId("battle-1");
const trick = { trickId: mintTrickId("flip"), stance: "Regular", canonicalName: "Kickflip", direction: null };
const frame: Frame = { event: "front_off", at_ms: 600, source: "a".repeat(64), view: "side_left", width: 720, height: 1280 };
function clip(index: number, event: Frame["event"], overrides: Partial<Frame> = {}): OutboxRow {
  const analysis = mapClipJob({
    status: "completed", job_id: "server-" + index,
    result: { review_readiness: "usable", landed: "yes", best_cue: "Unrelated claim",
      frame_observation: { ...frame, source: String(index).repeat(64), event, ...overrides },
      quality_signals: { video_readable: true, motion_detected: true,
        mechanics_dimensions: [{ name: "landing_control", evidence: facts[event] }] } },
  });
  return { schemaVersion: 1, localId: mintLocalId("local-" + index), clipId: analysis.clipId, sessionId, battleId: sessionId,
    baselineId: index > 1 ? mintLocalId("local-" + (index - 1)) : null,
    ownerUserId: mintUserId("me"), state: "ready", trick, analysis, mediaKind: "recorded", mimeType: "video/mp4",
    capturedAt: new Date(100000 * index).toISOString(), captureTimeKnown: true, durationSeconds: 6, sizeBytes: 1024,
    bytesUploaded: 1024, attemptCount: 0, nextRetryAt: null, errorKind: null, localUri: "file:///" + index };
}
const earlier = clip(1, "front_off");
const latest = clip(2, "both_on");
const pair = { priorId: "a", currentId: "b", before: "front_off", after: "both_on" };
describe("constrained instruments", () => {
  it.each([
    { kind: "PhaseTimeline", at: 340, duration: 6, event: "catch_air" },
    { kind: "GripTapeMap", event: "feet_center" },
    { kind: "AxisFrameLock", event: "shoulders_open" },
    { kind: "StepOffAnalysis", event: "front_off" },
    { kind: "MicroDrillCard", event: "back_off" },
    { kind: "ObservationCard", detail: "The front foot touches the ground." },
    { kind: "DeltaSync", ...pair, change: "improved" },
    { kind: "EvidenceRecovery" },
    { kind: "BreakthroughCard", currentId: "b", proof: { kind: "shift", ...pair } },
  ])("validates every prop of $kind and refuses extra executable properties", (props) => {
    expect(safeInstrument(props)).toEqual(props);
    expect(safeInstrument({ ...props, onPress: "doSomething()" })).toEqual({ kind: "EvidenceRecovery" });
  });
  it.each([
    { kind: "PhaseTimeline", at: 6000, duration: 6, event: "catch_air" },
    { kind: "GripTapeMap", event: "catch_air" },
    { kind: "AxisFrameLock", angle: 43 },
    { kind: "StepOffAnalysis", event: "landing" },
    { kind: "MicroDrillCard", event: "unknown" },
    { kind: "ObservationCard", detail: "Maybe 99% better feet" },
    { kind: "DeltaSync", ...pair, change: "worsened" },
    { kind: "BreakthroughCard", currentId: "b", proof: { kind: "shift", ...pair, priorId: "b" } },
    { kind: "WebView" },
  ])("fails closed for invalid $kind", (props) => expect(safeInstrument(props).kind).toBe("EvidenceRecovery"));
  it.each([
    ["catch_air", "timing", "PhaseTimeline"], ["catch_ground", "timing", "PhaseTimeline"],
    ["feet_center", "board_control", "GripTapeMap"], ["feet_bolts", "board_control", "GripTapeMap"],
    ["both_on", "landing_control", "StepOffAnalysis"], ["back_off", "landing_control", "StepOffAnalysis"],
    ["shoulders_parallel", "body_alignment", "AxisFrameLock"],
    ["shoulders_open", "body_alignment", "AxisFrameLock"], ["front_off", "landing_control", "StepOffAnalysis"],
  ] as const)("selects %s only for its own supported target", (event, name, kind) => {
    const analysis = clip(1, event).analysis!;
    const supported = { ...analysis, mechanics: [{ ...analysis.mechanics[0]!, name }] };
    const called = name === "body_alignment" ? { ...trick, canonicalName: "Ollie" } : trick;
    expect(readEvidence(supported, 6, called).instrument.kind).toBe(kind);
    expect(readEvidence({ ...supported, mechanics: [] }, 6, called).cue).toBeNull();
    const dimension = supported.mechanics[0]!;
    expect(readEvidence({ ...supported, mechanics: [dimension, {...dimension, evidence: "unclear"}] },
      6, called).tier).toBe("unusable");
    for (const other of Object.values(facts).filter((fact) => fact !== facts[event])) {
      expect(readEvidence({ ...supported, mechanics: [{...dimension, evidence: other}] }, 6, called).cue).toBeNull();
    }
  });
  it("withholds conflicting diagnoses and admits only independent limited observations", () => {
    const result = earlier.analysis!;
    expect(readEvidence({ ...result, frame: { ...frame, event: "both_on" } }, 6, trick).cue).toBeNull();
    const limited = { ...result, readiness: "limited" as const };
    expect(readEvidence({ ...limited, uncertaintyNotes: ["Setup is dark.", "The pop is cropped."] }).tier).toBe("moderate");
    expect(readEvidence({ ...limited, uncertaintyNotes: ["The landing is cropped."] }).tier).toBe("unusable");
  });
  it("does not infer a step-off from wheel contact or pass instructions through as observations", () => {
    const result = earlier.analysis!;
    const withDetail = (evidence: string) => readEvidence({
      ...result, mechanics: [{ ...result.mechanics[0]!, evidence }],
    }, 6, trick);
    expect(withDetail("The front foot stays on when the wheels touch the ground.").cue).toBeNull();
    expect(withDetail("Keep the front foot on the board.").tier).toBe("unusable");
    expect(withDetail("The board is cropped at first contact.").tier).toBe("unusable");
  });
  it("drops the instrument and cue together when frame evidence degrades", () => {
    const result = earlier.analysis!;
    expect(evidenceFor(earlier).cue).not.toBe("Unrelated claim");
    expect(readEvidence({ ...result, readiness: "limited" }, 6, trick)).toMatchObject({ tier: "moderate", cue: null });
    expect(readEvidence({ ...result, frame: { ...frame, at_ms: 8000 } }, 6, trick).tier).toBe("moderate");
    for (const degraded of [{ status: "pending" as const }, { readiness: "insufficient" as const },
      { uncertaintyNotes: ["feet occluded"] }, { quality: { videoReadable: null, motionDetected: true } }]) {
      expect(readEvidence({ ...result, ...degraded }, 6, trick)).toMatchObject({ tier: "unusable", cue: null });
    }
  });
});

function proof(a: OutboxRow, b: OutboxRow) {
  const candidate = compare(a, b).pair;
  if (!candidate) throw new Error("Expected two comparable clips");
  return { key: candidate.key, previousSeconds: candidate.a.at_ms / 1000,
    currentSeconds: candidate.b.at_ms / 1000, bothRendered: true, phaseConfirmed: true };
}

function aligned(a: OutboxRow, b: OutboxRow) {
  return compare(a, b, proof(a, b));
}

describe("earned progression", () => {
  it("selects only the pinned pair and derives changes from observed events even with conflicting scores", () => {
    const rated = (row: OutboxRow, score: number) => ({
      ...row, analysis: { ...row.analysis!, providerModel: "gemini", mechanics: row.analysis!.mechanics.map(m => ({ ...m, score: mapScore(score) })) },
    });
    const before = rated(earlier, 9);
    const after = rated(latest, 1);
    expect(selectBaseline([before], after)?.candidate).toEqual(compare(before, after).pair);
    expect(compare(before, after).verified).toBe(false);
    expect(aligned(before, after)).toMatchObject({ delta: "improved" });
    expect(selectBaseline([before], { ...after, analysis: { ...after.analysis, frame: null } })).toBeNull();
    expect(selectBaseline([before], { ...after, baselineId: null })).toBeNull();
    expect(battle([before], "me", sessionId, trick).cue).toBe(evidenceFor(before).cue);
    expect(battle([before, { ...after, analysis: undefined }], "me", sessionId, trick).cue).toBeNull();
  });
  it.each(["Both feet aren't on the board at first contact.", "Both feet are on the deck during setup.",
    "Both feet aren’t on the deck at first contact.", "Both feet are on the deck at first contact. Except the back foot.",
    "Both feet are on the deck before first contact."])("refuses contradictory evidence %s", (evidence) => {
    const bad = { ...latest, analysis: { ...latest.analysis!, mechanics: [{ ...latest.analysis!.mechanics[0]!, evidence }] } };
    expect(evidenceFor(bad)).toMatchObject({ tier: "unusable", cue: null });
    const shift = compare(earlier, bad, proof(earlier, latest));
    expect(shift.pair).toBeNull();
    expect(breakthrough(bad, shift)).toBeNull();
  });
  it("cannot award a change before both renders, correct seeks and per-pair confirmation", () => {
    const valid = proof(earlier, latest);
    for (const check of [undefined, null, { ...valid, bothRendered: false }, { ...valid, phaseConfirmed: false },
      { ...valid, previousSeconds: 0 }, { ...valid, currentSeconds: 0.8 }, { ...valid, key: "other" }]) {
      const result = compare(earlier, latest, check);
      expect(result.verified).toBe(false);
      expect(result).not.toHaveProperty("delta");
      expect(breakthrough(latest, result)).toBeNull();
    }
    expect(compare(earlier, clip(2, "both_on", { at_ms: 601 }), valid).verified).toBe(false);
    expect(compare({ ...earlier, mediaRemoved: true }, latest, valid).pair).toBeNull();
  });
  it("compares a matching visible change in either direction, including no change", () => {
    expect(aligned(earlier, latest)).toMatchObject({ verified: true, delta: "improved" });
    expect(aligned(earlier, clip(2, "front_off"))).toMatchObject({ delta: "unchanged" });
    expect(aligned(clip(1, "both_on"), clip(2, "front_off"))).toMatchObject({ delta: "worsened" });
    expect(compare(earlier, clip(2, "back_off")).verified).toBe(false);
  });
  it("rejects incompatible, stale, duplicate, missing, or pending comparisons", () => {
    for (const wrong of [undefined, latest, clip(3, "front_off"), clip(1, "front_off", { view: "rear" }),
      clip(1, "front_off", { width: 111 }), clip(1, "front_off", { source: "2".repeat(64) }),
      clip(1, "catch_ground"), { ...earlier, sessionId: null }, { ...earlier, battleId: null },
      { ...earlier, ownerUserId: mintUserId("other") }, { ...earlier, captureTimeKnown: false },
      { ...earlier, state: "pending" as const }, { ...earlier, sealedUntil: 1 },
      { ...earlier, trick: { ...trick, stance: "Switch" } }, { ...earlier, trick: { ...trick, direction: "Frontside" } },
      { ...earlier, trick: { ...trick, trickId: mintTrickId("other") } }]) {
      expect(compare(wrong, latest).pair).toBeNull();
    }
  });
  it("requires an actual baseline or confirmed skater receipt, never the engine landing", () => {
    const solo = compare(undefined, latest);
    expect(breakthrough(latest, solo)).toBeNull();
    expect(breakthrough({ ...latest, outcome: "landed" }, solo)).toBeNull();
    expect(breakthrough({ ...latest, outcome: "landed", outcomeConfirmed: true }, solo)).toMatchObject({ proof: { kind: "skater" } });
    expect(breakthrough(latest, aligned(earlier, latest))).toMatchObject({ proof: { kind: "shift", priorId: earlier.localId } });
  });
  it("cannot substitute another take for a pinned baseline or reuse a stale breakthrough", () => {
    const changed = { ...latest, baselineId: mintLocalId("different") };
    const shift = aligned(earlier, latest);
    expect(compare(earlier, changed).verified).toBe(false);
    expect(compare(earlier, { ...latest, baselineId: null }).verified).toBe(false);
    expect(breakthrough(changed, shift)).toBeNull();
    expect(breakthrough({ ...latest, analysis: undefined }, shift)).toBeNull();
  });
  it("recalls only a matching completed cue in capture order", () => {
    const rows = battleRows([earlier, { ...latest, state: "analyzing" }, { ...latest, battleId: null },
      { ...latest, ownerUserId: mintUserId("other") }], "me", sessionId, trick);
    expect(rows).toHaveLength(2);
    expect(rows.map(evidenceFor).find((r) => r.cue)).toEqual(evidenceFor(earlier));
  });
});

it("keeps a provider outage distinct from poor footage and ignores stale mechanics", () => {
  expect(readEvidence({ ...latest.analysis!, reviewUnavailable: true }, 6, trick)).toMatchObject({
    tier: "unusable", cue: null, frame: null, instrument: { kind: "EvidenceRecovery", reason: "service" },
  });
});
