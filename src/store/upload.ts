import * as FileSystem from "expo-file-system";
import { completeUpload, fetchClipJob, initiateUpload, refreshUpload } from "../api/endpoints";
import type { ApiError } from "../api/types";
import type { OutboxRow } from "../domain/models";
import {
  backoffDue,
  canAutoRetry,
  classifyHttpFailure,
  isTransientTransportKind,
  nextRetryAt,
  retryFrom,
  toCatalogErrorKind,
} from "../domain/outbox";
import { stanceWire } from "../domain/tricks";
import { compressionContract } from "../domain/compression";
import { getOutbox, listRecoverable, upsertOutbox } from "./outbox";
import { mintClipId } from "../domain/mappers/ids";

const inFlight = new Set<string>();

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

function withRetry(row: OutboxRow, errorKind: string, retryAfterSeconds?: number): OutboxRow {
  const attemptCount = row.attemptCount + 1;
  return {
    ...row,
    state: "failed_retryable",
    errorKind,
    attemptCount,
    nextRetryAt: new Date(Math.max(
      Date.parse(nextRetryAt(attemptCount)),
      Date.now() + Math.min(86_400, retryAfterSeconds ?? 0) * 1000,
    )).toISOString(),
  };
}

function withPermanent(row: OutboxRow, errorKind: string): OutboxRow {
  return { ...row, state: "failed_permanent", errorKind, nextRetryAt: null };
}

function applyHttpFailure(row: OutboxRow, error: ApiError, fallback: "upload_failed_retryable" | "analysis_failed"): OutboxRow {
  if (error.status === 409) {
    const kind = error.code === "capture_after_session_end" || error.code === "session_end_upload_window_expired"
      ? error.code : "contract_error";
    return withPermanent(row, kind);
  }
  const state = classifyHttpFailure(error.status ?? 0);
  const errorKind = fromApiError(error, fallback);
  if (state === "failed_permanent" || errorKind === "quota_exhausted" || errorKind === "tier_gate") return withPermanent(row, errorKind);
  return withRetry(row, errorKind, error.retryAfterSeconds);
}

export async function runOutboxRow(localId: string): Promise<OutboxRow | null> {
  if (inFlight.has(localId)) return getOutbox(localId);
  inFlight.add(localId);
  try {
    return await runUnlocked(localId);
  } finally {
    inFlight.delete(localId);
  }
}

async function runUnlocked(localId: string): Promise<OutboxRow | null> {
  const existing = await getOutbox(localId);
  if (!existing) return null;
  if (existing.state === "ready" || existing.state === "cancelled" || existing.state === "failed_permanent") {
    return existing;
  }
  const ceiling = rejectIfOverCeiling(existing);
  if (ceiling) {
    await upsertOutbox(ceiling);
    return ceiling;
  }
  if (existing.state === "analyzing" && existing.clipId) {
    return settleJob(existing);
  }
  if (
    existing.clipId &&
    (existing.state === "uploading" || existing.state === "uploaded" || existing.state === "requesting_analysis" || existing.state === "failed_retryable")
  ) {
    // Only bytesUploaded=0 proves a PUT was attempted but not confirmed.
    // Older completed-upload records can have null bytesUploaded; do not
    // refresh/re-PUT those because they are already in analysis recovery.
    if (existing.bytesUploaded === 0) return resumeUpload(existing);
    return completePipeline(existing);
  }
  return initiatePipeline(existing);
}

async function initiatePipeline(existing: OutboxRow): Promise<OutboxRow> {
  let row: OutboxRow = { ...existing, state: "presigning", errorKind: null };
  await upsertOutbox(row);

  const initiated = await initiateUpload({
    sessionId: row.sessionId ?? undefined,
    durationSeconds: row.durationSeconds,
    widthPx: compressionContract.longEdgePx,
    heightPx: compressionContract.longEdgePx,
    contentType: row.mimeType,
    sizeBytes: row.sizeBytes,
    capturedAt: row.capturedAt,
    clientHintTrickId: row.trick?.trickId,
    stance: stanceWire(row.trick?.stance),
  });
  if (!initiated.ok) {
    row = applyHttpFailure(row, initiated.error, "upload_failed_retryable");
    await upsertOutbox(row);
    return row;
  }

  if (!isSignedUploadUrl(initiated.data.upload_url)) {
    row = withPermanent(row, "upload_failed_permanent");
    await upsertOutbox(row);
    return row;
  }

  row = {
    ...row,
    clipId: mintClipId(initiated.data.clip_id),
    state: "uploading",
    bytesUploaded: 0,
  };
  await upsertOutbox(row);

  const put = await putFile(initiated.data.upload_url, row.localUri, row.mimeType);
  if (!put.ok) {
    row = withRetry(row, "upload_failed_retryable");
    await upsertOutbox(row);
    return row;
  }

  row = { ...row, state: "requesting_analysis", bytesUploaded: row.sizeBytes };
  await upsertOutbox(row);
  return completePipeline(row, false);
}

/** Retry the original clip upload using a fresh presign (never create a second clip). */
async function resumeUpload(existing: OutboxRow): Promise<OutboxRow> {
  if (!existing.clipId) return initiatePipeline(existing);
  const refreshed = await refreshUpload(existing.clipId);
  if (!refreshed.ok) {
    if (refreshed.error.status === 404) {
      // The server deleted the uncompleted record. Only then create a new one.
      return initiatePipeline({ ...existing, clipId: null, bytesUploaded: null });
    }
    if (isAlreadyCompleted(refreshed.error)) return completePipeline(existing, false);
    const failed = applyHttpFailure(existing, refreshed.error, "upload_failed_retryable");
    await upsertOutbox(failed);
    return failed;
  }
  if (!isSignedUploadUrl(refreshed.data.upload_url)) {
    const failed = withPermanent(existing, "upload_failed_permanent");
    await upsertOutbox(failed);
    return failed;
  }
  let row: OutboxRow = { ...existing, state: "uploading", errorKind: null, bytesUploaded: 0 };
  await upsertOutbox(row);
  const put = await putFile(refreshed.data.upload_url, row.localUri, row.mimeType);
  if (!put.ok) {
    row = withRetry(row, "upload_failed_retryable");
    await upsertOutbox(row);
    return row;
  }
  row = { ...row, state: "requesting_analysis", bytesUploaded: row.sizeBytes };
  await upsertOutbox(row);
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
  await upsertOutbox(row);

  const completed = await completeUpload(existing.clipId);
  if (!completed.ok) {
    if (isAlreadyCompleted(completed.error)) {
      row = { ...row, state: "analyzing", errorKind: null };
      await upsertOutbox(row);
      return row;
    }
    if (completed.error.status === 404 && allowReupload) {
      return initiatePipeline({ ...row, clipId: null, bytesUploaded: null });
    }
    row = applyHttpFailure(row, completed.error, "upload_failed_retryable");
    await upsertOutbox(row);
    return row;
  }

  row = { ...row, state: "analyzing" };
  await upsertOutbox(row);
  return row;
}

function isAlreadyCompleted(error: ApiError): boolean {
  return error.status === 409 && error.code === "clip_upload_already_completed";
}

async function settleJob(row: OutboxRow): Promise<OutboxRow> {
  if (!row.clipId) return row;
  const polled = await fetchClipJob(row.clipId);
  if (!polled.ok) {
    if (isTransientTransportKind(polled.error.kind)) return row;
    const next = withPermanent(row, fromApiError(polled.error, "analysis_failed"));
    await upsertOutbox(next);
    return next;
  }
  if (polled.data.status === "completed") {
    const next: OutboxRow = { ...row, state: "ready", errorKind: null };
    await upsertOutbox(next);
    return next;
  }
  if (polled.data.status === "failed") {
    const next = withPermanent(row, toCatalogErrorKind(polled.data.failureReason, "analysis_failed"));
    await upsertOutbox(next);
    return next;
  }
  return row;
}

/** Skater-initiated retry from Analyzing. No-op when retrying cannot help. */
export async function retryOutboxRow(localId: string): Promise<OutboxRow | null> {
  const row = await getOutbox(localId);
  if (!row || inFlight.has(localId)) return row;
  const next = retryFrom(row);
  if (!next) return row;
  await upsertOutbox(next);
  return runOutboxRow(localId);
}

export async function setOutboxOutcome(
  localId: string,
  outcome: "landed" | "missed",
): Promise<void> {
  const row = await getOutbox(localId);
  if (!row) return;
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
    if (!PIPELINE_STATES.has(row.state)) continue;
    if (row.state === "failed_retryable" && (!canAutoRetry(row) || !backoffDue(row.nextRetryAt, now))) continue;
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

async function putFile(
  url: string,
  localUri: string,
  mime: string,
): Promise<{ ok: boolean }> {
  if (!isSignedUploadUrl(url)) return { ok: false };
  try {
    const result = await FileSystem.uploadAsync(url, localUri, {
      httpMethod: "PUT",
      headers: { "Content-Type": mime },
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    });
    return { ok: result.status >= 200 && result.status < 300 };
  } catch {
    return { ok: false };
  }
}
