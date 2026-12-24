import { expect, it, vi } from "vitest";
import { stopUploads, trackUpload } from "../nativeTransfers";

it("stops only a matching live PUT and bounds a stuck transfer", () => {
  vi.useFakeTimers();
  const stop = vi.fn(async () => undefined);
  const other = vi.fn(async () => undefined);
  const release = trackUpload("1", "a", { cancelAsync: stop });
  const finish = trackUpload("2", "b", { cancelAsync: other });
  try {
    stopUploads("a", "2");
    expect(other).not.toHaveBeenCalled();
    stopUploads("a");
    expect(stop).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
    vi.advanceTimersByTime(180000);
    expect(other).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
  } finally {
    release(); finish(); vi.useRealTimers();
  }
});
