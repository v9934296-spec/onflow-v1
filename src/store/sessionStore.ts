import { create } from "zustand";
import type { SelectedTrick, SkateSession } from "../domain/models";
import { kv, kvUserKeys } from "./kv";
import { readPreference, readSessionQueue, savedEnd, savedSession, savedTrick } from "./sessionStorage";
import { useAuthStore } from "./authStore";

export interface PendingSessionEnd {
  readonly sessionId: string;
  readonly endedAt: string;
}

interface SessionSlice {
  hydrating: boolean;
  session: SkateSession | null;
  trick: SelectedTrick | null;
  /** A session ended on this phone that the server has not confirmed yet. Persisted. */
  pendingEnd: PendingSessionEnd | null;
  pendingEnds: readonly PendingSessionEnd[];
  acknowledgeEnd: (sessionId: string) => void;
  setHydrating: (value: boolean) => void;
  setSession: (session: SkateSession | null) => void;
  setTrick: (trick: SelectedTrick | null) => void;
  setPendingEnd: (pending: PendingSessionEnd) => void;
  hydrateFromKv: (owner?: string | null) => void;
  clearInMemory: () => void;
}

function readEnds(userId: string): PendingSessionEnd[] {
  return readSessionQueue(kvUserKeys.pendingSessionEnd(userId), kvUserKeys.recoveryEnds(userId), savedEnd);
}

function clearActive(userId: string) {
  // Keep the session until last so an interrupted close is replayable.
  kv.delete(kvUserKeys.selectedTrick(userId));
  kv.delete(kvUserKeys.activeSessionId(userId));
  kv.delete(kvUserKeys.activeSession(userId));
}

function saveEnds(userId: string, pendingEnds: PendingSessionEnd[]) {
  const key = kvUserKeys.pendingSessionEnd(userId);
  if (pendingEnds.length) kv.set(key, JSON.stringify(pendingEnds));
  else kv.delete(key);
  return { pendingEnds, pendingEnd: pendingEnds[0] ?? null };
}

export const useSessionStore = create<SessionSlice>((set) => ({
  hydrating: true,
  session: null,
  trick: null,
  pendingEnd: null,
  pendingEnds: [],
  setHydrating: (hydrating) => set({ hydrating }),
  setSession: (session) => {
    const userId = useAuthStore.getState().userId;
    if (!userId) return;
    if (session) {
      kv.set(kvUserKeys.activeSessionId(userId), session.id);
      kv.set(kvUserKeys.activeSession(userId), JSON.stringify(session));
      set({ session });
    } else {
      clearActive(userId);
      set({ session: null, trick: null });
    }
  },
  setTrick: (trick) => {
    const userId = useAuthStore.getState().userId;
    if (!userId) return;
    if (trick) kv.set(kvUserKeys.selectedTrick(userId), JSON.stringify(trick));
    else kv.delete(kvUserKeys.selectedTrick(userId));
    set({ trick });
  },
  setPendingEnd: (pendingEnd) => {
    const userId = useAuthStore.getState().userId;
    if (!userId) return;
    const pending = readEnds(userId);
    if (!pending.some((item) => item.sessionId === pendingEnd.sessionId)) pending.push(pendingEnd);
    set(saveEnds(userId, pending));
  },
  acknowledgeEnd: (sessionId) => {
    const owner = useAuthStore.getState().userId;
    if (!owner) return;
    set(saveEnds(owner, readEnds(owner).filter((item) => item.sessionId !== sessionId)));
  },
  hydrateFromKv: (userId = useAuthStore.getState().userId) => {
    const pendingEnds = userId ? readEnds(userId) : [];
    const saved = userId ? readPreference(kvUserKeys.activeSession(userId), savedSession) : null;
    // A crash can land between persisting the end and removing the active session.
    const closed = saved && (saved.endedAt !== null || pendingEnds.some((end) => end.sessionId === saved.id));
    if (userId && closed) clearActive(userId);
    set({
      trick: userId ? readPreference(kvUserKeys.selectedTrick(userId), savedTrick) : null,
      session: closed ? null : saved,
      pendingEnds,
      pendingEnd: pendingEnds[0] ?? null,
      hydrating: false,
    });
  },
  clearInMemory: () => set({ session: null, trick: null, pendingEnd: null, pendingEnds: [], hydrating: false }),
}));
