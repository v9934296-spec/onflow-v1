import Svg, { Circle } from "react-native-svg";
import { Text, View } from "react-native";
import { battle } from "@/domain/battle";
import { useOwnedRows } from "@/store/useOwnedRows";
import { useAuthStore } from "@/store/authStore";
import { useSessionStore } from "@/store/sessionStore";
import { color, scrim, space, textStyle } from "../tokens";

export function BattleCue({ compact = false }: { compact?: boolean }) {
  const rows = useOwnedRows();
  const owner = useAuthStore((s) => s.userId);
  const session = useSessionStore((s) => s.session);
  const trick = useSessionStore((s) => s.trick);
  if (!session || !trick || !owner) return null;
  const { count, pending, cue, makes, misses } = battle(rows, owner, session.id, trick);
  if (compact)
    return (
      <View style={{ backgroundColor: scrim.bottom, padding: space.sm, borderRadius: 12 }}>
        <Text style={{ ...textStyle.body, color: color.textPrimary }}>
          {cue ?? "Keep your body and board in frame through landing."}
        </Text>
      </View>
    );
  const circumference = 2 * Math.PI * 54;
  return (
    <View style={{ backgroundColor: color.surface, borderRadius: 12, padding: space.lg, gap: space.lg }}>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-around",
          gap: space.md,
        }}
      >
        <View
          style={{ width: 124, height: 124, alignItems: "center", justifyContent: "center" }}
          accessible
          accessibilityLabel={count + " saved clips"}
        >
          <Svg style={{ position: "absolute" }} width={124} height={124}>
            <Circle cx={62} cy={62} r={54} strokeWidth={10} fill="none" stroke={color.hairlineHi} />
            {count > 0 && makes + misses > 0 && (
              <Circle
                cx={62}
                cy={62}
                r={54}
                strokeWidth={10}
                fill="none"
                stroke={color.orange}
                strokeDasharray={[(circumference * (makes + misses)) / count, circumference]}
                rotation={-90}
                origin="62,62"
              />
            )}
          </Svg>
          <Text style={{ ...textStyle.h1, color: color.textPrimary }}>{count}</Text>
          <Text style={{ ...textStyle.label, color: color.alum }}>Clips</Text>
        </View>
        <View style={{ gap: space.sm }}>
          <Text style={{ ...textStyle.instruction, color: color.neon }}>✓ {makes} made</Text>
          <Text style={{ ...textStyle.instruction, color: color.textPrimary }}>× {misses} missed</Text>
          <Text style={{ ...textStyle.instruction, color: color.orange }}>◷ {pending.length} pending</Text>
        </View>
      </View>
      <Text style={{ ...textStyle.evidence, color: color.alum }}>
        {makes + misses} of {count} clips with synced calls
      </Text>
      <Text accessibilityRole="header" style={{ ...textStyle.comparison, color: color.textPrimary }}>
        Current focus
      </Text>
      <Text style={{ ...textStyle.instruction, color: color.textPrimary }}>
        {cue ?? "No coaching cue for this trick yet."}
      </Text>
    </View>
  );
}
