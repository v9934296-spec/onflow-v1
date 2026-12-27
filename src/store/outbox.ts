import { observations } from "../domain/coaching";
import type { AnalysisResult } from "../domain/models";
import { stopUploads } from "./nativeTransfers";
import { isTerminal } from "../domain/outbox";
import { mintLocalId } from "../domain/mappers/ids";
import type { LocalId } from "../domain/types/ids";
import type { Attempt, OutboxRow } from "../domain/models";
import { kv, kvKeys } from "./kv";

const SCHEMA_VERSION = 1;
const rows = new Map<string, OutboxRow>();
let hydrated = false;
const listeners = new Set<() => void>();
export function subscribeOutbox(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function ownedSnapshot(owner: string | null): OutboxRow[] {
  ensureHydrated();
  return [...rows.values()].filter((r) => r.ownerUserId === owner && r.sealedUntil == null);
}

export function getDraft(id?: string, owner?: string | null) {
  ensureHydrated();
  const row = id ? rows.get(id) : null;
  return row && row.ownerUserId === owner && row.state === "review" && row.sealedUntil == null ? row : null;
}

let revision = 0;
export const outboxRevision = () => revision;

function persist(): void {
  kv.set(kvKeys.outbox, JSON.stringify([...rows.values()]));
  revision++;
  for (const notify of listeners) notify();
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
  if (previous && (previous.state === "cancelled" || (previous.mediaRemoved && !row.mediaRemoved) || previous.sealedUntil != null ||
      (previous.state !== "review" && previous.baselineId !== row.baselineId) ||
      previous.battleId !== row.battleId || previous.trick?.trickId !== row.trick?.trickId ||
      previous.trick?.stance !== row.trick?.stance || previous.trick?.direction !== row.trick?.direction ||
      (previous.state === "ready" && row.state !== "ready"))) throw new Error("Stale attempt update");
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
        row.sessionId !== attempt.sessionId || (row.trick && row.trick.trickId !== attempt.trickId) || row.state !== "ready") return;
    const outcome = confirmed ? attempt.outcome : null;
    if (row.outcome === outcome && row.outcomeConfirmed === confirmed) return;
    changed.set(localId, row);
    rows.set(localId, { ...row, outcome, outcomeConfirmed: confirmed });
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
  return ownedSnapshot(userId);
}

export async function listRecoverable(userId: string): Promise<OutboxRow[]> {
  return (await listOutboxForUser(userId)).filter(
    (row) =>
      row.state !== "review" &&
      row.state !== "ready" &&
      row.state !== "cancelled" &&
      row.state !== "failed_permanent",
  );
}

/** Drops the outbox reference only. Imported camera-roll files are never touched. */
export async function cancelOutbox(localId: string, ownerUserId: string): Promise<void> {
  ensureHydrated();
  const row = rows.get(localId);
  if (!row || row.ownerUserId !== ownerUserId || row.sealedUntil != null || isTerminal(row)) return;
  await upsertOutbox({ ...row, state: "cancelled", completedAt: Date.now(), errorKind: null });
  stopUploads(ownerUserId, localId);
}

export async function sealedRowsForOtherAccount(signedInUserId: string): Promise<OutboxRow[]> {
  ensureHydrated();
  return [...rows.values()].filter((row) => row.ownerUserId !== signedInUserId);
}


export const RETENTION_DAYS = 30;

export function sealAccountMedia(userId: string, now = Date.now()) {
  ensureHydrated();
  stopUploads(userId);
  const sealedUntil = now + RETENTION_DAYS * 86_400_000;
  for (const [id, row] of rows) {
    if (row.ownerUserId === userId && row.sealedUntil == null) {
      rows.set(id, { ...row, sealedUntil });
    }
  }
  persist();
}

export function ownsPath(row: OutboxRow, documents: string | null) {
  if (!documents || !row.localId || !/^[a-zA-Z0-9._-]+$/.test(row.localId)) return false;
  const extension = row.mimeType === "video/quicktime" ? "mov" : "mp4";
  const name = row.preparedCopy ? row.localId + "-prepared" : row.localId;
  return row.localUri === documents + "onflow/queued-clips/" + name + "." + extension;
}

export async function removeOwnedCopy(row: OutboxRow) {
  const fs = await import("expo-file-system");
  if (!fs.documentDirectory) throw new Error("Documents unavailable");
  if (ownsPath(row, fs.documentDirectory)) await fs.deleteAsync(row.localUri, { idempotent: true });
}

/** Only an immutable, settled row may lose its video. Keep analysis, outcome,
 * and pinned references. Never revive a purged row after a delayed delete. */
export async function clearFinishedCopy(row: OutboxRow, allowed: () => boolean) {
  const fs = await import("expo-file-system");
  ensureHydrated();
  if (rows.get(row.localId) !== row || row.sealedUntil != null || row.mediaRemoved ||
      !(row.state === "ready" || row.state === "cancelled") || !ownsPath(row, fs.documentDirectory) ||
      [...rows.values()].some((other) => other !== row && other.localUri === row.localUri) ||
      !allowed()) return false;
  await fs.deleteAsync(row.localUri, { idempotent: true });
  const current = rows.get(row.localId);
  if (!current || current.ownerUserId !== row.ownerUserId || current.localUri !== row.localUri ||
      current.state !== row.state || current.mediaRemoved) return false;
  rows.set(row.localId, { ...current, mediaRemoved: true });
  try { persist(); }
  catch (error) { rows.set(row.localId, current); throw error; }
  return true;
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
  stopUploads(userId);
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
  const analysis = { ...result, videoPlaybackUrl: null, thumbnailUrl: null };
  if (JSON.stringify(row.coaching) === JSON.stringify(coaching) &&
      JSON.stringify(row.analysis) === JSON.stringify(analysis)) return;
  rows.set(localId, { ...row, coaching, analysis });
  try {
    persist();
  } catch (error) {
    rows.set(localId, row);
    throw error;
  }
}
