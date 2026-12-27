import { beforeEach, describe, expect, it, vi } from "vitest";
import { mintSessionId, mintTrickId } from "../../domain/mappers/ids";
import { kv, kvUserKeys } from "../kv";

const auth = vi.hoisted(() => ({ userId: "alpha" }));
vi.mock("../authStore", () => ({
  useAuthStore: { getState: () => ({ userId: auth.userId }) },
}));

import { readRecentTrickIds, readTrickUsage, rememberConfirmedTrick } from "../tricks";
import { useSessionStore } from "../sessionStore";

const alphaSession = {
  id: mintSessionId("session-alpha"),
  startedAt: "2026-10-01T12:00:00Z",
  endedAt: null,
  spotLabel: null,
  focusTrick: null,
};
const alphaTrick = {
  trickId: mintTrickId("kickflip"),
  canonicalName: "Kickflip",
  stance: "goofy",
  direction: null,
};

beforeEach(() => {
  for (const userId of ["alpha", "beta"]) {
    kv.delete(kvUserKeys.pendingStarts(userId));
    kv.delete(kvUserKeys.activeSessionId(userId));
    kv.delete(kvUserKeys.activeSession(userId));
    kv.delete(kvUserKeys.selectedTrick(userId));
    kv.delete(kvUserKeys.pendingSessionEnd(userId));
  }
  auth.userId = "alpha";
  useSessionStore.getState().clearInMemory();
});

describe("account-scoped skate session", () => {
  it("isolates session and selected trick when a different account signs in", () => {
    useSessionStore.getState().setSession(alphaSession);
    useSessionStore.getState().setTrick(alphaTrick);
    expect(kv.get(kvUserKeys.activeSessionId("alpha"))).toBe("session-alpha");

    auth.userId = "beta";
    useSessionStore.getState().clearInMemory();
    useSessionStore.getState().hydrateFromKv();
    expect(useSessionStore.getState().session).toBeNull();
    expect(useSessionStore.getState().trick).toBeNull();

    auth.userId = "alpha";
    useSessionStore.getState().hydrateFromKv();
    expect(useSessionStore.getState().session?.id).toBe("session-alpha");
    expect(useSessionStore.getState().trick?.canonicalName).toBe("Kickflip");
  });

  it("keeps a pending session end belonging only to its owner", () => {
    useSessionStore.getState().setPendingEnd({
      sessionId: "session-alpha",
      endedAt: "2026-10-01T12:20:00Z",
    });
    auth.userId = "beta";
    useSessionStore.getState().hydrateFromKv();
    expect(useSessionStore.getState().pendingEnd).toBeNull();
  });
});

it("keeps recent and frequently called tricks private across accounts", () => {
  rememberConfirmedTrick("kickflip");
  auth.userId = "beta";
  expect(readRecentTrickIds()).toEqual([]);
  expect(readTrickUsage()).toEqual({});
  auth.userId = "alpha";
  expect(readRecentTrickIds()).toEqual(["kickflip"]);
  expect(readTrickUsage()).toEqual({ kickflip: 1 });
});

it("coalesces session taps and ignores a creation response after account switch", async () => {
  const api = await import("../../api/endpoints");
  const { startFreeSkateSession } = await import("../sessionActions");
  let finish!: () => void;
  const network = new Promise<void>((resolve) => { finish = resolve; });
  const create = vi.spyOn(api, "createSession").mockImplementation(async (local) => {
    await network;
    return { ok: true, data: local! };
  });
  const starts = [startFreeSkateSession(), startFreeSkateSession()];
  const local = useSessionStore.getState().session;
  expect(local).toBeTruthy();
  if (!local) throw new Error("Missing local session");
  expect(kv.get(kvUserKeys.pendingStarts("alpha"))).toContain(local.id);
  expect((await Promise.all(starts)).every((r) => r.ok && r.data.id === local.id)).toBe(true);
  const { ensureStarted } = await import("../sessionStarts");
  const replay = ensureStarted("alpha", local.id);
  auth.userId = "beta";
  useSessionStore.getState().clearInMemory();
  finish();
  expect((await replay).ok).toBe(false);
  expect(kv.get(kvUserKeys.pendingStarts("alpha"))).toContain(local.id);
  expect(create).toHaveBeenCalledOnce();
  expect(useSessionStore.getState().session).toBeNull();
  create.mockRestore();
});

it("migrates a legacy session end and drains multiple closes independently after restart", async () => {
  const api = await import("../../api/endpoints");
  const { closeSession, retryPendingSessionEnd } = await import("../sessionActions");
  const end = vi.spyOn(api, "endSession").mockResolvedValue({ok:false, error:{kind:"offline"}});
  const legacy = {sessionId:"old", endedAt:"2026-10-01T12:00:00Z"};
  kv.set(kvUserKeys.pendingSessionEnd("alpha"), JSON.stringify(legacy));
  for (const id of ["A","B"]) {
    useSessionStore.getState().setSession({...alphaSession,id:mintSessionId(id)});
    await closeSession();
  }
  useSessionStore.getState().clearInMemory();
  useSessionStore.getState().hydrateFromKv();
  expect(useSessionStore.getState().pendingEnds.map((item) => item.sessionId)).toEqual(["old","A","B"]);
  end.mockResolvedValueOnce({ok:true,data:alphaSession})
    .mockResolvedValueOnce({ok:false,error:{kind:"server"}})
    .mockResolvedValueOnce({ok:true,data:alphaSession});
  await retryPendingSessionEnd();
  expect(useSessionStore.getState().pendingEnds.map((item) => item.sessionId)).toEqual(["A"]);
  end.mockResolvedValue({ok:true,data:alphaSession});
  await retryPendingSessionEnd();
  expect(kv.get(kvUserKeys.pendingSessionEnd("alpha"))).toBeNull();
  end.mockRestore();
});

it("replays an offline start before its pending end, keeping the original session ID", async () => {
  const api = await import("../../api/endpoints");
  const { startFreeSkateSession, closeSession, restoreActiveSession, retryPendingSessionEnd } = await import("../sessionActions");
  const { ensureStarted, pendingStarts } = await import("../sessionStarts");
  const create = vi.spyOn(api, "createSession").mockResolvedValue({ok:false,error:{kind:"offline"}});
  const end = vi.spyOn(api, "endSession").mockResolvedValue({ok:true,data:alphaSession});
  const res = await startFreeSkateSession();
  if (!res.ok) throw new Error("Expected local session");
  useSessionStore.getState().clearInMemory();
  useSessionStore.getState().hydrateFromKv();
  await restoreActiveSession();
  expect(useSessionStore.getState().session).toEqual(res.data);
  await closeSession();
  expect(end).not.toHaveBeenCalled();
  expect(pendingStarts("beta")).toEqual([]);
  expect(pendingStarts("alpha")).toEqual([res.data]);
  create.mockResolvedValue({ok:true,data:res.data});
  await ensureStarted("alpha",res.data.id);
  await retryPendingSessionEnd();
  expect(create.mock.calls.every(([row]) => row?.id === res.data.id && row.startedAt === res.data.startedAt)).toBe(true);
  expect(end).toHaveBeenCalledWith(res.data.id, expect.any(String));
  expect(pendingStarts("alpha")).toEqual([]);
  expect(useSessionStore.getState().pendingEnds).toEqual([]);
  vi.restoreAllMocks();
});

it("does not replace an active battle with a delayed creation response", async () => {
  const api = await import("../../api/endpoints");
  const { startFreeSkateSession } = await import("../sessionActions");
  const create = vi.spyOn(api, "createSession").mockImplementationOnce(async (local) => ({ ok: true, data: local! }));
  const starting = startFreeSkateSession();
  useSessionStore.getState().setSession(alphaSession);
  expect((await starting).ok).toBe(true);
  expect(useSessionStore.getState().session).toEqual(alphaSession);
  create.mockRestore();
});

it("retains the validated warm catalog until the next picker open", async () => {
  const api = await import("../../api/endpoints");
  const { loadTrickCatalog, refreshCatalog } = await import("../tricks");
  const { kvKeys } = await import("../kv");
  const catalog = (await import("../../domain/trickCatalog.json")).default;
  const cached = { trickId: alphaTrick.trickId, name: "Kickflip", aliases: [], category: "flip", difficultyTier: 2 };
  const updated = { ...cached, difficultyTier: 3 };
  kv.set(kvKeys.trickCatalog, JSON.stringify({version: catalog.version, fetched: Date.now() - 86400001, items: [cached]}));
  let finish!: () => void;
  const network = new Promise<void>((resolve) => { finish = resolve; });
  const fetch = vi.spyOn(api, "fetchTricks").mockImplementation(async () => {
    await network;
    return { ok: true, data: [updated] };
  });
  try {
    expect(await loadTrickCatalog()).toEqual({ ok: true, data: [cached] });
    const refresh = refreshCatalog();
    finish();
    await refresh;
    expect(await loadTrickCatalog(false)).toEqual({ ok: true, data: [updated] });
    kv.set(kvKeys.trickCatalog, JSON.stringify([{}]));
    expect((await loadTrickCatalog(false)).ok).toBe(true);
  } finally {
    fetch.mockRestore();
    kv.delete(kvKeys.trickCatalog);
  }
});
it("starts a first offline battle without waiting for the network", async () => {
  const api = await import("../../api/endpoints");
  const { startFreeSkateSession } = await import("../sessionActions");
  const { pendingStarts } = await import("../sessionStarts");
  const create = vi.spyOn(api, "createSession");
  const res = await startFreeSkateSession(true);
  expect(create).not.toHaveBeenCalled();
  expect(res.ok && pendingStarts("alpha").some((s) => s.id === res.data.id)).toBe(true);
  create.mockRestore();
});
