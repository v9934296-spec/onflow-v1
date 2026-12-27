import { z } from "zod";
import type { AnalysisResult } from "./models";

// These are the server's named dimensions, not pose or phase measurements.
const target = z.enum([
  "balance",
  "stability",
  "timing",
  "landing_control",
  "body_alignment",
  "pop_explosion",
  "board_control",
]);
export type Target = z.infer<typeof target>;
const terms: Record<Target, RegExp> = {
  balance: /\b(balance|weight|centered|centred|center|centre)\b/i,
  stability: /\b(stability|stable|wobble|steady)\b/i,
  timing: /\b(timing|earlier|later|delay|wait)\b/i,
  landing_control: /\b(land|landing|contact|roll away)\b/i,
  body_alignment: /\b(shoulders?|hips?|posture|alignment|upper body)\b/i,
  pop_explosion: /\b(pop|tail)\b/i,
  board_control: /\b(board|deck|catch|flip)\b/i,
};

// Reject unsupported precision and mental-state or causal assertions.
// Never present raw review prose as an independently verified diagnosis.
const prose = z
  .string()
  .trim()
  .min(4)
  .max(400)
  .refine(
    (s) =>
      !/\d|°|%|\b(fear|afraid|scared|confidence|intention|because|caused|guarantee\w*|unknown|unavailable|unclear|insufficient|not (fully )?visible|cannot|can['’]t|hard to (judge|see|tell)|not enough|obscured|not sure|not clear|no evidence|unreadable|inconclusive)\b/i.test(
        s,
      ),
  );

export const observationSchema = z
  .object({
    clipId: z.string().min(1),
    target,
    evidence: prose,
    limited: z.boolean(),
    rating: z.number().min(0).max(10).nullable().optional(),
    model: z.string().trim().min(1).nullable().optional(),
    cue: prose.nullable(),
    drill: prose.nullable(),
  })
  .strict();
export type Observation = z.infer<typeof observationSchema>;

export function observations(result: AnalysisResult): Observation[] {
  if (
    result.status !== "completed" ||
    !["usable", "limited"].includes(result.readiness ?? "") ||
    !result.quality?.videoReadable ||
    !result.quality.motionDetected
  )
    return [];
  const limited = result.readiness === "limited" || result.uncertaintyNotes.some((note) => note.trim());
  const items: Observation[] = [];
  for (const row of result.mechanics) {
    const key = target.safeParse(row.name);
    const evidence = prose.safeParse(row.evidence);
    if (!key.success || !evidence.success || items.some((item) => item.target === key.data)) continue;
    const action = result.correction;
    const supported =
      !limited &&
      key.data === result.target &&
      action &&
      action.cue === result.bestCue &&
      prose.safeParse(action.reason).success &&
      prose.safeParse(action.cue).success &&
      terms[key.data].test(action.cue);
    const drill = supported && prose.safeParse(action.drill).success ? action.drill : null;
    items.push({
      clipId: result.clipId,
      target: key.data,
      evidence: evidence.data,
      limited,
      rating: limited ? null : row.score,
      // The wire field is a provider label. Legacy model tags are read only.
      model: null,
      cue: supported ? action.cue : null,
      drill,
    });
  }
  return items.sort((a, b) => Number(b.target === result.target) - Number(a.target === result.target));
}

export function recoveryReason(result: AnalysisResult) {
  if (result.quality.videoReadable === false) return "The video could not be read.";
  if (result.quality.motionDetected === false) return "No motion was detected in this clip.";
  return "This review has no supported movement observation.";
}
