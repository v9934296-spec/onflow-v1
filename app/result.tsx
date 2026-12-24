import { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import * as FileSystem from "expo-file-system";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { sameTrick } from "@/domain/canvas";
import { leaveDecision } from "@/domain/leaveGuard";
import type { AnalysisResult, AttemptOutcome } from "@/domain/models";
import type { CatalogErrorKind } from "@/domain/outbox";
import {
  completedResult,
  interpretResultLoad,
  jobPollDelayMs,
  type ResultLoadPhase,
} from "@/domain/resultLoad";
import { markViewed } from "@/store/history";
import { getOutbox } from "@/store/outbox";
import { useAuthStore } from "@/store/authStore";
import { pollJob } from "@/store/upload";
import { queryClient } from "@/store/queryClient";
import { recordOutcome } from "@/store/attempts";
import { closeSession } from "@/store/sessionActions";
import { useSessionAttemptsStore } from "@/store/sessionAttempts";
import { useSessionStore } from "@/store/sessionStore";
import { Progression } from "@/ui/components/Progression";
import { useClips } from "@/ui/hooks/useClips";
import { ConfirmDialog } from "@/ui/components/Form";
import { OnFlowButton } from "@/ui/components/OnFlowButton";
import { OnFlowDivider } from "@/ui/components/OnFlowDivider";
import { OutcomeSelector } from "@/ui/components/OutcomeSelector";
import { ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { ErrorPanel, Skeleton } from "@/ui/components/States";
import { TrickSlate } from "@/ui/components/TrickSlate";
import { useLeaveGuard } from "@/ui/hooks/useLeaveGuard";
import { useOffline } from "@/ui/hooks/useOffline";
import { outcomeCopy, outcomePrompt } from "@/ui/copy";
import { color, space, textStyle } from "@/ui/tokens";

export default function ResultScreen() {
  const { clipId, localId } = useLocalSearchParams<{ clipId: string; localId?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const currentUserId = useAuthStore((s) => s.userId);
  const rows = useClips(currentUserId);
  const row = rows.find((r) => r.localId === localId && r.clipId === clipId && r.state === "ready");
  const saveLock = useRef(false);
  const [saveError, setSaveError] = useState(false);
  const session = useSessionStore((s) => s.session);
  const activeTrick = useSessionStore((s) => s.trick);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(() =>
    completedResult(row?.analysis ?? queryClient.getQueryData<AnalysisResult>(["result", currentUserId, clipId])),
  );
  const [phase, setPhase] = useState<ResultLoadPhase>(analysis ? "ready" : "loading");
  const [errorKind, setErrorKind] = useState<CatalogErrorKind | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [playbackKey, setPlaybackKey] = useState(0);
  const [outcome, setOutcome] = useState<AttemptOutcome | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [saving, setSaving] = useState(false);
  /** The outbox row this clip came from: its own trick, local file and recorded call. */

  const [localFileExists, setLocalFileExists] = useState<boolean | null>(null);
  const [recorded, setRecorded] = useState(false);
  const delivery = useSessionAttemptsStore((s) => s.userId === currentUserId
    ? s.queue.find((entry) => entry.attempt.id === `clip-${localId}`) : undefined);
  const trick = row?.trick;
  const canRecord = !!row?.sessionId && !!trick && row.state === "ready";
  const offline = useOffline();
  const wasOffline = useRef(offline);

  useEffect(() => {
    if (!localId) return;
    let cancelled = false;
    void getOutbox(localId).then((found) => {
      if (cancelled || !found || found.ownerUserId !== currentUserId || found.sealedUntil || found.clipId !== clipId) return;
      if (found.state !== "ready") return;
      if (delivery?.state === "dead") {
        setOutcome(null);
        setRecorded(false);
      } else if (delivery || found.outcome) {
        setOutcome(delivery?.attempt.outcome ?? found.outcome ?? null);
        setRecorded(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [localId, currentUserId, clipId, delivery]);


  useEffect(() => {
    if (row?.mediaRemoved) { setLocalFileExists(false); return; }
    if (!row?.localUri) {
      setLocalFileExists(null);
      return;
    }
    let active = true;
    setLocalFileExists(null);
    void FileSystem.getInfoAsync(row.localUri)
      .then((info) => { if (active) setLocalFileExists(info.exists); })
      .catch(() => { if (active) setLocalFileExists(false); });
    return () => { active = false; };
  }, [row?.localUri, row?.mediaRemoved, playbackKey]);

  useEffect(() => {
    const hit = completedResult(row?.analysis ?? queryClient.getQueryData<AnalysisResult>(["result", currentUserId, clipId]));
    if (hit && hit.clipId === clipId) {
      setAnalysis(hit);
      setPhase("ready");
      setErrorKind(null);
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const started = Date.now();

    const tick = async () => {
      const elapsedMs = Date.now() - started;
      const waiting = interpretResultLoad({ clipId, poll: null, elapsedMs });
      if (cancelled) return;
      setPhase(waiting.phase);
      setErrorKind(null);
      if (!clipId) {
        setPhase("failed");
        setErrorKind("contract_error");
        return;
      }

      const res = await pollJob(clipId);
      if (cancelled) return;
      const poll = res.ok
        ? { ok: true as const, data: res.data }
        : { ok: false as const, errorKind: res.error.kind };
      const view = interpretResultLoad({ clipId, poll, elapsedMs: Date.now() - started });
      setPhase(view.phase);
      setErrorKind(view.errorKind);
      if (view.analysis) {
        setAnalysis(view.analysis);
        queryClient.setQueryData(["result", currentUserId, clipId], view.analysis);
      }
      if (view.keepPolling) {
        timer = setTimeout(() => void tick(), jobPollDelayMs(Date.now() - started));
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [clipId, retryNonce, currentUserId, row?.analysis]);

  useEffect(() => {
    if (wasOffline.current && !offline && phase === "failed" && errorKind === "offline") {
      setPhase("loading");
      setRetryNonce((n) => n + 1);
    }
    wasOffline.current = offline;
  }, [offline, phase, errorKind]);

  useEffect(() => {
    if (phase === "ready" && currentUserId && analysis?.clipId === clipId) {
      markViewed(currentUserId, clipId);
    }
  }, [phase, currentUserId, analysis, clipId]);

  const resultLeave = leaveDecision({
    screen: "result",
    busy: saving,
    outcomeRecorded: recorded || outcome == null,
  });
  useLeaveGuard(phase === "ready" ? resultLeave : "allow", () => setConfirmLeave(true));

  if (phase !== "ready" || !analysis || analysis.clipId !== clipId) {
    return (
      <ScreenSafeArea>
        {phase === "failed" && errorKind ? (
          <View style={{ flex: 1, justifyContent: "center" }}>
            <ErrorPanel
              kind={errorKind}
              onPrimary={() => {
                setPhase("loading");
                setRetryNonce((n) => n + 1);
              }}
            />
          </View>
        ) : (
          <View style={{ flex: 1, padding: space.lg, gap: space.md, justifyContent: "center" }}>
            <Skeleton height={180} />
            <Text style={{ ...textStyle.body, color: color.textSecondary }}>
              {phase === "slow"
                ? "Still reviewing. You can keep filming — this'll be in History when it's done."
                : "Loading the read."}
            </Text>
          </View>
        )}
        <OnFlowDivider />
        <View
          style={{
            paddingHorizontal: space.lg,
            paddingTop: space.md,
            paddingBottom: Math.max(insets.bottom, space.md),
          }}
        >
          <OnFlowButton
            label={session ? "Keep filming" : "History"}
            size="compact"
            variant="secondary"
            onPress={() => router.replace(session ? "/capture" : "/history")}
          />
        </View>
      </ScreenSafeArea>
    );
  }

  const disagrees =
    recorded && analysis.engineLanded != null && analysis.engineLanded !== "unclear" &&
    outcome != null &&
    (analysis.engineLanded === "yes") !== (outcome === "landed");

  return (
    <ScreenSafeArea>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: space.xl }}>
        <Progression key={clipId + ":" + playbackKey} result={analysis} row={row} rows={rows}
          exists={localFileExists} onRetry={() => setPlaybackKey((n) => n + 1)}
          onFilm={() => void go("/capture")} />

        <TrickSlate
          name={trick?.canonicalName ?? analysis.calledTrick ?? "Attempt"}
          modifiers={[trick?.stance, trick?.direction]}
        />

        <OnFlowDivider weight="rule" />

        {delivery?.state === "dead" ? (
          <Text accessibilityRole="alert" style={{ ...textStyle.body, color: color.red, padding: space.lg }}>
            Your call didn’t sync. Open History to retry or drop the unsynced call.
          </Text>
        ) : recorded && outcome ? (
          <Text style={{ ...textStyle.body, color: color.textPrimary, padding: space.lg }}>
            Your call · {outcomeCopy[outcome].label}{delivery ? " · Pending sync" : ""}
          </Text>
        ) : canRecord ? (
          <>
            <Text style={{ ...textStyle.h2, color: color.textPrimary, padding: space.lg }}>
              {outcomePrompt.toUpperCase()}
            </Text>
            <OutcomeSelector value={outcome} onChange={(next) => { if (!saving) setOutcome(next); }} />
            {outcome ? (
              <OnFlowButton label="Save my call" disabled={saving} onPress={() => void save()} />
            ) : null}
          </>
        ) : null}
        {saveError ? <Text accessibilityRole="alert" style={{ ...textStyle.body, color: color.red }}>
          Couldn’t confirm this outcome. Check sync status in History.
        </Text> : null}

        {disagrees && outcome ? (
          <View style={{ paddingHorizontal: space.lg, paddingTop: space.md }}>
            <Text style={{ ...textStyle.bodySm, color: color.alum }}>
              You recorded {outcomeCopy[outcome].label.toLowerCase()}. The engine read{" "}
              {analysis.engineLanded}. Your call is the record.
            </Text>
          </View>
        ) : null}
      </ScrollView>

      <OnFlowDivider />
      <View
        style={{
          paddingHorizontal: space.lg,
          paddingTop: space.md,
          paddingBottom: Math.max(insets.bottom, space.md),
          gap: space.sm,
        }}
      >
        {session && row?.sessionId === session.id ? (
          <>
        <OnFlowButton
          label={sameTrick(trick, activeTrick) ? "Next attempt" : "Back to camera"}
          size="hero"
          haptic
          loading={saving}
          onPress={() => void go("/capture")}
        />
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <OnFlowButton
            label="Change trick"
            size="compact"
            variant="secondary"
            disabled={saving}
            onPress={() => void go("/trick")}
          />
          <OnFlowButton
            label="End session"
            size="compact"
            variant="quiet"
            disabled={saving}
            onPress={() => setConfirmEnd(true)}
          />
        </View>
          </>
        ) : <OnFlowButton label="History" disabled={saving} onPress={() => void go("/history")} />}
      </View>

      <ConfirmDialog
        visible={confirmLeave}
        title="Save your call?"
        body="The clip stays in History either way."
        primaryLabel="Save and leave"
        secondaryLabel="Leave without recording"
        onPrimary={() => { setConfirmLeave(false); void go("/history"); }}
        onSecondary={() => {
          setConfirmLeave(false);
          router.replace("/flow");
        }}
      />
      <ConfirmDialog
        visible={confirmEnd}
        title="End session?"
        body={
          outcome
            ? "Your call on this attempt is saved first."
            : "This attempt has no outcome recorded. It stays unrecorded."
        }
        primaryLabel="End session"
        secondaryLabel="Keep skating"
        onPrimary={() => {
          setConfirmEnd(false);
          void (async () => {
            if (!(await save())) return;
            if (useSessionStore.getState().session?.id !== row?.sessionId) return;
            await closeSession();
            router.replace("/flow");
          })();
        }}
        onSecondary={() => setConfirmEnd(false)}
      />
    </ScreenSafeArea>
  );

  /** Persisted locally before the request; queued when offline. Never lost. */
  async function save(): Promise<boolean> {
    if (!outcome || recorded) return true;
    if (!localId || !canRecord || saveLock.current) return false;
    saveLock.current = true;
    setSaving(true);
    setSaveError(false);
    try {
      const result = await recordOutcome(outcome, localId, clipId);
      if (result === "saved" || result === "queued") {
        setRecorded(true);
        return true;
      }
      setSaveError(true);
      return false;
    } catch {
      setSaveError(true);
      return false;
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  async function go(to: "/capture" | "/trick" | "/history"): Promise<void> {
    if (!(await save())) return;
    if (to === "/capture") router.dismissTo(to);
    else router.replace(to);
  }
}
