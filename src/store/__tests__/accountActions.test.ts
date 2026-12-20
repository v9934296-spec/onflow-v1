import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTokenProvider } from "../../api/client";
import { requestAccountDeletion, requestAccountExport, loadActivity, stopClipRetention } from "../accountActions";

const auth = vi.hoisted(() => ({ userId: "owner", signOut: vi.fn() }));
const purge = vi.hoisted(() => vi.fn());
vi.mock("../authStore", () => ({ useAuthStore: { getState: () => auth } }));
vi.mock("../outbox", () => ({ purgeOutboxForUser: purge }));
vi.mock("../../api/config", () => ({
  isApiConfigured: () => true, getApiBaseUrl: () => "https://api.test",
}));

beforeEach(() => {
  vi.clearAllMocks();
  setTokenProvider(async () => "fixture");
});
afterEach(() => vi.unstubAllGlobals());

describe("account action receipts", () => {
  it.each([[200, '{"status":"queued"}'], [202, "<html>"], [202, '{"status":"other"}'] ] as const)(
    "preserves local media for an invalid deletion receipt %d %s", async (status, body) => {
      vi.stubGlobal("fetch", async () => new Response(body, { status }));
      expect((await requestAccountDeletion("owner")).ok).toBe(false);
      expect(purge).not.toHaveBeenCalled();
      expect(auth.signOut).not.toHaveBeenCalled();
    },
  );
  it("cleans only the acknowledged owner", async () => {
    const send = vi.fn(async () => new Response('{"status":"queued"}', { status: 202 }));
    vi.stubGlobal("fetch", send);
    expect((await requestAccountDeletion("other")).ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect((await requestAccountDeletion("owner")).ok).toBe(true);
    expect(purge).toHaveBeenCalledWith("owner");
    expect(auth.signOut).toHaveBeenCalledOnce();
  });
  it("keeps all valid export data and rejects another owner's export", async () => {
    const data = { user: { id: "owner", tier: "free" }, clips: [] };
    vi.stubGlobal("fetch", async () => Response.json(data));
    expect(await requestAccountExport()).toEqual({ ok: true, data });
    data.user.id = "other";
    expect((await requestAccountExport()).ok).toBe(false);
  });
});

it("checks the activity owner and rejects impossible manual counts", async () => {
  const profile = { user_id: "owner", email: "", tier: "pro", sessions: 2, attempts: 7, landed: 5, clip_retention_consent: false };
  vi.stubGlobal("fetch", async () => Response.json(profile));
  expect(await loadActivity("owner")).toEqual(profile);
  profile.landed = 8;
  await expect(loadActivity("owner")).rejects.toThrow();
  profile.landed = 2;
  profile.user_id = "other";
  await expect(loadActivity("owner")).rejects.toThrow();
});

it("only reports a confirmed retention opt-out for the active account", async () => {
  const send = vi.fn(async () => Response.json({ clip_retention_consent: false }));
  vi.stubGlobal("fetch", send);
  expect(await stopClipRetention("other")).toBe(false);
  expect(send).not.toHaveBeenCalled();
  expect(await stopClipRetention("owner")).toBe(true);
  expect(send).toHaveBeenCalledWith(expect.stringContaining("/auth/clip-retention"),
    expect.objectContaining({ method: "POST", body: '{"consent":false}' }));
  send.mockImplementationOnce(async () => Response.json({ clip_retention_consent: true }));
  expect(await stopClipRetention("owner")).toBe(false);
});
