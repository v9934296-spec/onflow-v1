import { expect, it, vi } from "vitest";
import { mintSessionId, mintTrickId } from "../../domain/mappers/ids";
import { enqueueClip } from "../enqueueClip";
import { stageReview } from "../reviewDraft";
import { getDraft, getOutbox, resetOutboxStoreForTests } from "../outbox";

vi.mock("../authStore", () => ({ useAuthStore: { getState: () => ({ userId: "owner" }) } }));
vi.mock("../upload", () => ({ runOutboxRow: async () => null }));
vi.mock("../ownedMedia", () => ({ persistOwnedClip: async () => "file:///documents/owned.mov" }));
// Native file IO is unavailable in the node test; keep the real preparation and queue path.
vi.mock("expo-file-system", () => ({ EncodingType: { Base64: "base64" }, readAsStringAsync: async () => btoa("x".repeat(5000)) }));

it("restores the filmed context without consulting the active trick on enqueue", async () => {
  const session = {
    id: mintSessionId("old"),
    startedAt: "2026-01-01T00:00:00Z",
    endedAt: null,
    spotLabel: null,
    focusTrick: null,
  };
  const trick = { trickId: mintTrickId("flip"), canonicalName: "Flip", stance: "Switch", direction: null };
  const draftId = await stageReview("owner", {
    mediaKind: "recorded",
    uri: "file:///cache/take.mov",
    sizeBytes: 5000,
    capturedAt: session.startedAt,
    durationSeconds: 3,
  }, session, trick);
  resetOutboxStoreForTests();
  const draft = getDraft(draftId!, "owner")!;
  expect(draft).toMatchObject({ state: "review", trick, originalSession: session });
  const id = await enqueueClip(draft, { kind: "original", takeId: draftId! });
  expect(id).toBeTruthy();
  resetOutboxStoreForTests();
  expect(await getOutbox(id!)).toMatchObject({
    trick,
    sessionId: "old",
    originalSession: session,
    ownerUserId: "owner",
    localId: id,
    state: "pending",
    localUri: "file:///documents/owned.mov",
  });
});
