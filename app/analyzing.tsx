import { FlowMark } from "@/ui/components/FilmActions";
import { cancelOutbox } from "@/store/outbox";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, View, Alert, AppState, BackHandler, Text } from "react-native";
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
import {
  useTransfers,
  applyJobPoll,
  retryAfterSync,
  pollJob,
  retryOutboxRow,
  runOutboxRow,
} from "@/store/upload";
import { queryClient } from "@/store/queryClient";
import {
  backoffDue,
  analyzingFailureKind,
  analyzingPhase,
  isTerminal,
  progressFraction,
} from "@/domain/outbox";
import type { AnalysisResult, OutboxRow } from "@/domain/models";
import { asErrorKind, type ErrorKind } from "@/ui/copy/errors";

export default function AnalyzingScreen() {
  const { localId } = useLocalSearchParams<{ localId: string }>();
  const owner = useAuthStore((s) => s.userId);
  return owner ? <OwnedScreen key={JSON.stringify([owner, localId])} /> : null;
}

function OwnedScreen() {
  const { localId } = useLocalSearchParams<{ localId: string }>();
  const router = useRouter();
  const userId = useAuthStore((s) => s.userId);
  const isPro = useBillingStore((s) => s.isPro);
  const offline = useOffline();
  const activeSession = useSessionStore((s) => s.session);
  const [recovering, setRecovering] = useState(false);
  const [recoveryError, setRecoveryError] = useState(false);
  const [paused, setPaused] = useState(false);
  const [missing, setMissing] = useState(false);
  const [row, setRow] = useState<OutboxRow | null>(null);
  const [job, setJob] = useState<AnalysisResult | null>(null);
  const [slow, setSlow] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 45_000);
    return () => clearTimeout(t);
  }, [retryNonce]);

  useFocusEffect(
    useCallback(() => {
      if (!localId || !userId) {
        setMissing(true);
        return;
      }
      setMissing(false);
      setPaused(false);
      let cancelled = false;
      let delay = 2000;
      const started = Date.now();
      let timer: ReturnType<typeof setTimeout> | null = null;

      const tick = async () => {
        const current = await getOutbox(localId);
        if (cancelled || useAuthStore.getState().userId !== userId) return;
        if (!current || current.state === "cancelled") {
          setMissing(true);
          return;
        }
        setRow(current);

        if (current.state === "ready" && current.clipId) {
          router.replace(`/result?clipId=${current.clipId}&localId=${localId}`);
          return;
        }

        if (current.state === "failed_permanent") return;
        if (current.state === "failed_retryable") {
          if (offline) return;
          if (backoffDue(current.nextRetryAt)) await runOutboxRow(localId);
          if (cancelled) return;
        }

        if (
          current.state === "pending" ||
          current.state === "presigning" ||
          current.state === "uploading" ||
          current.state === "uploaded" ||
          current.state === "requesting_analysis"
        ) {
          void runOutboxRow(localId).catch(() => {
            if (!cancelled) setPaused(true);
          });
        }

        if (current.clipId && current.state === "analyzing") {
          const polled = await pollJob(current.clipId);
          if (cancelled || useAuthStore.getState().userId !== userId) return;
          if (!polled.ok && polled.error.retryAfterSeconds) {
            delay = Math.max(delay, polled.error.retryAfterSeconds * 1000);
          }
          const settled = await applyJobPoll(current, polled);
          if (cancelled || useAuthStore.getState().userId !== userId) return;
          if (!settled) {
            setMissing(true);
            return;
          }
          setRow(settled);
          if (polled.ok && polled.data.clipId === current.clipId && settled.state !== "cancelled") {
            setJob(polled.data);
            if (polled.data.status === "completed" && settled.state === "ready") {
              queryClient.setQueryData(["result", userId, current.clipId], polled.data);
            }
          }
        }

        const latest = await getOutbox(localId);
        if (cancelled || useAuthStore.getState().userId !== userId) return;
        if (!latest || latest.state === "cancelled") {
          setMissing(true);
          return;
        }
        setRow(latest);
        if (latest?.state === "ready" && latest.clipId) {
          router.replace(`/result?clipId=${latest.clipId}&localId=${localId}`);
          return;
        }
        if (latest && isTerminal(latest)) return;
        if (latest?.state === "failed_retryable" && offline) return;
        // Never report a failed review just because Gemini/queue is slow.

        const elapsed = Date.now() - started;
        if (elapsed >= 300_000 || delay > 300_000 - elapsed) {
          setPaused(true);
          return;
        }
        delay = Math.max(delay, elapsed > 30_000 ? 5_000 : 2_000);
        timer = setTimeout(
          () =>
            void tick().catch(() => {
              if (!cancelled) setPaused(true);
            }),
          delay,
        );
      };

      void tick().catch(() => {
        if (!cancelled) setPaused(true);
      });
      const app = AppState.addEventListener("change", (next) => {
        if (next === "active" && timer) {
          clearTimeout(timer);
          timer = null;
          void tick().catch(() => {
            if (!cancelled) setPaused(true);
          });
        }
      });
      return () => {
        cancelled = true;
        if (timer) clearTimeout(timer);
        app.remove();
      };
    }, [localId, router, retryNonce, userId, offline]),
  );

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        router.replace("/capture");
        return true;
      });
      return () => sub.remove();
    }, [router]),
  );

  const phase = analyzingPhase(row?.state ?? "pending", job?.status ?? null);
  const transfer = useTransfers((s) => (localId ? s[localId] : undefined));
  const fraction =
    row && transfer && transfer.owner === userId
      ? progressFraction({ ...row, bytesUploaded: transfer.sent })
      : null;
  const failureKind: ErrorKind = asErrorKind(
    analyzingFailureKind(row?.errorKind ?? null, job?.failureReason ?? null),
  );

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
      setJob(null);
      setSlow(false);
      void retryOutboxRow(localId).then(() => setRetryNonce((n) => n + 1));
      return;
    }
    router.replace("/capture");
  }

  async function recover(choice: RecoveryChoice) {
    if (!localId || recovering) return;
    setRecovering(true);
    setRecoveryError(false);
    try {
      const saved = await recoverClipSession(localId, choice);
      if (!saved) setRecoveryError(true);
      setJob(null);
      setRetryNonce((n) => n + 1);
    } catch {
      setRecoveryError(true);
    } finally {
      setRecovering(false);
    }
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
          <Button label="Keep filming" variant="secondary" onPress={() => router.replace("/capture")} />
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
