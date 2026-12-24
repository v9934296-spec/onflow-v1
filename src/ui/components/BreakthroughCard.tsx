import { Text, View } from "react-native";
import { color, space, textStyle } from "../tokens";
import { StageLabel } from "./Canvas";

export function BreakthroughCard({ milestone, pending }: { milestone: string | null; pending: boolean }) {
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ backgroundColor: color.surface, padding: space.lg, gap: space.sm }}
    >
      <StageLabel>✓ Landed</StageLabel>
      <Text style={{ ...textStyle.coachingCue, color: color.textPrimary }}>Your call</Text>
      {pending && <Text style={{ ...textStyle.evidence, color: color.amber }}>Pending sync</Text>}
      {milestone && <Text accessibilityRole="header" style={{...textStyle.comparison,color:color.orange}}>Breakthrough</Text>}
      {milestone && <Text style={{ ...textStyle.instruction, color: color.textPrimary }}>{milestone}</Text>}
    </View>
  );
}
