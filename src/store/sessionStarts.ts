import { createSession } from "../api/endpoints";
import { fail, ok } from "../api/types";
import type { SkateSession } from "../domain/models";
import { kv, kvUserKeys } from "./kv";
import { useAuthStore } from "./authStore";

export function pendingStarts(owner: string): SkateSession[] {
  const raw = kv.get(kvUserKeys.pendingStarts(owner));
  if (!raw) return [];
  const items: unknown = JSON.parse(raw);
  if (!Array.isArray(items) || !items.every((item) => item && typeof item.id === "string" &&
    typeof item.startedAt === "string" && Number.isFinite(Date.parse(item.startedAt)))) {
    throw new Error("Invalid pending session data");
  }
  return items;
}

export function queueStart(owner: string, session: SkateSession) {
  const rows = pendingStarts(owner);
  if (!rows.some((row) => row.id === session.id)) {
    kv.set(kvUserKeys.pendingStarts(owner), JSON.stringify([...rows, session]));
  }
}

/** All retries use the exact UUID and start time assigned on the phone. */
const starts = new Map<string, ReturnType<typeof sendStart>>();

export function ensureStarted(owner: string, id: string) {
  const key = JSON.stringify([owner, id]);
  const pending = starts.get(key);
  if (pending) return pending;
  const request = sendStart(owner, id).finally(() => starts.delete(key));
  starts.set(key, request);
  return request;
}

async function sendStart(owner: string, id: string) {
  if (useAuthStore.getState().userId !== owner) return fail({ kind: "cancelled" });
  const session = pendingStarts(owner).find((row) => row.id === id);
  if (!session) return ok(null);
  const result = await createSession(session);
  if (useAuthStore.getState().userId !== owner) return fail({ kind: "cancelled" });
  if (!result.ok) return result;
  if (result.data.id !== id) return fail({ kind: "contract" });
  const rest = pendingStarts(owner).filter((row) => row.id !== id);
  if (rest.length) kv.set(kvUserKeys.pendingStarts(owner), JSON.stringify(rest));
  else kv.delete(kvUserKeys.pendingStarts(owner));
  return result;
}
