import { expect, it, vi } from "vitest";
import { recordOutcome } from "../attempts";

const state = vi.hoisted(() => ({
  owner: "a", save: vi.fn(), write: vi.fn(),
  row: {
    sealedUntil: undefined as number | undefined,
    ownerUserId: "a", sessionId: "original", localId: "take", clipId: "receipt",
    capturedAt: "2026-10-01T12:00:00Z", state: "ready",
    trick: { trickId: "kickflip", canonicalName: "Kickflip" },
  },
}));
vi.mock("../authStore", () => ({ useAuthStore: { getState: () => ({ userId: state.owner }) } }));
vi.mock("../outbox", () => ({ getOutbox: async () => state.row, upsertOutbox: state.write }));
vi.mock("../sessionAttempts", () => ({
  useSessionAttemptsStore: { getState: () => ({ record: state.save, queue: [] }) },
}));

it("requires the owned receipt and replays the original call with stable identity", async () => {
  expect(await recordOutcome("landed", "take", "other")).toBe("unavailable");
  state.owner = "b";
  expect(await recordOutcome("landed", "take", "receipt")).toBe("unavailable");
  expect(state.save).not.toHaveBeenCalled();
  state.owner = "a";
  state.save.mockResolvedValue(true);
  expect(await recordOutcome("missed", "take", "receipt")).toBe("saved");
  expect(state.save).toHaveBeenCalledWith("a", {
    id: "clip-take", trickId: "kickflip", canonicalName: "Kickflip", sessionId: "original",
    loggedAt: state.row.capturedAt, outcome: "missed",
  });
  expect(state.write).toHaveBeenCalledWith({ ...state.row, outcome: "missed" });
});

it("refuses to log an outcome against a clip pending permanent deletion", async () => {
  state.row.sealedUntil = 0;
  state.save.mockClear();
  try {
    expect(await recordOutcome("landed", "take", "receipt")).toBe("unavailable");
    expect(state.save).not.toHaveBeenCalled();
  } finally {
    state.row.sealedUntil = undefined;
  }
});
