import { mintUserId } from "../domain/mappers/ids";
import type { ReviewParams } from "../domain/media";
import type { OutboxRow, SelectedTrick, SkateSession } from "../domain/models";
import { mimeFromUri } from "../domain/tricks";
import { clearFinishedCopy, getDraft, newLocalId, removeOwnedCopy, upsertOutbox } from "./outbox";
import { persistOwnedClip } from "./ownedMedia";
import { useAuthStore } from "./authStore";

/** Persist unapproved takes separately from submitted work. Only native capture
 * and the picker provide paths. Route parameters only ever identify a row. */
export async function stageReview(owner: string, take: ReviewParams, session: SkateSession, trick: SelectedTrick) {
  const localId = newLocalId();
  const mimeType = mimeFromUri(take.uri);
  const localUri = await persistOwnedClip(take.uri, localId, mimeType, take.sizeBytes);
  if (!localUri) return null;
  const row: OutboxRow = {
    localId, schemaVersion: 1, ownerUserId: mintUserId(owner), clipId: null,
    state: "review", sessionId: session.id, originalSession: session, battleId: session.id, trick,
    mediaKind: take.mediaKind, localUri, mimeType, sizeBytes: take.sizeBytes,
    durationSeconds: take.durationSeconds, capturedAt: take.capturedAt,
    captureTimeKnown: take.mediaKind === "recorded", attemptCount: 0, nextRetryAt: null,
    bytesUploaded: null, errorKind: null, outcome: null,
  };
  if (useAuthStore.getState().userId !== owner) {
    await removeOwnedCopy(row);
    return null;
  }
  await upsertOutbox(row);
  return localId;
}

export async function discardDraft(row: OutboxRow) {
  if (row !== getDraft(row.localId, useAuthStore.getState().userId)) return;
  const cancelled = { ...row, state: "cancelled" as const, completedAt: Date.now() };
  await upsertOutbox(cancelled);
  await clearFinishedCopy(cancelled, () => useAuthStore.getState().userId === row.ownerUserId).catch(() => undefined);
}
