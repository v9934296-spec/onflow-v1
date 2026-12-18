import { kv, kvUserKeys } from "./kv";

function readViewed(userId: string): Set<string> {
  const raw = kv.get(kvUserKeys.viewedResults(userId));
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw) as string[];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

export function markResultViewed(userId: string, clipId: string): void {
  const viewed = readViewed(userId);
  viewed.add(clipId);
  kv.set(kvUserKeys.viewedResults(userId), JSON.stringify([...viewed].slice(-500)));
}

export function isResultUnread(userId: string, clipId: string): boolean {
  return !readViewed(userId).has(clipId);
}
