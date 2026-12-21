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
    kv.delete(kvUserKeys.activeSessionId(userId));
    kv.delete(kvUserKeys.activeSession(userId));
    kv.delete(kvUserKeys.selectedTrick(userId));
    kv.delete(kvUserKeys.pendingSessionEnd(userId));
    kv.delete(kvUserKeys.pendingStarts(userId));
    kv.delete(kvUserKeys.recoveryStarts(userId));
    kv.delete(kvUserKeys.recoveryEnds(userId));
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
  const create = vi.spyOn(api, "createSession").mockResolvedValue({ ok: true, data: alphaSession });
  const starts = [startFreeSkateSession(), startFreeSkateSession()];
  auth.userId = "beta";
  expect((await Promise.all(starts)).every((r) => !r.ok)).toBe(true);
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

describe("interrupted session recovery", () => {
  const end = { sessionId: alphaSession.id, endedAt: "2026-10-01T12:20:00Z" };

  it("keeps a locally ended session closed if killed before active state was removed", async () => {
    const api = await import("../../api/endpoints");
    const { restoreActiveSession } = await import("../sessionActions");
    const fetch = vi.spyOn(api, "fetchSession").mockResolvedValue({ ok: true, data: alphaSession });
    const state = useSessionStore.getState();
    state.setSession(alphaSession);
    state.setTrick(alphaTrick);
    state.setPendingEnd(end);
    state.clearInMemory();
    state.hydrateFromKv();
    await restoreActiveSession();
    expect(fetch).not.toHaveBeenCalled();
    expect(useSessionStore.getState()).toMatchObject({ session: null, trick: null, pendingEnds: [end] });
    state.acknowledgeEnd(end.sessionId);
    state.hydrateFromKv();
    expect(useSessionStore.getState().session).toBeNull();
    fetch.mockRestore();
  });

  it("keeps an unrelated active session and replays only valid queued rows", async () => {
    const { pendingStarts } = await import("../sessionStarts");
    const state = useSessionStore.getState();
    const newer = { ...alphaSession, id: mintSessionId("later") };
    state.setSession(newer);
    state.setTrick(alphaTrick);
    const starts = JSON.stringify([alphaSession, { ...alphaSession, startedAt: "invalid" }]);
    const ends = JSON.stringify([null, end, { ...end, sessionId: "../other" }]);
    kv.set(kvUserKeys.pendingStarts("alpha"), starts);
    kv.set(kvUserKeys.pendingSessionEnd("alpha"), ends);
    state.hydrateFromKv();
    expect(useSessionStore.getState()).toMatchObject({ session: newer, trick: alphaTrick, pendingEnds: [end] });
    expect(pendingStarts("alpha")).toEqual([alphaSession]);
    expect(kv.get(kvUserKeys.recoveryStarts("alpha"))).toBe(starts);
    expect(kv.get(kvUserKeys.recoveryEnds("alpha"))).toBe(ends);
    expect(kv.get(kvUserKeys.recoveryEnds("beta"))).toBeNull();
  });

  it("keeps the original queue intact if recovery storage is full", () => {
    const key = kvUserKeys.pendingSessionEnd("alpha");
    kv.set(key, "{");
    const write = vi.spyOn(kv, "set").mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => useSessionStore.getState().hydrateFromKv()).toThrow("disk full");
    expect(kv.get(key)).toBe("{");
    write.mockRestore();
  });

  it("only drops the session and trick on a matching end or a confirmed missing session", async () => {
    const api = await import("../../api/endpoints");
    const { restoreActiveSession } = await import("../sessionActions");
    const fetch = vi.spyOn(api, "fetchSession")
      .mockResolvedValueOnce({ ok: false, error: { kind: "contract" } })
      .mockResolvedValueOnce({ ok: true, data: { ...alphaSession, id: mintSessionId("wrong"), endedAt: end.endedAt } })
      .mockResolvedValueOnce({ ok: false, error: { kind: "client", status: 404 } });
    const state = useSessionStore.getState();
    state.setSession(alphaSession);
    state.setTrick(alphaTrick);
    await restoreActiveSession();
    expect(useSessionStore.getState().session).toEqual(alphaSession);
    await restoreActiveSession();
    expect(useSessionStore.getState().session).toEqual(alphaSession);
    await restoreActiveSession();
    state.hydrateFromKv();
    expect(useSessionStore.getState()).toMatchObject({ session: null, trick: null });
    fetch.mockRestore();
  });
});
