import { frameSchema } from "../canvas";
import { mintClipId, mintJobId } from "./ids";
import type { AnalysisResult, JobStatus, MechanicsRow, Readiness } from "../models";
import { mapScore, scoreForDisplay } from "./score";

/** Validated wire shape. Constructed only after runtime schema checks in api/. */
export interface ClipJobInput {
  job_id: string;
  status: JobStatus;
  failure_reason?: string | null;
  result?: {
    frame_observation?: unknown;
    review_method?: string | null;
    review_readiness?: string | null;
    landed?: "yes" | "no" | "unclear" | null;
    land_score?: number | null;
    review_summary?: string | null;
    clip_label?: string | null;
    uncertainty_notes?: string[];
    processing_notes?: string[];
    primary_issue_label?: string | null;
    best_cue?: string | null;
    primary_issue_key?: string | null;
    skate_clip_review?: {
      actionable_cues?: Array<{ cue: string; why_it_matters: string; drill?: string | null }>;
    } | null;
    quality_signals?: {
      video_readable?: boolean | null;
      motion_detected?: boolean | null;
      mechanics_dimensions?: Array<{
        name: string;
        score?: number | null;
        assessment?: string | null;
        evidence?: string | null;
      }>;
    };
    video_playback_url?: string | null;
    thumbnail_url?: string | null;
    normalized_review?: {
      score?: number | null;
      model?: string | null;
    } | null;
  } | null;
}

export function mapReadiness(raw: string | null | undefined): Readiness | null {
  if (raw === "usable" || raw === "limited" || raw === "insufficient") return raw;
  return null;
}

export function mapClipJob(job: ClipJobInput): AnalysisResult {
  const result = job.result ?? null;
  const action = result?.skate_clip_review?.actionable_cues?.find(c => c.cue === result.best_cue);
  const quality = result?.quality_signals;
  const readiness = mapReadiness(result?.review_readiness ?? null);
  const rawScore = result?.normalized_review?.score ?? result?.land_score ?? null;
  const score = scoreForDisplay(readiness, mapScore(rawScore ?? null));

  const mechanics: MechanicsRow[] = [];
  for (const row of quality?.mechanics_dimensions ?? []) {
    mechanics.push({
      name: row.name,
      score: mapScore(row.score ?? null),
      assessment: row.assessment ?? null,
      evidence: row.evidence ?? null,
    });
  }

  const videoReadable = quality?.video_readable ?? null;
  const motionDetected = quality?.motion_detected ?? null;
  const reviewUnavailable = result?.review_method === "provider_disabled" || result?.review_method === "provider_unavailable";
  const canAssess = !reviewUnavailable && job.status === "completed" &&
    (readiness === "usable" || readiness === "limited") &&
    videoReadable === true && motionDetected === true;
  const frame = frameSchema.safeParse(result?.frame_observation);

  return {
    reviewUnavailable,
    frame: canAssess && readiness === "usable" && frame.success ? frame.data : null,
    clipId: mintClipId(job.job_id),
    jobId: mintJobId(job.job_id),
    status: job.status,
    readiness,
    score: canAssess ? score : null,
    engineLanded: canAssess || (job.status === "completed" && result?.landed === "unclear") ? result?.landed ?? null : null,
    calledTrick: result?.clip_label ?? null,
    // Preserve the server's explanation when it explicitly abstains.
    reviewSummary: canAssess || readiness === "insufficient" ? result?.review_summary ?? null : null,
    uncertaintyNotes: result?.uncertainty_notes ?? [],
    processingNotes: result?.processing_notes ?? [],
    primaryIssueLabel: canAssess ? result?.primary_issue_label ?? null : null,
    bestCue: canAssess ? result?.best_cue ?? null : null,
    target: canAssess ? result?.primary_issue_key ?? null : null,
    correction: canAssess && action ? {
      cue: action.cue, reason: action.why_it_matters, drill: action.drill ?? null,
    } : null,
    quality: { videoReadable, motionDetected },
    mechanics: canAssess ? mechanics : [],
    videoPlaybackUrl: result?.video_playback_url ?? null,
    thumbnailUrl: result?.thumbnail_url ?? null,
    providerModel: result?.normalized_review?.model ?? null,
    failureReason: job.failure_reason ?? null,
  };
}
