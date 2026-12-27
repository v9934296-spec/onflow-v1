import { it, expect } from "vitest";
import { clipJobSchema } from "../runtime";
import { mapClipJob } from "../../../domain/mappers/clipJob";

it("preserves usable evidence when optional cue data is invalid", () => {
  const job = clipJobSchema.parse({
    job_id: "receipt",
    status: "completed",
    result: {
      review_readiness: "usable",
      primary_issue_key: 42,
      skate_clip_review: { actionable_cues: [{ cue: "Text without rationale" }] },
      quality_signals: {
        video_readable: true,
        motion_detected: true,
        mechanics_dimensions: [{ name: "balance", evidence: "Weight shifts forward" }],
      },
    },
  });
  expect(mapClipJob(job)).toMatchObject({ target: null, correction: null, mechanics: [{ name: "balance" }] });
});
