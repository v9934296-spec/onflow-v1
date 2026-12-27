import { useSessionAttemptsStore } from "./sessionAttempts";
import { ensureStarted, pendingStarts } from "./sessionStarts";
import { useAuthStore } from "./authStore";
import { retryPendingSessionEnd } from "./sessionActions";
import { cleanupVideos } from "./videoStorage";
import { drainRecoverable } from "./upload";
import { AppState } from "react-native";
import { isOffline, subscribeNetworkRestored } from "./net";
import { flushCrashReports } from "./crashReporting";

/** Drain every owned queue: clips, outcomes, then a pending session end. */
export async function reconcileOwnedWork(userId: string): Promise<void> {
  void cleanupVideos(userId).catch(() => undefined);
  for (const session of pendingStarts(userId)) {
    if (useAuthStore.getState().userId !== userId) return;
    await ensureStarted(userId, session.id);
  }
  await drainRecoverable(userId);
  if (useAuthStore.getState().userId !== userId) return;
  const attempts = useSessionAttemptsStore.getState();
  // The camera can be the first screen after restart. No dashboard mount
  // is required to restore the signed-in owner's pending outcome queue.
  if (attempts.userId !== userId) await attempts.load(userId, null);
  else await attempts.flush(userId, { force: true });
  if (useAuthStore.getState().userId === userId) await retryPendingSessionEnd();
  if (useAuthStore.getState().userId === userId) await flushCrashReports();
}

export function subscribeReconcileTriggers(onTrigger: () => void): () => void {
  const stopNet = subscribeNetworkRestored(onTrigger);
  // Advance due retries and poll submitted jobs even while the camera is active.
  // Avoid forcing unrelated outcome retries (they have their own schedule).
  let draining = false;
  const timer = setInterval(() => {
    const owner = useAuthStore.getState().userId;
    if (!owner || draining || isOffline() || AppState.currentState !== "active") return;
    draining = true;
    void drainRecoverable(owner).catch(() => undefined).finally(() => { draining = false; });
  }, 8000);
  return () => {
    clearInterval(timer);
    stopNet();
  };
}
