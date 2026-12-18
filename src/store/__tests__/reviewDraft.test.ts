import { expect, it } from "vitest";
import { stageReview, reviewDraft, releaseReview } from "../reviewDraft";

it("only the originating account can use the exact native take", () => {
  const take = {
    uri: "file:///library/original.mp4", mediaKind: "imported" as const,
    durationSeconds: 5, sizeBytes: 1000, capturedAt: "2026-10-06T13:00:00Z",
  };
  const id = stageReview("a", take);
  expect(reviewDraft("forged", "a")).toBeNull();
  expect(reviewDraft(id, "b")).toBeNull();
  releaseReview(id, "b");
  expect(reviewDraft(id, "a")).toBe(take);
  releaseReview(id, "a");
  expect(reviewDraft(id, "a")).toBeNull();
});
