import { create } from "zustand";
import { loadSession, clearSession, saveSession, appleCredentialRevoked } from "./secureSession";
import { setTokenProvider, setUnauthorizedHandler } from "../api/client";
import { fetchMe, signInWithApple } from "../api/endpoints";
import { restoreAccountMedia, sealAccountMedia } from "./outbox";
import { queryClient } from "./queryClient";
import { kv, kvKeys } from "./kv";

interface AuthSlice {
  phase: "loading" | "signed_out" | "signed_in";
  userId: string | null;
  recovery: "startup" | "sign_out" | null;
  hydrate: () => Promise<void>;
  verifyApple: () => Promise<void>;
  completeApple: (idToken: string, appleUser?: string) => Promise<boolean>;
  signOut: () => Promise<void>;
}

// Never let a retry of failed sign-out hydrate the account being removed.
let exiting: string | null = null;
let signingOut = false;
let signingIn = false;
let pendingSave: Promise<void> | null = null;
let restoring = false;
let generation = 0;

export const useAuthStore = create<AuthSlice>((set, get) => {
  function lock(recovery: AuthSlice["recovery"]) {
    setTokenProvider(async () => null);
    set({ phase: "loading", userId: null, recovery });
    queryClient.clear();
  }

  function bindAccount(userId: string, ticket: number) {
    setTokenProvider(async () => {
      try {
        const session = await loadSession();
        if (session?.userId === userId) return session.token;
      } catch {
        // Keychain can become inaccessible while the app is running.
      }
      // Changing the provider cancels this request before any network call.
      // Never let a late failure lock a different signed-in account.
      if (ticket === generation) {
        ++generation;
        lock("startup");
      }
      return null;
    });
  }

  async function activate(owner: string, ticket: number) {
    await restoreAccountMedia(owner, Date.now(), () => ticket === generation);
    const { useSessionStore } = await import("./sessionStore");
    if (ticket !== generation) return false;
    // Restore all owner-scoped state before allowing protected screens to mount.
    useSessionStore.getState().hydrateFromKv(owner);
    bindAccount(owner, ticket);
    set({ phase: "signed_in", userId: owner, recovery: null });
    return true;
  }

  return {
    phase: "loading",
    userId: null,
    recovery: null,
    hydrate: async () => {
      if (exiting || get().recovery === "sign_out") return get().signOut();
      if (restoring || signingOut || signingIn || get().phase !== "loading") return;
      restoring = true;
      const ticket = ++generation;
      set({ recovery: null });
      setTokenProvider(async () => null);
      setUnauthorizedHandler(() => {
        if (get().phase === "signed_in") void get().signOut();
      });
      try {
        // A killed process may have left credentials in Keychain. Finish the
        // requested sign-out before reading a token or mounting private screens.
        const pendingExit = kv.get(kvKeys.pendingSignOut);
        if (pendingExit !== null) {
          exiting = pendingExit || null;
          await get().signOut();
          return;
        }
        const session = await loadSession();
        // This also initializes the outbox. Storage errors must reach the retry UI.
        await restoreAccountMedia(null);
        if (ticket !== generation) return;
        if (!session) {
          const { useSessionStore } = await import("./sessionStore");
          if (ticket !== generation) return;
          useSessionStore.getState().clearInMemory();
          set({ phase: "signed_out", userId: null });
          return;
        }
        const revoked = await appleCredentialRevoked();
        if (ticket !== generation) return;
        if (!revoked) {
          bindAccount(session.userId, ticket);
          const me = await fetchMe();
          if (ticket !== generation) return;
          // Preserve offline use. A rejected or mismatched identity must be sealed.
          if (me.ok ? me.data.user_id === session.userId : me.error.kind !== "unauthorized") {
            if (await activate(session.userId, ticket)) {
              const { restoreActiveSession } = await import("./sessionActions");
              if (ticket === generation) await restoreActiveSession();
            }
            return;
          }
        }
        exiting = session.userId;
        await get().signOut();
      } catch {
        if (ticket === generation) lock("startup");
      } finally {
        restoring = false;
      }
    },
    verifyApple: async () => {
      const owner = get().userId;
      const ticket = generation;
      if (!owner) return;
      try {
        if (await appleCredentialRevoked() && ticket === generation) await get().signOut();
      } catch {
        if (ticket === generation) lock("startup");
      }
    },
    completeApple: async (idToken, appleUser) => {
      if (!idToken.trim() || signingIn || signingOut || exiting || get().userId || get().recovery) return false;
      signingIn = true;
      const ticket = ++generation;
      try {
        const res = await signInWithApple(idToken);
        if (!res.ok || ticket !== generation) return false;
        pendingSave = appleUser
          ? saveSession(res.data.token, res.data.user_id, appleUser)
          : saveSession(res.data.token, res.data.user_id);
        await pendingSave;
        if (ticket !== generation) return false;
        return await activate(res.data.user_id, ticket);
      } catch {
        if (ticket === generation) lock("startup");
        return false;
      } finally {
        pendingSave = null;
        signingIn = false;
      }
    },
    signOut: async () => {
      if (signingOut) return;
      signingOut = true;
      ++generation;
      exiting ??= get().userId;
      lock(null);
      try {
        try {
          // Only the owner ID is persisted here. Even if storage is full,
          // finish any in-flight Keychain write before removing credentials.
          kv.set(kvKeys.pendingSignOut, exiting ?? "");
          if (exiting) sealAccountMedia(exiting);
        } finally {
          try {
            if (pendingSave) await pendingSave;
          } finally {
            await clearSession();
          }
        }
        const { resetSessionAttempts } = await import("./sessionAttempts");
        resetSessionAttempts();
        if (exiting) {
          const { useSkaterProfileStore } = await import("./skaterProfileStore");
          useSkaterProfileStore.getState().purge(exiting);
          const { clearOfflineHistory } = await import("./offlineHistory");
          clearOfflineHistory(exiting);
        }
        const { useSessionStore } = await import("./sessionStore");
        useSessionStore.getState().clearInMemory();
        kv.delete(kvKeys.pendingSignOut);
        exiting = null;
        set({ phase: "signed_out", userId: null, recovery: null });
      } catch {
        lock("sign_out");
      } finally {
        signingOut = false;
      }
    },
  };
});
