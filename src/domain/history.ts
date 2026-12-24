import { savedObservations } from "./battle";
import type { AttemptQueueRow } from "./attemptQueue";
import type { ClipHistoryItem, OutboxRow } from "./models";
import { historyRowHref } from "./outbox";

export interface HistoryEntry {
  id: string;
  at: string;
  trickId: string | null;
  name: string;
  details: string;
  state: string;
  observation?: string;
  localId?: string;
  call?: string;
  clipDetails?: string;
  unread: boolean;
  href: string | null;
}

export function historyEntries(
  local: OutboxRow[],
  server: ClipHistoryItem[],
  queue: AttemptQueueRow[],
  viewed: Set<string>,
) {
  const attempts = new Map(queue.map((entry) => [entry.attempt.id as string, entry]));
  const entries = new Map<string, HistoryEntry>();
  for (const clip of server) {
    const ready = clip.upload_status === "analyzed";
    entries.set(clip.id, {
      id: clip.id,
      at: clip.captured_at ?? clip.created_at,
      trickId: clip.trick_id,
      name: clip.trick_id ?? "Untagged attempt",
      state: clip.upload_status,
      details: [clip.stance, clip.direction, "Account history"].filter(Boolean).join(" · "),
      unread: ready && !viewed.has(clip.id),
      href: ready ? `/result?clipId=${clip.id}` : null,
    });
  }
  for (const row of local) {
    if (row.state === "cancelled" || row.sealedUntil != null) continue;
    const attempt = attempts.get(`clip-${row.localId}`);
    const outcome =
      attempt?.state === "dead"
        ? "Outcome not synced"
        : attempt
          ? `${attempt.attempt.outcome} · pending sync`
          : row.outcome;
    const observation = savedObservations(row)[0];
    const id = row.clipId ?? row.localId;
    entries.set(id, {
      localId: row.localId,
      call: outcome ?? undefined,
      observation: observation
        ? [
            observation.limited ? "Limited" : null,
            observation.target.replace(/_/g, " "),
            observation.evidence,
          ]
            .filter(Boolean)
            .join(" · ")
        : undefined,
      id,
      at: row.capturedAt,
      trickId: row.trick?.trickId ?? null,
      name: row.trick?.canonicalName ?? "Untagged attempt",
      state: row.state,
      clipDetails: [row.trick?.stance, row.trick?.direction, `${Math.round(row.durationSeconds)}s`]
        .filter(Boolean)
        .join(" · "),
      details: [row.trick?.stance, row.trick?.direction, outcome, `${Math.round(row.durationSeconds)}s`]
        .filter(Boolean)
        .join(" · "),
      unread: row.state === "ready" && !viewed.has(id),
      href: historyRowHref(row),
    });
  }
  return [...entries.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function groupByTrick(items: HistoryEntry[]) {
  const groups = new Map<string, HistoryEntry[]>();
  for (const item of items) {
    const key = item.trickId ?? "";
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups].map(([id, clips]) => ({ id, name: clips[0]!.name, clips }));
}
