import { useEffect, type ReactNode } from "react";
import { ActivityIndicator, AppState, View } from "react-native";
import { Stack, useRouter, useSegments } from "expo-router";
import { addRevokeListener } from "expo-apple-authentication";
import { StatusBar } from "expo-status-bar";
import { QueryClientProvider } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import { BebasNeue_400Regular } from "@expo-google-fonts/bebas-neue/400Regular";
import { Sora_400Regular } from "@expo-google-fonts/sora/400Regular";
import { Sora_600SemiBold } from "@expo-google-fonts/sora/600SemiBold";
import { JetBrainsMono_400Regular } from "@expo-google-fonts/jetbrains-mono/400Regular";
import { queryClient } from "@/store/queryClient";
import { useAuthStore } from "@/store/authStore";
import { useBillingStore } from "@/store/billingStore";
import { useSkaterProfileStore } from "@/store/skaterProfileStore";
import { initOutbox } from "@/store/outbox";
import { reconcileOwnedWork, subscribeReconcileTriggers } from "@/store/reconcile";
import {
  isOnboardingComplete,
  onboardingSteps,
  resolveEntryRoute,
  resumeStep,
} from "@/domain/skaterProfile";
import { FlowMark } from "@/ui/components/FilmActions";
import { color } from "@/ui/tokens";
import { installCrashReporting } from "@/store/crashReporting";

/**
 * Routes on authentication plus server-confirmed onboarding. A profile that is
 * unavailable (endpoint not deployed, or unreachable with nothing cached)
 * never blocks a skater from Home; onboarding is retried on the next load.
 */
function AuthGate({ children }: { children: ReactNode }) {
  const phase = useAuthStore((s) => s.phase);
  const userId = useAuthStore((s) => s.userId);
  const hydrate = useAuthStore((s) => s.hydrate);
  const identifyBilling = useBillingStore((s) => s.identify);
  const disconnectBilling = useBillingStore((s) => s.disconnect);
  const profileStatus = useSkaterProfileStore((s) => s.status);
  const completed = useSkaterProfileStore((s) => isOnboardingComplete(s.profile));
  const draftStep = useSkaterProfileStore((s) => s.draftStep);
  const loadProfile = useSkaterProfileStore((s) => s.load);
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    installCrashReporting();
    void initOutbox();
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (phase === "signed_in" && userId) {
      void identifyBilling(userId);
      return;
    }
    if (phase === "signed_out") void disconnectBilling();
  }, [phase, userId, identifyBilling, disconnectBilling]);

  useEffect(() => {
    if (phase !== "signed_in" || !userId) return;
    void loadProfile(userId);
  }, [phase, userId, loadProfile]);

  // Everything the phone owes the server is retried on sign-in and every foreground.
  useEffect(() => {
    if (phase !== "signed_in") return;
    const settle = () => {
      const current = useAuthStore.getState().userId;
      if (!current) return;
      void reconcileOwnedWork(current).catch(() => undefined);
    };
    void import("@/store/sessionAttempts").then(({ useSessionAttemptsStore }) => {
      if (userId && useAuthStore.getState().userId === userId) {
        void useSessionAttemptsStore.getState().load(userId, null);
      }
    });
    settle();
    const revoke = addRevokeListener(() => void useAuthStore.getState().signOut());
    const sub = AppState.addEventListener("change", async (next) => {
      if (next !== "active") return;
      await useAuthStore.getState().verifyApple();
      settle();
      const current = useAuthStore.getState().userId;
      if (current && useSkaterProfileStore.getState().status !== "loaded") void loadProfile(current);
    });
    const stopNet = subscribeReconcileTriggers(settle);
    return () => {
      revoke.remove();
      sub.remove();
      stopNet();
    };
  }, [phase, userId, loadProfile]);

  const route = resolveEntryRoute({ phase, profileStatus, completed });

  useEffect(() => {
    if (route === "loading") return;
    const onSignIn = segments[0] === "sign-in";
    const inOnboarding = segments[0] === "(onboarding)";
    if (route === "sign-in") {
      if (!onSignIn) router.replace("/sign-in");
      return;
    }
    if (route === "onboarding") {
      if (!inOnboarding) router.replace(`/(onboarding)/${resumeStep(draftStep, onboardingSteps())}`);
      return;
    }
    if (onSignIn || inOnboarding) router.replace("/");
  }, [route, segments, router, draftStep]);

  if (route === "loading") {
    return (
      <View style={{ flex: 1, backgroundColor: color.bg, alignItems: "center", justifyContent: "center" }}>
        <FlowMark size={84} /><ActivityIndicator color={color.orange} />
      </View>
    );
  }
  return children;
}

export default function RootLayout() {
  const account = useAuthStore((s) => s.userId);
  const [fontsLoaded, fontError] = useFonts({
    BebasNeue_400Regular,
    Sora_400Regular,
    Sora_600SemiBold,
    JetBrainsMono_400Regular,
  });

  if (!fontsLoaded && !fontError) {
    return (
      <View style={{ flex: 1, backgroundColor: color.bg, alignItems: "center", justifyContent: "center" }}>
        <FlowMark size={84} /><ActivityIndicator color={color.orange} />
      </View>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <StatusBar style="light" />
      <AuthGate>
        <Stack key={account ?? "guest"} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bg } }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(onboarding)" options={{ gestureEnabled: false }} />
          <Stack.Screen name="sign-in" />
          <Stack.Screen name="trick" options={{ presentation: "modal" }} />
          <Stack.Screen name="capture" options={{ gestureEnabled: false }} />
          <Stack.Screen name="review" options={{ gestureEnabled: false }} />
          <Stack.Screen name="analyzing" options={{ gestureEnabled: false }} />
          <Stack.Screen name="result" options={{ gestureEnabled: false }} />
          <Stack.Screen name="personalization" />
          <Stack.Screen name="paywall" options={{ presentation: "modal" }} />
        </Stack>
      </AuthGate>
    </QueryClientProvider>
  );
}
