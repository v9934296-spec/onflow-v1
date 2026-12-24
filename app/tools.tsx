import { ScrollView, Text, Pressable } from "react-native";
import { useRouter } from "expo-router";
import { ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { OnFlowHeader } from "@/ui/components/OnFlowHeader";
import { OnFlowButton } from "@/ui/components/OnFlowButton";
import { color, space, textStyle } from "@/ui/tokens";

const routes = [
  ["/flow", "Battle & manual log"], ["/history", "Progression tape"],
  ["/dashboard", "Overview & sync"], ["/profile", "Profile & settings"],
] as const;

export default function Tools() {
  const router = useRouter();
  return <ScreenSafeArea>
    <OnFlowHeader title="OnFlow" size="hero" right={<OnFlowButton label="Camera" variant="ghost" size="compact"
      onPress={() => router.dismissTo("/capture")} />} />
    <ScrollView contentContainerStyle={{ padding: space.lg }}>
      {routes.map(([path, label]) => <Pressable key={path} accessibilityRole="button" onPress={() => router.push(path)}
        style={{ minHeight: 76, alignItems: "center", flexDirection: "row", borderBottomColor: color.hairlineHi, borderBottomWidth: 1 }}>
        <Text style={{ ...textStyle.h1, color: color.textPrimary, flex: 1 }}>{label}</Text>
        <Text style={{ ...textStyle.h1, color: color.amber }}>↗</Text>
      </Pressable>)}
    </ScrollView>
  </ScreenSafeArea>;
}
