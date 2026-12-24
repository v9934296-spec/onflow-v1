import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useVideoPlayer, VideoView } from "expo-video";
import { color, space, textStyle } from "../tokens";
import { OnFlowButton } from "./OnFlowButton";

/** Never label the poster or a player still seeking as the target frame. */
export function FrameOfTruth({ uri, at, onFrame }: {
  uri: string; at: number; onFrame: (status: "loading" | "confirmed" | "failed") => void;
}) {
  const player = useVideoPlayer(uri, (p) => { p.muted = true; });
  const [shown, setShown] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [seek, setSeek] = useState(0);
  const [ready, setReady] = useState(false);
  const seconds = at / 1000;
  useEffect(() => {
    let requested = false;
    const started = Date.now();
    const timer = setInterval(() => {
      if (player.status === "error" || Date.now() - started > 10000) {
        clearInterval(timer);
        onFrame("failed");
        return;
      }
      if (!shown || player.status !== "readyToPlay" || seconds >= player.duration) return;
      if (!requested) {
        player.pause();
        player.currentTime = seconds;
        requested = true;
      } else if (Math.abs(player.currentTime - seconds) < 0.05) {
        clearInterval(timer);
        setReady(true);
        onFrame("confirmed");
      }
    }, 80);
    const sub = player.addListener("statusChange", ({ status }) => { if (status === "error") onFrame("failed"); });
    const ended = player.addListener("playToEnd", () => { setPlaying(false); setReady(false); setSeek((n) => n + 1); });
    return () => { clearInterval(timer); sub.remove(); ended.remove(); };
  }, [player, seconds, seek, shown, onFrame]);
  return <View style={{ backgroundColor: color.surface }}>
    <VideoView player={player} nativeControls={false} contentFit="contain" onFirstFrameRender={() => setShown(true)}
      style={{ height: 300, backgroundColor: color.bg }} />
    <View style={{ paddingHorizontal: space.lg, flexDirection: "row", alignItems: "center", gap: space.sm }}>
      <Text style={{ ...textStyle.mono, flex: 1, color: color.amber }}>
        {!ready ? "SEEKING…" : playing ? "REPLAY" : `FRAME OF TRUTH   /   ${seconds.toFixed(2)} S`}
      </Text>
      <OnFlowButton variant="ghost" size="compact" disabled={!ready} label={playing ? "Back to frame" : "Replay"}
        onPress={() => {
          if (playing) {
            player.pause(); setReady(false); setSeek((n) => n + 1);
          } else {
            player.currentTime = 0; player.play();
          }
          setPlaying(!playing);
        }} />
    </View>
  </View>;
}
