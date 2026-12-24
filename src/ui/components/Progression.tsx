import { useState } from "react";
import { Text, View, Pressable } from "react-native";
import { events, battleRows, breakthrough, compare, evidenceFor, readEvidence } from "@/domain/canvas";
import type { AnalysisResult, OutboxRow } from "@/domain/models";
import { CoachingCanvas } from "./CoachingCanvas";
import { FrameOfTruth } from "./FrameOfTruth";
import { MediaStage } from "./MediaStage";
import { SyncedReplay } from "./SyncedReplay";
import { OnFlowButton } from "./OnFlowButton";
import { color, space, textStyle } from "../tokens";

export function Progression({ result, row, rows, exists, onRetry, onFilm }: {
  result: AnalysisResult; row?: OutboxRow | null; rows: OutboxRow[];
  exists: boolean | null; onRetry: () => void; onFilm: () => void;
}) {
  const [status, setStatus] = useState<"loading" | "confirmed" | "failed">("loading");
  const [page, setPage] = useState(1);
  const evidence = readEvidence(result, row?.durationSeconds, row?.trick);
  const frame = exists && status !== "failed" && row?.state === "ready" ? evidence.frame : null;
  const read = frame ? evidence : readEvidence(result);
  const candidates = row?.trick && row.battleId
    ? battleRows(rows, row.ownerUserId, row.battleId, row.trick)
      .filter((r) => r.state === "ready" && Date.parse(r.capturedAt) < Date.parse(row.capturedAt)) : [];
  // Most recent prior, independent of change direction. Never cherry-pick an improvement.
  const prior = candidates.find((candidate) => candidate.localId === row?.baselineId);
  const shift = row ? compare(prior, row) : null;
  const canMeasure = shift?.verified && frame && status === "confirmed";
  const trophy = row && shift && (canMeasure || row.outcomeConfirmed && row.outcome === "landed")
    ? breakthrough(row, shift) : null;
  const stages = ["Film it", result.reviewUnavailable ? "Your clip" : read.tier === "unusable" ? "Reframe" : "Understand it", "Measure the shift", "Land it"];
  const unlocked = [true, true, !!canMeasure, !!trophy];
  const stage = unlocked[page] ? page : 1;
  const previous = prior && evidenceFor(prior);
  const failure = shift && !shift.verified ? shift.reason : "Both event frames need to be available to compare.";
  return <>
    <View style={{ backgroundColor: color.surface, paddingHorizontal: space.lg, paddingBottom: space.md }}>
      <View style={{ flexDirection: "row", gap: space.xs }}>
        {stages.map((name, i) => <Pressable accessibilityRole="button" key={name}
          accessibilityLabel={name} accessibilityState={{ selected: stage === i, disabled: !unlocked[i] }}
          disabled={!unlocked[i]} onPress={() => i === 0 ? onFilm() : setPage(i)}
          style={{ flex: 1, minHeight: 48, justifyContent: "center", gap: space.xs }}>
          <Text style={{ ...textStyle.mono, color: stage === i ? color.amber : color.alum }}>0{i + 1}</Text>
          <View style={{ height: 4, backgroundColor: stage === i ? color.amber : unlocked[i] ? color.textPrimary : color.hairlineHi }} />
        </Pressable>)}
      </View>
      <Text accessibilityRole="header" style={{ ...textStyle.slateSm, color: color.textPrimary }}>{stages[stage]}</Text>
    </View>
    {stage === 2 && shift?.verified && prior && row ? <>
      <SyncedReplay key={prior.localId + row.localId} previous={{ uri: prior.localUri, at: shift.a.at_ms }}
        current={{ uri: row.localUri, at: shift.b.at_ms }} />
      <CoachingCanvas item={shift.instrument} />
      {trophy && <OnFlowButton variant="ghost" label="Land it" onPress={() => setPage(3)} />}
    </> : stage === 3 && trophy ? <>
      <CoachingCanvas item={trophy} />
      <OnFlowButton variant="ghost" label="Back to the clip" onPress={() => setPage(1)} />
    </> : <>
      {frame && row ? <FrameOfTruth uri={row.localUri} at={frame.at_ms} onFrame={setStatus} />
        : <MediaStage uri={result.videoPlaybackUrl ?? row?.localUri ?? null} fileExists={exists} onRetry={onRetry} />}
      {status === "failed" && <OnFlowButton label="Retry frame" variant="secondary" onPress={onRetry} />}
      {(!frame || status === "confirmed") && <>
        {frame && <Text style={{ ...textStyle.mono, color: color.alum, paddingHorizontal: space.lg, paddingTop: space.md }}>
          VIDEO ANALYSIS   /   {events[frame.event][1].toUpperCase()}
        </Text>}
        <CoachingCanvas item={read.instrument} />
        {frame && <CoachingCanvas item={{ kind: "MicroDrillCard", event: frame.event }} />}
        {canMeasure ? <OnFlowButton label="Measure the shift" variant="secondary" onPress={() => setPage(2)} />
          : <View style={{ padding: space.lg, gap: space.sm }}>
            <Text style={{ ...textStyle.meta, color: color.alum }}>DELTASYNC   /   UNVERIFIED</Text>
            <Text style={{ ...textStyle.body, color: color.textSecondary }}>{failure}</Text>
            {previous && previous.tier !== "unusable" && <>
              <Text style={{ ...textStyle.meta, color: color.alum }}>PREVIOUS TRY</Text>
              <Text style={{ ...textStyle.body, color: color.textPrimary }}>
                {previous.frame ? events[previous.frame.event][2] :
                  previous.instrument.kind === "ObservationCard" ? previous.instrument.detail : null}
              </Text>
            </>}
          </View>}
        {trophy && <OnFlowButton variant="ghost" label="Land it" haptic onPress={() => setPage(3)} />}
      </>}
    </>}
  </>;
}
