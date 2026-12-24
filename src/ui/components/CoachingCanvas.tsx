import { Text, View } from "react-native";
import { observations, recoveryReason } from "@/domain/coaching";
import type { AnalysisResult } from "@/domain/models";
import { color, space, textStyle } from "../tokens";
import { AttemptRead } from "./AttemptRead";
import { StageLabel } from "./Canvas";
import { OnFlowButton } from "./OnFlowButton";

export function CoachingCanvas({ result, onFilm }: { result: AnalysisResult; onFilm: () => void }) {
  const [primary, ...more] = observations(result);
  if (!primary) return (
    <View style={{ padding: space.lg, gap: space.md }}>
      <Text accessibilityRole="header" style={{ ...textStyle.comparison, color: color.amber }}>
        {recoveryReason(result)}
      </Text>
      <Text style={{ ...textStyle.instruction, color: color.textPrimary }}>
        Film from the side in good light. Include the approach, board and roll away.
      </Text>
      <OnFlowButton label="Film again" variant="secondary" onPress={onFilm} />
    </View>
  );
  return (
    <View style={{ paddingVertical: space.lg, gap: space.md }}>
      <View style={{ paddingHorizontal: space.lg }}><StageLabel>Understand it</StageLabel></View>
      <AttemptRead headline={primary.target.replace(/_/g, " ")} summary={primary.evidence} cue={primary.cue} />
      {more.map(item => (
        <Text key={item.target} style={{ ...textStyle.instruction, color: color.textSecondary, paddingHorizontal: space.lg }}>
          {item.target.replace(/_/g, " ")} · {item.evidence}
        </Text>
      ))}
      {primary.drill && <Text style={{ ...textStyle.instruction, color: color.textPrimary, paddingHorizontal: space.lg }}>
        Try this · {primary.drill}
      </Text>}
    </View>
  );
}
