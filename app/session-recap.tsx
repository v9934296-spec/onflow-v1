import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { color, space, textStyle } from "@/ui/tokens";
import { ScreenHeader, ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { EmptyState } from "@/ui/components/States";
import { fetchServerSessionRecap } from "@/store/history";
import type { SessionRecap } from "@/domain/models";
import { Button } from "@/ui/components/Button";

export default function SessionRecapScreen() {
  const { sessionId } = useLocalSearchParams<{ sessionId: string }>();
  const router = useRouter();
  const [recap, setRecap] = useState<SessionRecap | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    void fetchServerSessionRecap(sessionId).then((res) => {
      if (!active) return;
      if (!res.ok) {
        setError("This session recap is unavailable.");
        return;
      }
      setRecap(res.data);
    });
    return () => {
      active = false;
    };
  }, [sessionId]);

  return (
    <ScreenSafeArea>
      <ScrollView contentContainerStyle={{ padding: space.xl, gap: space.md }}>
        <ScreenHeader kicker="Record" title="SESSION" subtitle="Raw clips and attempts from this session." />
        {error ? <Text style={{ ...textStyle.body, color: color.textSecondary }}>{error}</Text> : null}
        {recap ? (
          <>
            <Text style={{ ...textStyle.body, color: color.textPrimary }}>
              {[new Date(recap.startedAt).toLocaleString(), recap.spot, recap.focusTrick].filter(Boolean).join(" · ")}
            </Text>
            <Text style={{ ...textStyle.bodySm, color: color.textSecondary }}>
              {[
                `${recap.clipsCount} clips`,
                `${recap.attemptsCount} attempts`,
                recap.landedCount == null ? null : `${recap.landedCount} landed`,
              ].filter(Boolean).join(" · ")}
            </Text>
            {recap.clips.length === 0 ? (
              <EmptyState title="No clips in this session" body="Filmed attempts appear here after they are saved to the account." />
            ) : recap.clips.map((clip) => (
              <Pressable
                key={clip.clipId}
                accessibilityRole="button"
                onPress={() => router.push(`/result?clipId=${clip.clipId}`)}
                style={{ paddingVertical: space.md, borderBottomWidth: 1, borderBottomColor: color.hairline }}
              >
                <Text style={{ ...textStyle.body, color: color.textPrimary }}>
                  {[clip.trick ?? "Untagged attempt", clip.stance, clip.landed == null ? null : clip.landed ? "landed" : "missed"]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </Pressable>
            ))}
          </>
        ) : !error ? (
          <Text style={{ ...textStyle.bodySm, color: color.textSecondary }}>Loading recap…</Text>
        ) : null}
        <Button label="Back to History" variant="secondary" onPress={() => router.back()} />
      </ScrollView>
    </ScreenSafeArea>
  );
}
