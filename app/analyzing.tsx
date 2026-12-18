import { useEffect, useState } from "react";
import { AppState, BackHandler, Text } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { color, space, textStyle } from "@/ui/tokens";
import { Button } from "@/ui/components/Button";
import { StageList } from "@/ui/components/StageList";
import { UploadProgress } from "@/ui/components/UploadProgress";
import { ErrorPanel } from "@/ui/components/States";
import { AsphaltSurface } from "@/ui/components/AsphaltSurface";
import { ScreenHeader, ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { getOwnedRow as getOutbox } from "@/store/upload";
import { useAuthStore } from "@/store/authStore";
import { useBillingStore } from "@/store/billingStore";
import { retryAfterSync, pollJob, retryOutboxRow, runOutboxRow } from "@/store/upload";
import { queryClient } from "@/store/queryClient";
import { analyzingFailureKind, analyzingPhase, isTerminal, progressFraction } from "@/domain/outbox";
import type { AnalysisResult, OutboxRow } from "@/domain/models";
import { asErrorKind, type ErrorKind } from "@/ui/copy/errors";

export default function AnalyzingScreen() {
  const { localId } = useLocalSearchParams<{ localId: string }>();
  const router = useRouter();
  const userId = useAuthStore((s) => s.userId);
  const isPro = useBillingStore((s) => s.isPro);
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

  useEffect(() => {
    if (!localId || !userId) { setMissing(true); return; }
    setMissing(false);
    setPaused(false);
    let cancelled = false;
    let delay = 2000;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      const current = await getOutbox(localId);
      if (cancelled || useAuthStore.getState().userId !== userId) return;
      if (!current || current.state === "cancelled") { setMissing(true); return; }
      setRow(current);

      if (current.state === "ready" && current.clipId) {
        router.replace(`/result?clipId=${current.clipId}&localId=${localId}`);
        return;
      }

      if (current.state === "failed_permanent" || current.state === "failed_retryable") {
        return;
      }

      if (
        current.state === "pending" ||
        current.state === "presigning" ||
        current.state === "uploading" ||
        current.state === "uploaded" ||
        current.state === "requesting_analysis"
      ) {
        void runOutboxRow(localId);
      }

      if (current.clipId && current.state === "analyzing") {
        const polled = await pollJob(current.clipId);
        if (cancelled || useAuthStore.getState().userId !== userId) return;
        if (!polled.ok && polled.error.retryAfterSeconds) {
          delay = Math.max(delay, polled.error.retryAfterSeconds * 1000);
        }
        if (polled.ok) {
          setJob(polled.data);
          if (polled.data.status === "completed") {
            queryClient.setQueryData(["result", userId, current.clipId], polled.data);
            await runOutboxRow(localId);
            router.replace(`/result?clipId=${current.clipId}&localId=${localId}`);
            return;
          }
          if (polled.data.status === "failed") {
            await runOutboxRow(localId);
            const failed = await getOutbox(localId);
            if (failed) setRow(failed);
            return;
          }
        } else if (
          polled.error.kind !== "offline" &&
          polled.error.kind !== "rate_limited" &&
          polled.error.kind !== "server" &&
          (polled.error.status ?? 0) < 500
        ) {
          await runOutboxRow(localId);
          const failed = await getOutbox(localId);
          if (failed) setRow(failed);
          return;
        }
      }

      const latest = await getOutbox(localId);
      if (cancelled) return;
      if (latest) setRow(latest);
      if (latest?.state === "ready" && latest.clipId) {
        router.replace(`/result?clipId=${latest.clipId}&localId=${localId}`);
        return;
      }
      if (latest && isTerminal(latest)) return;
      if (latest?.state === "failed_retryable") return;
      // Never report a failed review just because Gemini/queue is slow.

      const elapsed = Date.now() - started;
      if (elapsed >= 300_000 || delay > 300_000 - elapsed) {
        setPaused(true);
        return;
      }
      delay = Math.max(delay, elapsed > 30_000 ? 5_000 : 2_000);
      timer = setTimeout(() => void tick(), delay);
    };

    void tick();
    const app = AppState.addEventListener("change", (next) => {
      if (next === "active" && timer) { clearTimeout(timer); timer = null; void tick(); }
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      app.remove();
    };
  }, [localId, router, retryNonce, userId]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      router.replace("/capture");
      return true;
    });
    return () => sub.remove();
  }, [router]);

  const phase = analyzingPhase(row?.state ?? "pending", job?.status ?? null);
  const fraction = row ? progressFraction(row) : null;
  const failureKind: ErrorKind = asErrorKind(
    analyzingFailureKind(row?.errorKind ?? null, job?.failureReason ?? null),
  );

  function onFailurePrimary() {
    if (failureKind === "session_end_upload_window_expired" || failureKind === "capture_after_session_end") {
      router.replace("/history");
      return;
    }
    if (
      failureKind === "quota_exhausted" ||
      failureKind === "tier_gate"
    ) {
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

  if (missing || paused) {
    return (
      <ScreenSafeArea style={{ padding: space.xl, gap: space.lg, justifyContent: "center" }}>
        <Text style={{ ...textStyle.body, color: color.textPrimary }}>
          {missing ? "This clip isn’t available on this account." : "The review hasn’t finished yet. Check again here or in History."}
        </Text>
        {!missing ? <Button label="Check again" onPress={() => setRetryNonce((n) => n + 1)} /> : null}
        <Button label="History" variant="secondary" onPress={() => router.replace("/history")} />
      </ScreenSafeArea>
    );
  }

  if (phase === "FAILED") {
    return (
      <AsphaltSurface>
        <ScreenSafeArea style={{ justifyContent: "center" }}>
          {isPro && (failureKind === "quota_exhausted" || failureKind === "tier_gate") ? (
            <ErrorPanel kind="entitlement_syncing" onPrimary={() => void (async () => {
              await useBillingStore.getState().refresh();
              const billing = useBillingStore.getState();
              if (billing.owner === userId && billing.isPro && !billing.syncing && localId) {
                await retryAfterSync(localId);
                setRetryNonce((n) => n + 1);
              }
            })()} />
          ) : <ErrorPanel kind={failureKind} onPrimary={onFailurePrimary} />}
          <Button label="Home" variant="secondary" onPress={() => router.replace("/")} />
        </ScreenSafeArea>
      </AsphaltSurface>
    );
  }

  return (
    <AsphaltSurface>
      <ScreenSafeArea style={{ padding: space.xxl, justifyContent: "center", gap: space.lg }}>
        <ScreenHeader kicker="Queue" title={phase} />
        <StageList phase={phase} />
        {phase === "UPLOADING" ? <UploadProgress fraction={fraction} /> : null}
        {phase !== "UPLOADING" ? (
          <Text style={{ ...textStyle.body, color: color.textSecondary }}>
            {slow
              ? "Still reviewing. You can keep filming — this'll be in your History when it's done."
              : "Reviewing the clip you called. This is not trick detection."}
          </Text>
        ) : null}
        <Button label="Keep filming" variant="secondary" onPress={() => router.replace("/capture")} />
      </ScreenSafeArea>
    </AsphaltSurface>
  );
}
