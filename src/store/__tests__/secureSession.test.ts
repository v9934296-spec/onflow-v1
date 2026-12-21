import { beforeEach, expect, it, vi } from "vitest";
import { clearSession, loadSession, saveSession } from "../secureSession";

const keys = vi.hoisted(() => new Map<string, string>());
const remove = vi.hoisted(() => vi.fn(async (key: string) => { keys.delete(key); }));
vi.mock("expo-secure-store", () => ({
  setItemAsync: async (key: string, value: string) => { keys.set(key, value); },
  getItemAsync: async (key: string) => keys.get(key) ?? null,
  deleteItemAsync: remove,
}));

beforeEach(() => {
  keys.clear();
  vi.clearAllMocks();
});

it.each(["token", "userId", "apple"])("retries a silent native failure deleting %s", async (field) => {
  await saveSession("old", "alpha", "subject");
  remove.mockImplementation(async (key) => {
    if (key !== "onflow.session." + field) keys.delete(key);
  });
  await expect(clearSession()).rejects.toThrow("removal was not confirmed");
  remove.mockReset();
  await clearSession();
  expect(keys.size).toBe(0);
  expect(await loadSession()).toBeNull();
});

it("never pairs a previous token with a different owner after silent deletion failure", async () => {
  await saveSession("old", "alpha", "subject");
  remove.mockResolvedValueOnce(undefined);
  await expect(saveSession("new", "beta")).rejects.toThrow("removal was not confirmed");
  expect(await loadSession()).toEqual({ userId: "alpha", token: "old" });
  expect(keys.get("onflow.session.apple")).toBe("subject");
});
