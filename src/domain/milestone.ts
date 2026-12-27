import type { AttemptOutcome, OutboxRow } from "./models";
import { sameTrick } from "./battle";

// Restrict the scope to the record we can actually enumerate on this device.
// A pending call, an engine prediction or an unobserved prior session can't
// establish a milestone.
export function milestone(
  current: OutboxRow | undefined,
  rows: readonly OutboxRow[],
  recorded: AttemptOutcome | null,
  pending: boolean,
) {
  if (
    !current ||
    pending ||
    recorded !== "landed" ||
    current.outcome !== "landed" ||
    !current.outcomeConfirmed ||
    !current.captureTimeKnown ||
    current.battleId !== current.sessionId ||
    current.state !== "ready" ||
    current.sealedUntil != null ||
    !current.sessionId ||
    !current.trick ||
    !current.clipId ||
    !Number.isFinite(Date.parse(current.capturedAt))
  )
    return null;
  const earlierMake = rows.some(
    (r) =>
      r.localId !== current.localId &&
      r.ownerUserId === current.ownerUserId &&
      r.sessionId === current.sessionId &&
      sameTrick(r.trick, current.trick) &&
      r.sealedUntil == null &&
      r.state === "ready" &&
      r.outcome === "landed" &&
      (!r.captureTimeKnown || !(Date.parse(r.capturedAt) > Date.parse(current.capturedAt))),
  );
  return earlierMake
    ? null
    : "First recorded make for this trick in this session’s saved clips on this device.";
}
