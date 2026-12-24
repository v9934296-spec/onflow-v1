import { readEvidence } from "./canvas";
import type { AnalysisResult, AttemptOutcome } from "./models";

export type Stage = "film" | "understand" | "measure" | "land";

export function eligibility(
  result: AnalysisResult | null,
  outcome: AttemptOutcome | null,
  comparable: boolean,
) {
  const completed = result?.status === "completed";
  const understand = readEvidence(result).tier !== "unusable";
  return {
    film: true,
    understand,
    measure:
      comparable &&
      completed &&
      !!result.frame &&
      result.readiness === "usable" &&
      !result.uncertaintyNotes.length,
    land: outcome === "landed",
    recovery: completed && !understand,
  };
}

// Stages are views of a particular take. Recompute on every render so a
// revoked capability cannot survive a back transition or job refresh.
export function resolveStage(requested: Stage, available: ReturnType<typeof eligibility>): Stage {
  if (available[requested]) return requested;
  return available.understand ? "understand" : "film";
}
