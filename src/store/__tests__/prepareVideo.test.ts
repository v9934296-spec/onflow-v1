import { beforeEach, expect, it, vi } from "vitest";
import { prepareVideo } from "../prepareVideo";
import { compressionContract } from "../../domain/compression";

const mocks = vi.hoisted(() => ({ encode: vi.fn(), info: vi.fn(), remove: vi.fn(), inspect: vi.fn() }));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => ({prepare: mocks.encode}) }));
vi.mock("expo-file-system", () => ({ getInfoAsync: mocks.info, deleteAsync: mocks.remove }));
vi.mock("../inspectVideo", () => ({ inspectVideo: mocks.inspect }));

const original = "file:///library/original.mov";
const first = "file:///tmp/onflow-abc.mp4";
const second = "file:///tmp/onflow-def.mp4";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.inspect.mockResolvedValue({ width: 720, height: 1080, duration: 8 });
  mocks.info.mockResolvedValue({ exists: true, size: 100 });
  mocks.remove.mockResolvedValue(undefined);
});

it("tries the lower bitrate only for an oversized derivative, then cleans both copies", async () => {
  mocks.encode.mockResolvedValueOnce({uri:first}).mockResolvedValueOnce({uri:second});
  mocks.info.mockResolvedValueOnce({exists:true, size:compressionContract.maxBytes+1});
  const result = await prepareVideo(original);
  expect(mocks.encode.mock.calls).toEqual([[original,6_000_000],[original,4_000_000]]);
  expect(result.uri).toBe(second);
  expect(mocks.remove).toHaveBeenCalledTimes(1);
  await result.cleanup();
  expect(mocks.remove.mock.calls.map(([uri]) => uri)).toEqual([first,second]);
});

it("never treats the library original as a removable derivative", async () => {
  mocks.encode.mockResolvedValue({uri:original});
  await expect(prepareVideo(original)).rejects.toThrow();
  expect(mocks.remove).not.toHaveBeenCalled();
});

it("refuses an invalid video and cleans the temporary file", async () => {
  mocks.encode.mockResolvedValue({uri:first});
  mocks.inspect.mockResolvedValue(null);
  await expect(prepareVideo(original)).rejects.toThrow();
  expect(mocks.remove).toHaveBeenCalledWith(first, {idempotent:true});
});
