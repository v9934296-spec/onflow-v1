import { apiRequest } from "./client";
import {
  accountMeSchema,
  deletionReceiptSchema,
  accountExportSchema,
  appleAuthSchema,
  attemptListSchema,
  attemptSyncSchema,
  uploadTicketSchema,
  uploadReceiptSchema,
  clipJobSchema,
  clipHistoryListSchema,
  sessionSchema,
  sessionListSchema,
  sessionRecapSchema,
  recordStatsSchema,
  trickListSchema,
} from "./schemas/runtime";
import { mapAttempt, mapCatalogTrick, mapSession } from "../domain/mappers/records";
import { mapClipJob } from "../domain/mappers/clipJob";
import { mapSkaterProfile, type SkaterProfilePatchWire } from "../domain/mappers/skaterProfile";
import type {
  AnalysisResult,
  Attempt,
  CatalogTrick,
  SkateSession,
  ClipHistoryItem,
  RecordStats,
  SessionHistoryItem,
  SessionRecap,
} from "../domain/models";
import type { SkaterProfile } from "../domain/skaterProfile";
import { skaterProfileResponseSchema, skaterProfileSchema } from "./schemas/runtime";
import type { ApiResult } from "./types";
import { fail, ok } from "./types";

function validated<T>(
  parsed: { success: true; data: T } | { success: false },
): ApiResult<T> {
  if (!parsed.success) return fail({ kind: "contract" });
  return ok(parsed.data);
}

export async function signInWithApple(idToken: string) {
  const res = await apiRequest<unknown>("/api/v1/auth/apple", {
    method: "POST",
    json: { id_token: idToken },
    auth: false,
  });
  if (!res.ok) return res;
  return validated(appleAuthSchema.safeParse(res.data));
}

export async function fetchMe() {
  const res = await apiRequest<unknown>("/api/v1/account/me");
  if (!res.ok) return res;
  return validated(accountMeSchema.safeParse(res.data));
}

/**
 * Skater profile (docs/personalization-001-client.md). Implemented on
 * `services/api`. `openapi/openapi.json` is a snapshot refreshed from a
 * running API, never hand-edited — until then zod is the contract check.
 * A 404 here still means the endpoint is not deployed; the store treats
 * that as feature-absent.
 */
export async function fetchSkaterProfile(): Promise<ApiResult<SkaterProfile | null>> {
  const res = await apiRequest<unknown>("/api/v1/account/skater-profile", { timeoutMs: 10_000 });
  if (!res.ok) return res;
  const parsed = skaterProfileResponseSchema.safeParse(res.data);
  if (!parsed.success) return fail({ kind: "contract" });
  return ok(parsed.data ? mapSkaterProfile(parsed.data) : null);
}

export async function patchSkaterProfile(
  body: SkaterProfilePatchWire,
): Promise<ApiResult<SkaterProfile>> {
  const res = await apiRequest<unknown>("/api/v1/account/skater-profile", {
    method: "PATCH",
    json: body,
  });
  if (!res.ok) return res;
  const parsed = skaterProfileSchema.safeParse(res.data);
  if (!parsed.success) return fail({ kind: "contract" });
  return ok(mapSkaterProfile(parsed.data));
}

export async function createSession(input?: {
  id?: string;
  startedAt?: string;
}): Promise<ApiResult<SkateSession>> {
  const res = await apiRequest<unknown>("/api/v1/sessions", {
    method: "POST",
    json: {
      ...(input?.id ? { id: input.id } : {}),
      ...(input?.startedAt ? { started_at: input.startedAt } : {}),
    },
  });
  if (!res.ok) return res;
  const parsed = sessionSchema.safeParse(res.data);
  if (!parsed.success) return fail({ kind: "contract" });
  return ok(mapSession(parsed.data));
}

export async function fetchSession(id: string): Promise<ApiResult<SkateSession>> {
  const res = await apiRequest<unknown>(`/api/v1/sessions/${id}`);
  if (!res.ok) return res;
  const parsed = sessionSchema.safeParse(res.data);
  if (!parsed.success) return fail({ kind: "contract" });
  return ok(mapSession(parsed.data));
}

export async function endSession(id: string, endedAt: string): Promise<ApiResult<SkateSession>> {
  const current = await fetchSession(id);
  if (!current.ok) return current;
  if (current.data.endedAt) {
    return ok(current.data);
  }
  const res = await apiRequest<unknown>(`/api/v1/sessions/${id}`, {
    method: "PATCH",
    json: { ended_at: endedAt },
  });
  if (!res.ok) return res;
  const parsed = sessionSchema.safeParse(res.data);
  if (!parsed.success) return fail({ kind: "contract" });
  return ok(mapSession(parsed.data));
}

export async function fetchTricks(): Promise<ApiResult<CatalogTrick[]>> {
  const res = await apiRequest<unknown>("/api/v1/tricks");
  if (!res.ok) return res;
  const parsed = trickListSchema.safeParse(res.data);
  if (!parsed.success) return fail({ kind: "contract" });
  return ok(parsed.data.tricks.map(mapCatalogTrick));
}

export async function initiateUpload(input: {
  sessionId?: string;
  durationSeconds: number;
  widthPx: number;
  heightPx: number;
  contentType: "video/mp4" | "video/quicktime";
  sizeBytes: number;
  capturedAt: string;
  clientHintTrickId?: string;
  stance?: string;
}) {
  const res = await apiRequest<unknown>("/api/v1/clips/initiate-upload", {
    method: "POST",
    json: {
      session_id: input.sessionId,
      duration_seconds: input.durationSeconds,
      width_px: input.widthPx,
      height_px: input.heightPx,
      content_type: input.contentType,
      size_bytes: input.sizeBytes,
      captured_at: input.capturedAt,
      client_hint_trick_id: input.clientHintTrickId,
      stance: input.stance,
    },
  });
  if (!res.ok) return res;
  const parsed = uploadTicketSchema.safeParse(res.data);
  if (!parsed.success) return fail({ kind: "contract" });
  return ok(parsed.data);
}

/** Renew a pending clip's signed PUT without making another clip or charging quota. */
export async function refreshUpload(clipId: string) {
  const res = await apiRequest<unknown>(`/api/v1/clips/${encodeURIComponent(clipId)}/refresh-upload`, {
    method: "POST",
  });
  if (!res.ok) return res;
  const parsed = uploadTicketSchema.safeParse(res.data);
  if (!parsed.success || parsed.data.clip_id !== clipId) return fail({ kind: "contract" });
  return ok(parsed.data);
}

export async function completeUpload(clipId: string) {
  const res = await apiRequest<unknown>(`/api/v1/clips/${encodeURIComponent(clipId)}/complete-upload`, { method: "POST" });
  if (!res.ok) return res;
  const parsed = uploadReceiptSchema.safeParse(res.data);
  if (!parsed.success || parsed.data.id !== clipId) return fail({ kind: "contract" });
  return ok(parsed.data);
}

export async function fetchClipJob(jobId: string): Promise<ApiResult<AnalysisResult>> {
  const res = await apiRequest<unknown>(`/api/v1/clips/jobs/${encodeURIComponent(jobId)}`);
  if (!res.ok) return res;
  const parsed = clipJobSchema.safeParse(res.data);
  if (!parsed.success) return fail({ kind: "contract" });
  if (parsed.data.job_id !== jobId) return fail({ kind: "contract" });
  if (parsed.data.status === "completed" && parsed.data.result == null) {
    return fail({ kind: "contract" });
  }
  return ok(mapClipJob(parsed.data));
}

export async function syncAttempts(attempts: Attempt[]): Promise<ApiResult<{ accepted: string[]; rejected: { id: string; reason: string }[] }>> {
  const res = await apiRequest<unknown>("/api/v1/session-attempts/sync", {
    method: "POST",
    json: {
      attempts: attempts.map((a) => ({
        id: a.id,
        session_id: a.sessionId,
        trick_id: a.trickId,
        canonical_name: a.canonicalName,
        outcome: a.outcome,
        logged_at: a.loggedAt,
      })),
    },
  });
  if (!res.ok) return res;
  const parsed = attemptSyncSchema.safeParse(res.data);
  if (!parsed.success) return fail({ kind: "contract" });
  const expected = new Set<string>(attempts.map((a) => a.id));
  const returned = [...parsed.data.accepted, ...parsed.data.rejected.map((r) => r.id)];
  if (returned.some((id) => !expected.delete(id)) || expected.size) return fail({ kind: "contract" });
  return ok(parsed.data);
}

export async function fetchSessionAttempts(sessionId: string): Promise<ApiResult<Attempt[]>> {
  const res = await apiRequest<unknown>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/attempts`);
  if (!res.ok) return res;
  const parsed = attemptListSchema.safeParse(res.data);
  if (!parsed.success || parsed.data.attempts.some((a) => a.session_id !== sessionId)) {
    return fail({ kind: "contract" });
  }
  return ok(parsed.data.attempts.map(mapAttempt));
}

export async function deleteAccount() {
  const res = await apiRequest<unknown>("/api/v1/account", { method: "DELETE", expectedStatus: 202 });
  if (!res.ok) return res;
  return validated(deletionReceiptSchema.safeParse(res.data));
}

export async function exportAccount() {
  const res = await apiRequest<unknown>("/api/v1/account/export");
  if (!res.ok) return res;
  return validated(accountExportSchema.safeParse(res.data));
}

export async function syncBilling(hasPro: boolean) {
  return apiRequest<unknown>("/api/v1/billing/sync", {
    method: "POST",
    json: { has_pro: hasPro },
  });
}

export interface ClipHistoryPage {
  readonly clips: ClipHistoryItem[];
  readonly nextCursor: string | null;
}

export interface SessionHistoryPage {
  readonly items: SessionHistoryItem[];
  readonly nextCursor: string | null;
}

/** Account-owned server clips. Remote receipts complement the offline outbox. */
export async function fetchClipHistory(cursor?: string | null): Promise<ApiResult<ClipHistoryPage>> {
  const params = new URLSearchParams({ limit: "30" });
  if (cursor) params.set("cursor", cursor);
  const res = await apiRequest<unknown>(`/api/v1/clips?${params.toString()}`);
  if (!res.ok) return res;
  const parsed = clipHistoryListSchema.safeParse(res.data);
  if (!parsed.success) return fail({ kind: "contract" });
  return ok({
    clips: parsed.data.clips.map((clip) => ({
      id: clip.id,
      session_id: clip.session_id ?? null,
      trick_id: clip.trick_id ?? null,
      stance: clip.stance ?? null,
      upload_status: clip.upload_status,
      duration_seconds: clip.duration_seconds ?? null,
      created_at: clip.created_at,
    })),
    nextCursor: parsed.data.next_cursor ?? null,
  });
}

export async function fetchSessionHistory(cursor?: string | null): Promise<ApiResult<SessionHistoryPage>> {
  const params = new URLSearchParams({ limit: "20" });
  if (cursor) params.set("cursor", cursor);
  const res = await apiRequest<unknown>(`/api/v1/me/sessions?${params.toString()}`);
  if (!res.ok) return res;
  const parsed = sessionListSchema.safeParse(res.data);
  if (!parsed.success) return fail({ kind: "contract" });
  return ok({
    items: parsed.data.items.map((item) => ({
      id: item.id,
      spotLabel: item.spot_label ?? null,
      focusTrick: item.focus_trick ?? null,
      startedAt: item.started_at,
      endedAt: item.ended_at ?? null,
      clipCount: item.clip_count,
      attemptCount: item.attempt_count,
      tricksAttempted: item.tricks_attempted ?? [],
    })),
    nextCursor: parsed.data.next_cursor ?? null,
  });
}

export async function fetchSessionRecap(sessionId: string): Promise<ApiResult<SessionRecap>> {
  const res = await apiRequest<unknown>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/recap`);
  if (!res.ok) return res;
  const parsed = sessionRecapSchema.safeParse(res.data);
  if (!parsed.success) return fail({ kind: "contract" });
  return ok({
    sessionId: parsed.data.session_id,
    startedAt: parsed.data.started_at,
    endedAt: parsed.data.ended_at ?? null,
    durationSeconds: parsed.data.duration_seconds ?? null,
    spot: parsed.data.spot ?? null,
    focusTrick: parsed.data.focus_trick ?? null,
    clipsCount: parsed.data.clips_count,
    attemptsCount: parsed.data.attempts_count,
    landedCount: parsed.data.landed_count ?? null,
    clips: parsed.data.clips.map((clip) => ({
      clipId: clip.clip_id,
      trick: clip.trick ?? null,
      stance: clip.stance ?? null,
      landed: clip.landed ?? null,
      createdAt: clip.created_at,
    })),
  });
}

export async function fetchRecordStats(): Promise<ApiResult<RecordStats>> {
  const res = await apiRequest<unknown>("/api/v1/stats/record");
  if (!res.ok) return res;
  return validated(recordStatsSchema.safeParse(res.data));
}

export async function fetchAccountIdentity() {
  return fetchMe();
}
