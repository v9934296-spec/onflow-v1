import { useSessionAttemptsStore } from "./sessionAttempts";
import { retryPendingSessionEnd, syncPendingSessionCreates } from "./sessionActions";
import { drainRecoverable } from "./upload";
import { subscribeNetworkRestored } from "./net";
import { flushCrashReports } from "./crashReporting";

/** Drain every owned queue: session creates, clips, outcomes, then a pending session end. */
export async function reconcileOwnedWork(userId: string): Promise<void> {
  await syncPendingSessionCreates();
  await drainRecoverable(userId);
  await useSessionAttemptsStore.getState().flush(userId, { force: true });
  await retryPendingSessionEnd();
  await flushCrashReports();
}

export function subscribeReconcileTriggers(onTrigger: () => void): () => void {
  const stopNet = subscribeNetworkRestored(onTrigger);
  return () => {
    stopNet();
  };
}
