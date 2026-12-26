import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../../api/endpoints";
import { resetSessionAttempts, useSessionAttemptsStore } from "../sessionAttempts";
import { kv, kvUserKeys } from "../kv";
import { attemptsForSession, mergeAttempts, nextAttemptNumber } from "../../domain/attempts";
import { mintAttemptId, mintSessionId, mintTrickId } from "../../domain/mappers/ids";
import type { Attempt } from "../../domain/models";

/** No EXPO_PUBLIC_API_URL in tests: every request fails before the network, i.e. offline. */
const store = () => useSessionAttemptsStore.getState();

function attempt(id: string, session: string, at: string): Attempt {
  return {
    id: mintAttemptId(id),
    sessionId: mintSessionId(session),
    trickId: mintTrickId("kickflip"),
    canonicalName: "Kickflip",
    outcome: "landed",
    loggedAt: at,
  };
}

beforeEach(() => {
  resetSessionAttempts();
  vi.restoreAllMocks();
  kv.delete(kvUserKeys.pendingAttempts("u1"));
  kv.delete(kvUserKeys.pendingAttempts("u2"));
  useSessionAttemptsStore.setState({
    userId: null,
    sessionId: null,
    confirmed: [],
    pending: [],
    queue: [],
  });
});

describe("session attempts queue", () => {
  it("persists the outcome before the request and keeps it when the server is unreachable", async () => {
    await store().load("u1", "s1");
    const queued = store().record("u1", attempt("a1", "s1", "2026-09-05T10:00:00Z"));
    expect(queued).toBe(true);
    expect(store().pending.map((a) => a.id)).toEqual(["a1"]);
    expect(kv.get(kvUserKeys.pendingAttempts("u1"))).toContain("a1");
  });

  it("counts a queued attempt immediately", async () => {
    await store().load("u1", "s1");
    store().record("u1", attempt("a1", "s1", "2026-09-05T10:00:00Z"));
    store().record("u1", attempt("a2", "s1", "2026-09-05T10:01:00Z"));
    const visible = attemptsForSession(mergeAttempts(store().confirmed, store().pending), "s1");
    expect(nextAttemptNumber(visible, "kickflip")).toBe(3);
  });

  it("restores the queue for the same user and hides it from another", async () => {
    await store().load("u1", "s1");
    store().record("u1", attempt("a1", "s1", "2026-09-05T10:00:00Z"));
    useSessionAttemptsStore.setState({ userId: null, pending: [], queue: [] });
    await store().load("u1", "s1");
    expect(store().pending).toHaveLength(1);
    await store().load("u2", "s1");
    expect(store().pending).toHaveLength(0);
  });

  it("migrates a schema-1 pending list onto idempotent queue rows", async () => {
    kv.set(
      kvUserKeys.pendingAttempts("u1"),
      JSON.stringify({
        schemaVersion: 1,
        attempts: [attempt("legacy", "s1", "2026-09-05T09:00:00Z")],
      }),
    );
    await store().load("u1", "s1");
    expect(store().queue[0]?.idempotencyKey).toBe("legacy");
    expect(store().pending.map((row) => row.id)).toEqual(["legacy"]);
  });

  it("writes retry metadata after a failed flush and keeps the outcome", async () => {
    await store().load("u1", "s1");
    store().record("u1", attempt("a1", "s1", "2026-09-05T10:00:00Z"));
    const raw = kv.get(kvUserKeys.pendingAttempts("u1"));
    expect(raw).toContain("\"schemaVersion\":2");
    await vi.waitFor(() => expect(store().queue[0]?.flushCount).toBeGreaterThanOrEqual(1));
    expect(store().queue[0]?.idempotencyKey).toBe(store().pending[0]?.id);
    expect(store().pending.map((row) => row.id)).toEqual(["a1"]);
  });

  it("keeps a previous session's queued attempts while a new session is active", async () => {
    await store().load("u1", "s1");
    store().record("u1", attempt("a1", "s1", "2026-09-05T10:00:00Z"));
    await store().load("u1", "s2");
    expect(store().pending.map((a) => a.sessionId)).toEqual(["s1"]);
    expect(attemptsForSession(mergeAttempts(store().confirmed, store().pending), "s2")).toEqual([]);
  });
});

it("does not report a permanent rejection as saved on the server", async () => {
  vi.spyOn(api, "syncAttempts").mockResolvedValue({
    ok: true, data: { accepted: [], rejected: [{ id: "a", reason: "outcome_immutable" }] },
  });
  expect(store().record("u1", attempt("a", "s", "2026-10-01T12:00:00Z"))).toBe(true);
  await vi.waitFor(() => expect(store().queue[0]?.state).toBe("dead"));
});

it("drains offline backlogs in batches of at most 100 and handles concurrent records", async () => {
  const attempts = Array.from({ length: 105 }, (_, i) => attempt(String(i), "s", "2026-10-01T12:00:00Z"));
  kv.set(kvUserKeys.pendingAttempts("u1"), JSON.stringify({ schemaVersion: 1, attempts }));
  const send = vi.spyOn(api, "syncAttempts").mockImplementation(async (rows) => {
    if (rows.length === 100) store().record("u1", attempt("new", "s", "2026-10-01T12:01:00Z"));
    return { ok: true, data: { accepted: rows.map((item) => item.id), rejected: [] } };
  });
  await store().load("u1", null);
  await vi.waitFor(() => expect(store().queue).toHaveLength(0));
  expect(send.mock.calls.map(([rows]) => rows.length)).toEqual([100, 6]);
});

it.each([true, false])("reflects only acknowledged outcomes after offline sync, accepted=%s", async (accepted) => {
  const { getOutbox, upsertOutbox } = await import("../outbox");
  const { mintClipId, mintLocalId, mintUserId } = await import("../../domain/mappers/ids");
  const call = attempt("clip-local", "session", "2026-10-01T12:00:00Z");
  await upsertOutbox({
    schemaVersion: 1, localId: mintLocalId("local"), ownerUserId: mintUserId("u1"),
    sessionId: call.sessionId, clipId: mintClipId("server"), state: "ready", mediaKind: "recorded",
    localUri: "file:///original.mp4", mimeType: "video/mp4", durationSeconds: 5, sizeBytes: 100,
    capturedAt: call.loggedAt, bytesUploaded: 100, attemptCount: 0, nextRetryAt: null,
    errorKind: null, outcome: accepted ? null : "landed",
  });
  store().record("u1", call);
  await vi.waitFor(() => expect(store().queue[0]?.flushCount).toBeGreaterThan(0));
  vi.spyOn(api, "syncAttempts").mockResolvedValue({ok: true, data: accepted
    ? {accepted: [call.id], rejected: []}
    : {accepted: [], rejected: [{id: call.id, reason: "outcome_immutable"}]}});
  await store().flush("u1", {force: true});
  if (!accepted) {
    expect(store().queue[0]?.state).toBe("dead");
    store().dismissDead("u1", call.id);
  }
  expect(store().queue).toHaveLength(0);
  expect((await getOutbox("local"))?.outcome).toBe(accepted ? "landed" : null);
});
