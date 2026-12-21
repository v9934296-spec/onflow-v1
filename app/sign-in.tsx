import { useRef, useState } from "react";
import { ScrollView, Text } from "react-native";
import * as AppleAuthentication from "expo-apple-authentication";
import { color, space, textStyle } from "@/ui/tokens";
import { ScreenHero, ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { useAuthStore } from "@/store/authStore";

export default function SignInScreen() {
  const completeApple = useAuthStore((s) => s.completeApple);
  const inFlight = useRef(false);
  const [status, setStatus] = useState<"idle" | "pending" | "error">("idle");

  async function signIn() {
    if (inFlight.current) return;
    inFlight.current = true;
    setStatus("pending");
    try {
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [AppleAuthentication.AppleAuthenticationScope.EMAIL],
      });
      const signedIn = credential.identityToken && await completeApple(credential.identityToken, credential.user);
      setStatus(signedIn ? "idle" : "error");
    } catch (error) {
      const cancelled = (error as { code?: string } | null)?.code === "ERR_REQUEST_CANCELED";
      setStatus(cancelled ? "idle" : "error");
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <ScreenSafeArea testID="sign-in-screen">
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: space.xxl, justifyContent: "center", gap: space.xl }}>
        <ScreenHero kicker="OnFlow" title="ONFLOW">
          <Text style={{ ...textStyle.body, color: color.textSecondary }}>
            Sign in with Apple. Your footage stays on the account that filmed it.
          </Text>
        </ScreenHero>
        {status === "error" ? (
          <Text accessibilityRole="alert" style={{ ...textStyle.body, color: color.textPrimary }}>
            Couldn’t sign in. Check your connection and try Sign in with Apple again.
          </Text>
        ) : null}
        {status === "pending" ? (
          <Text accessibilityLiveRegion="polite" style={{ ...textStyle.body, color: color.textPrimary }}>Signing in…</Text>
        ) : null}
        <AppleAuthentication.AppleAuthenticationButton
          buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
          buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
          cornerRadius={8}
          style={{ width: "100%", height: 56 }}
          accessibilityState={{ busy: status === "pending", disabled: status === "pending" }}
          onPress={() => void signIn()}
        />
      </ScrollView>
    </ScreenSafeArea>
  );
}
