import { fetchTricks } from "../api/endpoints";
import type { CatalogTrick } from "../domain/models";
import type { ApiResult } from "../api/types";
import { ok } from "../api/types";
import { useAuthStore } from "./authStore";
import { kv, kvKeys, kvUserKeys } from "./kv";
import { bumpUsage, type TrickUsage } from "../domain/tricks";
import { rememberRecentId } from "../domain/tricks";

function readCatalogCache(): CatalogTrick[] {
  const raw = kv.get(kvKeys.trickCatalog);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((t) =>
      t && typeof t.trickId === "string" && t.trickId.trim() &&
      typeof t.name === "string" && t.name.trim() && typeof t.category === "string" &&
      Array.isArray(t.aliases) && t.aliases.every((v: unknown) => typeof v === "string") &&
      Number.isFinite(t.difficultyTier)) ? parsed : [];
  } catch {
    return [];
  }
}

async function refreshCatalog() {
  const live = await fetchTricks();
  if (live.ok && live.data.length) kv.set(kvKeys.trickCatalog, JSON.stringify(live.data));
  return live;
}

export async function loadTrickCatalog(onRefresh?: (items: CatalogTrick[]) => void): Promise<ApiResult<CatalogTrick[]>> {
  const cached = readCatalogCache();
  if (!cached.length) return refreshCatalog();
  void refreshCatalog().then((live) => {
    if (live.ok && live.data.length) onRefresh?.(live.data);
  }).catch(() => undefined);
  return ok(cached);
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
