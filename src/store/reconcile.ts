import { useSessionAttemptsStore } from "./sessionAttempts";
import { retryPendingSessionEnd } from "./sessionActions";
import { drainRecoverable } from "./upload";
import { isOffline, subscribeNetworkRestored } from "./net";
import { listRecoverable, subscribeOutboxChanges } from "./outbox";
import { nextOutboxRetryDelay } from "../domain/outbox";

/** Drain every owned queue: clips, outcomes, then a pending session end. */
export async function reconcileOwnedWork(userId: string): Promise<void> {
  await drainRecoverable(userId);
  await useSessionAttemptsStore.getState().flush(userId, { force: true });
  await retryPendingSessionEnd();
}

export function subscribeReconcileTriggers(userId: string, onTrigger: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let disposed = false;

  const schedule = () => {
    const current = ++generation;
    clearTimeout(timer);
    if (isOffline()) return;
    void listRecoverable(userId).then((rows) => {
      if (disposed || current !== generation || isOffline()) return;
      const delay = nextOutboxRetryDelay(rows);
      if (delay === null) return;
      timer = setTimeout(() => { if (!disposed && !isOffline()) onTrigger(); }, delay);
    });
  };

  const stopChanges = subscribeOutboxChanges(schedule);
  const stopNet = subscribeNetworkRestored(() => {
    schedule();
    onTrigger();
  });
  schedule();
  return () => {
    disposed = true;
    clearTimeout(timer);
    stopChanges();
    stopNet();
  };
}
