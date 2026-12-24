import { z } from "zod";
import catalog from "../domain/trickCatalog.json";
import { mapCatalogTrick } from "../domain/mappers/records";
import { mintTrickId } from "../domain/mappers/ids";
import { fetchTricks } from "../api/endpoints";
import type { CatalogTrick } from "../domain/models";
import type { ApiResult } from "../api/types";
import { ok } from "../api/types";
import { useAuthStore } from "./authStore";
import { kv, kvKeys, kvUserKeys } from "./kv";
import { bumpUsage, type TrickUsage } from "../domain/tricks";
import { rememberRecentId } from "../domain/tricks";

const bundled = catalog.tricks.map(mapCatalogTrick);
const items = z.array(z.object({
  trickId: z.string().trim().min(1).transform(mintTrickId),
  name: z.string().trim().min(1), category: z.string().trim().min(1),
  aliases: z.array(z.string()), difficultyTier: z.number().int().positive(),
})).nonempty().refine((rows) => new Set(rows.map((r) => r.trickId)).size === rows.length);
const cacheSchema = z.object({ version: z.literal(catalog.version), fetched: z.number(), items });
let refreshing: Promise<void> | undefined;

export async function refreshCatalog() {
  if (!refreshing) {
    refreshing = fetchTricks().then((result) => {
      if (!result.ok) return;
      const cache = cacheSchema.safeParse({ version: catalog.version, fetched: Date.now(), items: result.data });
      if (cache.success) kv.set(kvKeys.trickCatalog, JSON.stringify(cache.data));
    }).catch(() => undefined).finally(() => { refreshing = undefined; });
  }
  return refreshing;
}

// Return immediately even if the network hangs. Don't rearrange the list
// under a skater's finger. A validated refresh applies on the next open.
export async function loadTrickCatalog(online = true): Promise<ApiResult<CatalogTrick[]>> {
  let cache;
  try { cache = cacheSchema.safeParse(JSON.parse(kv.get(kvKeys.trickCatalog) ?? "null")).data; }
  catch { /* A damaged cache must never block the picker. */ }
  if (online && (!cache || Date.now() < cache.fetched || Date.now() - cache.fetched >= 86400000))
    void refreshCatalog();
  return ok(cache?.items ?? bundled);
}

export function readRecentTrickIds(): string[] {
  const owner = useAuthStore.getState().userId;
  if (!owner) return [];
  const raw = kv.get(kvUserKeys.recentTrickIds(owner));
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function readTrickUsage(): TrickUsage {
  const owner = useAuthStore.getState().userId;
  if (!owner) return {};
  const raw = kv.get(kvUserKeys.trickUsage(owner));
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const clean: Record<string, number> = {};
    for (const [id, count] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof count === "number" && Number.isFinite(count) && count > 0) clean[id] = count;
    }
    return clean;
  } catch {
    return {};
  }
}

/** Confirming a trick records both that it was just called and how often it has been. */
export function rememberConfirmedTrick(trickId: string): void {
  const owner = useAuthStore.getState().userId;
  if (!owner) return;
  kv.set(kvUserKeys.recentTrickIds(owner), JSON.stringify(rememberRecentId(readRecentTrickIds(), trickId)));
  kv.set(kvUserKeys.trickUsage(owner), JSON.stringify(bumpUsage(readTrickUsage(), trickId)));
}
