import { isTerminal } from "../domain/outbox";
import { mintLocalId } from "../domain/mappers/ids";
import type { LocalId } from "../domain/types/ids";
import type { Attempt, OutboxRow } from "../domain/models";
import { kv, kvKeys } from "./kv";

const SCHEMA_VERSION = 1;
const rows = new Map<string, OutboxRow>();
let hydrated = false;

function persist(): void {
  kv.set(kvKeys.outbox, JSON.stringify([...rows.values()]));
}

function ensureHydrated(): void {
  if (hydrated) return;
  const raw = kv.get(kvKeys.outbox);
  if (!raw) { hydrated = true; return; }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  // Storage errors must reach startup recovery, never the corrupt-data path.
  if (!Array.isArray(parsed)) {
    kv.set("onflow.recovery.outbox", raw);
    kv.delete(kvKeys.outbox);
  } else {
    const valid = parsed.filter((item): item is OutboxRow =>
      item?.schemaVersion === SCHEMA_VERSION && typeof item.localId === "string" &&
      typeof item.ownerUserId === "string");
    if (valid.length !== parsed.length) kv.set("onflow.recovery.outbox", raw);
    for (const row of valid) rows.set(row.localId, row);
  }
  hydrated = true;
}

export async function initOutbox(): Promise<void> {
  ensureHydrated();
}

export async function upsertOutbox(row: OutboxRow): Promise<void> {
  ensureHydrated();
  if (row.schemaVersion !== SCHEMA_VERSION) throw new Error("Unsupported outbox version");
  const previous = rows.get(row.localId);
  if (previous && previous.ownerUserId !== row.ownerUserId) throw new Error("Outbox ownership mismatch");
  rows.set(row.localId, row);
  try {
    persist();
  } catch (error) {
    if (previous) rows.set(row.localId, previous);
    else rows.delete(row.localId);
    throw error;
  }
}

/** Mirror an acknowledged attempt, or remove a stale call from an older client.
 * Write before removing the queue item so a crash can replay the receipt. */
export function reconcileOutcomes(userId: string, accepted: Attempt[], rejected: Attempt[]) {
  ensureHydrated();
  const changed = new Map<string, OutboxRow>();
  const update = (attempt: Attempt, confirmed: boolean) => {
    if (!attempt.id.startsWith("clip-")) return;
    const localId = attempt.id.slice(5);
    const row = rows.get(localId);
    if (!row || row.ownerUserId !== userId || row.sealedUntil != null ||
        row.sessionId !== attempt.sessionId || row.state !== "ready") return;
    const outcome = confirmed ? attempt.outcome : null;
    if (row.outcome === outcome) return;
    changed.set(localId, row);
    rows.set(localId, { ...row, outcome });
  };
  accepted.forEach((attempt) => update(attempt, true));
  rejected.forEach((attempt) => update(attempt, false));
  if (!changed.size) return;
  try {
    persist();
  } catch (error) {
    for (const [id, previous] of changed) rows.set(id, previous);
    throw error;
  }
}

export async function getOutbox(localId: string): Promise<OutboxRow | null> {
  ensureHydrated();
  return rows.get(localId) ?? null;
}

export async function listOutboxForUser(userId: string): Promise<OutboxRow[]> {
  ensureHydrated();
  return [...rows.values()].filter((row) => row.ownerUserId === userId && row.sealedUntil == null);
}

export async function listRecoverable(userId: string): Promise<OutboxRow[]> {
  return (await listOutboxForUser(userId)).filter(
    (row) =>
      row.state !== "ready" &&
      row.state !== "cancelled" &&
      row.state !== "failed_permanent",
  );
}

/** Drops the outbox reference only. Imported camera-roll files are never touched. */
export async function cancelOutbox(localId: string, ownerUserId: string): Promise<void> {
  ensureHydrated();
  const row = rows.get(localId);
  if (!row || row.ownerUserId !== ownerUserId || isTerminal(row)) return;
  await upsertOutbox({ ...row, state: "cancelled", errorKind: null });
}

export async function sealedRowsForOtherAccount(signedInUserId: string): Promise<OutboxRow[]> {
  ensureHydrated();
  return [...rows.values()].filter((row) => row.ownerUserId !== signedInUserId);
}


export const RETENTION_DAYS = 30;

export function sealAccountMedia(userId: string, now = Date.now()) {
  ensureHydrated();
  const sealedUntil = now + RETENTION_DAYS * 86_400_000;
  for (const [id, row] of rows) {
    if (row.ownerUserId === userId && row.sealedUntil == null) {
      rows.set(id, { ...row, sealedUntil });
    }
  }
  persist();
}

async function removeOwnedCopy(row: OutboxRow) {
  const fs = await import("expo-file-system");
  if (!fs.documentDirectory) throw new Error("Documents unavailable");
  const extension = row.mimeType === "video/quicktime" ? "mov" : "mp4";
  const owned = `${fs.documentDirectory}onflow/queued-clips/${encodeURIComponent(row.localId)}.${extension}`;
  // A legacy library reference, even with a forged relative path, isn't ours.
  if (row.localUri === owned) await fs.deleteAsync(owned, { idempotent: true });
}

/** Run before resuming the outbox. Returning in time unseals only this account. */
export async function restoreAccountMedia(
  userId: string | null, now = Date.now(), stillCurrent: () => boolean = () => true,
) {
  ensureHydrated();
  const expired = new Set<OutboxRow>();
  for (const row of rows.values()) {
    if (row.sealedUntil == null || now < row.sealedUntil) continue;
    try {
      await removeOwnedCopy(row);
      expired.add(row);
    } catch {
      // A transient filesystem error keeps this row sealed for a later retry.
    }
  }
  // The owner may have signed out while old files were being removed.
  const restoreOwner = stillCurrent() ? userId : null;
  const changed = new Map<string, OutboxRow>();
  for (const [id, row] of rows) {
    if (row.sealedUntil == null) continue;
    if (expired.has(row)) {
      changed.set(id, row);
      rows.delete(id);
    } else if (row.ownerUserId === restoreOwner && now < row.sealedUntil) {
      changed.set(id, row);
      rows.set(id, { ...row, sealedUntil: undefined });
    }
  }
  if (!changed.size) return;
  try {
    persist();
  } catch (error) {
    for (const [id, original] of changed) rows.set(id, original);
    throw error;
  }
}

export async function purgeOutboxForUser(userId: string): Promise<void> {
  ensureHydrated();
  // Seal every row durably before the first file operation. Expired seals
  // are only eligible for deletion, even if this account signs back in.
  for (const [id, row] of rows) {
    if (row.ownerUserId === userId) rows.set(id, { ...row, sealedUntil: 0 });
  }
  persist();
  let failed = false;
  for (const [id, row] of rows) {
    if (row.ownerUserId !== userId || row.sealedUntil !== 0) continue;
    try {
      await removeOwnedCopy(row);
      if (rows.get(id) === row) rows.delete(id);
    } catch {
      failed = true;
    }
  }
  persist();
  if (failed) throw new Error("Local clip deletion pending");
}

export function newLocalId(): LocalId {
  const id =
    globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random()}`;
  return mintLocalId(id);
}

/** Clears in-memory outbox state (Vitest only — module singleton). */
export function resetOutboxStoreForTests(): void {
  rows.clear();
  hydrated = false;
}
