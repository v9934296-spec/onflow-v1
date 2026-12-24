import { useSessionAttemptsStore } from "./sessionAttempts";
import { ensureStarted, pendingStarts } from "./sessionStarts";
import { useAuthStore } from "./authStore";
import { retryPendingSessionEnd } from "./sessionActions";
import { drainRecoverable } from "./upload";
import { subscribeNetworkRestored } from "./net";

/** Drain every owned queue: clips, outcomes, then a pending session end. */
export async function reconcileOwnedWork(userId: string): Promise<void> {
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
}

export function subscribeReconcileTriggers(onTrigger: () => void): () => void {
  const stopNet = subscribeNetworkRestored(onTrigger);
  return () => {
    stopNet();
  };
}
