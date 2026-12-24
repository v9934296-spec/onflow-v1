import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OutboxRow } from "../../domain/models";
import { mintClipId, mintLocalId, mintSessionId, mintTrickId, mintUserId } from "../../domain/mappers/ids";

const inspectVideo = vi.hoisted(() => vi.fn());
vi.mock("../inspectVideo", () => ({ inspectVideo }));
const owner = vi.hoisted(() => ({ userId: "user-1" }));
vi.mock("../authStore", () => ({ useAuthStore: { getState: () => owner } }));

const rows = new Map<string, OutboxRow>();

const uploadAsync = vi.hoisted(() => vi.fn(async () => ({ status: 200 })));
vi.mock("expo-file-system", () => ({
  createUploadTask: vi.fn((_url, _path, _options, onProgress) => ({
    uploadAsync: () => {
      onProgress({ totalBytesSent: 1000 });
      return uploadAsync();
    },
  })),
  FileSystemSessionType: { FOREGROUND: 1, BACKGROUND: 0 },
  FileSystemUploadType: { BINARY_CONTENT: 0 },
}));

vi.mock("../outbox", () => ({
  getOutbox: vi.fn(async (id: string) => rows.get(id) ?? null),
  upsertOutbox: vi.fn(async (row: OutboxRow) => {
    rows.set(row.localId, row);
  }),
  listRecoverable: vi.fn(async () => [...rows.values()]),
}));

const api = vi.hoisted(() => ({
  initiateUpload: vi.fn(),
  completeUpload: vi.fn(),
  fetchClipJob: vi.fn(),
  refreshUpload: vi.fn(),
}));
vi.mock("../../api/endpoints", () => api);

import { useTransfers, retryOutboxRow, runOutboxRow, setOutboxOutcome } from "../upload";

function row(partial: Partial<OutboxRow>): OutboxRow {
  return {
    schemaVersion: 1,
    localId: mintLocalId("local-1"),
    ownerUserId: mintUserId("user-1"),
    clipId: null,
    sessionId: null,
    state: "pending",
    mediaKind: "recorded",
    localUri: "file:///clip.mov",
    mimeType: "video/quicktime",
    durationSeconds: 6,
    sizeBytes: 4_000,
    capturedAt: "2026-10-06T12:00:00Z",
    bytesUploaded: null,
    attemptCount: 0,
    nextRetryAt: null,
    errorKind: null,
    trick: {
      trickId: mintTrickId("kickflip"),
      canonicalName: "Kickflip",
      stance: "Switch",
      direction: null,
    },
    ...partial,
  };
}

const initiated = (clipId: string) => ({
  ok: true as const,
  data: {
    clip_id: clipId,
    upload_url: "https://r2.example/put",
    upload_method: "PUT",
    upload_expires_at: "2026-10-06T13:00:00Z",
    storage_key: `clips/user-1/${clipId}.mov`,
  },
});

beforeEach(() => {
  owner.userId = "user-1";
  rows.clear();
  inspectVideo.mockResolvedValue({ width: 1280, height: 720, duration: 5.8 });
  vi.clearAllMocks();
  api.fetchClipJob.mockReset();
});

describe("upload pipeline (v1 → services/api contract)", () => {
  it("sends the clip's own trick and stance in the backend's wire shape", async () => {
    api.initiateUpload.mockResolvedValue(initiated("clip-a"));
    api.completeUpload.mockResolvedValue({ ok: true, data: {} });
    rows.set("local-1", row({}));

    const done = await runOutboxRow("local-1");

    expect(api.initiateUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        clientHintTrickId: "kickflip",
        widthPx: 1280, heightPx: 720, durationSeconds: 5.8,
        stance: "switch",
        contentType: "video/quicktime",
        sizeBytes: 4_000,
      }),
    );
    expect(api.completeUpload).toHaveBeenCalledWith("clip-a");
    expect(done?.state).toBe("analyzing");
    expect(done?.clipId).toBe("clip-a");
  });

  it("omits trick and stance for rows written before the snapshot existed", async () => {
    api.initiateUpload.mockResolvedValue(initiated("clip-b"));
    api.completeUpload.mockResolvedValue({ ok: true, data: {} });
    rows.set("local-1", row({ trick: undefined }));

    await runOutboxRow("local-1");

    const sent = api.initiateUpload.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(sent.clientHintTrickId).toBeUndefined();
    expect(sent.stance).toBeUndefined();
  });

  it("retrying a failed job re-completes the same clip — no new initiate, no new charge", async () => {
    api.completeUpload.mockResolvedValue({ ok: true, data: {} });
    rows.set(
      "local-1",
      row({ clipId: mintClipId("clip-c"), state: "failed_permanent", errorKind: "analysis_failed" }),
    );

    const next = await retryOutboxRow("local-1");

    expect(api.initiateUpload).not.toHaveBeenCalled();
    expect(api.completeUpload).toHaveBeenCalledTimes(1);
    expect(api.completeUpload).toHaveBeenCalledWith("clip-c");
    expect(next?.state).toBe("analyzing");
  });

  it("re-uploads once when the server no longer holds the failed clip's object", async () => {
    api.completeUpload
      .mockResolvedValueOnce({ ok: false, error: { kind: "client", status: 404 } })
      .mockResolvedValueOnce({ ok: true, data: {} });
    api.initiateUpload.mockResolvedValue(initiated("clip-d2"));
    rows.set(
      "local-1",
      row({ clipId: mintClipId("clip-d"), state: "failed_permanent", errorKind: "analysis_failed" }),
    );

    const next = await retryOutboxRow("local-1");

    expect(api.initiateUpload).toHaveBeenCalledTimes(1);
    expect(api.completeUpload.mock.calls.map((c) => c[0])).toEqual(["clip-d", "clip-d2"]);
    expect(next?.clipId).toBe("clip-d2");
    expect(next?.state).toBe("analyzing");
  });

  it("does not loop when the fresh upload also 404s", async () => {
    api.completeUpload.mockResolvedValue({ ok: false, error: { kind: "client", status: 404 } });
    api.initiateUpload.mockResolvedValue(initiated("clip-e2"));
    rows.set(
      "local-1",
      row({ clipId: mintClipId("clip-e"), state: "failed_permanent", errorKind: "analysis_failed" }),
    );

    const next = await retryOutboxRow("local-1");

    expect(api.initiateUpload).toHaveBeenCalledTimes(1);
    expect(api.completeUpload).toHaveBeenCalledTimes(2);
    expect(next?.state).toBe("failed_retryable");
  });

  it("does not retry unreadable footage", async () => {
    rows.set(
      "local-1",
      row({ clipId: mintClipId("clip-f"), state: "failed_permanent", errorKind: "clip_unreadable" }),
    );

    const next = await retryOutboxRow("local-1");

    expect(api.completeUpload).not.toHaveBeenCalled();
    expect(api.initiateUpload).not.toHaveBeenCalled();
    expect(next?.state).toBe("failed_permanent");
  });

  it("maps a worker video_unreadable failure to a permanent, non-retryable row", async () => {
    api.fetchClipJob.mockResolvedValue({
      ok: true,
      data: { status: "failed", failureReason: "video_unreadable" },
    });
    rows.set("local-1", row({ clipId: mintClipId("clip-g"), state: "analyzing" }));

    const settled = await runOutboxRow("local-1");

    expect(settled?.state).toBe("failed_permanent");
    expect(settled?.errorKind).toBe("clip_unreadable");
  });

  it("persists the skater's call on the clip's row for reopen after relaunch", async () => {
    rows.set("local-1", row({ clipId: mintClipId("clip-h"), state: "ready" }));
    await setOutboxOutcome("local-1", "landed");
    expect(rows.get("local-1")?.outcome).toBe("landed");
    expect(rows.get("local-1")?.state).toBe("ready");
  });
  it("rejects local:// pseudo upload URLs instead of reporting analysis started", async () => {
    api.initiateUpload.mockResolvedValue({
      ok: true,
      data: { ...initiated("clip-local").data, upload_url: "local://upload/clip-local" },
    });
    rows.set("local-1", row({}));
    const result = await runOutboxRow("local-1");
    expect(result?.state).toBe("failed_permanent");
    expect(api.completeUpload).not.toHaveBeenCalled();
  });

  it("resumes a failed PUT with a refreshed signed URL and the original clip id", async () => {
    uploadAsync
      .mockResolvedValueOnce({ status: 503 } as never)
      .mockResolvedValueOnce({ status: 200 } as never);
    api.initiateUpload.mockResolvedValue(initiated("clip-retry"));
    api.refreshUpload.mockResolvedValue({
      ok: true,
      data: { ...initiated("clip-retry").data, upload_url: "https://r2.example/retry" },
    });
    api.completeUpload.mockResolvedValue({ ok: true, data: {} });
    rows.set("local-1", row({}));
    const failed = await runOutboxRow("local-1");
    expect(failed?.state).toBe("failed_retryable");
    expect(failed?.clipId).toBe("clip-retry");
    const resumed = await retryOutboxRow("local-1");
    expect(resumed?.state).toBe("analyzing");
    expect(resumed?.clipId).toBe("clip-retry");
    expect(api.initiateUpload).toHaveBeenCalledTimes(1);
    expect(api.refreshUpload).toHaveBeenCalledWith("clip-retry");
    expect(api.completeUpload).toHaveBeenCalledTimes(1);
  });

  it("stops retrying product quota errors and preserves the paywall signal", async () => {
    api.initiateUpload.mockResolvedValue({
      ok: false,
      error: { status: 429, kind: "quota", code: "quota_exhausted" },
    });
    rows.set("local-1", row({}));
    const result = await runOutboxRow("local-1");
    expect(result?.state).toBe("failed_permanent");
    expect(result?.errorKind).toBe("quota_exhausted");
    expect(api.completeUpload).not.toHaveBeenCalled();
  });

  it("does not treat an ordinary rate-limit 429 as an exhausted subscription", async () => {
    api.initiateUpload.mockResolvedValue({
      ok: false,
      error: { status: 429, kind: "rate_limited", code: "hourly_analysis_cap_reached" },
    });
    rows.set("local-1", row({}));
    const result = await runOutboxRow("local-1");
    expect(result?.state).toBe("failed_retryable");
    expect(result?.errorKind).toBe("rate_limited");
  });


  it("does not resume, retry or record an outcome against another account", async () => {
    rows.set("local-1", row({ state: "failed_retryable" }));
    owner.userId = "user-2";
    expect(await runOutboxRow("local-1")).toBeNull();
    expect(await retryOutboxRow("local-1")).toBeNull();
    await setOutboxOutcome("local-1", "landed");
    expect(rows.get("local-1")?.outcome).toBeUndefined();
    expect(api.initiateUpload).not.toHaveBeenCalled();
  });

  it.each(["logout", "cancel", "purge"])("ignores a late presign after %s", async (event) => {
    rows.set("local-1", row({}));
    api.initiateUpload.mockImplementationOnce(async () => {
      if (event === "logout") owner.userId = "someone-else";
      if (event === "cancel") rows.set("local-1", row({ state: "cancelled" }));
      if (event === "purge") rows.clear();
      return initiated("late");
    });
    expect(await runOutboxRow("local-1")).toBeNull();
    expect(uploadAsync).not.toHaveBeenCalled();
    expect(api.completeUpload).not.toHaveBeenCalled();
    if (event === "purge") expect(rows.size).toBe(0);
    if (event === "cancel") expect(rows.get("local-1")?.state).toBe("cancelled");
  });

  it.each(["session_end_upload_window_expired", "capture_after_session_end"])(
    "keeps footage and stops on %s at both upload endpoints", async (code) => {
      const conflict = { ok: false, error: { kind: "client", status: 409, code } };
      api.initiateUpload.mockResolvedValueOnce(conflict);
      api.completeUpload.mockResolvedValueOnce(conflict);
      for (const clip of [row({}), row({ state: "uploaded", clipId: mintClipId("c") })]) {
        rows.set("local-1", clip);
        expect(await runOutboxRow("local-1")).toMatchObject({
          state: "failed_permanent", errorKind: code, localUri: clip.localUri,
        });
        await retryOutboxRow("local-1");
      }
      expect(api.fetchClipJob).not.toHaveBeenCalled();
      expect(api.initiateUpload).toHaveBeenCalledOnce();
      expect(api.completeUpload).toHaveBeenCalledOnce();
    },
  );

  it("honors Retry-After even on a manual throttle retry", async () => {
    const before = Date.now();
    api.initiateUpload.mockResolvedValueOnce({
      ok: false, error: { kind: "rate_limited", status: 429, retryAfterSeconds: 120 },
    });
    rows.set("local-1", row({}));
    const failed = await runOutboxRow("local-1");
    expect(Date.parse(failed!.nextRetryAt!)).toBeGreaterThanOrEqual(before + 120_000);
    await retryOutboxRow("local-1");
    expect(api.initiateUpload).toHaveBeenCalledOnce();
  });
});

it("blocks unreadable or overlong files before initiate even with stale metadata", async () => {
  inspectVideo.mockResolvedValueOnce(null).mockResolvedValueOnce({ width: 1280, height: 720, duration: 31 });
  for (const errorKind of ["clip_unreadable", "clip_too_long"]) {
    rows.set("local-1", row({}));
    expect(await runOutboxRow("local-1")).toMatchObject({ state: "failed_permanent", errorKind });
  }
  expect(api.initiateUpload).not.toHaveBeenCalled();
});

it("persists the first completed poll without a second network request", async () => {
  const { applyJobPoll, pollJob } = await import("../upload");
  const current = row({ state: "analyzing", clipId: mintClipId("clip") });
  rows.set(current.localId, current);
  api.fetchClipJob.mockResolvedValueOnce({ ok: true, data: { status: "completed", clipId: "clip" } })
    .mockResolvedValueOnce({ ok: false, error: { kind: "offline" } });
  const response = await pollJob("clip");
  expect((await applyJobPoll(current, response))?.state).toBe("ready");
  expect(api.fetchClipJob).toHaveBeenCalledOnce();
  await setOutboxOutcome(current.localId, "landed");
  await applyJobPoll(current, response);
  expect(rows.get(current.localId)?.outcome).toBe("landed");
  owner.userId = "another";
  expect(await applyJobPoll(current, response)).toBeNull();
});

describe("missing session recovery", () => {
  const original = { id: mintSessionId("gone"), startedAt: "2026-10-06T11:00:00Z",
    endedAt: null, spotLabel: "Park", focusTrick: null };
  const missing = () => row({ originalSession: original, sessionId: original.id,
    state: "failed_permanent", errorKind: "session_missing" });

  it("stops on a missing session and keeps all original metadata when explicitly unassigned", async () => {
    const { recoverClipSession } = await import("../recoverClipSession");
    api.initiateUpload.mockResolvedValueOnce({ ok: false, error: { kind: "client", status: 404 } });
    rows.set("local-1", row({ originalSession: original, sessionId: original.id }));
    expect(await runOutboxRow("local-1")).toMatchObject({ state: "failed_permanent", errorKind: "session_missing" });
    expect(await recoverClipSession("local-1", "unassigned")).toBe(true);
    expect(rows.get("local-1")).toMatchObject({ state: "pending", originalSession: original, sessionId: null, capturedAt: missing().capturedAt });
  });

  it("guards against account switches, stale sessions and moving accepted clips", async () => {
    const { recoverClipSession } = await import("../recoverClipSession");
    const { useSessionStore } = await import("../sessionStore");
    const id = mintSessionId("current");
    useSessionStore.setState({ session: { ...original, id } });
    rows.set("local-1", missing());
    owner.userId = "user-2";
    expect(await recoverClipSession("local-1", "restore")).toBe(false);
    owner.userId = "user-1";
    expect(await recoverClipSession("local-1", mintSessionId("stale"))).toBe(false);
    rows.set("local-1", { ...missing(), clipId: mintClipId("accepted") });
    expect(await recoverClipSession("local-1", id)).toBe(false);
    rows.set("local-1", missing());
    expect(await recoverClipSession("local-1", id)).toBe(true);
    expect(rows.get("local-1")?.sessionId).toBe(id);
    useSessionStore.getState().clearInMemory();
  });

  it("queues one recreated session at the original spot and time even on double tap", async () => {
    const { recoverClipSession } = await import("../recoverClipSession");
    const { pendingStarts } = await import("../sessionStarts");
    const { useSessionStore } = await import("../sessionStore");
    rows.set("local-1", missing());
    expect(await Promise.all([recoverClipSession("local-1", "restore"), recoverClipSession("local-1", "restore")])).toEqual([true, false]);
    const id = rows.get("local-1")?.sessionId;
    expect(id).not.toBe(original.id);
    expect(pendingStarts(owner.userId)).toContainEqual({ ...original, id });
    expect(useSessionStore.getState().pendingEnds.some((end) => end.sessionId === id)).toBe(true);
  });
});

it("shows observed transfer bytes without treating a partial PUT as complete on restart", async () => {
  rows.set("local-1", row({}));
  api.initiateUpload.mockResolvedValueOnce(initiated("progress"));
  const seen: number[] = [];
  const unsubscribe = useTransfers.subscribe((state) => {
    if (state["local-1"]) seen.push(state["local-1"].sent);
  });
  uploadAsync.mockResolvedValueOnce({ status: 503 });
  const failed = await runOutboxRow("local-1");
  unsubscribe();
  expect(seen).toEqual([1000]);
  expect(failed?.bytesUploaded).toBe(0);
  expect(useTransfers.getState()).toEqual({});
});

it("does not submit an unapproved take through a forged queue route", async () => {
  rows.set("local-1", row({ state: "review" }));
  expect((await runOutboxRow("local-1"))?.state).toBe("review");
  expect(api.initiateUpload).not.toHaveBeenCalled();
});

it("uses the original stable key when an initiation reply was lost", async () => {
  rows.set("local-1", row({ state: "presigning" }));
  api.initiateUpload.mockResolvedValueOnce({ ok: false, error: { kind: "offline" } })
    .mockResolvedValueOnce(initiated("clip-key"));
  api.completeUpload.mockResolvedValueOnce({ ok: true, data: {} });
  await runOutboxRow("local-1");
  await retryOutboxRow("local-1");
  expect(api.initiateUpload.mock.calls.map(([body]) => body.attemptKey)).toEqual(["local-1", "local-1"]);
  expect(api.completeUpload).toHaveBeenCalledOnce();
});

it("honors job Retry-After without resubmitting a completed upload", async () => {
  const now = Date.now();
  rows.set("local-1", row({ state: "analyzing", clipId: mintClipId("submitted") }));
  api.fetchClipJob.mockResolvedValueOnce({ ok: false, error: { kind: "rate_limited", status: 429, retryAfterSeconds: 90 } });
  const next = await runOutboxRow("local-1");
  expect(next?.state).toBe("analyzing");
  expect(Date.parse(next!.nextRetryAt!)).toBeGreaterThanOrEqual(now + 90_000);
  await runOutboxRow("local-1");
  expect(api.fetchClipJob).toHaveBeenCalledOnce();
  expect(api.completeUpload).not.toHaveBeenCalled();
});
