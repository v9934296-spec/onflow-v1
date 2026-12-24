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
  const { count, pending, cue } = battle(rows, owner, session.id, trick);
  return (
    <View
      style={{ backgroundColor: compact ? scrim.bottom : color.surface, padding: space.md, gap: space.xs }}
    >
      <Text style={{ ...textStyle.evidence, color: color.alum }}>
        Battle · {count} {count === 1 ? "clip" : "clips"}
        {pending.length ? " · " + pending.length + " pending" : ""}
      </Text>
      <Text
        style={{ ...(compact ? textStyle.instruction : textStyle.coachingCue), color: color.textPrimary }}
      >
        {cue ??
          (compact
            ? "Keep your body and board in frame through landing."
            : "No coaching cue for this trick yet.")}
      </Text>
    </View>
  );
}
