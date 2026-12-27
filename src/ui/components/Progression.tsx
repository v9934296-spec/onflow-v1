import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { readEvidence } from "@/domain/canvas";
import type { AnalysisResult, OutboxRow } from "@/domain/models";
import { CoachingCanvas } from "./CoachingCanvas";
import { FrameOfTruth } from "./FrameOfTruth";
import { MediaStage } from "./MediaStage";
import { OnFlowButton } from "./OnFlowButton";
import { color, space, textStyle } from "../tokens";

export function Progression({
  result,
  row,
  exists,
  onRetry,
  onMeasure,
  children,
}: {
  result: AnalysisResult;
  row?: OutboxRow;
  exists: boolean | null;
  onRetry: () => void;
  onMeasure?: () => void;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<"loading" | "confirmed" | "failed">("loading");
  const evidence = readEvidence(result, row?.durationSeconds, row?.trick);
  const frame = exists && !row?.mediaRemoved && status !== "failed" && row?.state === "ready" ? evidence.frame : null;
  const read = frame ? evidence : readEvidence(result);
  return (
    <>
      <View
        style={{
          marginHorizontal: space.lg,
          borderRadius: 12,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: color.hairlineHi,
        }}
      >
        {frame && row ? (
          <FrameOfTruth uri={row.localUri} at={frame.at_ms} onFrame={setStatus} />
        ) : (
          <MediaStage
            uri={exists && row ? row.localUri : (result.videoPlaybackUrl ?? (row?.mediaRemoved ? null : row?.localUri) ?? null)}
            fileExists={exists}
            accessibilityLabel={`${row?.trick?.canonicalName ?? "Attempt"} footage`}
            onRetry={onRetry}
          />
        )}
      </View>
      {status === "failed" && <OnFlowButton label="Retry frame" variant="secondary" onPress={onRetry} />}
      {children}
      {(!frame || status === "confirmed") && (
        <>
          <CoachingCanvas item={read.instrument} />
          {frame && <CoachingCanvas item={{ kind: "MicroDrillCard", event: frame.event }} />}
          {frame && onMeasure ? (
            <OnFlowButton
              label="Measure the shift →"
              style={{ marginHorizontal: space.lg, marginVertical: space.sm }}
              onPress={onMeasure}
            />
          ) : read.tier !== "unusable" ? (
            <Text style={{ ...textStyle.body, color: color.alum, padding: space.lg }}>
              To compare, film consecutive tries of the same trick and stance from the same camera position.
              Both clips need a clear view of the same phase.
            </Text>
          ) : null}
        </>
      )}
    </>
  );
}
