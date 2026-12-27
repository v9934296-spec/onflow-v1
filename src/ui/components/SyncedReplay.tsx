import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useVideoPlayer, VideoView } from "expo-video";
import { OnFlowButton } from "./OnFlowButton";
import { color, space, textStyle } from "../tokens";

import { alignmentMatches, type Alignment, type ReplayPair } from "@/domain/canvas";
import { checkGhost } from "@/store/ghost";

export function SyncedReplay({ pair, previous, current, aligned, onAlignment }: {
  pair: ReplayPair; previous: string; current: string; aligned: boolean;
  onAlignment: (proof: Alignment | null) => void;
}) {
  const a = useVideoPlayer(previous, (p) => { p.muted = true; });
  const b = useVideoPlayer(current, (p) => { p.muted = true; });
  const first = pair.a.at_ms / 1000;
  const second = pair.b.at_ms / 1000;
  const [shownA, showA] = useState(false);
  const [shownB, showB] = useState(false);
  const [spatial, setSpatial] = useState<boolean | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [ghost, setGhost] = useState(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    let active = true;
    const fail = () => { setStatus("error"); onAlignment(null); setGhost(false); setPlaying(false); };
    const listeners = [a, b].map((p) => p.addListener("statusChange", ({ status }) => {
      if (active && status === "error") fail();
    }));
    const start = Date.now();
    let seeking = false;
    const timer = setInterval(() => {
      if (a.status === "error" || b.status === "error" || Date.now() - start > 12000) {
        fail(); clearInterval(timer); return;
      }
      if (!shownA || !shownB || a.status !== "readyToPlay" || b.status !== "readyToPlay" || a.duration <= first || b.duration <= second) return;
      if (!seeking) {
        a.currentTime = first;
        b.currentTime = second;
        seeking = true;
      } else if (Math.abs(a.currentTime - first) < 0.05 && Math.abs(b.currentTime - second) < 0.05) {
        setStatus("ready");
        clearInterval(timer);
      }
    }, 100);
    return () => { active = false; clearInterval(timer); listeners.forEach((s) => s.remove()); };
  }, [a, b, first, second, shownA, shownB, onAlignment]);

  function confirm() {
    const proof = { key: pair.key, phaseConfirmed: true, bothRendered: shownA && shownB,
      previousSeconds: a.currentTime, currentSeconds: b.currentTime };
    if (a.status === "readyToPlay" && b.status === "readyToPlay" && alignmentMatches(pair, proof)) {
      onAlignment(proof);
    } else { setStatus("error"); onAlignment(null); }
  }

  useEffect(() => {
    if (!aligned) return;
    let active = true;
    void checkGhost(previous, first, current, second).then((ok) => { if (active) setSpatial(ok); });
    return () => { active = false; };
  }, [aligned, previous, first, current, second]);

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
        if (a.status === "error" || b.status === "error") {
          setStatus("error");
          onAlignment(null);
        }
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
  }, [a, b, aligned, playing, first, second, onAlignment]);

  const body = { ...textStyle.body, color: color.textPrimary };
  if (status === "error") return <Text style={{ ...body, padding: space.lg }}>Both clips need to be available on this phone for replay.</Text>;
  return <View style={{ gap: space.sm, padding: space.md, backgroundColor: color.surface }}>
    <Text style={{ ...textStyle.meta, color: color.amber }}>
      {ghost ? "PREVIOUS GHOST   /   THIS TRY" : "PREVIOUS                       THIS TRY"}
    </Text>
    <View style={{ flexDirection: "row", height: 246, backgroundColor: color.bg }}>
      <VideoView player={a} onFirstFrameRender={() => showA(true)} nativeControls={false} contentFit="contain" surfaceType="textureView" style={{ flex: 1 }} />
      <VideoView player={b} onFirstFrameRender={() => showB(true)} nativeControls={false} contentFit="contain" surfaceType="textureView"
        style={ghost ? { position: "absolute", inset: 0, opacity: 0.5 } : { flex: 1 }} />
    </View>
    {status !== "ready" ? <Text style={body}>Finding both frames…</Text> : !aligned ? <>
      <Text style={body}>Check both frames. Only sync if they show the same moment in the trick.</Text>
      <OnFlowButton label="Same phase · Compare" variant="secondary" onPress={confirm} />
    </> : <>
      {!ghost && <OnFlowButton label={playing ? "Pause at event" : "Play in sync · ½ speed"} onPress={() => setPlaying(!playing)} />}
      {!playing && <>
        {spatial === null ? <Text style={body}>Checking position and scale…</Text> :
          spatial ? <OnFlowButton variant="secondary" label={ghost ? "Split screen" : "Overlay event frames"}
            onPress={() => {
              if (ghost) return setGhost(false);
              if (Math.abs(a.currentTime - first) < 0.05 && Math.abs(b.currentTime - second) < 0.05)
                setGhost(true);
            }} /> : <Text style={body}>We couldn’t match position and scale. Use split screen.</Text>}
        <OnFlowButton variant="quiet" label="Reset alignment" onPress={() => {
          setGhost(false); setSpatial(null); onAlignment(null);
        }} />
      </>}
    </>}
  </View>;
}
