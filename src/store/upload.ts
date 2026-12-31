import { observations } from "../domain/coaching";
import { trackUpload } from "./nativeTransfers";
import { create } from "zustand";
import * as FileSystem from "expo-file-system";
import { completeUpload, fetchClipJob, initiateUpload, refreshUpload } from "../api/endpoints";
import type { ApiError } from "../api/types";
import type { OutboxRow } from "../domain/models";
import {
  backoffDue,
  classifyHttpFailure,
  isTransientTransportKind,
  nextRetryAt,
  retryFrom,
  toCatalogErrorKind,
} from "../domain/outbox";
import { ensureStarted } from "./sessionStarts";
import { inspectVideo } from "./inspectVideo";
import { stanceWire } from "../domain/tricks";
import { compressionContract } from "../domain/compression";
import { prepareOwnedClip } from "./prepareClip";
import { getOutbox, listRecoverable, upsertOutbox } from "./outbox";
import { useAuthStore } from "./authStore";
import { mintClipId } from "../domain/mappers/ids";

const inFlight = new Set<string>();

export async function getOwnedRow(localId: string): Promise<OutboxRow | null> {
  const row = await getOutbox(localId);
  return row && row.sealedUntil == null && row.ownerUserId === useAuthStore.getState().userId ? row : null;
}

// Stop a stale task at each network and persistence boundary. A late response
// must never recreate a purged clip or overwrite an explicit cancellation.
class WorkStopped extends Error {}

async function assertActive(row: OutboxRow) {
  const current = await getOutbox(row.localId);
  if (row.ownerUserId !== useAuthStore.getState().userId ||
      current?.ownerUserId !== row.ownerUserId || current.sealedUntil != null || current.state === "cancelled") {
    throw new WorkStopped();
  }
}

async function persistActive(row: OutboxRow) {
  await assertActive(row);
  await upsertOutbox(row);
}

const PIPELINE_STATES = new Set([
  "pending",
  "presigning",
  "uploading",
  "uploaded",
  "requesting_analysis",
  "failed_retryable",
  "analyzing",
]);

function rejectIfOverCeiling(row: OutboxRow): OutboxRow | null {
  if (row.mimeType !== "video/mp4" && row.mimeType !== "video/quicktime") {
    return withPermanent(row, "clip_unsupported_type");
  }
  if (!Number.isFinite(row.durationSeconds) || row.durationSeconds <= 0 ||
      !Number.isSafeInteger(row.sizeBytes) || row.sizeBytes <= 0) {
    return withPermanent(row, "clip_unreadable");
  }
  if (row.durationSeconds > compressionContract.maxDurationSeconds) {
    return { ...row, state: "failed_permanent", errorKind: "clip_too_long" };
  }
  if (row.sizeBytes > compressionContract.maxBytes) {
    return { ...row, state: "failed_permanent", errorKind: "clip_too_large" };
  }
  return null;
}

function fromApiError(error: ApiError, fallback: "upload_failed_retryable" | "analysis_failed" | "unknown") {
  if (error.code) {
    const mapped = toCatalogErrorKind(error.code, fallback);
    if (mapped !== fallback || error.code === fallback) return mapped;
  }
  return toCatalogErrorKind(error.kind, fallback);
}

function withRetry(row: OutboxRow, errorKind: string): OutboxRow {
  const attemptCount = row.attemptCount + 1;
  return {
    ...row,
    state: "failed_retryable",
    errorKind,
    attemptCount,
    nextRetryAt: nextRetryAt(attemptCount),
  };
}

function withPermanent(row: OutboxRow, errorKind: string): OutboxRow {
  return { ...row, state: "failed_permanent", errorKind, nextRetryAt: null };
}

function applyHttpFailure(row: OutboxRow, error: ApiError, fallback: "upload_failed_retryable" | "analysis_failed"): OutboxRow {
  const state = classifyHttpFailure(error.status ?? 0);
  const errorKind = fromApiError(error, fallback);
  if (state === "failed_permanent" || errorKind === "quota_exhausted" || errorKind === "tier_gate") return withPermanent(row, errorKind);
  const retry = withRetry(row, errorKind);
  const seconds = error.retryAfterSeconds;
  if (!seconds || !Number.isFinite(seconds)) return retry;
  const retryMs = Math.min(8.64e15, Date.now() + seconds * 1000);
  return { ...retry, nextRetryAt: new Date(Math.max(Date.parse(retry.nextRetryAt!), retryMs)).toISOString() };
}

export async function runOutboxRow(localId: string): Promise<OutboxRow | null> {
  if (inFlight.has(localId)) return getOwnedRow(localId);
  inFlight.add(localId);
  try {
    const result = await runUnlocked(localId);
    if (!result || result.ownerUserId !== useAuthStore.getState().userId) return null;
    return result;
  } catch (error) {
    if (error instanceof WorkStopped) return null;
    throw error;
  } finally {
    inFlight.delete(localId);
  }
}

async function runUnlocked(localId: string): Promise<OutboxRow | null> {
  const existing = await getOwnedRow(localId);
  if (!existing) return null;
  if (existing.state === "review" || existing.state === "ready" || existing.state === "cancelled" || existing.state === "failed_permanent") {
    return existing;
  }
  const prepared = await prepareOwnedClip(existing.localUri, existing.sizeBytes, {
    alreadyStripped: !!existing.preparedCopy,
  });
  let working = existing;
  if (prepared.sizeBytes !== existing.sizeBytes) {
    working = { ...existing, sizeBytes: prepared.sizeBytes };
    await persistActive(working);
  }
  const ceiling = rejectIfOverCeiling(working);
  if (ceiling) {
    await persistActive(ceiling);
    return ceiling;
  }
  if ((working.state === "analyzing" || working.state === "failed_retryable") &&
      !backoffDue(working.nextRetryAt)) return working;
  if (working.state === "analyzing" && working.clipId) {
    return settleJob(working);
  }
  if (
    working.clipId &&
    (working.state === "uploading" || working.state === "uploaded" || working.state === "requesting_analysis" || working.state === "failed_retryable")
  ) {
    // Only bytesUploaded=0 proves a PUT was attempted but not confirmed.
    // Older completed-upload records can have null bytesUploaded; do not
    // refresh/re-PUT those because they are already in analysis recovery.
    if (working.bytesUploaded === 0) return resumeUpload(working);
    return completePipeline(working);
  }
  return initiatePipeline(working);
}

async function initiatePipeline(existing: OutboxRow): Promise<OutboxRow> {
  let row: OutboxRow = { ...existing, state: "presigning", errorKind: null };
  await persistActive(row);

  if (row.sessionId) {
    const started = await ensureStarted(row.ownerUserId, row.sessionId);
    if (!started.ok) {
      const failed = applyHttpFailure(row, started.error, "upload_failed_retryable");
      await persistActive(failed);
      return failed;
    }
  }
  const video = await inspectVideo(row.localUri);
  if (!video || video.duration > compressionContract.maxDurationSeconds) {
    const failed = withPermanent(row, video ? "clip_too_long" : "clip_unreadable");
    await persistActive(failed);
    return failed;
  }
  row = { ...row, durationSeconds: video.duration };
  await assertActive(row);
  const initiated = await initiateUpload({
    attemptKey: row.localId,
    sessionId: row.sessionId ?? undefined,
    durationSeconds: row.durationSeconds,
    widthPx: video.width,
    heightPx: video.height,
    contentType: row.mimeType,
    sizeBytes: row.sizeBytes,
    capturedAt: row.capturedAt,
    clientHintTrickId: row.trick?.trickId,
    stance: stanceWire(row.trick?.stance),
    direction: row.trick?.direction?.toLowerCase(),
  });
  if (!initiated.ok) {
    row = row.sessionId && initiated.error.status === 404
      ? withPermanent(row, "session_missing")
      : applyHttpFailure(row, initiated.error, "upload_failed_retryable");
    await persistActive(row);
    return row;
  }

  if (!isSignedUploadUrl(initiated.data.upload_url)) {
    row = withPermanent(row, "upload_failed_permanent");
    await persistActive(row);
    return row;
  }

  row = {
    ...row,
    clipId: mintClipId(initiated.data.clip_id),
    state: "uploading",
    bytesUploaded: 0,
  };
  await persistActive(row);

  await assertActive(row);
  const put = await putFile(initiated.data.upload_url, row);
  if (!put.ok) {
    row = withRetry(row, "upload_failed_retryable");
    await persistActive(row);
    return row;
  }

  row = { ...row, state: "requesting_analysis", bytesUploaded: row.sizeBytes };
  await persistActive(row);
  return completePipeline(row, false);
}

/** Retry the original clip upload using a fresh presign (never create a second clip). */
async function resumeUpload(existing: OutboxRow): Promise<OutboxRow> {
  if (!existing.clipId) return initiatePipeline(existing);
  await assertActive(existing);
  const refreshed = await refreshUpload(existing.clipId);
  if (!refreshed.ok) {
    if (refreshed.error.status === 404) {
      // The server deleted the uncompleted record. Only then create a new one.
      return initiatePipeline({ ...existing, clipId: null, bytesUploaded: null });
    }
    if (refreshed.error.status === 409) return completePipeline(existing, false);
    const failed = applyHttpFailure(existing, refreshed.error, "upload_failed_retryable");
    await persistActive(failed);
    return failed;
  }
  if (!isSignedUploadUrl(refreshed.data.upload_url)) {
    const failed = withPermanent(existing, "upload_failed_permanent");
    await persistActive(failed);
    return failed;
  }
  let row: OutboxRow = { ...existing, state: "uploading", errorKind: null, bytesUploaded: 0 };
  await persistActive(row);
  await assertActive(row);
  const put = await putFile(refreshed.data.upload_url, row);
  if (!put.ok) {
    row = withRetry(row, "upload_failed_retryable");
    await persistActive(row);
    return row;
  }
  row = { ...row, state: "requesting_analysis", bytesUploaded: row.sizeBytes };
  await persistActive(row);
  return completePipeline(row, false);
}

/**
 * `allowReupload`: a 404 means the server no longer holds this upload (a failed
 * job's object is deleted; its charge was already released). Start one fresh
 * upload from the local file rather than retrying a clip that cannot complete.
 */
async function completePipeline(existing: OutboxRow, allowReupload = true): Promise<OutboxRow> {
  if (!existing.clipId) return initiatePipeline(existing);
  let row: OutboxRow = { ...existing, state: "requesting_analysis", errorKind: null };
  await persistActive(row);

  await assertActive(row);
  const completed = await completeUpload(existing.clipId);
  if (!completed.ok) {
    // Session validation runs before the server looks up an existing job.
    if (completed.error.status === 409 &&
        completed.error.code !== "capture_after_session_end" &&
        completed.error.code !== "session_end_upload_window_expired") {
      row = { ...row, state: "analyzing", errorKind: null };
      await persistActive(row);
      return row;
    }
    if (completed.error.status === 404 && allowReupload) {
      return initiatePipeline({ ...row, clipId: null, bytesUploaded: null });
    }
    row = applyHttpFailure(row, completed.error, "upload_failed_retryable");
    await persistActive(row);
    return row;
  }

  row = { ...row, state: "analyzing" };
  await persistActive(row);
  return row;
}

async function settleJob(row: OutboxRow): Promise<OutboxRow | null> {
  if (!row.clipId) return row;
  await assertActive(row);
  return applyJobPoll(row, await fetchClipJob(row.clipId));
}

/** Consume the validated response once. A delayed poll cannot overwrite a newer row. */
export async function applyJobPoll(
  row: OutboxRow, polled: Awaited<ReturnType<typeof fetchClipJob>>,
): Promise<OutboxRow | null> {
  const current = await getOwnedRow(row.localId);
  if (!current || current.clipId !== row.clipId) return null;
  if (current !== row || current.state !== "analyzing") return current;
  if (polled.ok && polled.data.clipId && polled.data.clipId !== row.clipId) return null;
  if (!polled.ok) {
    if (isTransientTransportKind(polled.error.kind)) {
      // GET retries must never repeat complete-upload or re-send the video.
      const retry = applyHttpFailure(row, polled.error, "analysis_failed");
      const next = { ...retry, state: "analyzing" as const };
      await upsertOutbox(next);
      return next;
    }
    const next = withPermanent(row, fromApiError(polled.error, "analysis_failed"));
    await upsertOutbox(next);
    return next;
  }
  if (polled.data.status === "completed") {
    const analysis = { ...polled.data, videoPlaybackUrl: null, thumbnailUrl: null };
    const next: OutboxRow = { ...row, analysis, coaching: observations(analysis), state: "ready", completedAt: Date.now(), errorKind: null, nextRetryAt: null };
    await upsertOutbox(next);
    return next;
  }
  if (polled.data.status === "failed") {
    const next = withPermanent(row, toCatalogErrorKind(polled.data.failureReason, "analysis_failed"));
    await upsertOutbox(next);
    return next;
  }
  const next: OutboxRow = { ...row, jobPhase: polled.data.status, errorKind: null,
    attemptCount: 0, nextRetryAt: null };
  if (row.jobPhase !== next.jobPhase || row.nextRetryAt) await upsertOutbox(next);
  return next;
}

/** Skater-initiated retry from Analyzing. No-op when retrying cannot help. */
export async function retryOutboxRow(localId: string): Promise<OutboxRow | null> {
  const row = await getOwnedRow(localId);
  if (!row) return null;
  if (row.errorKind === "rate_limited" && !backoffDue(row.nextRetryAt)) return row;
  const next = retryFrom(row);
  if (!next || inFlight.has(localId)) return row;
  await upsertOutbox(next);
  return runOutboxRow(localId);
}

export async function setOutboxOutcome(
  localId: string,
  outcome: "landed" | "missed",
): Promise<void> {
  const row = await getOwnedRow(localId);
  if (row?.state !== "ready" || row.outcome) return;
  await upsertOutbox({ ...row, outcome });
}

export async function pollJob(clipId: string) {
  return fetchClipJob(clipId);
}

/** Foreground drain. Does not touch imported originals. */
export async function drainRecoverable(userId: string): Promise<void> {
  const recoverable = await listRecoverable(userId);
  const now = Date.now();
  for (const row of recoverable) {
    if (useAuthStore.getState().userId !== userId) return;
    if (!PIPELINE_STATES.has(row.state)) continue;
    if (row.state === "failed_retryable" && !backoffDue(row.nextRetryAt, now)) continue;
    await runOutboxRow(row.localId);
  }
}

/** Local-only placeholders are not remotely uploaded media. Never report success. */
function isSignedUploadUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

// Partial bytes are display-only. The persisted zero is what makes a
// restarted PUT refresh its URL instead of prematurely completing the clip.
type Transfer = { owner: string; sent: number };
export const useTransfers = create<Record<string, Transfer>>(() => ({}));

async function putFile(url: string, row: OutboxRow): Promise<{ ok: boolean }> {
  if (!isSignedUploadUrl(url)) return { ok: false };
  let active = true;
  try {
    const task = FileSystem.createUploadTask(url, row.localUri, {
      httpMethod: "PUT",
      sessionType: FileSystem.FileSystemSessionType.BACKGROUND,
      headers: { "Content-Type": row.mimeType },
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    }, ({ totalBytesSent }) => {
      if (!active || useAuthStore.getState().userId !== row.ownerUserId ||
          !Number.isSafeInteger(totalBytesSent) || totalBytesSent <= 0 || totalBytesSent > row.sizeBytes) return;
      useTransfers.setState({ [row.localId]: { owner: row.ownerUserId, sent: totalBytesSent } });
    });
    const release = trackUpload(row.localId, row.ownerUserId, task);
    try {
      const result = await task.uploadAsync();
      return { ok: !!result && result.status >= 200 && result.status < 300 };
    } finally {
      release();
    }
  } catch {
    return { ok: false };
  } finally {
    active = false;
    const remaining = { ...useTransfers.getState() };
    delete remaining[row.localId];
    useTransfers.setState(remaining, true);
  }
}

/** Explicit retry after entitlement reconciliation. Quota remains server-enforced. */
export async function retryAfterSync(localId: string) {
  const row = await getOwnedRow(localId);
  if (!row || row.state !== "failed_permanent" ||
      (row.errorKind !== "tier_gate" && row.errorKind !== "quota_exhausted")) return;
  await upsertOutbox({ ...row, state: row.clipId ? "requesting_analysis" : "pending", errorKind: null });
  await runOutboxRow(localId);
}
