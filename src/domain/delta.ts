import { compare } from "./canvas";
import type { OutboxRow } from "./models";

// Use the preceding take pinned at approval. Never infer movement from
// ratings, provider names or a more convenient pair in the history list.
export function selectBaseline(rows: readonly OutboxRow[], current?: OutboxRow | null) {
  if (!current) return null;
  const previous = rows.find((row) => row.localId === current.baselineId);
  const shift = compare(previous, current);
  if (!previous || !shift.verified || shift.instrument.kind !== "DeltaSync") return null;
  return { previous, current, shift };
}
