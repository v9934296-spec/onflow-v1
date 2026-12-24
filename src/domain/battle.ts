import { observationSchema } from "./coaching";
import type { OutboxRow, SelectedTrick } from "./models";
import { isTerminal } from "./outbox";

export function savedObservations(row: OutboxRow) {
  if (row.state !== "ready" || !row.clipId || row.sealedUntil != null) return [];
  const parsed = observationSchema.array().safeParse(row.coaching);
  if (!parsed.success) return [];
  return parsed.data.filter(
    (item) => item.clipId === row.clipId && !(item.limited && item.cue) && !(item.drill && !item.cue),
  );
}

export function sameTrick(a: SelectedTrick | null | undefined, b: SelectedTrick | null | undefined) {
  return !!a && !!b && a.trickId === b.trickId && a.stance === b.stance && a.direction === b.direction;
}

export function battle(rows: readonly OutboxRow[], owner: string, session: string, trick: SelectedTrick) {
  const clips = rows
    .filter(
      (r) =>
        r.ownerUserId === owner &&
        r.sessionId === session &&
        r.sealedUntil == null &&
        r.state !== "cancelled" &&
        sameTrick(r.trick, trick),
    )
    .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt));
  // Receipt order is not capture order. An abstention supersedes an old cue.
  const latest = clips.find((r) => r.state === "ready");
  return {
    count: clips.length,
    makes: clips.filter(r => r.outcome === "landed").length,
    misses: clips.filter(r => r.outcome === "missed").length,
    pending: clips.filter((r) => !isTerminal(r)).map((r) => r.localId),
    cue: latest ? (savedObservations(latest)[0]?.cue ?? null) : null,
  };
}
