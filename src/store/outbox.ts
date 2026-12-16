import { isTerminal } from "../domain/outbox";
import { mintLocalId } from "../domain/mappers/ids";
import type { LocalId } from "../domain/types/ids";
import type { OutboxRow } from "../domain/models";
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

export async function getOutbox(localId: string): Promise<OutboxRow | null> {
  ensureHydrated();
  return rows.get(localId) ?? null;
}

export async function listOutboxForUser(userId: string): Promise<OutboxRow[]> {
  ensureHydrated();
  return [...rows.values()].filter((row) => row.ownerUserId === userId);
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


/** Account deletion: erase only this account's app-owned footage and outbox rows.
 * Never touch a camera-roll original or another skater's rows.
 */
export async function purgeOutboxForUser(userId: string): Promise<void> {
  ensureHydrated();
  const FileSystem = await import("expo-file-system");
  const ownedDirectory = FileSystem.documentDirectory
    ? `${FileSystem.documentDirectory}onflow/queued-clips/`
    : null;
  for (const row of [...rows.values()]) {
    if (row.ownerUserId !== userId) continue;
    if (ownedDirectory && row.localUri.startsWith(ownedDirectory)) {
      try {
        await FileSystem.deleteAsync(row.localUri, { idempotent: true });
      } catch {
        // Continue deleting the account's metadata when a file is already gone.
      }
    }
    rows.delete(row.localId);
  }
  persist();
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
