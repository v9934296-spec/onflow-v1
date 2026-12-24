import { useEffect, useReducer } from "react";
import { ownedSnapshot, subscribeOutbox } from "@/store/outbox";

export function useClips(owner: string | null) {
  const [, update] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const unsubscribe = subscribeOutbox(update);
    update();
    return unsubscribe;
  }, []);
  return ownedSnapshot(owner);
}
