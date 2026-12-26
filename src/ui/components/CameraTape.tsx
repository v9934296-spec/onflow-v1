import { Pressable, Text, View, AccessibilityInfo } from "react-native";
import { useRouter } from "expo-router";
import { battleRows, evidenceFor } from "@/domain/canvas";
import { historyRowHref } from "@/domain/outbox";
import type { SelectedTrick, SkateSession } from "@/domain/models";
import { useClips } from "@/ui/hooks/useClips";
import { color, space, textStyle } from "../tokens";

export function CameraTape({ owner, session, trick }: {
  owner: string; session: SkateSession; trick: SelectedTrick;
}) {
  const router = useRouter();
  const rows = battleRows(useClips(owner), owner, session.id, trick);
  const ready = rows.filter((r) => r.state === "ready");
  const cue = ready.map(evidenceFor).find((r) => r.cue)?.cue;
  const last = rows[0];
  const hint = !trick.stance ? null : !last ? "Film two tries in this battle from the same spot."
    : last.state === "ready" ? (evidenceFor(last).frame
      ? "Keep the same camera angle and framing for your next try."
      : "Keep both feet and the board visible through landing.")
    : last.state.startsWith("failed") ? "Check the last clip before comparing."
    : last.state === "review" ? "Submit the last take to use it for comparison."
    : "Previous review pending. You can keep filming.";
  const href = last && historyRowHref(last);
  const label = !last ? "First clip" : last.state === "review" ? "Review take" : last.state === "ready"
    ? "Open read" : last.state.startsWith("failed") ? "Check clip" : "In queue";
  return <View style={{ gap: space.xs }}>
    {hint && <Text style={{ ...textStyle.bodySm, color: color.textPrimary }}>{hint}</Text>}
    {cue && <Pressable accessibilityRole="button" accessibilityLabel={`Read last cue aloud. ${cue}`}
      onPress={() => AccessibilityInfo.announceForAccessibility(cue)}
      style={{ padding: space.md, backgroundColor: "rgba(11,12,14,.88)", borderLeftWidth: 3, borderColor: color.amber }}>
      <Text style={{ ...textStyle.meta, color: color.amber }}>LAST CUE  /  SCREEN READER</Text>
      <Text style={{ ...textStyle.bodyLg, fontSize: 20, lineHeight: 28, color: color.textPrimary }}>{cue}</Text>
    </Pressable>}
    <View style={{ flexDirection: "row", gap: space.md, alignItems: "center" }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Open progression tape" onPress={() => router.push("/history")}
        style={{ flex: 1, minHeight: 48, justifyContent: "center", gap: 6 }}>
        <Text style={{ ...textStyle.meta, color: color.textPrimary }}>TAPE  /  {rows.length} {rows.length === 1 ? "CLIP" : "CLIPS"}</Text>
        <View style={{ flexDirection: "row", gap: 4 }}>
          {rows.slice(0, 12).reverse().map((r) => <View key={r.localId} style={{
            height: 6, flex: 1, maxWidth: 28, transform: [{ skewX: "-14deg" }],
            borderWidth: 1, borderColor: r.state === "ready" ? color.amber : color.alum,
            backgroundColor: r.state === "ready" ? color.amber : "transparent",
          }} />)}
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={!href} onPress={() => { if (href) router.push(href); }}
        style={{ minHeight: 48, justifyContent: "center" }}>
        <Text style={{ ...textStyle.label, color: color.amber }}>{label}{href ? "  ›" : ""}</Text>
      </Pressable>
    </View>
  </View>;
}
