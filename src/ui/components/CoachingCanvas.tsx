import { Text, View } from "react-native";
import { recoveryReason, type Observation } from "@/domain/coaching";
import { selectInstruments, type InstrumentId } from "@/domain/instruments";
import type { ComponentType } from "react";
import type { AnalysisResult } from "@/domain/models";
import { color, space, textStyle } from "../tokens";
import { AttemptRead } from "./AttemptRead";
import { StageLabel } from "./Canvas";
import { OnFlowButton } from "./OnFlowButton";

type CardProps = { item: Observation; primary: boolean };

function ObservationCard({ item, primary }: CardProps) {
  const label = item.target.replace(/_/g, " ");
  return primary ? (
    <AttemptRead headline={label} summary={item.evidence} cue={item.cue} />
  ) : (
    <View style={{ paddingHorizontal: space.lg, gap: space.xs }}>
      <Text style={{ ...textStyle.evidence, color: color.alum }}>{label}</Text>
      <Text style={{ ...textStyle.instruction, color: color.textPrimary }}>{item.evidence}</Text>
    </View>
  );
}

const registry: Record<InstrumentId, ComponentType<CardProps>> = {
  ObservationCard,
  StepOffAnalysis: (props) => (
    <View style={{ gap: space.sm }}>
      <Text style={{ ...textStyle.evidence, color: color.alum, paddingHorizontal: space.lg }}>
        Landing contact · observed movement
      </Text>
      <ObservationCard {...props} />
    </View>
  ),
  MicroDrillCard: ({ item }) => (
    <View style={{ gap: space.sm, backgroundColor: color.surface, padding: space.lg }}>
      <Text accessibilityRole="header" style={{ ...textStyle.earnedStage, color: color.neon }}>
        Practice
      </Text>
      <Text style={{ ...textStyle.instruction, color: color.textPrimary }}>{item.drill}</Text>
    </View>
  ),
};

export function CoachingCanvas({ result, onFilm }: { result: AnalysisResult; onFilm: () => void }) {
  const cards = selectInstruments(result);
  if (!cards.length)
    return (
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
      <View style={{ paddingHorizontal: space.lg }}>
        <StageLabel>Understand it</StageLabel>
      </View>
      {result.uncertaintyNotes.some((note) => note.trim()) && (
        <Text style={{ ...textStyle.instruction, color: color.amber, paddingHorizontal: space.lg }}>
          The review flagged uncertainty. Only visible observations are shown.
        </Text>
      )}
      {cards.map(({ id, item }, index) => {
        const Card = registry[id];
        return <Card key={id + item.target} item={item} primary={index === 0} />;
      })}
    </View>
  );
}
