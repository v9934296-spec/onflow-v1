import { create } from "zustand";
import type { SelectedTrick, SkateSession } from "../domain/models";
import { kv, kvUserKeys } from "./kv";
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
  hydrateFromKv: () => void;
  clearInMemory: () => void;
}

function readJson<T>(key: string): T | null {
  const raw = kv.get(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    kv.delete(key);
    return null;
  }
}

function readEnds(userId: string): PendingSessionEnd[] {
  const saved = readJson<PendingSessionEnd | PendingSessionEnd[]>(kvUserKeys.pendingSessionEnd(userId));
  // Previous installations stored a single end.
  return saved ? (Array.isArray(saved) ? saved : [saved]) : [];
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
    } else {
      kv.delete(kvUserKeys.activeSessionId(userId));
      kv.delete(kvUserKeys.activeSession(userId));
    }
    set({ session });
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
  hydrateFromKv: () => {
    const userId = useAuthStore.getState().userId;
    const pendingEnds = userId ? readEnds(userId) : [];
    const session = userId ? readJson<SkateSession>(kvUserKeys.activeSession(userId)) : null;
    set({
      trick: userId && session ? readJson<SelectedTrick>(kvUserKeys.selectedTrick(userId)) : null,
      session,
      pendingEnds,
      pendingEnd: pendingEnds[0] ?? null,
      hydrating: false,
    });
  },
  clearInMemory: () => set({ session: null, trick: null, pendingEnd: null, pendingEnds: [], hydrating: false }),
}));
