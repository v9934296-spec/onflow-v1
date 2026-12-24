import { selectInstruments, resolveInstrument } from "../instruments";
import { expect, it } from "vitest";
import { mapClipJob } from "../mappers/clipJob";
import { observations } from "../coaching";

const cue = "Keep your shoulders level";
const read = mapClipJob({
  job_id: "clip",
  status: "completed",
  result: {
    review_readiness: "usable",
    primary_issue_key: "body_alignment",
    best_cue: cue,
    skate_clip_review: {
      actionable_cues: [
        { cue, why_it_matters: "Keep alignment through contact", drill: "Rehearse with a slow roll" },
      ],
    },
    quality_signals: {
      video_readable: true,
      motion_detected: true,
      mechanics_dimensions: [{ name: "body_alignment", evidence: "Shoulders open at takeoff" }],
    },
  },
});
it("links a single suggestion and its drill to the selected issue", () => {
  expect(observations(read)[0]).toMatchObject({ cue, drill: "Rehearse with a slow roll" });
  for (const result of [
    { ...read, target: "balance" },
    { ...read, readiness: "limited" as const },
    { ...read, correction: null },
    { ...read, bestCue: "Other cue" },
  ]) {
    expect(observations(result)[0]).toMatchObject({ cue: null, drill: null });
  }
});
it("withholds unsupported observations even with a usable rating", () => {
  expect(observations({ ...read, readiness: "insufficient" })).toEqual([]);
  expect(observations({ ...read, quality: { videoReadable: true, motionDetected: false } })).toEqual([]);
  for (const evidence of ["", null, "Lean 27°", "Fear caused the miss", "Unknown"]) {
    expect(observations({ ...read, mechanics: [{ ...read.mechanics[0]!, evidence }] })).toEqual([]);
  }
});

it("accepts only exact, eligible references to the current clip", () => {
  const ref = { id: "MicroDrillCard", clipId: "clip", version: 1, target: "body_alignment" };
  expect(resolveInstrument(ref, read)?.id).toBe("MicroDrillCard");
  for (const change of [
    { id: "Unknown" },
    { version: 2 },
    { target: undefined },
    { clipId: "other" },
    { degrees: 15 },
    { id: "GripTapeMap" },
    { id: "PhaseTimeline" },
    { id: "AxisFrameLock" },
    { id: "StepOffAnalysis" },
    { target: "balance" },
  ]) {
    expect(resolveInstrument({ ...ref, ...change }, read)).toBeNull();
  }
  expect(selectInstruments({ ...read, readiness: "limited" }).map((x) => x.id)).toEqual(["ObservationCard"]);
  expect(selectInstruments({ ...read, mechanics: [] })).toEqual([]);
});

it("requires an explicit landing observation for a step off", () => {
  const landing = {
    ...read,
    mechanics: [{ ...read.mechanics[0]!, name: "landing_control", evidence: "Back foot touches the ground" }],
  };
  expect(selectInstruments(landing).map((x) => x.id)).toEqual(["StepOffAnalysis"]);
});

it("withdraws corrections and ratings on explicit uncertainty", () => {
  const uncertain = { ...read, uncertaintyNotes: ["Landing is partly obscured"] };
  expect(observations(uncertain)[0]).toMatchObject({ limited: true, cue: null, drill: null, rating: null });
  expect(
    observations({ ...read, mechanics: [{ ...read.mechanics[0]!, evidence: "Board is not fully visible" }] }),
  ).toEqual([]);
});
