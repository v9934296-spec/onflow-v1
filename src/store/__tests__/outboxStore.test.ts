import { mapClipJob } from "../../domain/mappers/clipJob";
import { refreshCoaching } from "../outbox";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mintLocalId, mintUserId } from "../../domain/mappers/ids";
import type { OutboxRow } from "../../domain/models";
import { kv, kvKeys } from "../kv";
import {
  cancelOutbox,
  restoreAccountMedia,
  purgeOutboxForUser,
  sealAccountMedia,
  listOutboxForUser,
  getOutbox,
  listRecoverable,
  resetOutboxStoreForTests,
  upsertOutbox,
} from "../outbox";

function row(partial: Partial<OutboxRow> = {}): OutboxRow {
  return {
    schemaVersion: 1,
    localId: mintLocalId("local-1"),
    ownerUserId: mintUserId("user-1"),
    clipId: null,
    sessionId: null,
    state: "pending",
    mediaKind: "recorded",
    localUri: "file://clip.mp4",
    mimeType: "video/mp4",
    durationSeconds: 8,
    sizeBytes: 1000,
    capturedAt: "2026-08-01T12:00:00Z",
    bytesUploaded: null,
    attemptCount: 0,
    nextRetryAt: null,
    errorKind: null,
    ...partial,
  };
}

beforeEach(() => {
  kv.delete(kvKeys.outbox);
  resetOutboxStoreForTests();
});

describe("outbox store", () => {
  it("persists rows to kv and reloads on a fresh hydrate", async () => {
    const pending = row({ localId: mintLocalId("persist-me") });
    await upsertOutbox(pending);
    resetOutboxStoreForTests();
    expect(await getOutbox(pending.localId)).toEqual(pending);
  });

  it("drops corrupt kv payload instead of serving partial state", async () => {
    kv.set(kvKeys.outbox, "{not-json");
    resetOutboxStoreForTests();
    expect(await getOutbox("missing")).toBeNull();
    expect(kv.get(kvKeys.outbox)).toBeNull();
    expect(kv.get("onflow.recovery.outbox")).toBe("{not-json");
  });

  it("ignores rows with the wrong schema version on hydrate", async () => {
    kv.set(
      kvKeys.outbox,
      JSON.stringify([
        { schemaVersion: 99, localId: "bad", ownerUserId: "user-1", state: "pending" },
        row({ localId: mintLocalId("good") }),
      ]),
    );
    resetOutboxStoreForTests();
    expect(await getOutbox(mintLocalId("bad"))).toBeNull();
    expect(await getOutbox(mintLocalId("good"))).not.toBeNull();
  });

  it("lists only recoverable pipeline rows for a user", async () => {
    await upsertOutbox(row({ ownerUserId: mintUserId("u1"), state: "pending" }));
    await upsertOutbox(row({ localId: mintLocalId("ready"), ownerUserId: mintUserId("u1"), state: "ready" }));
    await upsertOutbox(row({ localId: mintLocalId("other"), ownerUserId: mintUserId("u2"), state: "uploading" }));
    const recoverable = await listRecoverable(mintUserId("u1"));
    expect(recoverable).toHaveLength(1);
    expect(recoverable[0]?.state).toBe("pending");
  });

  it("cancels a row without deleting the file reference fields", async () => {
    const initial = row();
    await upsertOutbox(initial);
    await cancelOutbox(initial.localId, initial.ownerUserId);
    const cancelled = await getOutbox(initial.localId);
    expect(cancelled?.state).toBe("cancelled");
    expect(cancelled?.localUri).toBe(initial.localUri);
  });

  it("discards just the selected, still recoverable clip for its owner", async () => {
    const selected = row();
    const other = row({ localId: mintLocalId("other") });
    const finished = row({ localId: mintLocalId("finished"), state: "ready" });
    for (const clip of [selected, other, finished]) await upsertOutbox(clip);
    await cancelOutbox(selected.localId, "another-account");
    expect(await getOutbox(selected.localId)).toEqual(selected);
    await cancelOutbox(selected.localId, selected.ownerUserId);
    await cancelOutbox(finished.localId, finished.ownerUserId);
    expect((await getOutbox(selected.localId))?.state).toBe("cancelled");
    expect(await getOutbox(other.localId)).toEqual(other);
    expect(await getOutbox(finished.localId)).toEqual(finished);
  });
});

const remove = vi.hoisted(() => vi.fn());
vi.mock("expo-file-system", () => ({ documentDirectory: "file:///docs/", deleteAsync: remove }));

it("restores a returning account and expires only verified app copies at 30 days", async () => {
  const original = row({ mediaKind: "imported", localUri: "file:///library/original.mp4" });
  const owned = row({ localId: mintLocalId("copy"), localUri: "file:///docs/onflow/queued-clips/copy.mp4" });
  const other = row({ localId: mintLocalId("other"), ownerUserId: mintUserId("other") });
  for (const r of [original, owned, other]) await upsertOutbox(r);
  sealAccountMedia("user-1", 0);
  resetOutboxStoreForTests();
  await restoreAccountMedia("other", 1);
  expect(await listOutboxForUser("user-1")).toEqual([]);
  await restoreAccountMedia("user-1", 2);
  expect(await listOutboxForUser("user-1")).toHaveLength(2);
  sealAccountMedia("user-1", 10);
  await restoreAccountMedia(null, 30 * 86400000 + 9);
  expect(remove).not.toHaveBeenCalled();
  await restoreAccountMedia(null, 30 * 86400000 + 10);
  expect(remove).toHaveBeenCalledOnce();
  expect(remove).toHaveBeenCalledWith(owned.localUri, { idempotent: true });
  expect(await getOutbox("copy")).toBeNull();
  expect(await getOutbox("other")).toEqual(other);
});

it("isolates a failed file purge and retries it without restoring deleted account data", async () => {
  remove.mockClear().mockRejectedValueOnce(new Error("busy"));
  for (const id of ["one", "two"]) {
    await upsertOutbox(row({ localId: mintLocalId(id), localUri: `file:///docs/onflow/queued-clips/${id}.mp4` }));
  }
  await upsertOutbox(row({ localUri: "file:///library/original.mp4" }));
  const other = row({ localId: mintLocalId("other"), ownerUserId: mintUserId("other") });
  await upsertOutbox(other);
  await expect(purgeOutboxForUser("user-1")).rejects.toThrow("deletion pending");
  resetOutboxStoreForTests();
  expect(remove).toHaveBeenCalledTimes(2);
  expect(await listOutboxForUser("user-1")).toEqual([]);
  expect((await getOutbox("one"))?.sealedUntil).toBe(0);
  expect(await getOutbox("two")).toBeNull();
  expect(await getOutbox("local-1")).toBeNull();
  await restoreAccountMedia("user-1");
  expect(await getOutbox("one")).toBeNull();
  expect(await getOutbox("other")).toEqual(other);
  expect(remove).toHaveBeenCalledTimes(3);
});

it("updates only owned evidence, drops withdrawn claims and preserves the confirmed call", async () => {
  const read = mapClipJob({job_id:"r",status:"completed",result:{review_readiness:"usable",
    quality_signals:{video_readable:true,motion_detected:true, mechanics_dimensions:[
      {name:"balance",evidence:"Weight shifts to the toes"}]}}});
  const saved = row({state:"ready", clipId:read.clipId, outcome:"landed"});
  await upsertOutbox(saved);
  refreshCoaching("different",saved.localId,read);
  expect((await getOutbox(saved.localId))?.coaching).toBeUndefined();
  refreshCoaching(saved.ownerUserId,saved.localId,{ ...read, videoPlaybackUrl: "https://example.com/signed", thumbnailUrl: "https://example.com/still" });
  resetOutboxStoreForTests();
  expect((await getOutbox(saved.localId))?.analysis).toMatchObject({clipId: read.clipId, videoPlaybackUrl: null, thumbnailUrl: null});
  expect((await getOutbox(saved.localId))?.coaching).toHaveLength(1);
  refreshCoaching(saved.ownerUserId,saved.localId,{...read,readiness:"insufficient"});
  expect(await getOutbox(saved.localId)).toMatchObject({outcome:"landed",coaching:[]});
});
