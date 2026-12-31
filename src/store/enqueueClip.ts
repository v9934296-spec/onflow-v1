import type { OutboxRow } from "../domain/models";
import { battleRows } from "../domain/canvas";
import { getDraft, ownedSnapshot, removeOwnedCopy, upsertOutbox } from "./outbox";
import { runOutboxRow } from "./upload";
import { useAuthStore } from "./authStore";
import { compressionContract } from "../domain/compression";
import { persistOwnedClip } from "./ownedMedia";
import type { prepareVideo } from "./prepareVideo";
import { prepareOwnedClip } from "./prepareClip";

type Approval = { kind: "prepared"; video: Awaited<ReturnType<typeof prepareVideo>> }
  | { kind: "original"; takeId: string };

export async function enqueueClip(draft: OutboxRow, approval: Approval) {
  const { localId } = draft;
  const current = () => getDraft(localId, useAuthStore.getState().userId) === draft;
  if (!current() || (approval.kind === "original" && approval.takeId !== localId)) return null;
  const video = approval.kind === "prepared" ? approval.video : null;
  const sizeBytes = video?.sizeBytes ?? draft.sizeBytes;
  const durationSeconds = video?.durationSeconds ?? draft.durationSeconds;
  if (sizeBytes > compressionContract.maxBytes || durationSeconds > compressionContract.maxDurationSeconds) return null;
  const localUri = video
    ? await persistOwnedClip(video.uri, `${localId}-prepared`, "video/mp4", sizeBytes)
    : draft.localUri;
  if (!localUri) return null;
  const prepared = await prepareOwnedClip(localUri, sizeBytes, { alreadyStripped: !!video });
  const creation = draft.mediaKind === "imported" && video?.capturedAt &&
    Number.isFinite(Date.parse(video.capturedAt)) ? video.capturedAt : null;
  const capturedAt = creation ?? draft.capturedAt;
  // Pin the preceding take by filming time, including offline work. A late
  // result or an older import must never silently replace this baseline.
  const baselineId = draft.sessionId && draft.trick
    ? battleRows(ownedSnapshot(draft.ownerUserId), draft.ownerUserId, draft.sessionId, draft.trick)
        .find((r) => r.localId !== localId && r.state !== "review" &&
          Date.parse(r.capturedAt) < Date.parse(capturedAt))?.localId ?? null
    : null;
  const row: OutboxRow = {
    ...draft, state: "pending", localUri, sizeBytes: prepared.sizeBytes, durationSeconds,
    preparedCopy: !!video, mimeType: video ? "video/mp4" : draft.mimeType,
    baselineId, capturedAt, captureTimeKnown: !!creation || draft.captureTimeKnown,
  };
  if (!current()) return null;
  await upsertOutbox(row);
  if (video) await removeOwnedCopy(draft).catch(() => undefined);
  void runOutboxRow(localId).catch(() => undefined);
  return localId;
}
