import type { Attempt, AttemptOutcome } from "../domain/models";
import { mintAttemptId } from "../domain/mappers/ids";
import { useAuthStore } from "./authStore";
import { useSessionAttemptsStore } from "./sessionAttempts";
import { getOutbox } from "./outbox";

/** A repeat after interruption replays the identical attempt and original skate time. */
export async function recordOutcome(outcome: AttemptOutcome, localId: string, clipId: string) {
  const row = await getOutbox(localId);
  const owner = useAuthStore.getState().userId;
  if (!owner || row?.ownerUserId !== owner || row.sealedUntil || row.clipId !== clipId ||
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
  if (store.getState().record(owner, attempt)) return "queued";
  const pending = store.getState().queue.find((r) => r.attempt.id === attempt.id);
  if (pending && pending.state !== "dead" && pending.attempt.outcome === outcome) return "queued";
  return "conflict";
}
