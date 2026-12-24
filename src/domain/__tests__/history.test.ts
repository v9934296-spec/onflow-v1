import { milestone } from "../milestone";
import { selectBaseline } from "../delta";
import { battle } from "../battle";
import { expect, it } from "vitest";
import { groupByTrick, historyEntries } from "../history";
import { mintSessionId, mintClipId, mintLocalId, mintTrickId, mintUserId } from "../mappers/ids";
import type { ClipHistoryItem, OutboxRow } from "../models";

const receipt: ClipHistoryItem = {
  id: "receipt",
  session_id: null,
  trick_id: "kickflip",
  stance: "switch",
  direction: "backside",
  upload_status: "analyzed",
  duration_seconds: 5,
  created_at: "2026-10-05T00:00:00Z",
  captured_at: "2026-10-02T00:00:00Z",
};
const local: OutboxRow = {
  schemaVersion: 1,
  ownerUserId: mintUserId("owner"),
  localId: mintLocalId("take"),
  state: "ready",
  clipId: mintClipId("receipt"),
  sessionId: null,
  localUri: "file:///take.mp4",
  mediaKind: "recorded",
  mimeType: "video/mp4",
  sizeBytes: 100,
  capturedAt: "2026-10-03T12:00:00Z",
  durationSeconds: 5,
  bytesUploaded: 100,
  attemptCount: 0,
  nextRetryAt: null,
  errorKind: null,
  outcome: "missed",
  trick: {
    trickId: mintTrickId("kickflip"),
    canonicalName: "Kickflip",
    stance: "Switch",
    direction: "Backside",
  },
};

it("merges server pages by identity and keeps the manual call and local route", () => {
  const entries = historyEntries(
    [local],
    [receipt, receipt, { ...receipt, id: "old" }],
    [],
    new Set(["receipt"]),
  );
  expect(entries.map((item) => item.id)).toEqual(["receipt", "old"]);
  expect(entries[0]).toMatchObject({ unread: false, href: "/result?clipId=receipt&localId=take" });
  expect(entries[0]?.details).toContain("missed");
  expect(entries[0]?.call).toBe("missed");
  expect(entries[1]?.unread).toBe(true);
  expect(groupByTrick(entries)).toHaveLength(1);
});

it("filters sealed and cancelled media and never opens an unprocessed account clip", () => {
  const rows = historyEntries(
    [
      { ...local, sealedUntil: 20 },
      { ...local, state: "cancelled" },
    ],
    [{ ...receipt, upload_status: "pending" }],
    [],
    new Set(),
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ href: null, unread: false, at: receipt.captured_at });
});

it("restores the latest eligible battle cue, scoped to owner, session, trick and stance", () => {
  const item = {
    clipId: "receipt",
    target: "balance" as const,
    limited: false,
    evidence: "Weight shifts",
    cue: "Center your weight",
    drill: null,
  };
  const a = {
    ...local,
    sessionId: mintSessionId("s"),
    battleId: mintSessionId("s"),
    outcomeConfirmed: true,
    coaching: [item],
  };
  const newer = { ...a, localId: mintLocalId("later"), capturedAt: "2026-10-04T00:00:00Z", coaching: [] };
  const read = (rows: OutboxRow[]) => battle(rows, "owner", "s", local.trick!);
  expect(read([a]).cue).toBeNull(); // A legacy cue alone cannot validate a frame.
  expect(read([newer, a]).cue).toBeNull();
  expect(read([{ ...newer, state: "analyzing", outcome: null }, a])).toEqual({
    count: 2,
    makes: 0,
    misses: 1,
    pending: ["later"],
    cue: null,
  });
  expect(
    read([
      { ...a, ownerUserId: mintUserId("other") },
      { ...a, sessionId: null },
      { ...a, trick: { ...a.trick!, stance: "Regular" } },
      { ...a, sealedUntil: 1 },
      { ...a, state: "cancelled" },
    ]).count,
  ).toBe(0);
  expect(read([{ ...a, clipId: mintClipId("wrong") }]).cue).toBeNull();
});

it("keeps pending and failed clips without recycling an old observation", () => {
  const coaching = [
    {
      clipId: "receipt",
      target: "timing" as const,
      limited: true,
      evidence: "Tail touches first",
      cue: null,
      drill: null,
    },
  ];
  const tape = (rows: OutboxRow[]) => historyEntries(rows, [], [], new Set());
  expect(tape([])).toEqual([]);
  expect(tape([{ ...local, coaching, outcome: "landed" }])[0]).toMatchObject({
    observation: "Limited · timing · Tail touches first",
    details: expect.stringContaining("landed"),
    call: "landed",
  });
  for (const state of ["pending", "failed_permanent", "failed_retryable"] as const) {
    const entry = tape([{ ...local, state, coaching }])[0];
    expect(entry?.href).toContain("/analyzing");
    expect(entry?.observation).toBeUndefined();
  }
});

it("never compares historical ratings tagged only with a provider", () => {
  const sessionId = mintSessionId("s");
  function take(id: string, day: number, rating: number) {
    return {
      ...local,
      sessionId,
      battleId: sessionId,
      captureTimeKnown: true,
      localId: mintLocalId(id),
      clipId: mintClipId(id),
      capturedAt: `2026-01-0${day}T00:00:00Z`,
      coaching: [
        {
          clipId: id,
          limited: false,
          target: "landing_control" as const,
          evidence: "Foot touches down",
          cue: null,
          drill: null,
          rating,
          model: "gemini",
        },
      ],
    };
  }
  const first = take("a", 1, 4);
  for (const score of [2, 4, 8]) {
    const second = { ...take("b", 2, score), baselineId: first.localId };
    expect(selectBaseline([first], second)).toBeNull();
  }
});

it("opens unapproved takes for review without counting a submitted attempt", () => {
  const draft = {
    ...local,
    state: "review" as const,
    outcome: null,
    clipId: null,
    sessionId: mintSessionId("s"),
  };
  expect(historyEntries([draft], [], [], new Set())[0]?.href).toBe("/review?take=take");
  expect(battle([draft], "owner", "s", local.trick!).count).toBe(0);
});

it("qualifies a first recorded make without assuming an earlier miss or mechanical improvement", () => {
  const made = {
    ...local,
    outcomeConfirmed: true,
    captureTimeKnown: true,
    battleId: mintSessionId("s"),
    sessionId: mintSessionId("s"),
    outcome: "landed" as const,
  };
  const older = { ...made, localId: mintLocalId("earlier"), capturedAt: "2026-01-01T00:00:00Z" };
  expect(milestone({ ...made, outcomeConfirmed: false }, [made], "landed", false)).toBeNull();
  expect(milestone({ ...made, captureTimeKnown: false }, [made], "landed", false)).toBeNull();
  expect(milestone(made, [made], "landed", false)).toContain("First recorded make");
  expect(milestone(made, [older], "landed", false)).toBeNull();
  expect(milestone(made, [{ ...older, ownerUserId: mintUserId("other") }], "landed", false)).toBeTruthy();
  expect(milestone(made, [], "landed", true)).toBeNull();
  expect(milestone(made, [], "missed", false)).toBeNull();
  expect(milestone({ ...made, outcome: null }, [], "landed", false)).toBeNull();
});
