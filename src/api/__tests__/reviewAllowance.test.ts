import { expect, it } from "vitest";
import { reviewAllowance } from "../billing";

it("counts bonus and monthly reviews and distinguishes unlimited from unknown", () => {
  const free = { tier: "free", bonus_analyses: 0, monthly_free_remaining: 0 };
  expect(reviewAllowance(free)).toBe(0);
  expect(reviewAllowance({ ...free, bonus_analyses: 2, monthly_free_remaining: 1 })).toBe(3);
  expect(reviewAllowance({ ...free, tier: "pro", monthly_free_remaining: null })).toBe("unlimited");
  expect(reviewAllowance({ ...free, monthly_free_remaining: null })).toBeNull();
  expect(reviewAllowance({ ...free, monthly_free_remaining: -1 })).toBeNull();
});
