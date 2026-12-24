import { expect, it, vi } from "vitest";
import { mintSessionId, mintTrickId } from "../../domain/mappers/ids";
import { getDraft, getOutbox, listRecoverable, resetOutboxStoreForTests } from "../outbox";
import { stageReview, discardDraft } from "../reviewDraft";
import { enqueueClip } from "../enqueueClip";
const owner = vi.hoisted(() => ({ userId: "a" }));
const run = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../authStore", () => ({ useAuthStore: { getState: () => owner } }));
vi.mock("../upload", () => ({ runOutboxRow: run }));
vi.mock("../ownedMedia", () => ({ persistOwnedClip: async (_uri: string, id: string) => "file:///docs/onflow/queued-clips/" + id + ".mp4" }));
vi.mock("expo-file-system", () => ({ documentDirectory: "file:///docs/", deleteAsync: vi.fn() }));

const session = { id: mintSessionId("s"), startedAt: "2026-10-06T12:00:00Z", endedAt: null, spotLabel: null, focusTrick: null };
const trick = { trickId: mintTrickId("ollie"), canonicalName: "Ollie", stance: "Regular", direction: null };
const take = { uri: "file:///library/original.mp4", mediaKind: "imported" as const,
  durationSeconds: 5, sizeBytes: 1000, capturedAt: "2026-10-06T13:00:00Z" };

it("survives a restart without uploading or losing the original battle and trick", async () => {
  const id = await stageReview("a", take, session, trick);
  resetOutboxStoreForTests();
  expect(getDraft("forged", "a")).toBeNull();
  expect(getDraft(id!, "b")).toBeNull();
  const draft = getDraft(id!, "a")!;
  expect(draft).toMatchObject({ battleId: session.id, trick, captureTimeKnown: false });
  expect(draft.localUri).not.toBe(take.uri);
  expect(await listRecoverable("a")).toEqual([]);
  expect(await enqueueClip(draft, { kind: "original", takeId: "another" })).toBeNull();
  owner.userId = "b";
  await discardDraft(draft);
  expect(await enqueueClip(draft, { kind: "original", takeId: id! })).toBeNull();
  owner.userId = "a";
  expect(run).not.toHaveBeenCalled();
  expect(await enqueueClip(draft, { kind: "original", takeId: id! })).toBe(id);
  expect(await enqueueClip(draft, { kind: "original", takeId: id! })).toBeNull();
  expect(run).toHaveBeenCalledOnce();
  resetOutboxStoreForTests();
  expect(await getOutbox(id!)).toMatchObject({ state: "pending", sessionId: session.id, trick });
});

it("discards only the owned copy and never makes a discarded take eligible", async () => {
  const id = await stageReview("a", take, session, trick);
  const draft = getDraft(id!, "a")!;
  await discardDraft(draft);
  expect(getDraft(id!, "a")).toBeNull();
  expect(await getOutbox(id!)).toMatchObject({ state: "cancelled" });
  expect((await import("expo-file-system")).deleteAsync).toHaveBeenCalledWith(draft.localUri, { idempotent: true });
});

it("pins a real offline predecessor, even when an older import arrives later", async () => {
  async function add(time: string) {
    const id = await stageReview("a", { ...take, capturedAt: time, mediaKind: "recorded" }, session, trick);
    const draft = getDraft(id!, "a")!;
    await enqueueClip(draft, { kind: "original", takeId: id! });
    return id!;
  }
  const first = await add("2026-10-06T13:12:00Z");
  const next = await add("2026-10-06T13:14:00Z");
  await add("2026-10-06T13:13:00Z");
  resetOutboxStoreForTests();
  expect((await getOutbox(next))?.baselineId).toBe(first);
});
