import { kv, kvUserKeys } from "./kv";

export function readHistoryCache<T>(userId: string, key: "clips" | "sessions"): T | null {
  const raw = kv.get(kvUserKeys.historyCache(userId, key));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeHistoryCache(userId: string, key: "clips" | "sessions", value: unknown): void {
  kv.set(kvUserKeys.historyCache(userId, key), JSON.stringify(value));
}
