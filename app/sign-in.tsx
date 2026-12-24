import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import Svg, { Rect, Circle, G, Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as AppleAuthentication from "expo-apple-authentication";
import { color, space, textStyle } from "@/ui/tokens";
import { ErrorPanel } from "@/ui/components/States";
import { ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { useAuthStore } from "@/store/authStore";

export default function SignInScreen() {
  const insets = useSafeAreaInsets();
  const completeApple = useAuthStore((s) => s.completeApple);
  const [error, setError] = useState(false);

  return (
    <ScreenSafeArea testID="sign-in-screen">
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: space.xl, paddingBottom: insets.bottom + space.lg, gap: space.lg }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          <Text style={{ ...textStyle.hero, color: color.textPrimary }}>ONFLOW</Text>
          <Text style={{ ...textStyle.hero, color: color.amber }}>///</Text>
        </View>
        <View style={{ flex: 1, minHeight: 228, justifyContent: "center" }}>
          <Svg width="100%" height="100%" viewBox="0 0 340 255" style={{ position: "absolute" }} accessible={false}>
            <Path d="M2 30 V2 H30 M310 2 H338 V30 M2 225 V253 H30 M310 253 H338 V225" stroke={color.alum} strokeWidth={2} />
            <G rotation={-28} origin="170,127">
              <Rect x={4} y={85} width={332} height={84} rx={42} stroke={color.textPrimary} strokeWidth={2} fill={color.surface} />
              <Rect x={61} y={86} width={44} height={82} fill={color.amber} />
              <Rect x={235} y={86} width={44} height={82} fill={color.amber} />
              {[75, 91, 249, 265].map((x) => [113, 141].map((y) => <Circle key={x + "/" + y} cx={x} cy={y} r={4} fill={color.bg} />))}
              <Path d="M144 145 L165 109 M160 145 L181 109 M176 145 L197 109" stroke={color.textPrimary} strokeWidth={6} />
            </G>
          </Svg>
        </View>
        <Text style={{ ...textStyle.meta, color: color.amber }}>SKATE COACHING   /   VIDEO REVIEW</Text>
        <Text style={{ ...textStyle.slate, lineHeight: 62, color: color.textPrimary }}>One trick.{"\n"}One cue.</Text>
        <Text style={{ ...textStyle.bodyLg, color: color.textSecondary }}>
          Film a try, find the moment to work on, then compare your next clip. You call the landing.
        </Text>
      {error ? <ErrorPanel kind="auth_expired" onPrimary={() => setError(false)} /> : null}
      <AppleAuthentication.AppleAuthenticationButton
        buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
        buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
        cornerRadius={8}
        style={{ width: "100%", height: 56 }}
        onPress={() => {
          void (async () => {
            try {
              const credential = await AppleAuthentication.signInAsync({
                requestedScopes: [AppleAuthentication.AppleAuthenticationScope.EMAIL],
              });
              if (!credential.identityToken) return;
              const ok = await completeApple(credential.identityToken, credential.user);
              if (!ok) setError(true);
            } catch (err) {
              const code = (err as { code?: string }).code;
              if (code === "ERR_REQUEST_CANCELED") return;
              setError(true);
            }
          })();
        }}
      />
      </ScrollView>
    </ScreenSafeArea>
  );
}
