import { fail } from "../api/types";
import { deleteAccount, exportAccount } from "../api/endpoints";
import { purgeOutboxForUser } from "./outbox";
import { kv, kvUserKeys } from "./kv";
import { useAuthStore } from "./authStore";

/** Business actions belong in the store, never in the screens. */
export async function requestAccountExport() {
  const owner = useAuthStore.getState().userId;
  if (!owner) return fail({ kind: "unauthorized" });
  const result = await exportAccount();
  if (!result.ok) return result;
  if (useAuthStore.getState().userId !== owner || result.data.user.id !== owner) {
    return fail({ kind: "contract" });
  }
  return result;
}

export async function requestAccountDeletion(userId: string) {
  if (!userId || userId !== useAuthStore.getState().userId) return fail({ kind: "unauthorized" });
  const result = await deleteAccount();
  if (!result.ok) return result;

  try {
    await purgeOutboxForUser(userId);
  } finally {
    // Erase all owner-scoped drafts even if an individual media file vanished.
    for (const key of [
      kvUserKeys.activeSessionId(userId),
      kvUserKeys.activeSession(userId),
      kvUserKeys.selectedTrick(userId),
      kvUserKeys.recentTrickIds(userId),
      kvUserKeys.trickUsage(userId),
      kvUserKeys.pendingSessionEnd(userId),
      kvUserKeys.pendingSessionCreates(userId),
      kvUserKeys.viewedResults(userId),
      kvUserKeys.historyCache(userId, "clips"),
      kvUserKeys.historyCache(userId, "sessions"),
      kvUserKeys.pendingAttempts(userId),
      `onflow.recovery.attempts.${userId}`,
      kvUserKeys.onboardingDraft(userId),
      kvUserKeys.skaterProfile(userId),
    ]) {
      kv.delete(key);
    }
    if (useAuthStore.getState().userId === userId) await useAuthStore.getState().signOut();
  }
  return result;
}
