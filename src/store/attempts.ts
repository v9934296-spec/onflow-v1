import type { Attempt, AttemptOutcome } from "../domain/models";
import { mintAttemptId } from "../domain/mappers/ids";
import { useAuthStore } from "./authStore";
import { useSessionAttemptsStore } from "./sessionAttempts";
import { getOutbox, upsertOutbox } from "./outbox";

/** A repeat after interruption replays the identical attempt and original skate time. */
export async function recordOutcome(outcome: AttemptOutcome, localId: string, clipId: string) {
  const row = await getOutbox(localId);
  const owner = useAuthStore.getState().userId;
  if (!owner || row?.ownerUserId !== owner || row.sealedUntil != null || row.clipId !== clipId ||
      !row.sessionId || !row.trick || row.state !== "ready" || row.outcome) return "unavailable";
  const attempt: Attempt = {
    id: mintAttemptId(`clip-${row.localId}`),
    sessionId: row.sessionId,
    trickId: row.trick.trickId,
    canonicalName: row.trick.canonicalName,
    outcome,
    loggedAt: row.capturedAt,
  };
  const store = useSessionAttemptsStore;
  const synced = await store.getState().record(owner, attempt);
  if (useAuthStore.getState().userId !== owner) return "unavailable";
  const pending = store.getState().queue.find((r) => r.attempt.id === attempt.id);
  if (!synced && (!pending || pending.state === "dead" || pending.attempt.outcome !== outcome)) return "conflict";
  if (!synced) return "queued";
  const latest = await getOutbox(localId);
  if (latest?.ownerUserId === owner && latest.clipId === clipId && latest.outcome === outcome &&
      useAuthStore.getState().userId === owner) return "saved";
  if (latest !== row || useAuthStore.getState().userId !== owner) return "unavailable";
  await upsertOutbox({ ...row, outcome });
  return "saved";
}
