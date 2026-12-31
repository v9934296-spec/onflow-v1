import { beforeEach, expect, it, vi } from "vitest";
import { prepareOwnedClip } from "../prepareClip";

const mocks = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock("expo-file-system", () => ({
  EncodingType: { Base64: "base64" },
  readAsStringAsync: mocks.read,
  writeAsStringAsync: mocks.write,
}));

beforeEach(() => vi.resetAllMocks());

it("never reads native-prepared clips into JS memory", async () => {
  const result = await prepareOwnedClip("file:///docs/clip.mp4", 80_000_000, {
    alreadyStripped: true,
  });
  expect(result).toEqual({ sizeBytes: 80_000_000, stripped: true });
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.write).not.toHaveBeenCalled();
});

it("still strips location from original (non-transcoded) clips", async () => {
  const box = (type: string, payload: string) => {
    const size = 8 + payload.length;
    return String.fromCharCode(0, 0, 0, size) + type + payload;
  };
  const payload = box("ftyp", "isom") + box("moov", box("udta", box("©xyz", "+37.7749-122.4194/")));
  mocks.read.mockResolvedValue(btoa(payload));
  mocks.write.mockResolvedValue(undefined);
  const result = await prepareOwnedClip("file:///docs/clip.mov", payload.length);
  expect(mocks.read).toHaveBeenCalledTimes(1);
  expect(result.stripped).toBe(true);
  const written = atob(mocks.write.mock.calls[0]![1]);
  expect(written).not.toContain("+37.7749-122.4194/");
});
