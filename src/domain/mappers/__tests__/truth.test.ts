import { describe, expect, it } from "vitest";
import { mapClipJob } from "../clipJob";
import { mapScore, scoreForDisplay } from "../score";
import { mapAttempt } from "../records";
import { unsafeBrand } from "../../types/brand";
import type { Score } from "../../models";

describe("truth rules", () => {
  it("never converts a missing score to zero", () => {
    expect(mapScore(null)).toBeNull();
    expect(mapScore(undefined)).toBeNull();
    const analysis = mapClipJob({
      job_id: "clip-1",
      status: "completed",
      result: {
        review_readiness: "usable",
        land_score: null,
        normalized_review: { score: null },
      },
    });
    expect(analysis.score).toBeNull();
  });

  it("omits the score entirely when readiness is insufficient", () => {
    expect(scoreForDisplay("insufficient", unsafeBrand<Score>(7))).toBeNull();
    const analysis = mapClipJob({
      job_id: "clip-1",
      status: "completed",
      result: {
        review_readiness: "insufficient",
        normalized_review: { score: 4 },
      },
    });
    expect(analysis.score).toBeNull();
    expect(analysis.readiness).toBe("insufficient");
  });

  it("shows a limited score only when the payload has one", () => {
    expect(scoreForDisplay("limited", unsafeBrand<Score>(6))).toBe(6);
    expect(scoreForDisplay("limited", null)).toBeNull();
  });

  it("rejects scores outside 0–10 instead of clamping them into a lie", () => {
    expect(mapScore(11)).toBeNull();
    expect(mapScore(-1)).toBeNull();
    expect(mapScore(-0.1)).toBeNull();
    expect(mapScore(10.1)).toBeNull();
    expect(mapScore(9.6)).toBe(10);
    expect(scoreForDisplay(null, unsafeBrand<Score>(7))).toBeNull();
  });

  it("does not invent per-component evidence tags", () => {
    const analysis = mapClipJob({
      job_id: "clip-1",
      status: "completed",
      result: {
        review_readiness: "usable",
        quality_signals: {
          video_readable: true,
          motion_detected: true,
          mechanics_dimensions: [
            { name: "Pop", assessment: "late", evidence: "tail still down at peak" },
          ],
        },
      },
    });
    expect(analysis.mechanics[0]).toMatchObject({
      name: "Pop",
      assessment: "late",
      evidence: "tail still down at peak",
    });
    expect(analysis.mechanics[0] && "tag" in analysis.mechanics[0]).toBe(false);
  });

  it("omits mechanics when the video is unreadable or has no motion", () => {
    const unread = mapClipJob({
      job_id: "clip-1",
      status: "completed",
      result: {
        review_readiness: "insufficient",
        quality_signals: {
          video_readable: false,
          motion_detected: true,
          mechanics_dimensions: [{ name: "Pop", assessment: "guess" }],
        },
      },
    });
    expect(unread.mechanics).toEqual([]);
  });

  it("does not treat engine unclear as a skater outcome", () => {
    const analysis = mapClipJob({
      job_id: "clip-1",
      status: "completed",
      result: { review_readiness: "usable", landed: "unclear" },
    });
    expect(analysis.engineLanded).toBe("unclear");
    const attempt = mapAttempt({
      id: "a1",
      session_id: "s1",
      trick_id: "kickflip",
      canonical_name: "Kickflip",
      outcome: "landed",
      logged_at: "2026-08-01T12:00:00Z",
    });
    expect(attempt.outcome).toBe("landed");
  });

  it("maps job_id onto both clip and job identity", () => {
    const analysis = mapClipJob({ job_id: "abc", status: "pending" });
    expect(analysis.clipId).toBe("abc");
    expect(analysis.jobId).toBe("abc");
  });

  it("does not invent client confidence", () => {
    const analysis = mapClipJob({
      job_id: "clip-1",
      status: "completed",
      result: {
        review_readiness: "usable",
        // @ts-expect-error extra wire field must not become a domain claim
        confidence: 0.91,
      },
    });
    expect(analysis).not.toHaveProperty("confidence");
    expect("confidence" in analysis).toBe(false);
  });

  it("treats unknown readiness as absence, not a guessed usable/limited tag", () => {
    const analysis = mapClipJob({
      job_id: "clip-1",
      status: "completed",
      result: { review_readiness: "pretty_good" },
    });
    expect(analysis.readiness).toBeNull();
    expect(analysis.score).toBeNull();
  });

  it("keeps the server failure reason and does not invent a recovery story", () => {
    const analysis = mapClipJob({
      job_id: "clip-1",
      status: "failed",
      failure_reason: "provider_unavailable",
    });
    expect(analysis.failureReason).toBe("provider_unavailable");
    expect(analysis.score).toBeNull();
    expect(analysis.mechanics).toEqual([]);
  });

  it("renders missing metrics as empty collections, not zeros", () => {
    const analysis = mapClipJob({
      job_id: "clip-1",
      status: "completed",
      result: { review_readiness: "usable" },
    });
    expect(analysis.uncertaintyNotes).toEqual([]);
    expect(analysis.processingNotes).toEqual([]);
    expect(analysis.mechanics).toEqual([]);
    expect(analysis.score).toBeNull();
  });

  it.each([{ video_readable: false }, { motion_detected: false }])(
    "suppresses unsupported reads but keeps the server's explanation %j", (signals) => {
      const read = mapClipJob({
        job_id: "clip", status: "completed",
        result: {
          review_readiness: "usable", land_score: 9, landed: "yes",
          best_cue: "cue", primary_issue_label: "pop", review_summary: "assessment",
          uncertainty_notes: ["obstructed"], processing_notes: ["low light"],
          quality_signals: { ...signals, mechanics_dimensions: [{ name: "Pop", score: 8 }] },
        },
      });
      expect(read).toMatchObject({
        score: null, engineLanded: null, mechanics: [], reviewSummary: null,
        bestCue: null, primaryIssueLabel: null, uncertaintyNotes: ["obstructed"],
        processingNotes: ["low light"],
      });
    },
  );
});
