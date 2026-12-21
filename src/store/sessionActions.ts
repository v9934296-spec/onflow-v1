import { createSession, endSession as endSessionApi, fetchSession } from "../api/endpoints";
import { ensureStarted, pendingStarts, queueStart } from "./sessionStarts";
import { fail, ok } from "../api/types";
import { useSessionStore } from "./sessionStore";
import { useAuthStore } from "./authStore";
import { mintSessionId, mintTrickId } from "../domain/mappers/ids";
import type { CatalogTrick, SelectedTrick } from "../domain/models";

export function selectCatalogTrick(
  trick: CatalogTrick,
  modifiers: { stance: string | null; direction: string | null } = { stance: null, direction: null },
): SelectedTrick {
  return {
    trickId: mintTrickId(trick.trickId),
    canonicalName: trick.name,
    stance: modifiers.stance,
    direction: modifiers.direction,
  };
}

const starts = new Map<string, ReturnType<typeof createSession>>();

export async function startFreeSkateSession() {
  const owner = useAuthStore.getState().userId;
  if (!owner) return fail({ kind: "unauthorized" });
  const pending = starts.get(owner);
  if (pending) return pending;
  const local = {
    id: mintSessionId(globalThis.crypto?.randomUUID?.() ?? globalThis.expo.uuidv4()),
    startedAt: new Date().toISOString(), endedAt: null, spotLabel: null, focusTrick: null,
  };
  const request = createSession(local).then((created) => {
    if (useAuthStore.getState().userId !== owner) return fail({ kind: "cancelled" });
    if (!created.ok && ["offline", "server", "cancelled"].includes(created.error.kind)) {
      queueStart(owner, local);
      useSessionStore.getState().setSession(local);
      return ok(local);
    }
    if (created.ok) useSessionStore.getState().setSession(created.data);
    return created;
  }).finally(() => starts.delete(owner));
  starts.set(owner, request);
  return request;
}

export async function restoreActiveSession() {
  const userId = useAuthStore.getState().userId;
  if (!userId) return;
  const id = useSessionStore.getState().session?.id;
  if (!id || pendingStarts(userId).some((row) => row.id === id)) return;
  const res = await fetchSession(id);
  if (useAuthStore.getState().userId !== userId || useSessionStore.getState().session?.id !== id) return;
  // A malformed or unrelated reply cannot establish that this session ended.
  if (res.ok) {
    if (res.data.id !== id) return;
    useSessionStore.getState().setSession(res.data.endedAt ? null : res.data);
  } else if (res.error.status === 404) {
    useSessionStore.getState().setSession(null);
  }
}

/**
 * The skater ended the session, so it ends on this phone now. The server is
 * told immediately; if it cannot be reached the end time is kept and retried
 * on the next foreground (spec §4 "Session end", §9 change 6).
 */
export async function closeSession() {
  const owner = useAuthStore.getState().userId;
  const store = useSessionStore.getState();
  const {session} = store;
  if (!session) return;
  const endedAt = session.endedAt ?? new Date().toISOString();
  if (session.endedAt) {
    store.setSession(null);
    return;
  }
  store.setPendingEnd({ sessionId: session.id, endedAt });
  store.setSession(null);
  if (!owner || !(await ensureStarted(owner, session.id)).ok || useAuthStore.getState().userId !== owner) return;
  const res = await endSessionApi(session.id, endedAt);
  if (useAuthStore.getState().userId === owner && (res.ok || res.error.status === 404)) {
    store.acknowledgeEnd(session.id);
  }
  return res;
}

export async function retryPendingSessionEnd(): Promise<void> {
  const owner = useAuthStore.getState().userId;
  if (!owner) return;
  for (const pending of useSessionStore.getState().pendingEnds) {
    if (useAuthStore.getState().userId !== owner) return;
    if (pendingStarts(owner).some((row) => row.id === pending.sessionId)) continue;
    const res = await endSessionApi(pending.sessionId, pending.endedAt);
    if (useAuthStore.getState().userId !== owner) return;
    if (res.ok || res.error.status === 404) {
      useSessionStore.getState().acknowledgeEnd(pending.sessionId);
    }
  }
}
