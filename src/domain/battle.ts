import { evidenceFor, sameTrick } from "./canvas";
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

export { sameTrick };

export function battle(rows: readonly OutboxRow[], owner: string, session: string, trick: SelectedTrick) {
  const clips = rows
    .filter(
      (r) =>
        r.ownerUserId === owner &&
        r.sessionId === session &&
        (r.battleId === undefined || r.battleId === session) &&
        r.state !== "review" &&
        r.sealedUntil == null &&
        r.state !== "cancelled" &&
        sameTrick(r.trick, trick),
    )
    .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt));
  // Receipt order is not capture order. An abstention supersedes an old cue.
  const latest = clips.find((r) => r.state === "ready");
  return {
    count: clips.length,
    makes: clips.filter((r) => r.state === "ready" && r.outcomeConfirmed && r.outcome === "landed").length,
    misses: clips.filter((r) => r.state === "ready" && r.outcomeConfirmed && r.outcome === "missed").length,
    pending: clips.filter((r) => !isTerminal(r)).map((r) => r.localId),
    cue: latest ? evidenceFor(latest).cue : null,
  };
}
