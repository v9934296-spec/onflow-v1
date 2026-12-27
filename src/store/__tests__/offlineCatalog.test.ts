import { beforeEach, expect, it, vi } from "vitest";
import { kv, kvKeys } from "../kv";
import { loadTrickCatalog, refreshCatalog } from "../tricks";
import catalog from "../../domain/trickCatalog.json";

const fetchTricks = vi.hoisted(() => vi.fn());
vi.mock("../../api/endpoints", () => ({ fetchTricks }));
vi.mock("../authStore", () => ({}));

beforeEach(() => { kv.delete(kvKeys.trickCatalog); fetchTricks.mockReset(); });

it("can select the canonical ollie on first launch offline or after a damaged cache", async () => {
  for (const stored of [null, "{", '{"items":[]}', '{"version":"obsolete","items":[{}]}']) {
    if (stored) kv.set(kvKeys.trickCatalog, stored);
    expect(await loadTrickCatalog(false)).toMatchObject({ok:true, data:expect.arrayContaining([
      expect.objectContaining({trickId:"ollie", name:"Ollie"}),
    ])});
  }
  expect(fetchTricks).not.toHaveBeenCalled();
});

it("serves immediately, coalesces updates and retains the last valid catalog", async () => {
  let finish!: (v: unknown) => void;
  fetchTricks.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const first = await loadTrickCatalog();
  expect(first.ok && first.data.length).toBe(catalog.tricks.length);
  const refresh = refreshCatalog();
  const item = { trickId: "ollie", name: "Ollie", aliases: ["new alias"], category: "fundamentals", difficultyTier: 1 };
  finish({ok:true,data:[item]});
  await refresh;
  expect(fetchTricks).toHaveBeenCalledOnce();
  for (const response of [{ok:false}, {ok:true,data:[]}, {ok:true,data:[item,item]}]) {
    fetchTricks.mockResolvedValueOnce(response);
    await refreshCatalog();
    expect(await loadTrickCatalog(false)).toEqual({ok:true,data:[item]});
  }
});
