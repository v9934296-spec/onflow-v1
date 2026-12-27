import { useMemo, useSyncExternalStore } from "react";
import { useAuthStore } from "./authStore";
import { outboxRevision, ownedRows, subscribeOutbox } from "./outbox";

export function useOwnedRows() {
  const owner = useAuthStore(s => s.userId);
  const revision = useSyncExternalStore(subscribeOutbox, outboxRevision);
  return useMemo(() => owner ? ownedRows(owner) : [], [owner, revision]);
}
