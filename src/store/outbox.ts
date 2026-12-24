import { observations } from "../domain/coaching";
import type { AnalysisResult } from "../domain/models";
import { isTerminal } from "../domain/outbox";
import { mintLocalId } from "../domain/mappers/ids";
import type { LocalId } from "../domain/types/ids";
import type { Attempt, OutboxRow } from "../domain/models";
import { kv, kvKeys } from "./kv";

const SCHEMA_VERSION = 1;
const rows = new Map<string, OutboxRow>();
let hydrated = false;

let revision = 0;
const listeners = new Set<() => void>();

export function subscribeOutbox(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const outboxRevision = () => revision;

function persist(): void {
  kv.set(kvKeys.outbox, JSON.stringify([...rows.values()]));
  revision++;
  listeners.forEach(listener => listener());
}

function ensureHydrated(): void {
  if (hydrated) return;
  const raw = kv.get(kvKeys.outbox);
  if (!raw) { hydrated = true; return; }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("Invalid outbox");
    let incompatible = false;
    for (const item of parsed) {
      if (!item || typeof item !== "object") { incompatible = true; continue; }
      const row = item as OutboxRow;
      if (row.schemaVersion !== SCHEMA_VERSION || typeof row.localId !== "string") { incompatible = true; continue; }
      rows.set(row.localId, row);
    }
    if (incompatible) kv.set("onflow.recovery.outbox", raw);
  } catch {
    kv.set("onflow.recovery.outbox", raw);
    kv.delete(kvKeys.outbox);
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
  return ownedRows(userId);
}

export function ownedRows(userId: string): OutboxRow[] {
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
export async function restoreAccountMedia(userId: string | null, now = Date.now()) {
  ensureHydrated();
  let changed = false;
  for (const [id, row] of rows) {
    if (row.sealedUntil == null) continue;
    if (now >= row.sealedUntil) {
      try {
        await removeOwnedCopy(row);
      } catch {
        // Keep this row sealed. A transient filesystem error must not block sign-in.
        continue;
      }
      if (rows.get(id) !== row) continue;
      rows.delete(id);
      changed = true;
    } else if (row.ownerUserId === userId) {
      rows.set(id, { ...row, sealedUntil: undefined });
      changed = true;
    }
  }
  if (changed) persist();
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

// Reopening an older review can add evidence or withdraw it. Always use the
// latest owned row so outcome delivery and sealing cannot be rolled back.
export function refreshCoaching(owner: string, localId: string, result: AnalysisResult) {
  ensureHydrated();
  const row = rows.get(localId);
  if (!row || row.ownerUserId !== owner || row.sealedUntil != null || row.state !== "ready"
    || row.clipId !== result.clipId || result.status !== "completed") return;
  const coaching = observations(result);
  if (JSON.stringify(row.coaching) === JSON.stringify(coaching)) return;
  rows.set(localId, { ...row, coaching });
  try {
    persist();
  } catch (error) {
    rows.set(localId, row);
    throw error;
  }
}
