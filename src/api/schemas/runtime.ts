import { z } from "zod";
import {
  AGE_RANGES,
  EXPERIENCE_LEVELS,
  NATURAL_STANCES,
  SKATE_STYLES,
} from "../../domain/skaterProfile";

const nullableString = z.string().nullable().optional();

export const jobStatusSchema = z.enum(["pending", "processing", "completed", "failed"]);

export const readinessSchema = z.enum(["usable", "limited", "insufficient"]);

export const engineLandedSchema = z.enum(["yes", "no", "unclear"]);

export const attemptOutcomeSchema = z.enum(["landed", "missed"]);

export const mechanicsDimensionSchema = z.object({
  name: z.string(),
  score: z.number().min(0).max(10).nullable().optional(),
  assessment: nullableString,
  evidence: nullableString,
});

export const qualitySignalsSchema = z
  .object({
    video_readable: z.boolean().nullable().optional(),
    motion_detected: z.boolean().nullable().optional(),
    mechanics_dimensions: z.array(mechanicsDimensionSchema).optional(),
  })
  .passthrough();

export const normalizedReviewSchema = z
  .object({
    score: z.number().int().min(0).max(10).nullable().optional(),
    model: z.string().nullable().optional(),
  })
  .passthrough();

export const clipResultSchema = z
  .object({
    review_method: nullableString,
    review_readiness: readinessSchema.nullable().optional(),
    landed: engineLandedSchema.nullable().optional(),
    land_score: z.number().min(0).max(10).nullable().optional(),
    review_summary: nullableString,
    clip_label: nullableString,
    uncertainty_notes: z.array(z.string()).optional(),
    processing_notes: z.array(z.string()).optional(),
    primary_issue_label: nullableString,
    best_cue: nullableString,
    primary_issue_key: nullableString.catch(null),
    skate_clip_review: z.object({
      actionable_cues: z.array(z.object({
        cue: z.string(), why_it_matters: z.string(), drill: nullableString,
      })).optional(),
    }).nullish().catch(null),
    quality_signals: qualitySignalsSchema.optional(),
    video_playback_url: nullableString,
    thumbnail_url: nullableString,
    normalized_review: normalizedReviewSchema.nullable().optional(),
  })
  .passthrough();

export const clipJobSchema = z
  .object({
    job_id: z.string().min(1),
    status: jobStatusSchema,
    failure_reason: nullableString,
    result: clipResultSchema.nullable().optional(),
  })
  .passthrough();

export const sessionSchema = z
  .object({
    id: z.string().min(1),
    started_at: z.string().min(1),
    ended_at: z.string().nullable().optional(),
    spot_label: nullableString,
    focus_trick: nullableString,
  })
  .passthrough();

export const attemptSchema = z.object({
  id: z.string().min(1).max(80),
  session_id: z.string().min(1),
  trick_id: z.string().min(1),
  canonical_name: z.string().min(1),
  outcome: attemptOutcomeSchema,
  logged_at: z.string().min(1),
});

export const trickSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  difficulty_tier: z.number().int(),
  rotation: z.string().nullable().optional(),
});

export const trickListSchema = z.object({
  tricks: z.array(trickSchema),
});

export const accountMeSchema = z
  .object({
    user_id: z.string().min(1),
    email: nullableString,
    tier: z.string().min(1),
  })
  .passthrough();

/**
 * Skater profile. Enums are strict: an unsupported server value is a contract
 * failure, never a silently substituted preference.
 */
export const skaterProfileSchema = z
  .object({
    natural_stance: z.enum(NATURAL_STANCES).nullable().optional(),
    skate_styles: z.array(z.enum(SKATE_STYLES)).optional(),
    primary_skate_style: z.enum(SKATE_STYLES).nullable().optional(),
    experience_level: z.enum(EXPERIENCE_LEVELS).nullable().optional(),
    age_range: z.enum(AGE_RANGES).nullable().optional(),
    city: nullableString,
    home_park: nullableString,
    favorite_brands: z.array(z.string()).optional(),
    onboarding_completed_at: nullableString,
  })
  .passthrough();

/** `GET` returns `null` before a profile exists. */
export const skaterProfileResponseSchema = skaterProfileSchema.nullable();

export const appleAuthSchema = z.object({
  token: z.string().min(1),
  user_id: z.string().min(1),
  is_new_user: z.boolean().optional(),
});

export const sessionHistorySchema = z.object({
  items: z.array(sessionSchema.extend({
    clip_count: z.number().int().nonnegative(),
    attempt_count: z.number().int().nonnegative(),
    tricks_attempted: z.array(z.string()).default([]),
  })),
  next_cursor: nullableString,
});

export const clipHistoryListSchema = z.object({
  next_cursor: nullableString,
  clips: z.array(z.object({
    id: z.string().min(1),
    session_id: z.string().nullable().optional(),
    trick_id: z.string().nullable().optional(),
    stance: nullableString,
    direction: nullableString,
    captured_at: nullableString,
    upload_status: z.string(),
    duration_seconds: z.number().nullable().optional(),
    created_at: z.string().min(1),
  })),
});

export const deletionReceiptSchema = z.object({ status: z.literal("queued") });
export const accountExportSchema = z.object({
  user: z.object({ id: z.string().min(1) }).passthrough(),
}).passthrough();

export const attemptListSchema = z.object({ attempts: z.array(attemptSchema) });
export const attemptSyncSchema = z.object({
  accepted: z.array(z.string().min(1)),
  rejected: z.array(z.object({ id: z.string().min(1), reason: z.string().min(1) })),
});

export const uploadTicketSchema = z.object({
  clip_id: z.string().min(1),
  upload_url: z.string().url().startsWith("https://"),
  upload_method: z.literal("PUT"),
  upload_expires_at: z.string().min(1),
  storage_key: z.string().min(1),
});
export const uploadReceiptSchema = z.object({
  id: z.string().min(1),
  user_id: z.string().min(1),
  upload_status: z.string().min(1),
});

export const activitySchema = z.object({
  user_id: z.string().min(1),
  email: z.string(),
  tier: z.string().min(1),
  sessions: z.number().int().nonnegative(),
  attempts: z.number().int().nonnegative(),
  landed: z.number().int().nonnegative(),
  clip_retention_consent: z.boolean(),
}).refine((data) => data.landed <= data.attempts);

export const retentionOffSchema = z.object({ clip_retention_consent: z.literal(false) });
