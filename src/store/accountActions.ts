import { fail } from "../api/types";
import { deleteAppleAccount, deleteAccount, exportAccount, fetchActivity, disableClipRetention } from "../api/endpoints";
import { purgeOutboxForUser } from "./outbox";
import { kv, kvUserKeys } from "./kv";
import { clearOfflineHistory } from "./offlineHistory";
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

/** Only run after the skater has confirmed permanent deletion. A fresh
 * single-use code goes directly to the API, never into persistent storage. */
export async function requestAppleDeletion(userId: string) {
  if (!userId || userId !== useAuthStore.getState().userId) return fail({ kind: "unauthorized" });
  let code: string | null;
  try {
    const apple = await import("expo-apple-authentication");
    const credential = await apple.signInAsync();
    code = credential.authorizationCode;
    if (!code?.trim()) return fail({ kind: "client", code: "apple_authorization_invalid" });
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "ERR_REQUEST_CANCELED") {
      return fail({ kind: "cancelled", code: "apple_cancelled" });
    }
    return fail({ kind: "client", code: "apple_prompt_unavailable" });
  }
  if (useAuthStore.getState().userId !== userId) return fail({ kind: "cancelled" });
  const result = await deleteAppleAccount(code);
  if (!result.ok) return result;
  await eraseLocalAccount(userId);
  return result;
}

export async function requestAccountDeletion(userId: string) {
  if (!userId || userId !== useAuthStore.getState().userId) return fail({ kind: "unauthorized" });
  const result = await deleteAccount();
  if (!result.ok) return result;
  await eraseLocalAccount(userId);
  return result;
}

async function eraseLocalAccount(userId: string) {
  try {
    await purgeOutboxForUser(userId);
  } finally {
    try {
      // Erase all owner-scoped drafts even if an individual media file vanished.
      for (const key of [
        kvUserKeys.activeSessionId(userId),
        kvUserKeys.activeSession(userId),
        kvUserKeys.selectedTrick(userId),
        kvUserKeys.recentTrickIds(userId),
        kvUserKeys.trickUsage(userId),
        kvUserKeys.pendingSessionEnd(userId),
        kvUserKeys.pendingAttempts(userId),
        kvUserKeys.pendingStarts(userId),
        kvUserKeys.recoveryStarts(userId),
        kvUserKeys.recoveryEnds(userId),
        kvUserKeys.viewed(userId),
        `onflow.recovery.attempts.${userId}`,
        kvUserKeys.onboardingDraft(userId),
        kvUserKeys.skaterProfile(userId),
      ]) {
        kv.delete(key);
      }
      clearOfflineHistory(userId);
    } finally {
      if (useAuthStore.getState().userId === userId) await useAuthStore.getState().signOut();
    }
  }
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
