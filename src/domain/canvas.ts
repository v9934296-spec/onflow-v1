import facts from "../../services/api/app/schemas/event_facts.json";
import { z } from "zod";
import type { AnalysisResult, OutboxRow, SelectedTrick } from "./models";
import { stanceWire } from "./tricks";

const catchEvent = z.enum(["catch_air", "catch_ground"]);
const feet = z.enum(["feet_bolts", "feet_center"]);
const axis = z.enum(["shoulders_parallel", "shoulders_open"]);
const contact = z.enum(["both_on", "front_off", "back_off"]);
const event = z.union([catchEvent, feet, axis, contact]);
type Event = z.infer<typeof event>;
const time = z.number().int().nonnegative().lt(30000);
const id = z.string().trim().min(1).max(80);
export const frameSchema = z.object({
  event, at_ms: time, view: z.enum(["side_left", "side_right", "front", "rear"]),
  width: z.number().int().positive().max(16384), height: z.number().int().positive().max(16384),
  source: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type Frame = z.infer<typeof frameSchema>;

export const events = {
  catch_air: ["timing", "Catch", "You caught the board in the air.", "Keep catching the grip before the wheels touch."],
  catch_ground: ["timing", "Catch", "The catch came at ground contact.", "Lift your knees and meet the grip in the air."],
  feet_bolts: ["board_control", "Touchdown", "Both feet came down over the bolts.", "Repeat that wide stance over the bolts."],
  feet_center: ["board_control", "Touchdown", "Both feet came down between the trucks.", "Aim one shoe at each set of bolts."],
  shoulders_parallel: ["body_alignment", "Takeoff", "Your shoulders stayed parallel to the deck.", "Keep your shoulders in line with the deck at pop."],
  shoulders_open: ["body_alignment", "Takeoff", "Your shoulders opened at takeoff.", "Pop with your shoulders in line with the deck."],
  both_on: ["landing_control", "First contact", "Both feet were on at wheel contact.", "Keep both feet over the deck through contact."],
  front_off: ["landing_control", "First contact", "Your front foot stepped off at contact.", "Bring your front foot back over the front bolts."],
  back_off: ["landing_control", "First contact", "Your back foot stepped off at contact.", "Bring your back foot back over the rear bolts."],
} as const;

// A single visible detail can survive loss of the diagnostic frame. Never use
// an assessment, generic summary or a cue as its own independent evidence.
const detail = z.string().trim().min(12).max(400)
  .regex(/\b(foot|feet|heel|toe|deck|board|nose|tail|trucks?|bolts?|shoulders?|hips?|knees?|wheels?)\b/i)
  .refine((s) => !/[<>{}\d%]|\b(maybe|unclear|guess|obscured|occluded|hidden|cropped|blurry|cannot|can't|possibly|try|should|improved|better|worse|likely|appears|unable|unknown|not visible|could|would|must|need to|next time|next attempt|because|progress|confidence|score|percent)\b/i.test(s))
  .refine((s) => !/(?:^|[.!?,:—]\s*)\s*(?:please\s+)?(keep|aim|bring|move|lift|turn|hold|land|put|focus|bend|repeat|place|stay|catch|pop|jump|make sure)\b/i.test(s));
// An exact, phase-specific affirmative fact is required even for cached
// responses from older workers. Free text can never certify an event.
function supportsEvent(tag: Event, text: string) {
  return facts[tag] === text.trim();
}

// Limited footage can still show an unrelated phase. Unknown or global
// uncertainty blocks every claim. A cropped landing cannot ground a catch.
function independent(text: string, limits: readonly string[]) {
  const start = /\b(setup|takeoff|pop)\b/i;
  const end = /\b(landing|touchdown|first contact|wheel contact|roll.away)\b/i;
  return limits.every((limit) => {
    if (typeof limit !== "string" || /\b(entire|throughout|whole|all|global)\b/i.test(limit)) return false;
    return (start.test(text) && !end.test(text) && end.test(limit) && !start.test(limit)) ||
      (end.test(text) && !start.test(text) && start.test(limit) && !end.test(limit));
  });
}

const change = z.enum(["improved", "unchanged", "worsened"]);
const recovery = z.object({ kind: z.literal("EvidenceRecovery"), reason: z.literal("service").optional() }).strict();
const pair = { before: event, after: event, priorId: id, currentId: id };
export const componentSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("PhaseTimeline"), event: catchEvent, at: time, duration: z.number().positive().max(30) }).strict(),
  z.object({ kind: z.literal("GripTapeMap"), event: feet }).strict(),
  z.object({ kind: z.literal("AxisFrameLock"), event: axis }).strict(),
  z.object({ kind: z.literal("StepOffAnalysis"), event: contact }).strict(),
  z.object({ kind: z.literal("DeltaSync"), ...pair, change }).strict(),
  z.object({ kind: z.literal("MicroDrillCard"), event }).strict(),
  z.object({ kind: z.literal("ObservationCard"), detail }).strict(),
  recovery,
  z.object({ kind: z.literal("BreakthroughCard"), currentId: id,
    proof: z.union([
      z.object({ kind: z.literal("skater"), outcome: z.literal("landed") }).strict(),
      z.object({ kind: z.literal("shift"), ...pair }).strict(),
    ]),
  }).strict(),
]).superRefine((item, ctx) => {
  const invalid = () => ctx.addIssue({ code: "custom", message: "Inconsistent evidence" });
  if (item.kind === "PhaseTimeline" && item.at >= item.duration * 1000) invalid();
  if (item.kind === "DeltaSync" && (item.currentId === item.priorId ||
      movement(item.before, item.after) !== item.change)) invalid();
  if (item.kind === "BreakthroughCard" && item.proof.kind === "shift" &&
      (item.currentId !== item.proof.currentId || item.currentId === item.proof.priorId ||
      movement(item.proof.before, item.proof.after) !== "improved")) invalid();
});
export type Instrument = z.infer<typeof componentSchema>;
export function safeInstrument(value: unknown): Instrument {
  const parsed = componentSchema.safeParse(value);
  return parsed.success ? parsed.data : { kind: "EvidenceRecovery" };
}

const goal = new Set<Event>(["catch_air", "feet_bolts", "shoulders_parallel", "both_on"]);
function movement(before: Event, after: Event) {
  if (events[before][0] !== events[after][0]) return null;
  if (before === after) return "unchanged";
  if (goal.has(before) === goal.has(after)) return null;
  return goal.has(after) ? "improved" : "worsened";
}

export function sameTrick(a?: SelectedTrick | null, b?: SelectedTrick | null) {
  return !!a && !!b && !!a.trickId && a.trickId === b.trickId &&
    a.stance === b.stance && a.direction === b.direction;
}

export function readEvidence(result?: AnalysisResult | null, duration?: number, trick?: SelectedTrick | null) {
  const empty = { tier: "unusable", instrument: { kind: "EvidenceRecovery" }, frame: null, cue: null } as const;
  if (result?.status === "completed" && result.reviewUnavailable === true)
    return { ...empty, instrument: { kind: "EvidenceRecovery", reason: "service" } } as const;
  if (!result || result.status !== "completed" || result.clipId !== String(result.jobId) ||
      !["usable", "limited"].includes(result.readiness ?? "") ||
      result.quality?.videoReadable !== true || result.quality.motionDetected !== true ||
      !Array.isArray(result.mechanics) || !Array.isArray(result.uncertaintyNotes)) return empty;
  const grounded = result.mechanics.filter((r) => r && detail.safeParse(r.evidence).success &&
    ["timing", "board_control", "body_alignment", "landing_control", "balance", "stability", "pop_explosion"].includes(r.name));
  const parsed = frameSchema.safeParse(result.frame);
  if (parsed.success && result.readiness === "usable" && !result.uncertaintyNotes.length &&
      duration && duration <= 30 && parsed.data.at_ms < duration * 1000 && trick) {
    const frame = parsed.data;
    const { event, at_ms: at } = frame;
    const [target, , , cue] = events[event];
    const supportsTrick = target === "body_alignment" ? /^ollie$/i.test(trick.canonicalName) && !trick.direction
      : target !== "timing" || /flip/i.test(trick.canonicalName);
    const signal = result.mechanics.filter((r) => r?.name === target);
    if (supportsTrick && signal.length === 1 && grounded.includes(signal[0]!) && supportsEvent(event, signal[0]?.evidence ?? "")) {
      const instrument = safeInstrument(
        target === "timing" ? { kind: "PhaseTimeline", event, at, duration } :
        target === "board_control" ? { kind: "GripTapeMap", event } :
        target === "body_alignment" ? { kind: "AxisFrameLock", event } :
        { kind: "StepOffAnalysis", event });
      if (instrument.kind !== "EvidenceRecovery") return { tier: "high", instrument, frame, cue } as const;
    }
  }
  // If the provider made a contradictory claim, exclude its entire target
  // from fallback. Other, independent observations can still be useful.
  const observation = grounded.find((r) => {
    if (parsed.success && events[parsed.data.event][0] === r.name &&
        (!supportsEvent(parsed.data.event, r.evidence ?? "") ||
         result.mechanics.filter((m) => m?.name === r.name).length !== 1)) return false;
    return independent(r.evidence ?? "", result.uncertaintyNotes);
  });
  if (!observation) return empty;
  return { tier: "moderate", frame: null, cue: null,
    instrument: safeInstrument({ kind: "ObservationCard", detail: observation.evidence }) } as const;
}

export function evidenceFor(row: OutboxRow) {
  return readEvidence(row.state === "ready" && row.sealedUntil == null && row.clipId === row.analysis?.clipId
    ? row.analysis : null, row.mediaRemoved ? undefined : row.durationSeconds, row.trick);
}

export function battleRows(rows: OutboxRow[], owner: string, session: string, trick: SelectedTrick) {
  return rows.filter((r) => r.ownerUserId === owner && r.sealedUntil == null && r.state !== "cancelled" &&
    r.sessionId === session && r.battleId === session && sameTrick(r.trick, trick))
    .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt));
}

export type ReplayPair = { key: string; a: Frame; b: Frame };
export type Alignment = { key: string; previousSeconds: number; currentSeconds: number;
  bothRendered: boolean; phaseConfirmed: boolean };

export function alignmentMatches(pair: ReplayPair, check?: Alignment | null) {
  return check?.key === pair.key && check.bothRendered === true && check.phaseConfirmed === true &&
    Number.isFinite(check.previousSeconds) && Number.isFinite(check.currentSeconds) &&
    check.previousSeconds >= 0 && check.currentSeconds >= 0 &&
    Math.abs(check.previousSeconds * 1000 - pair.a.at_ms) < 50 &&
    Math.abs(check.currentSeconds * 1000 - pair.b.at_ms) < 50;
}

export function compare(prior: OutboxRow | undefined, current: OutboxRow, check?: Alignment | null) {
  const unavailable = (reason: string) => ({ verified: false, reason, pair: null } as const);
  if (!prior) return unavailable(current.baselineId
    ? "The previous try needs a completed review on this phone."
    : "Film another try from the same spot to compare.");
  if (current.baselineId !== prior.localId) return unavailable("This isn’t the previous try in this battle.");
  if (!current.battleId || !current.ownerUserId || prior.ownerUserId !== current.ownerUserId ||
      prior.battleId !== current.battleId || current.battleId !== current.sessionId ||
      prior.sessionId !== current.sessionId || !sameTrick(prior.trick, current.trick) ||
      !stanceWire(current.trick?.stance)) return unavailable("Match the trick, stance and battle.");
  if (prior.localId === current.localId || prior.clipId === current.clipId ||
      !(Date.parse(prior.capturedAt) < Date.parse(current.capturedAt)) ||
      !prior.captureTimeKnown || !current.captureTimeKnown) return unavailable("We need two different tries with known filming times.");
  if (prior.mediaRemoved || current.mediaRemoved || !prior.localUri || !current.localUri)
    return unavailable("Both videos need to be saved on this phone.");
  const a = evidenceFor(prior).frame, b = evidenceFor(current).frame;
  if (!a || !b) return unavailable("We need a clear look at the same movement in both clips.");
  if (prior.localUri === current.localUri || a.source === b.source) return unavailable("These are copies of the same clip.");
  if (a.view !== b.view || a.width !== b.width || a.height !== b.height)
    return unavailable("Match the camera angle, framing and orientation.");
  if (events[a.event][0] !== events[b.event][0] ||
      (a.event !== b.event && goal.has(a.event) === goal.has(b.event)))
    return unavailable("These clips don’t show the same change clearly.");
  const key = JSON.stringify([current.ownerUserId, current.battleId, current.trick, prior.localId,
    current.localId, prior.clipId, current.clipId, prior.localUri, current.localUri, a, b]);
  const pair = { key, a, b };
  if (!alignmentMatches(pair, check))
    return { verified: false, pair, reason: "Confirm the same moment in both clips first." } as const;
  const delta = movement(a.event, b.event);
  if (!delta) return unavailable("These clips don’t show the same change clearly.");
  const props = { before: a.event, after: b.event, priorId: prior.localId, currentId: current.localId };
  return { verified: true, pair, a, b, delta, props, instrument: safeInstrument({ kind: "DeltaSync", ...props, change: delta }) } as const;
}

export function breakthrough(row: OutboxRow, comparison: ReturnType<typeof compare>) {
  if (row.state !== "ready" || row.sealedUntil != null || !row.clipId) return null;
  const proof = row.outcome === "landed" && row.outcomeConfirmed === true
    ? { kind: "skater", outcome: row.outcome }
    : comparison.verified && comparison.delta === "improved" && comparison.props.currentId === row.localId &&
      comparison.props.priorId === row.baselineId && !row.mediaRemoved &&
      JSON.stringify(evidenceFor(row).frame) === JSON.stringify(comparison.b)
      ? { kind: "shift", ...comparison.props } : null;
  return proof ? safeInstrument({ kind: "BreakthroughCard", currentId: row.localId, proof }) : null;
}
