import { expect, it, vi } from "vitest";
import { checkGhost, posesMatch } from "../ghost";
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));

it("requires two comparable torso positions, scale and orientation", async () => {
  const p = { aspect: 0.56, rootX: 0.5, rootY: 0.4, neckX: 0.45, neckY: 0.7 };
  expect(posesMatch(p, { ...p, neckY: 0.701 })).toBe(true);
  for (const diff of [{ aspect: 1.78 }, { neckY: 0.9 }, { rootX: 0.2, neckX: 0.15 },
    { rootX: NaN }, { rootY: undefined }, { rootY: 0.69 }]) expect(posesMatch(p, { ...p, ...diff })).toBe(false);
  expect(await checkGhost("a", 1, "b", 2)).toBe(false);
});
