import { createSession, endSession as endSessionApi, fetchSession } from "../api/endpoints";
import { fail, ok, type ApiErrorKind, type ApiResult } from "../api/types";
import { newUuid } from "../domain/ids";
import { mintSessionId, mintTrickId } from "../domain/mappers/ids";
import type { CatalogTrick, SelectedTrick, SkateSession } from "../domain/models";
import { useSessionStore } from "./sessionStore";
import { kv, kvUserKeys } from "./kv";
import { useAuthStore } from "./authStore";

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

interface PendingSessionCreate {
  readonly id: string;
  readonly startedAt: string;
}

const starts = new Map<string, Promise<ApiResult<SkateSession>>>();

function readPendingCreates(userId: string): PendingSessionCreate[] {
  const raw = kv.get(kvUserKeys.pendingSessionCreates(userId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as PendingSessionCreate[];
    return Array.isArray(parsed) ? parsed.filter((row) => row?.id && row.startedAt) : [];
  } catch {
    return [];
  }
}

function writePendingCreates(userId: string, rows: PendingSessionCreate[]): void {
  if (rows.length === 0) kv.delete(kvUserKeys.pendingSessionCreates(userId));
  else kv.set(kvUserKeys.pendingSessionCreates(userId), JSON.stringify(rows));
}

function rememberPendingCreate(userId: string, row: PendingSessionCreate): void {
  const current = readPendingCreates(userId).filter((item) => item.id !== row.id);
  writePendingCreates(userId, [...current, row]);
}

export function hasPendingSessionCreate(userId: string, sessionId: string): boolean {
  return readPendingCreates(userId).some((row) => row.id === sessionId);
}

export async function startFreeSkateSession() {
  const owner = useAuthStore.getState().userId;
  if (!owner) return fail({ kind: "unauthorized" });
  const pending = starts.get(owner);
  if (pending) return pending;
  const request = (async () => {
    const id = newUuid();
    const startedAt = new Date().toISOString();
    const created = await createSession({ id, startedAt });
    if (useAuthStore.getState().userId !== owner) return fail({ kind: "cancelled" });
    if (created.ok) {
      useSessionStore.getState().setSession(created.data);
      return created;
    }
    if (!isTransient(created.error.kind)) return created;
    const local: SkateSession = {
      id: mintSessionId(id),
      startedAt,
      endedAt: null,
      spotLabel: null,
      focusTrick: null,
    };
    rememberPendingCreate(owner, { id, startedAt });
    useSessionStore.getState().setSession(local);
    return ok(local);
  })().finally(() => starts.delete(owner));
  starts.set(owner, request);
  return request;
}

export async function syncPendingSessionCreates(): Promise<void> {
  const owner = useAuthStore.getState().userId;
  if (!owner) return;
  const pending = readPendingCreates(owner);
  if (pending.length === 0) return;
  const remaining: PendingSessionCreate[] = [];
  for (const row of pending) {
    const created = await createSession({ id: row.id, startedAt: row.startedAt });
    if (useAuthStore.getState().userId !== owner) return;
    if (created.ok) {
      const active = useSessionStore.getState().session;
      if (active?.id === created.data.id) useSessionStore.getState().setSession(created.data);
      continue;
    }
    if (isTransient(created.error.kind)) remaining.push(row);
  }
  writePendingCreates(owner, remaining);
}

export async function restoreActiveSession() {
  const userId = useAuthStore.getState().userId;
  if (!userId) return;
  const id = kv.get(kvUserKeys.activeSessionId(userId));
  if (!id) return;
  const res = await fetchSession(id);
  if (useAuthStore.getState().userId !== userId || useSessionStore.getState().session?.id !== id) return;
  if (res.ok) {
    if (res.data.endedAt) {
      useSessionStore.getState().setSession(null);
      useSessionStore.getState().setTrick(null);
      return;
    }
    useSessionStore.getState().setSession(res.data);
    return;
  }
  if (isTransient(res.error.kind) || hasPendingSessionCreate(userId, id)) return;
  useSessionStore.getState().setSession(null);
}

function isTransient(kind: ApiErrorKind): boolean {
  return (
    kind === "offline" ||
    kind === "server" ||
    kind === "cancelled" ||
    kind === "configuration" ||
    kind === "rate_limited" ||
    kind === "unauthorized"
  );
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
    store.setTrick(null);
    return;
  }
  store.setPendingEnd({ sessionId: session.id, endedAt });
  store.setSession(null);
  store.setTrick(null);
  await syncPendingSessionCreates();
  const res = await endSessionApi(session.id, endedAt);
  if (useAuthStore.getState().userId !== owner || useSessionStore.getState().pendingEnd?.sessionId !== session.id) return;
  if (res.ok || !isTransient(res.error.kind)) {
    useSessionStore.getState().setPendingEnd(null);
  }
  return res;
}

/** Foreground retry for an end the server never confirmed. `endSession` keeps an earlier server end time. */
export async function retryPendingSessionEnd(): Promise<void> {
  const owner = useAuthStore.getState().userId;
  const pending = useSessionStore.getState().pendingEnd;
  if (!pending) return;
  await syncPendingSessionCreates();
  const res = await endSessionApi(pending.sessionId, pending.endedAt);
  if (useAuthStore.getState().userId !== owner || useSessionStore.getState().pendingEnd?.sessionId !== pending.sessionId) return;
  if (res.ok || !isTransient(res.error.kind)) {
    useSessionStore.getState().setPendingEnd(null);
  }
}
