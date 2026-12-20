import { useSessionAttemptsStore } from "./sessionAttempts";
import { ensureStarted, pendingStarts } from "./sessionStarts";
import { useAuthStore } from "./authStore";
import { retryPendingSessionEnd } from "./sessionActions";
import { drainRecoverable } from "./upload";
import { subscribeNetworkRestored } from "./net";
import { flushCrashReports } from "./crashReporting";

/** Drain every owned queue: clips, outcomes, then a pending session end. */
export async function reconcileOwnedWork(userId: string): Promise<void> {
  for (const session of pendingStarts(userId)) {
    if (useAuthStore.getState().userId !== userId) return;
    await ensureStarted(userId, session.id);
  }
  await drainRecoverable(userId);
  if (useAuthStore.getState().userId !== userId) return;
  await useSessionAttemptsStore.getState().flush(userId, { force: true });
  if (useAuthStore.getState().userId === userId) await retryPendingSessionEnd();
  if (useAuthStore.getState().userId === userId) await flushCrashReports();
}

export function subscribeReconcileTriggers(onTrigger: () => void): () => void {
  const stopNet = subscribeNetworkRestored(onTrigger);
  return () => {
    stopNet();
  };
}
