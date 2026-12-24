import { useEffect, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { useVideoPlayer, VideoView } from "expo-video";
import { OnFlowButton } from "./OnFlowButton";
import { color, space, textStyle } from "../tokens";

type Source = { uri: string; at: number };

/** Two frozen frames first. No playback until the skater checks phase and
 * framing. A separate spatial check is required for a translucent overlay. */
export function SyncedReplay({ previous, current, children }: { previous: Source; current: Source; children: ReactNode }) {
  const a = useVideoPlayer(previous.uri, (p) => { p.muted = true; });
  const b = useVideoPlayer(current.uri, (p) => { p.muted = true; });
  const first = previous.at / 1000;
  const second = current.at / 1000;
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [aligned, setAligned] = useState(false);
  const [ghost, setGhost] = useState(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const start = Date.now();
    let seeking = false;
    const timer = setInterval(() => {
      if (a.status === "error" || b.status === "error" || Date.now() - start > 12000) {
        setStatus("error"); clearInterval(timer); return;
      }
      if (a.status !== "readyToPlay" || b.status !== "readyToPlay" || a.duration <= first || b.duration <= second) return;
      if (!seeking) {
        a.currentTime = first;
        b.currentTime = second;
        seeking = true;
      } else if (Math.abs(a.currentTime - first) < 0.05 && Math.abs(b.currentTime - second) < 0.05) {
        setStatus("ready");
        clearInterval(timer);
      }
    }, 100);
    return () => clearInterval(timer);
  }, [a, b, first, second]);

  useEffect(() => {
    if (!playing || !aligned) return;
    const lead = Math.min(first, second, 1);
    const end = Math.min(a.duration - first, b.duration - second, 1);
    a.currentTime = first - lead;
    b.currentTime = second - lead;
    a.playbackRate = b.playbackRate = 0.5;
    a.play(); b.play();
    const timer = setInterval(() => {
      if (a.status !== "readyToPlay" || b.status !== "readyToPlay") {
        setPlaying(false);
        if (a.status === "error" || b.status === "error") setStatus("error");
        return;
      }
      const t = a.currentTime - first;
      if (t >= end - 0.025 || b.currentTime - second >= end - 0.025) setPlaying(false);
      else if (Math.abs(b.currentTime - second - t) > 0.05) b.currentTime = second + t;
    }, 50);
    return () => {
      clearInterval(timer);
      a.pause(); b.pause();
      a.currentTime = first; b.currentTime = second;
    };
  }, [a, b, aligned, playing, first, second]);

  const body = { ...textStyle.body, color: color.textPrimary };
  if (status === "error") return <Text style={{ ...body, padding: space.lg }}>Both clips need to be available on this phone for replay.</Text>;
  return <View style={{ gap: space.sm, padding: space.md, backgroundColor: color.surface }}>
    <Text style={{ ...textStyle.meta, color: color.amber }}>
      {ghost ? "PREVIOUS GHOST   /   THIS TRY" : "PREVIOUS                       THIS TRY"}
    </Text>
    <View style={{ flexDirection: "row", height: 246, backgroundColor: color.bg }}>
      <VideoView player={a} nativeControls={false} contentFit="contain" surfaceType="textureView" style={{ flex: 1 }} />
      <VideoView player={b} nativeControls={false} contentFit="contain" surfaceType="textureView"
        style={ghost ? { position: "absolute", inset: 0, opacity: 0.5 } : { flex: 1 }} />
    </View>
    {status !== "ready" ? <Text style={body}>Finding both frames…</Text> : !aligned ? <>
      <Text style={body}>Check both frames. Only sync if they show the same moment in the trick.</Text>
      <OnFlowButton label="Same phase · Enable sync" variant="secondary" onPress={() => setAligned(true)} />
    </> : <>
      {children}
      <OnFlowButton label={playing ? "Pause at event" : "Play in sync · ½ speed"} onPress={() => setPlaying(!playing)} />
      {!playing && <>
        {!ghost && <Text style={body}>Use ghost only if the camera stayed fixed and the skater lines up at the same scale and position.</Text>}
        <OnFlowButton variant="secondary" label={ghost ? "Split screen" : "Positions match · Show ghost"} onPress={() => setGhost(!ghost)} />
        <OnFlowButton variant="quiet" label="Reset alignment" onPress={() => { setGhost(false); setAligned(false); }} />
      </>}
    </>}
  </View>;
}
