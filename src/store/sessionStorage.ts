import { z } from "zod";
import { mintSessionId, mintTrickId } from "../domain/mappers/ids";
import { kv } from "./kv";

const timestamp = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const sessionId = z.string().regex(/^[a-zA-Z0-9_-]+$/);

export const savedSession = z.object({
  id: sessionId.transform(mintSessionId),
  startedAt: timestamp,
  endedAt: timestamp.nullable(),
  spotLabel: z.string().nullable(),
  focusTrick: z.string().nullable(),
});
export const savedTrick = z.object({
  trickId: z.string().min(1).transform(mintTrickId),
  canonicalName: z.string().min(1),
  stance: z.string().nullable(),
  direction: z.string().nullable(),
});
export const savedEnd = z.object({ sessionId, endedAt: timestamp });

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function readPreference<T>(key: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>): T | null {
  const raw = kv.get(key);
  if (raw === null) return null;
  const result = schema.safeParse(parse(raw));
  if (result.success) return result.data;
  kv.delete(key);
  return null;
}

/** Quarantine the original before dropping malformed rows. Older releases
 * saved a single pending end instead of an array. */
export function readSessionQueue<T>(
  key: string, recoveryKey: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): T[] {
  const raw = kv.get(key);
  if (raw === null) return [];
  const decoded = parse(raw);
  const items: unknown[] = Array.isArray(decoded) ? decoded : [decoded];
  const valid: T[] = [];
  for (const item of items) {
    const result = schema.safeParse(item);
    if (result.success) valid.push(result.data);
  }
  if (valid.length !== items.length) {
    kv.set(recoveryKey, raw);
    if (valid.length) kv.set(key, JSON.stringify(valid));
    else kv.delete(key);
  }
  return valid;
}
