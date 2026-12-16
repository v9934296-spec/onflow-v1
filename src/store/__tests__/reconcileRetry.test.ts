import { afterEach, describe, expect, it, vi } from "vitest";
import type { OutboxRow } from "../../domain/models";

const state = vi.hoisted(() => ({
  offline: false,
  rows: [] as OutboxRow[],
  changed: undefined as (() => void) | undefined,
  restored: undefined as (() => void) | undefined,
}));

vi.mock("../sessionAttempts", () => ({}));
vi.mock("../sessionActions", () => ({}));
vi.mock("../upload", () => ({}));
vi.mock("../outbox", () => ({
  listRecoverable: async () => state.rows,
  subscribeOutboxChanges: (listener: () => void) => {
    state.changed = listener;
    return () => { state.changed = undefined; };
  },
}));
vi.mock("../net", () => ({
  isOffline: () => state.offline,
  subscribeNetworkRestored: (listener: () => void) => {
    state.restored = listener;
    return () => { state.restored = undefined; };
  },
}));

import { subscribeReconcileTriggers } from "../reconcile";

function failed(waitMs: number): OutboxRow {
  return {
    state: "failed_retryable", attemptCount: 1,
    nextRetryAt: new Date(Date.now() + waitMs).toISOString(),
  } as OutboxRow;
}

afterEach(() => {
  vi.useRealTimers();
  state.offline = false;
  state.rows = [];
});

describe("saved upload retry timer", () => {
  it("wakes after backoff if signal returns before the retry is due", async () => {
    vi.useFakeTimers();
    state.offline = true;
    state.rows = [failed(2_000)];
    const wake = vi.fn();
    const stop = subscribeReconcileTriggers("user-1", wake);
    await vi.advanceTimersByTimeAsync(500);
    expect(wake).not.toHaveBeenCalled();
    state.offline = false;
    state.restored?.();
    expect(wake).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_499);
    expect(wake).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(wake).toHaveBeenCalledTimes(2);
    stop();
  });

  it("schedules newly failed rows and cancels the wake when signed out", async () => {
    vi.useFakeTimers();
    const wake = vi.fn();
    const stop = subscribeReconcileTriggers("user-1", wake);
    state.rows = [failed(2_000)];
    state.changed?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    stop();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(wake).not.toHaveBeenCalled();
    expect(state.changed).toBeUndefined();
  });
});
