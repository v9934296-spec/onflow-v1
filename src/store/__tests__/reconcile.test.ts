import { expect, it, vi } from "vitest";
import { reconcileOwnedWork } from "../reconcile";

const state = vi.hoisted(() => ({
  owner: "a",
  attempts: { userId: null as string | null, load: vi.fn(), flush: vi.fn() },
  drain: vi.fn(),
  end: vi.fn(),
}));
vi.mock("../authStore", () => ({ useAuthStore: { getState: () => ({ userId: state.owner }) } }));
vi.mock("../sessionAttempts", () => ({ useSessionAttemptsStore: { getState: () => state.attempts } }));
vi.mock("../sessionStarts", () => ({ pendingStarts: () => [] }));
vi.mock("../sessionActions", () => ({ retryPendingSessionEnd: state.end }));
vi.mock("../upload", () => ({ drainRecoverable: state.drain }));
vi.mock("../net", () => ({ subscribeNetworkRestored: vi.fn() }));

it("restores calls on camera-first startup, then respects account changes during drain", async () => {
  await reconcileOwnedWork("a");
  expect(state.attempts.load).toHaveBeenCalledWith("a", null);
  state.attempts.userId = "a";
  await reconcileOwnedWork("a");
  expect(state.attempts.flush).toHaveBeenCalledTimes(1);
  state.drain.mockImplementationOnce(() => {
    state.owner = "b";
  });
  await reconcileOwnedWork("a");
  expect(state.attempts.flush).toHaveBeenCalledTimes(1);
  expect(state.end).toHaveBeenCalledTimes(2);
});
