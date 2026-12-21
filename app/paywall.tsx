import { useCallback, useEffect, useState } from "react";
import { Alert, Linking, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import RevenueCatUI from "react-native-purchases-ui";
import { color, space, textStyle } from "@/ui/tokens";
import { Button } from "@/ui/components/Button";
import { ErrorPanel } from "@/ui/components/States";
import { LegalLinks } from "@/ui/components/LegalLinks";
import { OnFlowButton } from "@/ui/components/OnFlowButton";
import { OnFlowHeader } from "@/ui/components/OnFlowHeader";
import { SubscriptionPlans } from "@/ui/components/SubscriptionPlans";
import { ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { useOffline } from "@/ui/hooks/useOffline";
import { useAuthStore } from "@/store/authStore";
import { useBillingStore, watchPendingPlan } from "@/store/billingStore";

export default function PaywallScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const offline = useOffline();
  const userId = useAuthStore((s) => s.userId);
  const {
    owner, identified, status, plans, remaining, isPro, syncing, purchasing,
    restoring, message, identify, refresh, loadPlans, purchase, restore,
  } = useBillingStore();
  const [checking, setChecking] = useState(false);
  const blocked = offline || checking || !!purchasing || restoring || !userId || owner !== userId;
  const accountMatches = !!userId && owner === userId;
  const detail = { ...textStyle.bodySm, color: color.textSecondary };
  const close = () => router.canGoBack() ? router.back() : router.replace("/profile");

  const check = useCallback(async () => {
    if (!userId || offline || owner !== userId) return;
    setChecking(true);
    try {
      if (!useBillingStore.getState().identified) await identify(userId);
      else await refresh();
      if (useBillingStore.getState().identified && useAuthStore.getState().userId === userId) {
        await loadPlans();
      }
    } finally {
      setChecking(false);
    }
  }, [userId, owner, offline, identify, refresh, loadPlans]);

  useEffect(() => { void check(); }, [check]);

  useEffect(() => {
    if (!userId || userId !== owner || !syncing || offline || checking || purchasing || restoring) return;
    return watchPendingPlan(userId);
  }, [userId, owner, syncing, offline, checking, purchasing, restoring]);

  async function manage() {
    try {
      await RevenueCatUI.presentCustomerCenter();
      await check();
    } catch {
      try {
        await Linking.openURL("https://apps.apple.com/account/subscriptions");
      } catch {
        Alert.alert("Subscriptions unavailable", "Open Subscriptions in your Apple Account settings.");
      }
    }
  }

  return (
    <ScreenSafeArea>
      <OnFlowHeader
        title="ONFLOW PRO"
        right={<OnFlowButton label="Close" variant="quiet" size="compact" disabled={!!purchasing || restoring} onPress={close} />}
      />
      <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + space.xl, gap: space.lg }}>
        {offline ? (
          <Text accessibilityRole="alert" style={detail}>Connect to the internet to check your plan, buy or restore a subscription.</Text>
        ) : null}
        {accountMatches && message ? <Text accessibilityRole="alert" style={detail}>{message}</Text> : null}
        {!accountMatches ? <Text style={detail}>Checking your account…</Text> : isPro ? (
          <>
            <Text style={{ ...textStyle.hero, color: color.textPrimary }}>{syncing ? "CONFIRMING YOUR PLAN" : "PRO ACTIVE"}</Text>
            {syncing ? <Button label="Retry sync" disabled={blocked} loading={checking} onPress={() => void check()} /> : null}
            <Button label="Manage subscription" variant="secondary" disabled={blocked} onPress={() => void manage()} />
          </>
        ) : (
          <>
            <View style={{ gap: space.sm }}>
              <Text style={{ ...textStyle.hero, color: color.textPrimary }}>KEEP SKATING.</Text>
              <Text style={{ ...textStyle.body, color: color.textPrimary }}>
                Review your trick clips without a monthly limit. Get feedback on each attempt and see what to work on next.
              </Text>
              {remaining != null && !offline ? (
                <Text style={{ ...textStyle.monoLg, color: color.alum }}>Free reviews left · {remaining}</Text>
              ) : null}
            </View>
            {checking ? <Text style={detail}>Checking your plan…</Text> : null}
            {!offline && !checking && (!identified || status === "unavailable" || status === "error") ? (
              <ErrorPanel kind="store_unavailable" onPrimary={() => void check()} />
            ) : null}
            {identified && !offline && !checking && status === "ready" ? (
              <SubscriptionPlans
                plans={plans}
                disabled={blocked}
                purchasing={purchasing}
                onPurchase={(id) => void purchase(id)}
              />
            ) : null}
          </>
        )}
        <Button
          label="Restore purchases"
          variant="secondary"
          loading={restoring}
          disabled={blocked}
          onPress={() => void restore()}
        />
        <LegalLinks />
      </ScrollView>
    </ScreenSafeArea>
  );
}
