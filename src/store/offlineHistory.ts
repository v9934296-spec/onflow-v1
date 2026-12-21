import { z } from "zod";
import { clipHistoryListSchema, clipResultSchema, qualitySignalsSchema } from "../api/schemas/runtime";
import { mapClipJob } from "../domain/mappers/clipJob";
import { mintAttemptId, mintSessionId, mintTrickId } from "../domain/mappers/ids";
import type { AnalysisResult, Attempt } from "../domain/models";
import { useAuthStore } from "./authStore";
import { kv, kvUserKeys } from "./kv";
import { savedSession } from "./sessionStorage";

/** Read-only snapshots. Losing one must never interfere with the upload or sync queues. */
function snapshot<T>(kind: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>) {
  const envelope = z.object({ version: z.literal(1), owner: z.string(), data: schema });
  const key = (owner: string) => kvUserKeys.history(owner, kind);
  return {
    read(owner: string) {
      if (!owner || owner !== useAuthStore.getState().userId) return undefined;
      try {
        const raw = kv.get(key(owner));
        if (!raw || raw.length > 512_000) return undefined;
        const saved = envelope.safeParse(JSON.parse(raw));
        return saved.success && saved.data.owner === owner ? saved.data.data : undefined;
      } catch {
        return undefined;
      }
    },
    write(owner: string, data: T) {
      if (!owner || owner !== useAuthStore.getState().userId) return;
      try {
        const raw = JSON.stringify(envelope.parse({ version: 1, owner, data }));
        if (raw.length <= 512_000) kv.set(key(owner), raw);
      } catch {
        // The fresh online read remains usable when the cache cannot be written.
      }
    },
    clear(owner: string) { kv.delete(key(owner)); },
  };
}

const nullableText = z.string().nullable();
export const savedClips = snapshot("clips", clipHistoryListSchema.shape.clips.element.extend({
  id: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  session_id: nullableText, trick_id: nullableText, stance: nullableText, duration_seconds: z.number().nullable(),
}).array().max(50));
export const savedSessions = snapshot("sessions", savedSession.extend({
  clips: z.number().int().nonnegative(), attempts: z.number().int().nonnegative(), tricks: z.string().array(),
}).array().max(50));

const recaps = snapshot("recaps", z.object({
  id: z.string(),
  attempts: z.object({
    id: z.string().transform(mintAttemptId), sessionId: z.string().transform(mintSessionId),
    trickId: z.string().transform(mintTrickId), canonicalName: z.string(),
    outcome: z.enum(["landed", "missed"]), loggedAt: z.string(),
  }).array(),
}).array().max(10));

export function saveRecap(owner: string, id: string, attempts: Attempt[]) {
  if (attempts.some((item) => item.sessionId !== id)) return;
  const others = recaps.read(owner)?.filter((item) => item.id !== id) ?? [];
  recaps.write(owner, [{ id, attempts }, ...others.slice(0, 9)]);
}

export function savedRecap(owner: string, id: string) {
  const attempts = recaps.read(owner)?.find((item) => item.id === id)?.attempts;
  return attempts?.every((item) => item.sessionId === id) ? attempts : undefined;
}

// Reuse the review mapper on cold reads, including the rules for insufficient evidence.
// Project only feedback fields. Signed media URLs and raw provider responses stay out.
const feedback = clipResultSchema.omit({
  video_playback_url: true, thumbnail_url: true, normalized_review: true,
}).extend({ quality_signals: qualitySignalsSchema.strip() }).strip();
const reviews = snapshot("reviews", z.object({
  id: z.string().min(1), result: feedback,
}).array().max(20));

export function saveReview(owner: string, review: AnalysisResult) {
  if (review.status !== "completed" || review.clipId !== String(review.jobId)) return;
  const result = {
    review_readiness: review.readiness, landed: review.engineLanded, land_score: review.score,
    review_summary: review.reviewSummary, clip_label: review.calledTrick,
    uncertainty_notes: [...review.uncertaintyNotes], processing_notes: [...review.processingNotes],
    primary_issue_label: review.primaryIssueLabel, best_cue: review.bestCue,
    quality_signals: {
      video_readable: review.quality.videoReadable, motion_detected: review.quality.motionDetected,
      mechanics_dimensions: [...review.mechanics],
    },
  };
  const others = reviews.read(owner)?.filter((item) => item.id !== review.clipId) ?? [];
  reviews.write(owner, [{ id: review.clipId, result }, ...others.slice(0, 19)]);
}

export function savedReview(owner: string, clipId: string) {
  const entry = reviews.read(owner)?.find((item) => item.id === clipId);
  return entry ? mapClipJob({ job_id: entry.id, status: "completed", result: entry.result }) : null;
}

export function forgetReview(owner: string, clipId: string) {
  const current = reviews.read(owner);
  if (current?.some((item) => item.id === clipId)) {
    reviews.write(owner, current.filter((item) => item.id !== clipId));
  }
}

export function clearOfflineHistory(owner: string) {
  for (const cache of [reviews, recaps, savedClips, savedSessions]) cache.clear(owner);
}
