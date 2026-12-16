import { create } from "zustand";
import { loadSession, clearSession, saveSession, appleCredentialRevoked } from "./secureSession";
import { setTokenProvider, setUnauthorizedHandler } from "../api/client";
import { fetchMe, signInWithApple } from "../api/endpoints";

import { restoreAccountMedia, sealAccountMedia } from "./outbox";
import { queryClient } from "./queryClient";

function bindAccount(userId: string) {
  setTokenProvider(async () => {
    const session = await loadSession();
    return session?.userId === userId ? session.token : null;
  });
}

interface AuthSlice {
  phase: "loading" | "signed_out" | "signed_in";
  userId: string | null;
  hydrate: () => Promise<void>;
  verifyApple: () => Promise<void>;
  completeApple: (idToken: string, appleUser?: string) => Promise<boolean>;
  signOut: () => Promise<void>;
}

export const useAuthStore = create<AuthSlice>((set, get) => ({
  phase: "loading",
  userId: null,
  hydrate: async () => {
    setTokenProvider(async () => null);
    setUnauthorizedHandler(() => {
      if (get().phase === "signed_in") void get().signOut();
    });
    const session = await loadSession();
    await restoreAccountMedia(null);
    if (!session) {
      const { useSessionStore } = await import("./sessionStore");
      useSessionStore.getState().clearInMemory();
      set({ phase: "signed_out", userId: null });
      return;
    }
    if (await appleCredentialRevoked()) {
      sealAccountMedia(session.userId);
      await get().signOut();
      return;
    }
    bindAccount(session.userId);
    const me = await fetchMe();
    if (me.ok && me.data.user_id !== session.userId) {
      await get().signOut();
      return;
    }
    if (!me.ok) {
      if (me.error.kind === "unauthorized") {
        sealAccountMedia(session.userId);
        await clearSession();
        const { useSessionStore } = await import("./sessionStore");
        useSessionStore.getState().clearInMemory();
        set({ phase: "signed_out", userId: null });
        return;
      }
      await restoreAccountMedia(session.userId);
      set({ phase: "signed_in", userId: session.userId });
      const { useSessionStore } = await import("./sessionStore");
      useSessionStore.getState().hydrateFromKv();
      const { restoreActiveSession } = await import("./sessionActions");
      await restoreActiveSession();
      return;
    }
    await restoreAccountMedia(me.data.user_id);
    set({ phase: "signed_in", userId: me.data.user_id });
    const { useSessionStore } = await import("./sessionStore");
    useSessionStore.getState().hydrateFromKv();
    const { restoreActiveSession } = await import("./sessionActions");
    await restoreActiveSession();
  },
  verifyApple: async () => {
    const owner = get().userId;
    if (owner && await appleCredentialRevoked() && get().userId === owner) await get().signOut();
  },
  completeApple: async (idToken, appleUser) => {
    const res = await signInWithApple(idToken);
    if (!res.ok) return false;
    if (appleUser) await saveSession(res.data.token, res.data.user_id, appleUser);
    else await saveSession(res.data.token, res.data.user_id);
    await restoreAccountMedia(res.data.user_id);
    bindAccount(res.data.user_id);
    set({ phase: "signed_in", userId: res.data.user_id });
    const { useSessionStore } = await import("./sessionStore");
    useSessionStore.getState().hydrateFromKv();
    return true;
  },
  signOut: async () => {
    const previous = get().userId;
    setTokenProvider(async () => null);
    set({ phase: "loading", userId: null });
    queryClient.clear();
    try {
      if (previous) sealAccountMedia(previous);
    } finally {
      await clearSession();
    }
    const { resetSessionAttempts } = await import("./sessionAttempts");
    resetSessionAttempts();
    if (previous) {
      const { useSkaterProfileStore } = await import("./skaterProfileStore");
      useSkaterProfileStore.getState().purge(previous);
    }
    const { useSessionStore } = await import("./sessionStore");
    useSessionStore.getState().clearInMemory();
    set({ phase: "signed_out", userId: null });
  },
}));
