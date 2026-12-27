import { fail } from "../api/types";
import { deleteAccount, exportAccount, fetchActivity, disableClipRetention } from "../api/endpoints";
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
      kvUserKeys.videoRetention(userId),
      kvUserKeys.activeSessionId(userId),
      kvUserKeys.activeSession(userId),
      kvUserKeys.selectedTrick(userId),
      kvUserKeys.recentTrickIds(userId),
      kvUserKeys.trickUsage(userId),
      kvUserKeys.pendingSessionEnd(userId),
      kvUserKeys.pendingAttempts(userId),
      kvUserKeys.pendingStarts(userId),
      kvUserKeys.viewed(userId),
      `onflow.recovery.attempts.${userId}`,
      kvUserKeys.onboardingDraft(userId),
      kvUserKeys.skaterProfile(userId),
    ]) {
      kv.delete(key);
    }
    kv.delete("onflow.crashQueue.v1");
    if (useAuthStore.getState().userId === userId) await useAuthStore.getState().signOut();
  }
  return result;
}

export async function loadActivity(owner: string) {
  if (!owner || owner !== useAuthStore.getState().userId) throw new Error("Signed out");
  const result = await fetchActivity();
  if (!result.ok || result.data.user_id !== owner || useAuthStore.getState().userId !== owner) {
    throw new Error("Activity unavailable");
  }
  return result.data;
}

export async function stopClipRetention(owner: string) {
  if (!owner || owner !== useAuthStore.getState().userId) return false;
  const receipt = await disableClipRetention();
  return receipt.ok && useAuthStore.getState().userId === owner;
}
