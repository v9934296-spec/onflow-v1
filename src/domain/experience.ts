import { observations } from "./coaching";
import type { AnalysisResult, AttemptOutcome } from "./models";

export type Stage = "film" | "understand" | "measure" | "land";

export function eligibility(
  result: AnalysisResult | null,
  outcome: AttemptOutcome | null,
  comparable: boolean,
) {
  const completed = result?.status === "completed";
  const evidence = completed ? observations(result) : [];
  const understand = evidence.length > 0;
  return {
    film: true,
    understand,
    measure: comparable && evidence.some((item) => !item.limited && item.target === "landing_control"),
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
