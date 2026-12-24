import type { AnalysisResult, AttemptOutcome } from "./models";

export type Stage = "film" | "understand" | "measure" | "land";

export function eligibility(result: AnalysisResult | null, outcome: AttemptOutcome | null, comparable: boolean) {
  const completed = result?.status === "completed";
  const understand = completed && (result.readiness === "usable" || result.readiness === "limited")
    && result.quality.videoReadable === true && result.quality.motionDetected === true
    && result.mechanics.some(row => row.name.trim() && row.evidence?.trim());
  return {
    film: true,
    understand,
    measure: understand && result.readiness === "usable" && comparable,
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
