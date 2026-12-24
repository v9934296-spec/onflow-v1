import * as FileSystem from "expo-file-system";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { selectBaseline } from "@/domain/delta";
import { color, space, textStyle } from "../tokens";
import { ClipStill } from "./ClipStill";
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
      <View style={{ flexDirection: "row", paddingHorizontal: space.lg, gap: space.md }}>
        {[pair.previous, pair.current].map((clip, i) => (
          <Pressable
            key={clip.localId}
            accessibilityRole="button"
            accessibilityState={{ selected: clip === row }}
            onPress={() => setPrevious(i === 0)}
            style={{
              flex: 1,
              alignItems: "center",
              gap: space.sm,
              minHeight: 48,
              padding: space.sm,
              backgroundColor: color.surface,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: row === clip ? color.orange : color.hairlineHi,
            }}
          >
            <ClipStill localId={clip.localId} size={96} />
            <Text style={{ ...textStyle.comparison, color: color.textPrimary }}>
              {i === 0 ? "Previous" : "Current"}
            </Text>
            <Text style={{ ...textStyle.label, color: color.alum }}>
              {new Date(clip.capturedAt).toLocaleDateString()}
            </Text>
          </Pressable>
        ))}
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
        <Text style={{ ...textStyle.comparison, color: color.orange }}>DeltaSync · Landing control</Text>
        {([true, false] as const).map((earlier) => {
          const item = earlier ? pair.before : pair.after;
          const time = earlier ? pair.previous.capturedAt : pair.current.capturedAt;
          return (
            <View key={item.clipId} style={{ gap: space.xs }}>
              <Text
                style={{ ...textStyle.evidence, color: previous === earlier ? color.orange : color.alum }}
              >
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
