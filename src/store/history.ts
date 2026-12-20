import { fetchClipHistory, fetchSessionHistory, fetchSessionAttempts } from "../api/endpoints";
import type { ApiResult } from "../api/types";
import { kv, kvUserKeys } from "./kv";
import { useAuthStore } from "./authStore";

async function owned<T>(owner: string, request: () => Promise<ApiResult<T>>): Promise<T> {
  if (owner !== useAuthStore.getState().userId) throw new Error("Account changed");
  const result = await request();
  if (!result.ok || owner !== useAuthStore.getState().userId) throw new Error("History unavailable");
  return result.data;
}

export const clipPage = (owner: string, cursor: string | null) => owned(owner, () => fetchClipHistory(cursor));
export const sessionPage = (owner: string, cursor: string | null) => owned(owner, () => fetchSessionHistory(cursor));
export const sessionLog = (owner: string, id: string) => owned(owner, () => fetchSessionAttempts(id));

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
