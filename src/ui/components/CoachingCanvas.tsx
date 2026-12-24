import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from "react-native";
import type { ComponentType } from "react";
import Svg, { Circle, Line, Rect } from "react-native-svg";
import { events, safeInstrument, type Instrument } from "@/domain/canvas";
import { color, fontFamily, space, textStyle } from "../tokens";

type Props<K extends Instrument["kind"]> = Extract<Instrument, { kind: K }>;

function PhaseTimeline({ event, at, duration }: Props<"PhaseTimeline">) {
  return <>
    <Text style={s.kicker}>CATCH   /   {(at / 1000).toFixed(2)} S</Text>
    <View style={s.rail}>
      <View style={{ backgroundColor: color.amber, width: `${100 * at / (duration * 1000)}%`, height: 3 }} />
      <View style={s.marker} />
    </View>
    <Text style={s.body}>{events[event][2]}</Text>
  </>;
}

function GripTapeMap({ event }: Props<"GripTapeMap">) {
  const positions = event === "feet_bolts" ? [68, 252] : [124, 196];
  return <>
    <Text style={s.kicker}>TOUCHDOWN   /   FOOT ZONES</Text>
    <Svg width="100%" height={92} viewBox="0 0 320 92">
      <Rect x={8} y={9} width={304} height={74} rx={37} stroke={color.alum} fill={color.bg} />
      {positions.map((x) => <Rect key={x} x={x - 19} y={10} width={38} height={72} fill={color.amber} opacity={0.75} rx={10} />)}
      {[60, 76, 244, 260].map((x) => [31, 61].map((y) =>
        <Circle key={x + "-" + y} cx={x} cy={y} r={3.5} stroke={color.bg} fill={color.textPrimary} />))}
    </Svg>
    <Text style={s.body}>{events[event][2]}</Text>
  </>;
}

function AxisFrameLock({ event }: Props<"AxisFrameLock">) {
  const open = event === "shoulders_open";
  return <>
    <Text style={s.kicker}>TAKEOFF   /   ALIGNMENT GUIDE</Text>
    <Svg width="100%" height={92} viewBox="0 0 320 92">
      <Line x1={66} y1={34} x2={254} y2={34} strokeDasharray="4 4" stroke={color.alum} />
      <Line x1={74} y1={open ? 55 : 34} x2={246} y2={open ? 13 : 34} strokeWidth={6} strokeLinecap="round" stroke={color.amber} />
      <Rect x={34} y={68} width={252} height={14} rx={7} fill="none" stroke={color.textPrimary} strokeWidth={2} />
    </Svg>
    <Text style={s.body}>{events[event][2]}</Text>
  </>;
}

function StepOffAnalysis({ event }: Props<"StepOffAnalysis">) {
  return <>
    <Text style={s.kicker}>FIRST CONTACT</Text>
    <View style={{ flexDirection: "row", gap: space.sm }}>
      {(["front", "back"] as const).map((foot) => {
        const off = event === foot + "_off";
        return <View key={foot} style={{ flex: 1, borderTopColor: off ? color.amber : color.alum, borderTopWidth: 3, paddingTop: 8 }}>
          <Text style={s.meta}>{foot.toUpperCase()} FOOT</Text>
          <Text style={s.heading}>{off ? "Stepped off" : event === "both_on" ? "On board" : "—"}</Text>
        </View>;
      })}
    </View>
  </>;
}

function DeltaSync({ before, after, change }: Props<"DeltaSync">) {
  return <>
    <Text style={s.kicker}>DELTASYNC   /   {events[before][1].toUpperCase()}</Text>
    <Text style={s.heading}>{{ improved: "Improved", unchanged: "Unchanged", worsened: "Worsened" }[change]}</Text>
    <Text style={s.meta}>PREVIOUS</Text><Text style={s.body}>{events[before][2]}</Text>
    <Text style={s.meta}>THIS TRY</Text><Text style={s.body}>{events[after][2]}</Text>
  </>;
}

function MicroDrillCard({ event }: Props<"MicroDrillCard">) {
  const cue = events[event][3];
  return <Pressable accessibilityRole="button" accessibilityLabel={cue} accessibilityHint="Announce this cue with your screen reader"
    style={{ minHeight: 48, gap: space.sm }} onPress={() => AccessibilityInfo.announceForAccessibility(cue)}>
    <Text style={s.kicker}>NEXT TRY   /   SCREEN READER</Text>
    <Text style={s.cue}>{cue}</Text>
  </Pressable>;
}

function ObservationCard({ detail }: Props<"ObservationCard">) {
  return <><Text style={s.kicker}>VISIBLE IN THIS CLIP</Text><Text style={s.body}>{detail}</Text></>;
}

function EvidenceRecovery({ reason }: Props<"EvidenceRecovery">) {
  if (reason === "service") return <>
    <Text style={s.heading}>Review unavailable</Text>
    <Text style={s.body}>Your clip stays on the tape. You can still log the landing.</Text>
  </>;
  return <>
    <Text style={s.heading}>No clear read</Text>
    <Text style={s.body}>Film side-on in steady light. Keep your head, feet and board in view from setup through roll-away.</Text>
  </>;
}

function BreakthroughCard({ proof }: Props<"BreakthroughCard">) {
  return <>
    <Text style={s.kicker}>{proof.kind === "skater" ? "YOUR CALL   /   SYNCED" : "DELTASYNC   /   TWO CLIPS"}</Text>
    <Text style={{ ...textStyle.slate, color: color.textPrimary }}>{proof.kind === "skater" ? "Landed!" : "Breakthrough"}</Text>
    <Text style={s.body}>{proof.kind === "skater" ? "You marked this attempt as landed." :
      events[proof.before][2] + " This time, " + events[proof.after][2].toLowerCase()}</Text>
  </>;
}

// Only local code selects instruments. The provider cannot submit this union.
const registry: { [K in Instrument["kind"]]: ComponentType<Props<K>> } = {
  PhaseTimeline, GripTapeMap, AxisFrameLock, StepOffAnalysis, DeltaSync,
  MicroDrillCard, ObservationCard, EvidenceRecovery, BreakthroughCard,
};

export function CoachingCanvas({ item }: { item: Instrument }) {
  const checked = safeInstrument(item);
  const Component = registry[checked.kind] as ComponentType<Instrument>;
  return <View style={s.group}><Component {...checked} /></View>;
}

const s = StyleSheet.create({
  group: { padding: space.lg, gap: space.sm, borderBottomWidth: 1, borderColor: color.hairlineHi },
  kicker: { ...textStyle.meta, color: color.amber },
  meta: { ...textStyle.mono, color: color.alum },
  body: { ...textStyle.bodyLg, color: color.textPrimary },
  cue: { fontFamily: fontFamily.bodySemiBold, fontSize: 25, lineHeight: 34, color: color.textPrimary },
  heading: { ...textStyle.slateSm, color: color.textPrimary },
  rail: { flexDirection: "row", alignItems: "center", marginVertical: 12, height: 3, backgroundColor: color.hairlineHi },
  marker: { marginLeft: -2, width: 4, height: 19, backgroundColor: color.amber },
});
