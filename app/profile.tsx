import { FilmActions } from "@/ui/components/FilmActions";
import { Pressable, Alert, ScrollView, Share, Text, View } from "react-native";
import { color, space, textStyle } from "@/ui/tokens";
import { Button } from "@/ui/components/Button";
import { LegalLinks } from "@/ui/components/LegalLinks";
import { useOffline } from "@/ui/hooks/useOffline";
import { useBillingStore } from "@/store/billingStore";
import { TextField } from "@/ui/components/Form";
import { ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { useAuthStore } from "@/store/authStore";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useFocusEffect, useRouter } from "expo-router";
import { listOutboxForUser, RETENTION_DAYS } from "@/store/outbox";
import {
  loadActivity,
  stopClipRetention,
  requestAccountDeletion,
  requestAppleDeletion,
  requestAccountExport,
} from "@/store/accountActions";
import { useCallback, useRef, useState } from "react";

export default function ProfileScreen() {
  const router = useRouter();
  const userId = useAuthStore((s) => s.userId);
  const signOut = useAuthStore((s) => s.signOut);
  const offline = useOffline();
  const isPro = useBillingStore((s) => s.isPro);
  const syncing = useBillingStore((s) => s.syncing);
  const [typed, setTyped] = useState("");
  const deleting = useRef(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const client = useQueryClient();
  const activityKey = ["accountActivity", userId];
  const activity = useQuery({
    queryKey: activityKey,
    queryFn: () => loadActivity(userId ?? ""),
    enabled: focused && !!userId && !offline,
    staleTime: 0,
  });
  const profile = activity.data?.user_id === userId ? activity.data : undefined;

  async function optOut() {
    if (!userId || offline || busy || !profile?.clip_retention_consent) return;
    setBusy(true);
    setError(null);
    try {
      await client.cancelQueries({ queryKey: activityKey });
      if (await stopClipRetention(userId)) {
        client.setQueryData(activityKey, { ...profile, clip_retention_consent: false });
      } else {
        setError("Couldn’t confirm the change. Check your connection and try again.");
      }
    } catch {
      setError("Couldn’t confirm the change. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmSignOut() {
    if (!userId || busy) return;
    const rows = await listOutboxForUser(userId);
    if (useAuthStore.getState().userId !== userId) return;
    const count = rows.filter((r) => r.state !== "ready" && r.state !== "cancelled").length;
    Alert.alert(
      "Sign out?",
      [
        `${count} queued clip${count === 1 ? "" : "s"} on this phone.`,
        `Only this account can access your local clips. Sign back in within ${RETENTION_DAYS} days to keep them. Library originals are untouched.`,
      ].join(" "),
      [
        { text: "Stay signed in", style: "cancel" },
        {
          text: "Sign out",
          onPress: () => {
            if (useAuthStore.getState().userId === userId) void signOut();
          },
        },
      ],
    );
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

  async function confirmAccountDeletion(manual = false) {
    if (!userId || busy || offline || typed !== "DELETE" || deleting.current) return;
    deleting.current = true;
    setBusy(true);
    setError(null);
    const owner = userId;
    try {
      const result = manual ? await requestAccountDeletion(owner) : await requestAppleDeletion(owner);
      if (!result.ok) {
        if (useAuthStore.getState().userId !== owner) return;
        const { code, status } = result.error;
        if (code === "apple_cancelled") return;
        if (!manual && (status === 404 || code === "apple_revocation_unconfigured" ||
            code === "apple_revocation_unavailable" || code === "apple_prompt_unavailable" ||
            code === "apple_account_mismatch")) {
          Alert.alert("Apple disconnection unavailable", [
            "You can try again later or delete your OnFlow account now.",
            "If you delete now and use Sign in with Apple, remove OnFlow separately in Settings under your name → Sign in with Apple → OnFlow.",
          ].join(" "), [
            { text: "Keep my account", style: "cancel" },
            { text: "Delete OnFlow only", style: "destructive", onPress: () => {
              if (useAuthStore.getState().userId === owner) void confirmAccountDeletion(true);
            } },
          ]);
          return;
        }
        setError(code === "apple_authorization_invalid"
          ? "Confirm with the same Apple Account you used to sign in. Your account is unchanged."
          : "Couldn’t confirm deletion. Check your account status before trying again.");
        return;
      }
      setConfirmDelete(false);
      setTyped("");
    } catch {
      setError(
        "Your request may have been received, but local cleanup was interrupted. Check your account status.",
      );
    } finally {
      deleting.current = false;
      setBusy(false);
    }
  }

  return (
    <ScreenSafeArea>
      <FilmActions />
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: space.xl, gap: space.lg }}
      >
        {profile ? (
          <View style={{ gap: space.md }}>
            <Text selectable style={{ ...textStyle.body, color: color.textPrimary }}>
              {profile.email || "Apple account"} · {profile.tier.toUpperCase()}
            </Text>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              {(
                [
                  ["Sessions", profile.sessions],
                  ["Attempts", profile.attempts],
                  ["Landed", profile.landed],
                ] as const
              ).map(([label, value]) => (
                <View
                  key={label}
                  accessible
                  accessibilityLabel={label + " " + value}
                  style={{ flex: 1, gap: space.xs }}
                >
                  <Text style={{ ...textStyle.h1, color: color.textPrimary }}>{value}</Text>
                  <Text style={{ ...textStyle.bodySm, color: color.textSecondary }}>{label}</Text>
                </View>
              ))}
            </View>
            <Text style={{ ...textStyle.bodySm, color: color.textSecondary }}>
              {offline || activity.isError ? "Last synced counts" : "Synced sessions and your manual calls"}
            </Text>
          </View>
        ) : (
          <Text style={{ ...textStyle.bodySm, color: color.textSecondary }}>
            {offline
              ? "Connect to load account statistics."
              : activity.isError
                ? "Account statistics unavailable."
                : "Loading account…"}
          </Text>
        )}
        {activity.isError && !offline && (
          <Button label="Retry account sync" variant="secondary" onPress={() => void activity.refetch()} />
        )}
        <View style={{ borderTopWidth: 1, borderColor: color.hairlineHi }}>
          {(
            [
              ["/history", "Progression Tape"],
              ["/flow", "Battle sessions"],
              ["/paywall", syncing ? "Check plan sync" : isPro ? "Manage Pro" : "Credits & plan"],
              ["/personalization", "Personalization"],
              ["/storage", "Video storage"],
              ["/overview", "Session overview"],
            ] as const
          ).map(([href, label]) => (
            <Pressable
              key={href}
              accessibilityRole="button"
              disabled={busy}
              accessibilityState={{ disabled: busy }}
              onPress={() => router.navigate(href)}
              style={({ pressed }) => ({
                minHeight: 60,
                flexDirection: "row",
                alignItems: "center",
                gap: space.md,
                borderBottomWidth: 1,
                borderColor: color.hairlineHi,
                backgroundColor: pressed ? color.surface : color.bg,
              })}
            >
              <Text style={{ ...textStyle.instruction, flex: 1, color: color.textPrimary }}>{label}</Text>
              <Text accessible={false} style={{ ...textStyle.h1, color: color.textPrimary }}>
                ›
              </Text>
            </Pressable>
          ))}
        </View>
        {profile && (
          <Text style={{ ...textStyle.bodySm, color: color.textSecondary }}>
            {offline || activity.isError ? "Last synced preference · " : ""}Clip retention for model training
            is {profile.clip_retention_consent ? "on" : "off"}.
          </Text>
        )}
        {profile?.clip_retention_consent && (
          <Button
            label="Stop retaining future clips"
            variant="secondary"
            disabled={busy || offline}
            onPress={() =>
              Alert.alert(
                "Stop retaining future clips?",
                "Previously retained clips will remain. Contact support to request their removal.",
                [
                  { text: "Cancel", style: "cancel" },
                  { text: "Turn off", onPress: () => void optOut() },
                ],
              )
            }
          />
        )}
        <LegalLinks includeDeletion />
        {offline ? (
          <Text accessibilityRole="alert" style={{ ...textStyle.bodySm, color: color.amber }}>
            Export and account deletion need an internet connection.
          </Text>
        ) : null}
        <Button
          label="Export my data"
          disabled={busy || offline}
          variant="secondary"
          onPress={() => void shareExport()}
        />
        <Button label="Sign out" disabled={busy} variant="secondary" onPress={() => void confirmSignOut()} />
        <View
          style={{
            marginTop: space.xl,
            gap: space.md,
            borderTopWidth: 1,
            borderTopColor: color.hairline,
            paddingTop: space.xl,
          }}
        >
          {confirmDelete ? (
            <>
              <Text style={{ ...textStyle.h2, color: color.textPrimary }}>Delete your account?</Text>
              <Text style={{ ...textStyle.body, color: color.textSecondary }}>
                This permanently removes your account, skate history and OnFlow’s local copies, including
                queued clips. Your library originals stay on your phone. Confirm with Apple to disconnect OnFlow.
                Cancel any subscription separately in Apple Settings.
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
                onPress={() => {
                  setConfirmDelete(false);
                  setTyped("");
                  setError(null);
                }}
              />
              <Button
                label="Permanently delete account"
                variant="destructive"
                disabled={busy || offline || typed !== "DELETE"}
                onPress={() => void confirmAccountDeletion()}
              />
            </>
          ) : (
            <Button
              label="Delete account"
              disabled={busy || offline}
              variant="destructive"
              onPress={() => setConfirmDelete(true)}
            />
          )}
          {error ? (
            <Text accessibilityRole="alert" style={{ ...textStyle.bodySm, color: color.red }}>
              {error}
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </ScreenSafeArea>
  );
}
