import { expect, it } from "vitest";
import { eligibility, resolveStage } from "../experience";
import { mapClipJob } from "../mappers/clipJob";

const read = mapClipJob({
  job_id: "a",
  status: "completed",
  result: {
    review_readiness: "usable",
    quality_signals: {
      motion_detected: true,
      video_readable: true,
      mechanics_dimensions: [{ name: "pop_explosion", evidence: "Tail touches down" }],
    },
  },
});

it("does not promote processing or unusable footage", () => {
  expect(eligibility({ ...read, status: "processing" }, null, true).understand).toBe(false);
  expect(eligibility({ ...read, readiness: "insufficient" }, "missed", true)).toEqual({
    film: true,
    recovery: true,
    land: false,
    measure: false,
    understand: false,
  });
});

it("accepts a first make without a baseline, with a path back to film", () => {
  const first = eligibility(null, "landed", false);
  expect(resolveStage("land", first)).toBe("land");
  expect(resolveStage("film", first)).toBe("film");
  expect(resolveStage("measure", first)).toBe("film");
});

it("revokes measurement independently from qualitative coaching", () => {
  expect(resolveStage("measure", eligibility(read, null, true))).toBe("understand");
  const landing = {
    ...read,
    frame: { event: "both_on" as const, at_ms: 100, width: 720, height: 1280, source: "b".repeat(64), view: "side_left" as const },
    mechanics: [
      { ...read.mechanics[0]!, name: "landing_control", evidence: "Feet remain over the bolts on landing" },
    ],
  };
  expect(resolveStage("measure", eligibility(landing, null, true))).toBe("measure");
  expect(eligibility({ ...landing, uncertaintyNotes: ["Partly hidden"] }, null, true).measure).toBe(false);
  expect(resolveStage("measure", eligibility(read, null, false))).toBe("understand");
  expect(resolveStage("land", eligibility(read, "missed", true))).toBe("understand");
});
