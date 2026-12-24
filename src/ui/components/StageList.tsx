import { Text, View } from "react-native";
import type { OutboxState } from "@/domain/models";
import { color, space, textStyle } from "../tokens";

export type AnalyzingStage = "UPLOADING" | "QUEUED" | "REVIEWING CLIP" | "READY" | "FAILED";

// A queue may precede upload or follow it. Only a confirmed upload earns a check.
export function StageList({ phase, state }: { phase: AnalyzingStage; state?: OutboxState }) {
  const uploaded =
    state === "uploaded" || state === "requesting_analysis" || state === "analyzing" || state === "ready";
  const ready = phase === "READY";
  const steps = [
    {
      label: uploaded ? "Upload complete" : phase === "UPLOADING" ? "Uploading video" : "Queued for upload",
      done: uploaded,
    },
    {
      label:
        phase === "REVIEWING CLIP"
          ? "Analyzing attempt"
          : ready
            ? "Analysis complete"
            : "Waiting for analysis",
      done: ready,
    },
    { label: ready ? "Review ready" : "Awaiting review", done: ready },
  ];
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: space.lg }}>
      {steps.map(({ label, done }) => (
        <View key={label} style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
          <View
            style={{
              width: 26,
              height: 26,
              borderRadius: 13,
              borderWidth: 2,
              borderColor: done ? color.orange : color.alum,
              backgroundColor: done ? color.orange : "transparent",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {done && <Text style={{ color: color.bg }}>✓</Text>}
          </View>
          <Text style={{ ...textStyle.instruction, color: color.textPrimary, flex: 1 }}>{label}</Text>
        </View>
      ))}
    </View>
  );
}
