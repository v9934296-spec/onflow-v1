import { milestone } from "@/domain/milestone";
import { BreakthroughCard } from "@/ui/components/BreakthroughCard";
import { sameTrick } from "@/domain/battle";
import { useOwnedRows } from "@/store/useOwnedRows";
import { eligibility, resolveStage } from "@/domain/experience";
import { observations } from "@/domain/coaching";
import { selectBaseline } from "@/domain/delta";
import { DeltaSync } from "@/ui/components/DeltaSync";
import { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import * as FileSystem from "expo-file-system";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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
import { refreshCoaching } from "@/store/outbox";
import { useAuthStore } from "@/store/authStore";
import { pollJob } from "@/store/upload";
import { queryClient } from "@/store/queryClient";
import { recordOutcome } from "@/store/attempts";
import { closeSession } from "@/store/sessionActions";
import { useSessionAttemptsStore } from "@/store/sessionAttempts";
import { useSessionStore } from "@/store/sessionStore";
import { CoachingCanvas } from "@/ui/components/CoachingCanvas";
import { ConfirmDialog } from "@/ui/components/Form";
import { MediaStage } from "@/ui/components/MediaStage";
import { OnFlowButton } from "@/ui/components/OnFlowButton";
import { OnFlowDivider } from "@/ui/components/OnFlowDivider";
import { OutcomeSelector } from "@/ui/components/OutcomeSelector";
import { ReadinessBanner } from "@/ui/components/ReadinessBanner";
import { ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { ErrorPanel, Skeleton } from "@/ui/components/States";
import { BackTitle } from "@/ui/components/FilmActions";
import { useLeaveGuard } from "@/ui/hooks/useLeaveGuard";
import { useOffline } from "@/ui/hooks/useOffline";
import { outcomeCopy, outcomePrompt } from "@/ui/copy";
import { color, space, textStyle } from "@/ui/tokens";

/**
 * The read on one attempt.
 *
 * Footage, supported observations and a separately recorded skater call.
 */
export default function ResultScreen() {
  const { clipId, localId } = useLocalSearchParams<{ clipId: string; localId?: string }>();
  const owner = useAuthStore((s) => s.userId);
  return owner ? <OwnedScreen key={JSON.stringify([owner, localId, clipId])} /> : null;
}

function OwnedScreen() {
  const { clipId, localId } = useLocalSearchParams<{ clipId: string; localId?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const currentUserId = useAuthStore((s) => s.userId);
  const rows = useOwnedRows();
  const [measure, setMeasure] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const activeTrick = useSessionStore((s) => s.trick);
  const saveLock = useRef(false);
  const [cueError, setCueError] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const session = useSessionStore((s) => s.session);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(() =>
    completedResult(queryClient.getQueryData<AnalysisResult>(["result", currentUserId, clipId]), clipId),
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
  const row = rows.find((r) => r.localId === localId && r.clipId === clipId && r.state === "ready");
  const [localFileExists, setLocalFileExists] = useState<boolean | null>(null);
  const [recorded, setRecorded] = useState(false);
  const delivery = useSessionAttemptsStore((s) =>
    s.userId === currentUserId ? s.queue.find((entry) => entry.attempt.id === `clip-${localId}`) : undefined,
  );
  const trick = row?.trick;
  const canRecord = !!row?.sessionId && !!trick && row.state === "ready";
  const offline = useOffline();
  const wasOffline = useRef(offline);

  useEffect(() => {
    if (!row) return;
    if (delivery?.state === "dead") {
      setOutcome(null);
      setRecorded(false);
    } else if (delivery || row.outcome) {
      setOutcome(delivery?.attempt.outcome ?? row.outcome ?? null);
      setRecorded(true);
    }
  }, [row, delivery]);

  useEffect(() => {
    if (row && analysis && currentUserId && phase === "ready") {
      try {
        refreshCoaching(currentUserId, row.localId, analysis);
      } catch {
        setCueError(true);
      }
    }
  }, [analysis, row, currentUserId, phase]);

  useEffect(() => {
    if (!row?.localUri) {
      setLocalFileExists(null);
      return;
    }
    let active = true;
    setLocalFileExists(null);
    void FileSystem.getInfoAsync(row.localUri)
      .then((info) => {
        if (active) setLocalFileExists(info.exists);
      })
      .catch(() => {
        if (active) setLocalFileExists(false);
      });
    return () => {
      active = false;
    };
  }, [row?.localUri, playbackKey]);

  useEffect(() => {
    const hit = completedResult(
      queryClient.getQueryData<AnalysisResult>(["result", currentUserId, clipId]),
      clipId,
    );
    if (hit) {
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
  }, [clipId, retryNonce, currentUserId]);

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

  if (phase !== "ready" || !analysis) {
    return (
      <ScreenSafeArea>
        {phase === "failed" && errorKind ? (
          <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}>
            {row && (
              <MediaStage
                uri={row.localUri}
                fileExists={localFileExists}
                playbackKey={playbackKey}
                accessibilityLabel="Saved footage"
                onRetry={() => setPlaybackKey((n) => n + 1)}
              />
            )}
            <ErrorPanel
              kind={errorKind}
              onPrimary={() => {
                setPhase("loading");
                setRetryNonce((n) => n + 1);
              }}
            />
          </ScrollView>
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

  const current = row;
  const pair = selectBaseline(rows, current ? { ...current, coaching: observations(analysis) } : null);
  const stages = eligibility(analysis, recorded ? outcome : null, !!pair);
  const comparing = measure && resolveStage("measure", stages) === "measure";
  const landed = stages.land && delivery?.state !== "dead";
  const highlight = milestone(current, rows, recorded ? outcome : null, !!delivery);
  const disagrees =
    stages.understand &&
    analysis.readiness === "usable" &&
    !analysis.uncertaintyNotes.length &&
    recorded &&
    analysis.engineLanded != null &&
    analysis.engineLanded !== "unclear" &&
    outcome != null &&
    (analysis.engineLanded === "yes") !== (outcome === "landed");

  return (
    <ScreenSafeArea>
      <BackTitle
        title={
          comparing
            ? "Measure the shift"
            : landed
              ? "Land it"
              : stages.understand
                ? "Understand it"
                : "Review attempt"
        }
        back={() => {
          if (comparing) {
            setMeasure(false);
            scroll.current?.scrollTo({ y: 0, animated: false });
            return;
          }
          if (resultLeave === "block") return;
          if (resultLeave === "confirm") {
            setConfirmLeave(true);
            return;
          }
          if (router.canGoBack()) router.back();
          else router.replace("/");
        }}
      />
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: space.xl }}>
        {comparing && pair ? (
          <DeltaSync
            pair={pair}
            close={() => {
              setMeasure(false);
              scroll.current?.scrollTo({ y: 0, animated: false });
            }}
          />
        ) : (
          <>
            <View
              style={{
                marginHorizontal: space.lg,
                borderRadius: 12,
                overflow: "hidden",
                borderWidth: 1,
                borderColor: color.hairlineHi,
              }}
            >
              <MediaStage
                uri={
                  localFileExists === true && row
                    ? row.localUri
                    : (analysis.videoPlaybackUrl ?? row?.localUri ?? null)
                }
                fileExists={localFileExists}
                playbackKey={playbackKey}
                accessibilityLabel={`${trick?.canonicalName ?? "Attempt"} footage`}
                onRetry={() => setPlaybackKey((n) => n + 1)}
              />
            </View>
            <Text
              style={{
                ...textStyle.evidence,
                color: color.alum,
                marginHorizontal: space.lg,
                paddingVertical: space.sm,
              }}
            >
              {[trick?.canonicalName ?? analysis.calledTrick, trick?.stance, trick?.direction]
                .filter(Boolean)
                .join(" · ")}
            </Text>

            {landed && <BreakthroughCard pending={!!delivery} milestone={highlight} />}
            {analysis.readiness && analysis.readiness !== "usable" ? (
              <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>
                <ReadinessBanner readiness={analysis.readiness} />
              </View>
            ) : null}

            <OnFlowDivider weight="rule" />

            <CoachingCanvas result={analysis} onFilm={() => void go("/capture")} />
            {stages.measure ? (
              <OnFlowButton
                label="Measure the shift →"
                style={{ marginHorizontal: space.lg, marginVertical: space.sm }}
                onPress={() => {
                  setMeasure(true);
                  scroll.current?.scrollTo({ y: 0, animated: false });
                }}
              />
            ) : stages.understand ? (
              <Text style={{ ...textStyle.body, color: color.alum, padding: space.lg }}>
                To compare, film two clear landings with the same trick, stance and direction selected.
              </Text>
            ) : null}
          </>
        )}

        <OnFlowDivider weight="rule" />

        {delivery?.state === "dead" ? (
          <Text accessibilityRole="alert" style={{ ...textStyle.body, color: color.red, padding: space.lg }}>
            Your call didn’t sync. Open History to retry or drop the unsynced call.
          </Text>
        ) : landed && !comparing ? null : recorded && outcome ? (
          <Text style={{ ...textStyle.body, color: color.textPrimary, padding: space.lg }}>
            Your call · {outcomeCopy[outcome].label}
            {delivery ? " · Pending sync" : ""}
          </Text>
        ) : canRecord ? (
          <>
            <Text style={{ ...textStyle.h2, color: color.textPrimary, padding: space.lg }}>
              {outcomePrompt.toUpperCase()}
            </Text>
            <OutcomeSelector
              value={outcome}
              onChange={(next) => {
                if (!saving) setOutcome(next);
              }}
            />
            {outcome ? (
              <OnFlowButton
                label={outcome === "landed" ? "Land it →" : "Save miss"}
                loading={saving}
                onPress={() => {
                  void save().then((ok) => {
                    if (!ok) return;
                    setMeasure(false);
                    scroll.current?.scrollTo({ y: 0, animated: false });
                  });
                }}
              />
            ) : null}
          </>
        ) : null}
        {cueError && (
          <Text accessibilityRole="alert" style={{ ...textStyle.body, color: color.amber }}>
            Couldn’t update the coaching saved on this phone.
          </Text>
        )}
        {saveError ? (
          <Text accessibilityRole="alert" style={{ ...textStyle.body, color: color.red }}>
            Couldn’t confirm this outcome. Check sync status in History.
          </Text>
        ) : null}

        {disagrees && outcome ? (
          <View style={{ paddingHorizontal: space.lg, paddingTop: space.md }}>
            <Text style={{ ...textStyle.bodySm, color: color.alum }}>
              You recorded {outcomeCopy[outcome].label.toLowerCase()}. The engine read {analysis.engineLanded}
              . Your call is the record.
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
              label={
                sameTrick(activeTrick, trick)
                  ? landed
                    ? "Run it again"
                    : "Next attempt"
                  : "Return to camera"
              }
              size="primary"
              haptic
              loading={saving}
              onPress={() => void go("/capture")}
            />
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" }}>
              <OnFlowButton
                label={landed ? "Next trick" : "Change trick"}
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
        ) : (
          <>
            <OnFlowButton label="Return to camera" loading={saving} onPress={() => void go("/capture")} />
            <OnFlowButton
              label="Progression Tape"
              variant="secondary"
              disabled={saving}
              onPress={() => void go("/history")}
            />
          </>
        )}
      </View>

      <ConfirmDialog
        visible={confirmLeave}
        title="Save your call?"
        body="The clip stays in History either way."
        primaryLabel="Save and leave"
        secondaryLabel="Leave without recording"
        onPrimary={() => {
          setConfirmLeave(false);
          void go("/history");
        }}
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
            if (
              !(await save()) ||
              useAuthStore.getState().userId !== currentUserId ||
              useSessionStore.getState().session?.id !== row?.sessionId
            )
              return;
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
    if (!(await save()) || useAuthStore.getState().userId !== currentUserId) return;
    if (to === "/capture") router.dismissTo("/");
    else router.replace(to);
  }
}
