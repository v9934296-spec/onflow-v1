import { stanceWire } from "./tricks";
import { savedObservations, sameTrick } from "./battle";
import type { OutboxRow } from "./models";

export type Change = "improved" | "unchanged" | "worsened" | "indeterminate" | "incompatible";

// Only landing_control identifies the same phase without inferring timing
// from prose. Compare whole ratings, never angles, timestamps or makes.
function landing(row: OutboxRow) {
  return savedObservations(row).find((item) => !item.limited && item.target === "landing_control");
}

export function compare(previous: OutboxRow, current: OutboxRow) {
  if (
    previous.ownerUserId !== current.ownerUserId ||
    previous.localId === current.localId ||
    previous.clipId === current.clipId ||
    !stanceWire(current.trick?.stance) ||
    !sameTrick(previous.trick, current.trick) ||
    !(Date.parse(previous.capturedAt) < Date.parse(current.capturedAt))
  )
    return { change: "incompatible" as const };
  const before = landing(previous);
  const after = landing(current);
  if (!before || !after) return { change: "incompatible" as const };
  let change: Exclude<Change, "incompatible"> = "indeterminate";
  if (before.model && before.model === after.model && before.rating != null && after.rating != null) {
    change =
      before.rating === after.rating ? "unchanged" : before.rating < after.rating ? "improved" : "worsened";
  }
  return { previous, current, before, after, change };
}

export function selectBaseline(rows: readonly OutboxRow[], current: OutboxRow | null) {
  if (!current) return null;
  let latest: Exclude<ReturnType<typeof compare>, { change: "incompatible" }> | null = null;
  for (const row of rows) {
    const match = compare(row, current);
    if (
      match.change !== "incompatible" &&
      (!latest || Date.parse(row.capturedAt) > Date.parse(latest.previous.capturedAt))
    )
      latest = match;
  }
  return latest;
}
