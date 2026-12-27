import type { Observation } from "./coaching";
import type { Brand } from "./types/brand";
import type { AttemptId, ClipId, JobId, LocalId, SessionId, TrickId, UserId } from "./types/ids";

export type Readiness = "usable" | "limited" | "insufficient";

/** Engine opinion about whether the trick landed. Distinct from the skater's outcome. */
export type EngineLanded = "yes" | "no" | "unclear";

/** Skater-reported outcome. Two values, never a third. */
export type AttemptOutcome = "landed" | "missed";

export type JobStatus = "pending" | "processing" | "completed" | "failed";

export type OutboxState =
  | "review"
  | "pending"
  | "presigning"
  | "uploading"
  | "uploaded"
  | "requesting_analysis"
  | "analyzing"
  | "ready"
  | "failed_retryable"
  | "failed_permanent"
  | "cancelled";

/** 0–10 integer. Absent means the engine abstained — never coerce to 0. */
export type Score = Brand<number, "Score">;

export interface QualitySignals {
  readonly videoReadable: boolean | null;
  readonly motionDetected: boolean | null;
}

export interface MechanicsRow {
  readonly name: string;
  readonly score: Score | null;
  readonly assessment: string | null;
  readonly evidence: string | null;
}

export interface AnalysisResult {
  readonly reviewUnavailable?: boolean;
  readonly frame?: import("./canvas").Frame | null;
  readonly clipId: ClipId;
  readonly jobId: JobId;
  readonly status: JobStatus;
  readonly readiness: Readiness | null;
  readonly score: Score | null;
  readonly engineLanded: EngineLanded | null;
  readonly calledTrick: string | null;
  readonly reviewSummary: string | null;
  readonly uncertaintyNotes: readonly string[];
  readonly processingNotes: readonly string[];
  readonly primaryIssueLabel: string | null;
  readonly bestCue: string | null;
  readonly target?: string | null;
  readonly correction?: { cue: string; reason: string; drill: string | null } | null;
  readonly quality: QualitySignals;
  readonly mechanics: readonly MechanicsRow[];
  readonly videoPlaybackUrl: string | null;
  readonly thumbnailUrl: string | null;
  readonly providerModel: string | null;
  readonly failureReason: string | null;
}

export interface SelectedTrick {
  readonly trickId: TrickId;
  readonly canonicalName: string;
  readonly stance: string | null;
  readonly direction: string | null;
}

export interface CatalogTrick {
  readonly trickId: TrickId;
  readonly name: string;
  readonly category: string;
  readonly aliases: readonly string[];
  readonly difficultyTier: number;
}

export interface Attempt {
  readonly id: AttemptId;
  readonly sessionId: SessionId;
  readonly trickId: TrickId;
  readonly canonicalName: string;
  readonly outcome: AttemptOutcome;
  readonly loggedAt: string;
}

export interface SkateSession {
  readonly id: SessionId;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly spotLabel: string | null;
  readonly focusTrick: string | null;
}

export interface Account {
  readonly userId: UserId;
  readonly email: string | null;
  readonly tier: string;
}

export interface OutboxRow {
  readonly battleId?: SessionId | null;
  readonly captureTimeKnown?: boolean;
  readonly outcomeConfirmed?: boolean;
  readonly analysis?: AnalysisResult;
  readonly jobPhase?: "pending" | "processing";
  readonly baselineId?: LocalId | null;
  readonly preparedCopy?: boolean;
  readonly mediaRemoved?: boolean;
  readonly completedAt?: number;
  readonly schemaVersion: 1;
  readonly localId: LocalId;
  readonly ownerUserId: UserId;
  readonly sealedUntil?: number;
  readonly clipId: ClipId | null;
  readonly sessionId: SessionId | null;
  /** Preserved across reassignment. Older outbox entries may lack this snapshot. */
  readonly originalSession?: SkateSession | null;
  readonly state: OutboxState;
  readonly mediaKind: "recorded" | "imported" | "derivative";
  readonly localUri: string;
  readonly mimeType: "video/mp4" | "video/quicktime";
  readonly durationSeconds: number;
  readonly sizeBytes: number;
  readonly capturedAt: string;
  readonly bytesUploaded: number | null;
  readonly attemptCount: number;
  readonly nextRetryAt: string | null;
  readonly errorKind: string | null;
  /**
   * The trick called when this clip was filmed. Snapshotted at enqueue so a
   * resumed upload and a reopened result use the clip's own trick, not
   * whatever is selected now. Optional: rows written before this field lack it.
   */
  readonly trick?: SelectedTrick | null;
  /** The skater's recorded call on this clip, once made. Never inferred. */
  readonly outcome?: AttemptOutcome | null;
  /** Validated local projection only. Never persist signed playback URLs. */
  readonly coaching?: readonly Observation[];
}

/** Authenticated backend History item, survives app reinstalls (unlike the local outbox). */
export interface ClipHistoryItem {
  readonly id: string;
  readonly session_id: string | null;
  readonly trick_id: string | null;
  readonly stance: string | null;
  readonly direction?: string | null;
  readonly captured_at?: string | null;
  readonly upload_status: string;
  readonly duration_seconds: number | null;
  readonly created_at: string;
}

