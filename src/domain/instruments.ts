import { z } from "zod";
import { observations, type Observation } from "./coaching";
import type { AnalysisResult } from "./models";

// References only. No arbitrary props, code, URLs, coordinates or text from
// a UI suggestion. The application resolves content against the current job.
const ref = z
  .object({
    version: z.literal(1),
    clipId: z.string().min(1),
    target: z.string().min(1),
  })
  .strict();
const payload = z.discriminatedUnion("id", [
  ref.extend({ id: z.literal("ObservationCard") }),
  ref.extend({ id: z.literal("StepOffAnalysis") }),
  ref.extend({ id: z.literal("MicroDrillCard") }),
]);
export type InstrumentId = z.infer<typeof payload>["id"];

const eligible: Record<InstrumentId, (item: Observation) => boolean> = {
  ObservationCard: () => true,
  StepOffAnalysis: (item) =>
    item.target === "landing_control" &&
    /\b(steps? off|stepped off|foot (?:touches|touched) (?:the )?ground)\b/i.test(item.evidence),
  MicroDrillCard: (item) => !item.limited && !!item.cue && !!item.drill,
};

export function resolveInstrument(raw: unknown, result: AnalysisResult) {
  return resolve(raw, observations(result));
}

function resolve(raw: unknown, items: Observation[]) {
  const parsed = payload.safeParse(raw);
  if (!parsed.success) return null;
  const { clipId, target, id } = parsed.data;
  const item = items.find((o) => o.clipId === clipId && o.target === target);
  return item && eligible[id](item) ? { id, item } : null;
}

export function selectInstruments(result: AnalysisResult) {
  const items = observations(result);
  const [first, ...rest] = items;
  if (!first) return [];
  const select = (id: InstrumentId, item: Observation) =>
    resolve(
      {
        version: 1,
        id,
        clipId: item.clipId,
        target: item.target,
      },
      items,
    );
  const observation = (item: Observation) =>
    select("StepOffAnalysis", item) ?? select("ObservationCard", item);
  return [observation(first), select("MicroDrillCard", first), ...rest.map(observation)].filter(
    (item) => item !== null,
  );
}
