import { beforeEach, expect, it, vi } from "vitest";
import type { OutboxRow, OutboxState } from "../../domain/models";
import { mintLocalId, mintUserId } from "../../domain/mappers/ids";
import { getOutbox, resetOutboxStoreForTests, sealAccountMedia, upsertOutbox } from "../outbox";
import { cleanupVideos, deleteLocalVideo, inventory, retentionDays, setRetention } from "../videoStorage";
import { kv, kvKeys, kvUserKeys } from "../kv";

const auth = vi.hoisted(() => ({ userId: "owner" }));
const remove = vi.hoisted(() => vi.fn());
vi.mock("../authStore", () => ({ useAuthStore: { getState: () => auth } }));
vi.mock("expo-file-system", () => ({ documentDirectory: "file:///docs/", deleteAsync: remove,
  getInfoAsync: async () => ({exists:true, size:42, isDirectory:false}) }));

const now = Date.now();
const day = 86400000;

async function insert(id: string, state: OutboxState, extra: Partial<OutboxRow> = {}) {
  const row: OutboxRow = {
    localId:mintLocalId(id), ownerUserId:mintUserId("owner"), schemaVersion:1, state, sessionId:null, clipId:null,
    localUri:"file:///docs/onflow/queued-clips/" + id + ".mp4", mediaKind:"recorded", mimeType:"video/mp4",
    capturedAt:"2000-01-01T00:00:00Z", durationSeconds:1, sizeBytes:1, bytesUploaded:null, attemptCount:0,
    nextRetryAt:null, errorKind:null, completedAt:now - 8 * day, ...extra,
  };
  await upsertOutbox(row);
  return row;
}

beforeEach(() => {
  auth.userId = "owner";
  remove.mockReset();
  kv.delete(kvKeys.outbox);
  kv.delete(kvUserKeys.videoRetention("owner"));
  resetOutboxStoreForTests();
});

it("measures real byte counts and deletes one owned copy while preserving its record", async () => {
  const saved = await insert("done", "ready", {preparedCopy:true, outcome:"landed", outcomeConfirmed:true,
    localUri:"file:///docs/onflow/queued-clips/done-prepared.mp4"});
  await insert("other","ready",{ownerUserId:mintUserId("someone")});
  await insert("original","cancelled",{localUri:"file:///library/original.mov"});
  expect(await inventory("owner")).toEqual([{row:saved,bytes:42}]);
  expect(await deleteLocalVideo(saved)).toBe(true);
  resetOutboxStoreForTests();
  expect(await getOutbox("done")).toMatchObject({outcome:"landed",outcomeConfirmed:true,mediaRemoved:true});
  expect(await inventory("owner")).toEqual([]);
  expect(await deleteLocalVideo(saved)).toBe(false);
  expect(remove).toHaveBeenCalledExactlyOnceWith(saved.localUri, {idempotent:true});
});

it("requires opt-in and uses completion age while protecting unfinished and unowned media", async () => {
  const ready = await insert("ready","ready");
  const cancelled = await insert("cancelled","cancelled");
  await insert("legacy","ready",{completedAt:undefined});
  await insert("recent","ready",{completedAt:now - day});
  await insert("library","ready",{localUri:"file:///library/user.mp4"});
  await insert("foreign","ready",{ownerUserId:mintUserId("other")});
  for (const state of ["pending","review","analyzing","uploading","failed_permanent","failed_retryable"] as const) {
    expect(await deleteLocalVideo(await insert(state,state))).toBe(false);
  }
  await cleanupVideos("owner", now);
  expect(remove).not.toHaveBeenCalled();
  expect(setRetention("other", 7)).toBe(false);
  expect(setRetention("owner", 7)).toBe(true);
  expect(retentionDays("other")).toBe(0);
  await cleanupVideos("owner", now);
  await cleanupVideos("owner", now);
  expect(remove.mock.calls.map(([uri]) => uri)).toEqual([ready.localUri,cancelled.localUri]);
});

it("prevents stale deletes and retries failures without blocking the other files", async () => {
  const first = await insert("one","ready");
  await insert("two","cancelled");
  setRetention("owner", 7);
  remove.mockRejectedValueOnce(new Error("busy"));
  await expect(cleanupVideos("owner",now)).rejects.toThrow();
  expect((await getOutbox("one"))?.mediaRemoved).toBeFalsy();
  expect((await getOutbox("two"))?.mediaRemoved).toBe(true);
  auth.userId = "other";
  expect(await deleteLocalVideo(first)).toBe(false);
  auth.userId = "owner";
  await cleanupVideos("owner",now);
  const sealed = await insert("three","ready");
  sealAccountMedia("owner");
  expect(await deleteLocalVideo(sealed)).toBe(false);
  expect(remove).toHaveBeenCalledTimes(3);
});

it("won't clear a path shared with an upload or delete a stale reference", async () => {
  const ready = await insert("done","ready");
  await insert("pending","uploading",{localUri:ready.localUri});
  expect(await deleteLocalVideo(ready)).toBe(false);
  const before = await insert("old","ready");
  await upsertOutbox({...before, outcome:"missed"});
  expect(await deleteLocalVideo(before)).toBe(false);
  expect(remove).not.toHaveBeenCalled();
});

it("preserves an outcome receipt that arrives during a removal", async () => {
  const saved = await insert("receipt","ready");
  remove.mockImplementationOnce(async () => upsertOutbox({...saved, outcomeConfirmed:true, outcome:"landed"}));
  expect(await deleteLocalVideo(saved)).toBe(true);
  expect(await getOutbox(saved.localId)).toMatchObject({mediaRemoved:true, outcomeConfirmed:true, outcome:"landed"});
});
