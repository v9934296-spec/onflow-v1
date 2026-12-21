import { fetchClipJob, fetchClipHistory, fetchSessionHistory, fetchSessionAttempts } from "../api/endpoints";
import { fail, ok, type ApiResult } from "../api/types";
import { kv, kvUserKeys } from "./kv";
import { forgetReview, savedClips, savedSessions, savedReview, saveReview, saveRecap } from "./offlineHistory";
import { useAuthStore } from "./authStore";

async function owned<T>(owner: string, request: () => Promise<ApiResult<T>>): Promise<T> {
  if (owner !== useAuthStore.getState().userId) throw new Error("Account changed");
  const result = await request();
  if (!result.ok || owner !== useAuthStore.getState().userId) throw new Error("History unavailable");
  return result.data;
}

export async function clipPage(owner: string, cursor: string | null) {
  const page = await owned(owner, () => fetchClipHistory(cursor));
  if (cursor === null) savedClips.write(owner, page.items);
  return page;
}

export async function sessionPage(owner: string, cursor: string | null) {
  const page = await owned(owner, () => fetchSessionHistory(cursor));
  if (cursor === null) savedSessions.write(owner, page.items);
  return page;
}

export async function sessionLog(owner: string, id: string) {
  const attempts = await owned(owner, () => fetchSessionAttempts(id));
  saveRecap(owner, id, attempts);
  return attempts;
}

/** A missing connection can fall back to saved feedback. A rejected request
 * or a malformed server response must never be masked by that snapshot. */
export async function loadReview(owner: string | null, clipId: string, offline: boolean) {
  if (!owner || useAuthStore.getState().userId !== owner) return { saved: false, poll: fail({ kind: "cancelled" }) };
  const poll = offline ? fail({ kind: "offline" }) : await fetchClipJob(clipId);
  if (useAuthStore.getState().userId !== owner) return { saved: false, poll: fail({ kind: "cancelled" }) };
  if (poll.ok) {
    if (poll.data.status === "completed") saveReview(owner, poll.data);
    else forgetReview(owner, clipId);
  } else if (poll.error.kind === "offline") {
    const local = savedReview(owner, clipId);
    if (local) return { saved: true, poll: ok(local) };
  } else if (poll.error.status === 404 || poll.error.status === 403) {
    forgetReview(owner, clipId);
  }
  return { saved: false, poll };
}

export function readViewed(owner: string): Set<string> {
  try {
    const list: unknown = JSON.parse(kv.get(kvUserKeys.viewed(owner)) ?? "[]");
    return new Set(Array.isArray(list) ? list.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function markViewed(owner: string, id: string) {
  if (useAuthStore.getState().userId !== owner) return;
  const viewed = readViewed(owner);
  if (viewed.has(id)) return;
  viewed.add(id);
  kv.set(kvUserKeys.viewed(owner), JSON.stringify([...viewed]));
}
