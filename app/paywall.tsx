import { useCallback, useEffect, useState } from "react";
import { Alert, Linking, ScrollView, Text } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import RevenueCatUI from "react-native-purchases-ui";
import { color, space, textStyle } from "@/ui/tokens";
import { Button } from "@/ui/components/Button";
import { ErrorPanel } from "@/ui/components/States";
import { LegalLinks } from "@/ui/components/LegalLinks";
import { ScreenHeader, ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { useOffline } from "@/ui/hooks/useOffline";
import { useAuthStore } from "@/store/authStore";
import { useBillingStore } from "@/store/billingStore";
import { isReupPackage } from "@/store/billingRules";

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
      <ScrollView contentContainerStyle={{ padding: space.xl, paddingBottom: insets.bottom + space.xl, gap: space.lg }}>
        <ScreenHeader kicker="Subscription" title={isPro && !syncing ? "PRO ACTIVE" : "ONFLOW PRO"} />
        {offline ? (
          <Text accessibilityRole="alert" style={detail}>Connect to the internet to check your plan, buy or restore a subscription.</Text>
        ) : null}
        {message ? <Text accessibilityRole="alert" style={detail}>{message}</Text> : null}
        {remaining != null && !offline ? <Text style={detail}>Analyses remaining · {remaining}</Text> : null}
        {isPro ? (
          <>
            {syncing ? <Button label="Retry sync" disabled={blocked} loading={checking} onPress={() => void check()} /> : null}
            <Button label="Manage subscription" variant="secondary" disabled={blocked} onPress={() => void manage()} />
            {identified && !offline && plans.filter(p => isReupPackage(p.identifier)).map(plan => (
              <Button key={plan.identifier} label={`${plan.label} · ${plan.price}`} loading={purchasing === plan.identifier} disabled={blocked} onPress={() => void purchase(plan.identifier)} />
            ))}
            <Text style={detail}>Purchased credits do not expire.</Text>
          </>
        ) : (
          <>
            <Text style={{ ...textStyle.body, color: color.textPrimary }}>
              Start with 3 free analyses. Keep logging sessions for free, or buy more clip reviews when you need them.
            </Text>
            {checking ? <Text style={detail}>Checking your plan…</Text> : null}
            {!offline && !checking && (!identified || status === "unavailable" || status === "error") ? (
              <ErrorPanel kind="store_unavailable" onPrimary={() => void check()} />
            ) : null}
            {identified && !offline && status === "ready" ? (
              <>
                {plans.map((plan) => (
                  <Button
                    key={plan.identifier}
                    label={`${plan.label} · ${plan.price}`}
                    loading={purchasing === plan.identifier}
                    disabled={blocked}
                    onPress={() => void purchase(plan.identifier)}
                  />
                ))}
                <Text style={detail}>
                  Monthly and annual subscriptions renew automatically until cancelled. Included analyses reset with each paid billing period; unused included analyses do not roll over. Purchased credits do not expire. Manage or cancel subscriptions in App Store Settings → Subscriptions.
                </Text>
              </>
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
        <Button label="Done" variant="secondary" disabled={!!purchasing || restoring} onPress={close} />
      </ScrollView>
    </ScreenSafeArea>
  );
}
