import * as FileSystem from "expo-file-system";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import type { selectBaseline } from "@/domain/delta";
import { color, space, textStyle } from "../tokens";
import { StageLabel } from "./Canvas";
import { OnFlowButton } from "./OnFlowButton";
import { MediaStage } from "./MediaStage";

type Pair = NonNullable<ReturnType<typeof selectBaseline>>;

export function DeltaSync({ pair, close }: { pair: Pair; close: () => void }) {
  const [previous, setPrevious] = useState(true);
  const [retry, setRetry] = useState(0);
  const row = previous ? pair.previous : pair.current;
  const [file, setFile] = useState<{ uri: string; exists: boolean } | null>(null);
  useEffect(() => {
    let active = true;
    const uri = row.localUri;
    setFile(null);
    void FileSystem.getInfoAsync(uri)
      .then((info) => {
        if (active) setFile({ uri, exists: info.exists });
      })
      .catch(() => {
        if (active) setFile({ uri, exists: false });
      });
    return () => {
      active = false;
    };
  }, [row.localUri, retry]);
  const rated = pair.change !== "indeterminate";
  return (
    <View style={{ gap: space.md }}>
      <View style={{ paddingHorizontal: space.lg }}>
        <StageLabel>Measure the shift</StageLabel>
        <Text style={{ ...textStyle.comparison, color: color.textPrimary }}>Landing control</Text>
      </View>
      <MediaStage
        key={row.localId}
        uri={row.localUri}
        fileExists={file?.uri === row.localUri ? file.exists : null}
        accessibilityLabel={previous ? "Previous attempt" : "Current attempt"}
        playbackKey={retry}
        onRetry={() => setRetry((n) => n + 1)}
      />
      <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
        {([true, false] as const).map((earlier) => {
          const item = earlier ? pair.before : pair.after;
          const time = earlier ? pair.previous.capturedAt : pair.current.capturedAt;
          return (
            <View key={item.clipId} style={{ gap: space.xs }}>
              <Text style={{ ...textStyle.evidence, color: previous === earlier ? color.neon : color.alum }}>
                {earlier ? "Previous" : "Current"} · {new Date(time).toLocaleString()}
              </Text>
              <Text style={{ ...textStyle.instruction, color: color.textPrimary }}>{item.evidence}</Text>
            </View>
          );
        })}
        <Text style={{ ...textStyle.comparison, color: color.textPrimary }}>
          {rated
            ? `Review rating ${pair.change} · ${pair.before.rating} → ${pair.after.rating} / 10`
            : "Change in rating is indeterminate."}
        </Text>
        <Text style={{ ...textStyle.body, color: color.textSecondary }}>
          Ratings are estimates. These clips don’t establish a measured change in technique.
        </Text>
        <OnFlowButton
          label={previous ? "Play current" : "Play previous"}
          onPress={() => setPrevious((v) => !v)}
        />
        <OnFlowButton label="Back to coaching" variant="secondary" onPress={close} />
      </View>
    </View>
  );
}
