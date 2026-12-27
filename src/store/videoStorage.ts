import * as FileSystem from "expo-file-system";
import type { OutboxRow } from "../domain/models";
import { kv, kvUserKeys } from "./kv";
import { clearFinishedCopy, ownedSnapshot, ownsPath } from "./outbox";
import { useAuthStore } from "./authStore";

export const intervals = [0, 7, 30, 90] as const;
export type Interval = typeof intervals[number];
const active = (owner: string) => useAuthStore.getState().userId === owner;

export function retentionDays(owner: string): Interval {
  const value = kv.get(kvUserKeys.videoRetention(owner));
  return intervals.find((days) => String(days) === value) ?? 0;
}

export function setRetention(owner: string, days: Interval) {
  if (!active(owner) || !intervals.includes(days)) return false;
  kv.set(kvUserKeys.videoRetention(owner), String(days));
  return true;
}

export function removable(row: OutboxRow) {
  return row.sealedUntil == null && !row.mediaRemoved &&
    (row.state === "ready" || row.state === "cancelled") && ownsPath(row, FileSystem.documentDirectory);
}

// Read actual file sizes. Don't count camera-roll originals, missing files or another account.
export async function inventory(owner: string) {
  const copies = [];
  for (const row of ownedSnapshot(owner)) {
    if (!active(owner)) return [];
    if (row.mediaRemoved || !ownsPath(row, FileSystem.documentDirectory)) continue;
    const info = await FileSystem.getInfoAsync(row.localUri, { size: true });
    if (info.exists && !info.isDirectory) copies.push({ row, bytes: info.size });
  }
  return active(owner) ? copies : [];
}

export function deleteLocalVideo(row: OutboxRow) {
  return clearFinishedCopy(row, () => active(row.ownerUserId));
}

const cleaning = new Set<string>();
export async function cleanupVideos(owner: string, now = Date.now()) {
  const days = retentionDays(owner);
  if (!days || !active(owner) || cleaning.has(owner)) return;
  const allowed = () => active(owner) && retentionDays(owner) === days;
  cleaning.add(owner);
  let failed = false;
  try {
    for (const row of ownedSnapshot(owner)) {
      if (!allowed()) return;
      // Never age a freshly imported clip from its original recording date.
      if (!removable(row) || !row.completedAt || !Number.isFinite(row.completedAt) ||
          row.completedAt <= 0 || row.completedAt > now - days * 86400000) continue;
      try { await clearFinishedCopy(row, allowed); }
      catch { failed = true; }
    }
    if (failed) throw new Error("Some files could not be removed");
  } finally { cleaning.delete(owner); }
}
