import { FlowMark } from "@/ui/components/FilmActions";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, View, Alert, AppState, BackHandler, Text } from "react-native";
import { cancelOutbox } from "@/store/outbox";
import { useClips } from "@/ui/hooks/useClips";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { color, space, textStyle } from "@/ui/tokens";
import { Button } from "@/ui/components/Button";
import { StageList } from "@/ui/components/StageList";
import { UploadProgress } from "@/ui/components/UploadProgress";
import { ErrorPanel } from "@/ui/components/States";
import { AsphaltSurface } from "@/ui/components/AsphaltSurface";
import { ScreenHeader, ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { getOwnedRow as getOutbox } from "@/store/upload";
import { useSessionStore } from "@/store/sessionStore";
import { recoverClipSession, type RecoveryChoice } from "@/store/recoverClipSession";
import { useOffline } from "@/ui/hooks/useOffline";
import { useAuthStore } from "@/store/authStore";
import { useBillingStore } from "@/store/billingStore";
import { useTransfers, retryAfterSync, retryOutboxRow, runOutboxRow } from "@/store/upload";
import {
  backoffDue,
  analyzingFailureKind,
  analyzingPhase,
  isTerminal,
  progressFraction,
} from "@/domain/outbox";
import { asErrorKind, type ErrorKind } from "@/ui/copy/errors";

export default function AnalyzingScreen() {
  const { localId } = useLocalSearchParams<{ localId: string }>();
  const router = useRouter();
  const userId = useAuthStore((s) => s.userId);
  const isPro = useBillingStore((s) => s.isPro);
  const offline = useOffline();
  const activeSession = useSessionStore((s) => s.session);
  const [recovering, setRecovering] = useState(false);
  const [recoveryError, setRecoveryError] = useState(false);
  const [paused, setPaused] = useState(false);
  const row = useClips(userId).find((r) => r.localId === localId);
  const missing = !row || row.state === "cancelled";
  const [slow, setSlow] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 45_000);
    return () => clearTimeout(t);
  }, [retryNonce]);

  // The screen observes the durable pipeline. Only a focused screen may
  // navigate, and leaving this screen never invalidates the running request.
  useFocusEffect(
    useCallback(() => {
      if (!localId || !userId) return;
      let active = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const start = Date.now();
      const tick = async () => {
        const current = await getOutbox(localId);
        if (!active || !current || current.ownerUserId !== userId || current.state === "cancelled") return;
        if (current.state === "review") {
          router.replace(`/review?take=${localId}`);
          return;
        }
        if (current.state === "ready" && current.clipId) {
          router.replace(`/result?clipId=${current.clipId}&localId=${localId}`);
          return;
        }
        if (isTerminal(current) || offline) return;
        if (Date.now() - start > 300000) {
          setPaused(true);
          return;
        }
        if (AppState.currentState === "active" && backoffDue(current.nextRetryAt)) {
          void runOutboxRow(localId).catch(() => {
            if (active) setPaused(true);
          });
        }
        timer = setTimeout(check, Date.now() - start > 30000 ? 5000 : 2000);
      };
      function check() {
        void tick().catch(() => {
          if (active) setPaused(true);
        });
      }
      setPaused(false);
      check();
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        router.dismissTo("/capture");
        return true;
      });
      return () => {
        active = false;
        if (timer) clearTimeout(timer);
        back.remove();
      };
    }, [localId, router, retryNonce, userId, offline, row?.state]),
  );

  const phase = analyzingPhase(row?.state ?? "pending", row?.jobPhase ?? null);
  const transfer = useTransfers((s) => (localId ? s[localId] : undefined));
  const fraction =
    row && transfer && transfer.owner === userId
      ? progressFraction({ ...row, bytesUploaded: transfer.sent })
      : null;
  const failureKind: ErrorKind = asErrorKind(analyzingFailureKind(row?.errorKind ?? null, null));

  function onFailurePrimary() {
    if (failureKind === "session_end_upload_window_expired" || failureKind === "capture_after_session_end") {
      router.replace("/history");
      return;
    }
    if (failureKind === "quota_exhausted" || failureKind === "tier_gate") {
      router.push("/paywall");
      return;
    }
    if (failureKind === "auth_expired") {
      router.replace("/sign-in");
      return;
    }
    if (
      failureKind === "upload_failed_retryable" ||
      failureKind === "offline" ||
      failureKind === "rate_limited" ||
      failureKind === "analysis_failed" ||
      failureKind === "contract_error" ||
      failureKind === "unknown"
    ) {
      if (!localId) return;
      setSlow(false);
      void retryOutboxRow(localId).then(() => setRetryNonce((n) => n + 1));
      return;
    }
    router.dismissTo("/capture");
  }

  async function recover(choice: RecoveryChoice) {
    if (!localId || recovering) return;
    setRecovering(true);
    setRecoveryError(false);
    try {
      const saved = await recoverClipSession(localId, choice);
      if (!saved) setRecoveryError(true);
      setRetryNonce((n) => n + 1);
    } catch {
      setRecoveryError(true);
    } finally {
      setRecovering(false);
    }
  }

  if (offline && row && !isTerminal(row)) {
    return (
      <ScreenSafeArea style={{ padding: space.xl, justifyContent: "center", gap: space.lg }}>
        <ScreenHeader kicker={row.trick?.canonicalName} title="Saved on this phone" />
        <Text style={{ ...textStyle.bodyLg, color: color.textPrimary }}>
          We’ll resume when you’re connected. Keep skating.
        </Text>
        <Button label="Keep filming" onPress={() => router.dismissTo("/capture")} />
        <Button label="View tape" variant="secondary" onPress={() => router.replace("/history")} />
      </ScreenSafeArea>
    );
  }

  if (missing || paused) {
    return (
      <ScreenSafeArea style={{ padding: space.xl, gap: space.lg, justifyContent: "center" }}>
        <Text style={{ ...textStyle.body, color: color.textPrimary }}>
          {missing
            ? "This clip isn’t available on this account."
            : "The review hasn’t finished yet. Check again here or in History."}
        </Text>
        {!missing ? <Button label="Check again" onPress={() => setRetryNonce((n) => n + 1)} /> : null}
        <Button label="History" variant="secondary" onPress={() => router.replace("/history")} />
      </ScreenSafeArea>
    );
  }

  if (phase === "FAILED" && failureKind === "session_missing" && row && !row.clipId) {
    return (
      <ScreenSafeArea style={{ padding: space.xl, gap: space.lg, justifyContent: "center" }}>
        <ScreenHeader kicker="Session unavailable" title="KEEP YOUR CLIP" />
        <Text style={{ ...textStyle.body, color: color.textPrimary }}>
          Choose where this clip belongs. Its original capture time stays the same.
        </Text>
        {activeSession && activeSession.id !== row.sessionId && !activeSession.endedAt ? (
          <Button
            disabled={recovering}
            label="Use current session"
            onPress={() => void recover(activeSession.id)}
          />
        ) : null}
        {row.originalSession ? (
          <Button
            disabled={recovering}
            label="Recreate original session"
            onPress={() => void recover("restore")}
          />
        ) : null}
        <Button
          disabled={recovering}
          label="Keep unassigned"
          variant="secondary"
          onPress={() => void recover("unassigned")}
        />
        {recoveryError ? (
          <Text accessibilityRole="alert" style={{ ...textStyle.body, color: color.amber }}>
            Couldn’t save that choice. Try again.
          </Text>
        ) : null}
        <Button
          disabled={recovering}
          label="Decide later"
          variant="secondary"
          onPress={() => router.replace("/history")}
        />
      </ScreenSafeArea>
    );
  }

  if (phase === "FAILED") {
    return (
      <AsphaltSurface>
        <ScreenSafeArea style={{ justifyContent: "center" }}>
          {isPro && (failureKind === "quota_exhausted" || failureKind === "tier_gate") ? (
            <ErrorPanel
              kind="entitlement_syncing"
              onPrimary={() =>
                void (async () => {
                  await useBillingStore.getState().refresh();
                  const billing = useBillingStore.getState();
                  if (billing.owner === userId && billing.isPro && !billing.syncing && localId) {
                    await retryAfterSync(localId);
                    setRetryNonce((n) => n + 1);
                  }
                })()
              }
            />
          ) : (
            <ErrorPanel kind={failureKind} onPrimary={onFailurePrimary} />
          )}
          <Button label="Home" variant="secondary" onPress={() => router.replace("/")} />
        </ScreenSafeArea>
      </AsphaltSurface>
    );
  }

  return (
    <AsphaltSurface>
      <ScreenSafeArea>
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, padding: space.xxl, justifyContent: "center", gap: space.xl }}
        >
          <View
            style={{
              alignSelf: "center",
              borderRadius: 70,
              width: 132,
              height: 132,
              justifyContent: "center",
              alignItems: "center",
              borderWidth: 6,
              borderColor: color.hairlineHi,
            }}
          >
            <FlowMark size={58} />
            <ActivityIndicator accessibilityLabel={phase} color={color.orange} />
          </View>
          <Text
            accessibilityRole="header"
            style={{ ...textStyle.coachingCue, color: color.textPrimary, textAlign: "center" }}
          >
            {phase === "UPLOADING"
              ? "Uploading attempt"
              : phase === "QUEUED"
                ? "Attempt queued"
                : phase === "READY"
                  ? "Review ready"
                  : "Analyzing attempt"}
          </Text>
          <StageList phase={phase} state={row?.state} />
          {phase === "UPLOADING" ? <UploadProgress fraction={fraction} /> : null}
          {phase !== "UPLOADING" ? (
            <Text style={{ ...textStyle.body, color: color.textSecondary }}>
              {offline
                ? "Saved on this phone. Retry when connected."
                : slow
                  ? "Still reviewing. You can keep filming — this'll be in your History when it's done."
                  : "Reviewing the clip you called. This is not trick detection."}
            </Text>
          ) : null}
          <Button label="Keep filming" variant="secondary" onPress={() => router.dismissTo("/capture")} />
          {row && userId && !isTerminal(row) && (
            <Button
              label="Remove from queue"
              variant="secondary"
              onPress={() => {
                Alert.alert(
                  "Remove this clip?",
                  "This removes the local queue entry. An upload already sent may still finish.",
                  [
                    { text: "Keep", style: "cancel" },
                    {
                      text: "Remove",
                      style: "destructive",
                      onPress: () => {
                        if (useAuthStore.getState().userId !== userId) return;
                        void cancelOutbox(row.localId, userId)
                          .then(() => {
                            if (useAuthStore.getState().userId === userId) router.replace("/history");
                          })
                          .catch(() =>
                            Alert.alert("Couldn’t remove clip", "Try again from Progression Tape."),
                          );
                      },
                    },
                  ],
                );
              }}
            />
          )}
        </ScrollView>
      </ScreenSafeArea>
    </AsphaltSurface>
  );
}
