import { requireOptionalNativeModule } from "expo";
import { z } from "zod";

const unit = z.number().min(0).max(1);
const pose = z.object({ aspect: z.number().finite().positive(), neckX: unit, neckY: unit, rootX: unit, rootY: unit });

// Compare distances in image heights. Small or missing torsos are too noisy.
// This check authorizes a still overlay only, never registration during motion.
export function posesMatch(before: unknown, after: unknown): boolean {
  const a = pose.safeParse(before).data, b = pose.safeParse(after).data;
  if (!a || !b || Math.abs(a.aspect - b.aspect) > 0.005) return false;
  const length = (p: z.infer<typeof pose>) => Math.hypot((p.neckX - p.rootX) * p.aspect, p.neckY - p.rootY);
  const scale = Math.min(length(a), length(b));
  if (scale < 0.12 || Math.abs(length(a) - length(b)) > 0.08 * scale) return false;
  const tolerance = Math.min(0.025, 0.1 * scale);
  return Math.hypot((a.rootX - b.rootX) * a.aspect, a.rootY - b.rootY) <= tolerance &&
    Math.hypot((a.neckX - b.neckX) * a.aspect, a.neckY - b.neckY) <= tolerance;
}

export async function checkGhost(a: string, t1: number, b: string, t2: number) {
  try {
    const video = requireOptionalNativeModule<{ landmarks(uri: string, seconds: number): Promise<unknown> }>("OnflowVideo");
    if (!video?.landmarks) return false;
    return posesMatch(await video.landmarks(a, t1), await video.landmarks(b, t2));
  } catch { return false; }
}
