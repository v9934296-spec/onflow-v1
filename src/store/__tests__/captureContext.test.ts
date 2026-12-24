import { expect, it, vi } from "vitest";
import { mintSessionId, mintTrickId } from "../../domain/mappers/ids";
import { enqueueClip } from "../enqueueClip";
import { getOutbox, resetOutboxStoreForTests } from "../outbox";

vi.mock("../authStore", () => ({ useAuthStore: { getState: () => ({ userId: "owner" }) } }));
vi.mock("../upload", () => ({ runOutboxRow: async () => null }));
vi.mock("../ownedMedia", () => ({ persistOwnedClip: async () => "file:///documents/owned.mov" }));

it("restores the filmed context without consulting the active trick on enqueue", async () => {
  const session = {
    id: mintSessionId("old"),
    startedAt: "2026-01-01T00:00:00Z",
    endedAt: null,
    spotLabel: null,
    focusTrick: null,
  };
  const trick = { trickId: mintTrickId("flip"), canonicalName: "Flip", stance: "Switch", direction: null };
  const id = await enqueueClip({
    trick,
    session,
    mediaKind: "recorded",
    uri: "file:///cache/take.mov",
    mimeType: "video/quicktime",
    sizeBytes: 5000,
    capturedAt: session.startedAt,
    durationSeconds: 3,
  });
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
