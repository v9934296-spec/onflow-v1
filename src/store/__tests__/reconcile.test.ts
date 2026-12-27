import { expect, it, vi } from "vitest";
import { reconcileOwnedWork, subscribeReconcileTriggers } from "../reconcile";

const state = vi.hoisted(() => ({
  owner: "a",
  app: { currentState: "active" },
  attempts: { userId: null as string | null, load: vi.fn(), flush: vi.fn() },
  drain: vi.fn(async () => {}),
  end: vi.fn(),
}));
vi.mock("react-native", () => ({ AppState: state.app }));
vi.mock("../authStore", () => ({ useAuthStore: { getState: () => ({ userId: state.owner }) } }));
vi.mock("../sessionAttempts", () => ({ useSessionAttemptsStore: { getState: () => state.attempts } }));
vi.mock("../sessionStarts", () => ({ pendingStarts: () => [] }));
vi.mock("../sessionActions", () => ({ retryPendingSessionEnd: state.end }));
vi.mock("../upload", () => ({ drainRecoverable: state.drain }));
vi.mock("../videoStorage", () => ({ cleanupVideos: vi.fn(async () => undefined) }));
vi.mock("../crashReporting", () => ({ flushCrashReports: vi.fn(async () => undefined) }));
vi.mock("../net", () => ({ subscribeNetworkRestored: () => () => undefined, isOffline: () => false }));

it("restores calls on camera-first startup, then respects account changes during drain", async () => {
  await reconcileOwnedWork("a");
  expect(state.attempts.load).toHaveBeenCalledWith("a", null);
  state.attempts.userId = "a";
  await reconcileOwnedWork("a");
  expect(state.attempts.flush).toHaveBeenCalledTimes(1);
  state.drain.mockImplementationOnce(async () => {
    state.owner = "b";
  });
  await reconcileOwnedWork("a");
  expect(state.attempts.flush).toHaveBeenCalledTimes(1);
  expect(state.end).toHaveBeenCalledTimes(2);
});

it("drains due clips only in the foreground and stops on unsubscribe", async () => {
  vi.useFakeTimers();
  state.drain.mockClear();
  state.owner = "a";
  state.app.currentState = "background";
  const stop = subscribeReconcileTriggers(vi.fn());
  try {
    await vi.advanceTimersByTimeAsync(8000);
    expect(state.drain).not.toHaveBeenCalled();
    state.app.currentState = "active";
    await vi.advanceTimersByTimeAsync(8000);
    expect(state.drain).toHaveBeenCalledWith("a");
    stop();
    await vi.advanceTimersByTimeAsync(8000);
    expect(state.drain).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
