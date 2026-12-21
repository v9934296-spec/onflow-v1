import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapClipJob } from "../../domain/mappers/clipJob";
import { mintAttemptId, mintSessionId, mintTrickId } from "../../domain/mappers/ids";
import { ok, fail } from "../../api/types";
import * as api from "../../api/endpoints";
import { kv, kvUserKeys } from "../kv";
import { clipPage, loadReview, sessionLog, sessionPage } from "../history";
import { clearOfflineHistory, savedClips, savedRecap, savedReview, savedSessions, saveReview } from "../offlineHistory";

const account = vi.hoisted(() => ({ userId: "alpha" }));
vi.mock("../authStore", () => ({ useAuthStore: { getState: () => account } }));

const review = (id = "clip") => mapClipJob({
  job_id: id, status: "completed",
  result: {
    review_readiness: "usable", review_summary: "Level out the board.", landed: "unclear",
    normalized_review: { score: 8, model: "provider" },
    quality_signals: { video_readable: true, mechanics_dimensions: [{ name: "Pop", score: 6 }] },
    video_playback_url: "https://example.test/secret-playback", thumbnail_url: "https://example.test/secret-image",
  },
});

beforeEach(() => {
  account.userId = "alpha";
  clearOfflineHistory("alpha");
  clearOfflineHistory("beta");
});
afterEach(() => vi.restoreAllMocks());

describe("offline feedback", () => {
  it("opens a completed read without a network call and refreshes after reconnect", async () => {
    const fetch = vi.spyOn(api, "fetchClipJob").mockResolvedValue(ok(review()));
    await loadReview("alpha", "clip", false);
    const raw = kv.get(kvUserKeys.history("alpha", "reviews"));
    expect(raw).not.toMatch(/secret-|https:|provider/);
    expect(await loadReview("alpha", "clip", true)).toMatchObject({
      saved: true, poll: { ok: true, data: {
        score: 8, reviewSummary: "Level out the board.", videoPlaybackUrl: null, thumbnailUrl: null,
        mechanics: [{ name: "Pop", score: 6 }],
      } },
    });
    expect(fetch).toHaveBeenCalledOnce();
    fetch.mockResolvedValue(ok({ ...review(), reviewSummary: "Updated." }));
    expect(await loadReview("alpha", "clip", false)).toMatchObject({
      saved: false, poll: { data: { reviewSummary: "Updated.", videoPlaybackUrl: review().videoPlaybackUrl } },
    });
    expect(savedReview("alpha", "clip")?.reviewSummary).toBe("Updated.");
  });

  it("never fabricates a score from insufficient evidence or saves a pending review", () => {
    saveReview("alpha", { ...review(), readiness: "insufficient" });
    expect(savedReview("alpha", "clip")).toMatchObject({ score: null, engineLanded: null, mechanics: [] });
    saveReview("alpha", { ...review("later"), status: "pending" });
    expect(savedReview("alpha", "later")).toBeNull();
  });

  it("uses saved data on transport loss only and removes a missing review", async () => {
    saveReview("alpha", review());
    vi.spyOn(api, "fetchClipJob").mockResolvedValueOnce(fail({ kind: "offline" }))
      .mockResolvedValueOnce(fail({ kind: "contract" }))
      .mockResolvedValueOnce(fail({ kind: "client", status: 404 }));
    expect((await loadReview("alpha", "clip", false)).saved).toBe(true);
    expect((await loadReview("alpha", "clip", false)).poll.ok).toBe(false);
    expect((await loadReview("alpha", "clip", false)).poll.ok).toBe(false);
    expect(savedReview("alpha", "clip")).toBeNull();
  });

  it("rejects late responses and cross-account snapshots", async () => {
    saveReview("alpha", review());
    vi.spyOn(api, "fetchClipJob").mockResolvedValueOnce(ok(review("other")));
    const request = loadReview("alpha", "other", false);
    account.userId = "beta";
    expect((await request).poll.ok).toBe(false);
    kv.set(kvUserKeys.history("beta", "reviews"), kv.get(kvUserKeys.history("alpha", "reviews"))!);
    expect(savedReview("beta", "clip")).toBeNull();
    expect(savedReview("alpha", "clip")).toBeNull();
    account.userId = "alpha";
    expect(savedReview("alpha", "other")).toBeNull();
    expect(savedReview("alpha", "clip")).not.toBeNull();
  });

  it("limits snapshots and tolerates corrupt data and full disks", async () => {
    for (let index = 0; index < 21; index++) saveReview("alpha", review(String(index)));
    expect(savedReview("alpha", "0")).toBeNull();
    expect(savedReview("alpha", "1")).not.toBeNull();
    kv.set(kvUserKeys.history("alpha", "reviews"), "{");
    expect(savedReview("alpha", "1")).toBeNull();
    vi.spyOn(kv, "set").mockImplementationOnce(() => { throw new Error("disk full"); });
    vi.spyOn(api, "fetchClipJob").mockResolvedValueOnce(ok(review()));
    expect((await loadReview("alpha", "clip", false)).poll.ok).toBe(true);
    expect(savedReview("alpha", "clip")).toBeNull();
  });
});

it("keeps the first pages and opened recaps without persisting server cursors", async () => {
  const id = mintSessionId("session");
  const startedAt = "2026-12-01T08:00:00Z";
  const session = { id, startedAt, endedAt: null, spotLabel: null, focusTrick: null, clips: 1, attempts: 1, tricks: [] };
  const clip = { id: "clip", session_id: id, trick_id: "ollie", stance: null, duration_seconds: 6,
    upload_status: "analyzed", created_at: startedAt };
  const attempt = { id: mintAttemptId("one"), sessionId: id, trickId: mintTrickId("ollie"),
    canonicalName: "Ollie", loggedAt: startedAt, outcome: "missed" as const };
  vi.spyOn(api, "fetchClipHistory").mockResolvedValueOnce(ok({ items: [clip], cursor: "opaque" }))
    .mockResolvedValueOnce(ok({ items: [], cursor: null }));
  vi.spyOn(api, "fetchSessionHistory").mockResolvedValueOnce(ok({ items: [session], cursor: null }));
  vi.spyOn(api, "fetchSessionAttempts").mockResolvedValueOnce(ok([attempt]));
  await clipPage("alpha", null);
  await clipPage("alpha", "opaque");
  await sessionPage("alpha", null);
  await sessionLog("alpha", id);
  expect(savedClips.read("alpha")).toEqual([clip]);
  expect(kv.get(kvUserKeys.history("alpha", "clips"))).not.toContain("opaque");
  expect(savedSessions.read("alpha")).toEqual([session]);
  expect(savedRecap("alpha", id)).toEqual([attempt]);
  expect(savedRecap("alpha", "other")).toBeUndefined();
  clearOfflineHistory("alpha");
  expect(savedClips.read("alpha")).toBeUndefined();
  expect(savedSessions.read("alpha")).toBeUndefined();
  expect(savedRecap("alpha", id)).toBeUndefined();
});
