import { FlowMark } from "@/ui/components/FilmActions";
import { useState } from "react";
import { Text, View } from "react-native";
import * as AppleAuthentication from "expo-apple-authentication";
import { color, space, textStyle } from "@/ui/tokens";
import { ErrorPanel } from "@/ui/components/States";
import { ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { useAuthStore } from "@/store/authStore";

export default function SignInScreen() {
  const completeApple = useAuthStore((s) => s.completeApple);
  const [error, setError] = useState(false);

  return (
    <ScreenSafeArea
      testID="sign-in-screen"
      style={{ padding: space.xxl, justifyContent: "center", gap: space.xl }}
    >
      <View style={{ alignItems: "center", gap: space.sm }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          <FlowMark />
          <Text
            adjustsFontSizeToFit
            numberOfLines={1}
            style={{
              ...textStyle.slate,
              flexShrink: 1,
              color: color.textPrimary,
              transform: [{ skewX: "-10deg" }],
            }}
          >
            ONFLOW
          </Text>
        </View>
        <Text style={{ ...textStyle.meta, color: color.alum, textAlign: "center" }}>
          SKATE · FILM · ANALYZE · PROGRESS
        </Text>
      </View>
      <Text style={{ ...textStyle.body, color: color.textSecondary, textAlign: "center" }}>
        Your footage stays with the account that filmed it.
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
    </ScreenSafeArea>
  );
}
