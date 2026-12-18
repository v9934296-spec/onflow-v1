import { Alert, ScrollView, Share, Text, View } from "react-native";
import { color, space, textStyle } from "@/ui/tokens";
import { Button } from "@/ui/components/Button";
import { LegalLinks } from "@/ui/components/LegalLinks";
import { useOffline } from "@/ui/hooks/useOffline";
import { useBillingStore } from "@/store/billingStore";
import { TextField } from "@/ui/components/Form";
import { ScreenHeader, ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { useAuthStore } from "@/store/authStore";
import { useSkaterProfileStore } from "@/store/skaterProfileStore";
import { useRouter } from "expo-router";
import { listOutboxForUser, RETENTION_DAYS } from "@/store/outbox";
import { requestAccountDeletion, requestAccountExport } from "@/store/accountActions";
import { fetchAccountIdentity, fetchServerRecordStats } from "@/store/profile";
import { experienceCopy, stanceCopy } from "@/ui/copy/personalization";
import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import type { RecordStats } from "@/domain/models";

export default function ProfileScreen() {
  const router = useRouter();
  const userId = useAuthStore((s) => s.userId);
  const signOut = useAuthStore((s) => s.signOut);
  const profile = useSkaterProfileStore((s) => s.profile);
  const offline = useOffline();
  const isPro = useBillingStore((s) => s.isPro);
  const syncing = useBillingStore((s) => s.syncing);
  const [typed, setTyped] = useState("");
  const deleting = useRef(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [tier, setTier] = useState<string | null>(null);
  const [stats, setStats] = useState<RecordStats | null>(null);
  const [statsUnavailable, setStatsUnavailable] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      void fetchAccountIdentity().then((res) => {
        if (!res.ok || useAuthStore.getState().userId !== userId) return;
        setEmail(res.data.email ?? null);
        setTier(res.data.tier);
      });
      void fetchServerRecordStats().then((res) => {
        if (useAuthStore.getState().userId !== userId) return;
        if (!res.ok) {
          setStatsUnavailable(true);
          return;
        }
        setStatsUnavailable(false);
        setStats(res.data);
      });
    }, [userId]),
  );

  async function confirmSignOut() {
    if (!userId || busy) return;
    const rows = await listOutboxForUser(userId);
    if (useAuthStore.getState().userId !== userId) return;
    const count = rows.filter((r) => r.state !== "ready" && r.state !== "cancelled").length;
    Alert.alert("Sign out?", [
      `${count} queued clip${count === 1 ? "" : "s"} on this phone.`,
      `Only this account can access your local clips. Sign back in within ${RETENTION_DAYS} days to keep them. Library originals are untouched.`,
    ].join(" "), [
      { text: "Stay signed in", style: "cancel" },
      { text: "Sign out", onPress: () => {
        if (useAuthStore.getState().userId === userId) void signOut();
      } },
    ]);
  }

  async function shareExport() {
    if (busy || offline || !userId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await requestAccountExport();
      if (!res.ok || userId !== useAuthStore.getState().userId) {
        setError("Your data could not be exported. Check your connection and try again.");
        return;
      }
      await Share.share({
        title: "OnFlow account data",
        message: JSON.stringify(res.data, null, 2),
      });
    } catch {
      setError("The share sheet could not be opened.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmAccountDeletion() {
    if (!userId || busy || offline || typed !== "DELETE" || deleting.current) return;
    deleting.current = true;
    setBusy(true);
    setError(null);
    const owner = userId;
    try {
      const result = await requestAccountDeletion(owner);
      if (!result.ok) {
        setError("Account deletion could not be requested. Try again while connected.");
        return;
      }
      setConfirmDelete(false);
      setTyped("");
    } catch {
      setError("Your request may have been received, but local cleanup was interrupted. Check your account status.");
    } finally {
      deleting.current = false;
      setBusy(false);
    }
  }

  const stance = profile?.naturalStance ? stanceCopy[profile.naturalStance].label : null;
  const experience = profile?.experienceLevel ? experienceCopy[profile.experienceLevel].label : null;

  return (
    <ScreenSafeArea>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: space.xl, gap: space.lg }}
      >
        <ScreenHeader kicker="Account" title="PROFILE" />
        <View style={{ gap: space.xs }}>
          <Text style={{ ...textStyle.body, color: color.textPrimary }}>
            {email ?? "Signed in with Apple"}
          </Text>
          <Text style={{ ...textStyle.bodySm, color: color.textSecondary }}>
            {[stance, experience, isPro || tier === "pro" ? "Pro" : tier ? "Free" : null]
              .filter(Boolean)
              .join(" · ") || "Plan unavailable"}
          </Text>
        </View>
        <View style={{ gap: space.xs }}>
          <Text style={{ ...textStyle.label, color: color.textSecondary }}>Record</Text>
          {statsUnavailable || !stats ? (
            <Text style={{ ...textStyle.bodySm, color: color.textSecondary }}>
              {statsUnavailable ? "Statistics unavailable." : "Loading statistics…"}
            </Text>
          ) : (
            <Text style={{ ...textStyle.body, color: color.textPrimary }}>
              {`${stats.sessions} sessions · ${stats.attempts} attempts · ${stats.landed} landed`}
            </Text>
          )}
        </View>
        <Button label="Personalization" disabled={busy} variant="secondary" onPress={() => router.push("/personalization")} />
        <Button label="Session history" disabled={busy} variant="secondary" onPress={() => router.push("/history")} />
        <Button
          label={syncing ? "Check plan sync" : isPro ? "Manage Pro" : "Subscription"}
          disabled={busy}
          onPress={() => router.push("/paywall")}
        />
        <LegalLinks includeDeletion />
        {offline ? (
          <Text accessibilityRole="alert" style={{ ...textStyle.bodySm, color: color.amber }}>
            Export and account deletion need an internet connection.
          </Text>
        ) : null}
        <Button label="Export my data" disabled={busy || offline} variant="secondary" onPress={() => void shareExport()} />
        <Button label="Sign out" disabled={busy} variant="secondary" onPress={() => void confirmSignOut()} />
        <View style={{ marginTop: space.xl, gap: space.md, borderTopWidth: 1, borderTopColor: color.hairline, paddingTop: space.xl }}>
          {confirmDelete ? (
            <>
              <Text style={{ ...textStyle.h2, color: color.textPrimary }}>Delete your account?</Text>
              <Text style={{ ...textStyle.body, color: color.textSecondary }}>
                This permanently removes your account, skate history and OnFlow’s local copies, including queued clips. Your library originals stay on your phone. Cancel any subscription separately in Apple Settings.
              </Text>
              <TextField
                accessibilityLabel="Type DELETE to confirm account deletion"
                placeholder="Type DELETE to confirm"
                autoCapitalize="characters"
                autoCorrect={false}
                editable={!busy}
                value={typed}
                onChangeText={setTyped}
              />
              <Button
                label="Keep my account"
                disabled={busy}
                variant="secondary"
                onPress={() => { setConfirmDelete(false); setTyped(""); setError(null); }}
              />
              <Button
                label="Permanently delete account"
                variant="destructive"
                disabled={busy || offline || typed !== "DELETE"}
                onPress={() => void confirmAccountDeletion()}
              />
            </>
          ) : (
            <Button label="Delete account" disabled={busy || offline} variant="destructive" onPress={() => setConfirmDelete(true)} />
          )}
          {error ? <Text accessibilityRole="alert" style={{ ...textStyle.bodySm, color: color.red }}>{error}</Text> : null}
        </View>
      </ScrollView>
    </ScreenSafeArea>
  );
}
