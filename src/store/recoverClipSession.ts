import { mintSessionId } from "../domain/mappers/ids";
import type { SessionId } from "../domain/types/ids";
import { useAuthStore } from "./authStore";
import { useSessionStore } from "./sessionStore";
import { queueStart } from "./sessionStarts";
import { upsertOutbox } from "./outbox";
import { getOwnedRow } from "./upload";

export type RecoveryChoice = "restore" | "unassigned" | SessionId;
const saving = new Set<string>();

/** Only an explicit choice can move a clip whose initiation failed. */
export async function recoverClipSession(localId: string, choice: RecoveryChoice): Promise<boolean> {
  if (saving.has(localId)) return false;
  saving.add(localId);
  try {
    const row = await getOwnedRow(localId);
    if (!row || row.ownerUserId !== useAuthStore.getState().userId || row.clipId || !row.sessionId ||
        row.state !== "failed_permanent" || row.errorKind !== "session_missing") return false;
    const store = useSessionStore.getState();
    let sessionId: SessionId | null = null;
    if (choice === "restore") {
      if (!row.originalSession) return false;
      sessionId = mintSessionId(globalThis.crypto?.randomUUID?.() ?? globalThis.expo.uuidv4());
      const restored = { ...row.originalSession, id: sessionId, endedAt: null };
      queueStart(row.ownerUserId, restored);
      // Don't replace an unrelated session the skater has since started.
      if (store.session?.id === row.sessionId) store.setSession(restored);
      else store.setPendingEnd({ sessionId, endedAt: row.originalSession.endedAt ?? new Date().toISOString() });
    } else if (choice !== "unassigned") {
      if (store.session?.id !== choice || store.session.endedAt || choice === row.sessionId) return false;
      sessionId = choice;
    }
    await upsertOutbox({ ...row, sessionId, state: "pending", attemptCount: 0, errorKind: null, nextRetryAt: null });
    return true;
  } finally {
    saving.delete(localId);
  }
}
