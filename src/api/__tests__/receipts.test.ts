import { describe, expect, it, vi } from "vitest";
import { completeUpload, fetchClipJob, fetchSessionAttempts, refreshUpload, syncAttempts } from "../endpoints";
import { mapAttempt } from "../../domain/mappers/records";

const send = vi.hoisted(() => vi.fn());
vi.mock("../client", () => ({ apiRequest: send }));

describe("resource identity and validation", () => {
  it("refuses a different upload or job ID even when the shape is valid", async () => {
    send.mockResolvedValueOnce({ ok: true, data: {
      clip_id: "wrong", upload_method: "PUT", upload_url: "https://test.invalid/put",
      storage_key: "key", upload_expires_at: "date",
    } });
    expect((await refreshUpload("expected")).ok).toBe(false);
    send.mockResolvedValueOnce({ ok: true, data: { id: "wrong", user_id: "a", upload_status: "analyzing" } });
    expect((await completeUpload("expected")).ok).toBe(false);
    send.mockResolvedValueOnce({ ok: true, data: { job_id: "wrong", status: "pending" } });
    expect((await fetchClipJob("expected")).ok).toBe(false);
  });

  it("requires exactly one decision for each submitted attempt", async () => {
    const attempt = mapAttempt({ id: "a", session_id: "s", trick_id: "t", canonical_name: "T",
      outcome: "missed", logged_at: "2026-09-01T00:00:00Z" });
    for (const accepted of [[], ["a", "a"], ["other"]]) {
      send.mockResolvedValueOnce({ ok: true, data: { accepted, rejected: [] } });
      expect((await syncAttempts([attempt])).ok).toBe(false);
    }
    send.mockResolvedValueOnce({ ok: true, data: { accepted: ["a"], rejected: [] } });
    expect((await syncAttempts([attempt])).ok).toBe(true);
    send.mockResolvedValueOnce({ ok: true, data: null });
    expect((await fetchSessionAttempts("s")).ok).toBe(false);
  });
});
