import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import * as FileSystem from "expo-file-system";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { attemptsForSession, mergeAttempts, nextAttemptNumber } from "@/domain/attempts";
import { leaveDecision } from "@/domain/leaveGuard";
import {
  formatClipLength,
  formatFileSize,
  isLocalMediaUri,
  mayDeleteWorkingFile,
} from "@/domain/media";
import { useAuthStore } from "@/store/authStore";
import { releaseReview, reviewDraft } from "@/store/reviewDraft";
import { prepareVideo } from "@/store/prepareVideo";
import { compressionContract } from "@/domain/compression";
import { enqueueClip } from "@/store/enqueueClip";
import { mimeFromUri } from "@/domain/tricks";
import { useSessionAttemptsStore } from "@/store/sessionAttempts";
import { useSessionStore } from "@/store/sessionStore";
import { ConfirmDialog } from "@/ui/components/Form";
import { MediaStage } from "@/ui/components/MediaStage";
import { OnFlowButton } from "@/ui/components/OnFlowButton";
import { OnFlowDivider } from "@/ui/components/OnFlowDivider";
import { OnFlowMeta } from "@/ui/components/OnFlowMeta";
import { ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { ErrorPanel } from "@/ui/components/States";
import { TrickSlate } from "@/ui/components/TrickSlate";
import { useLeaveGuard } from "@/ui/hooks/useLeaveGuard";
import { color, space, textStyle } from "@/ui/tokens";

/**
 * Attempt review. The footage is the hero: it plays immediately, looping,
 * edge to edge, with the trick slate under it and three plain choices.
 * Nothing is uploaded until USE CLIP — retaking or cancelling costs the
 * skater nothing but the file OnFlow recorded itself.
 */
export default function ReviewScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { take: takeId } = useLocalSearchParams<{ take?: string }>();
  const owner = useAuthStore((s) => s.userId);
  const trick = useSessionStore((s) => s.trick);
  const session = useSessionStore((s) => s.session);
  const confirmed = useSessionAttemptsStore((s) => s.confirmed);
  const pending = useSessionAttemptsStore((s) => s.pending);
  const [offerOriginal, setOfferOriginal] = useState(false);
  const [busy, setBusy] = useState(false);
  const enqueueInFlight = useRef(false);
  const [failed, setFailed] = useState(false);
  const [playbackKey, setPlaybackKey] = useState(0);
  const [fileExists, setFileExists] = useState<boolean | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const clip = reviewDraft(takeId, owner);

  const attemptNumber =
    trick && session
      ? nextAttemptNumber(attemptsForSession(mergeAttempts(confirmed, pending), session.id), trick.trickId)
      : null;

  useEffect(() => {
    if (!clip) return;
    if (!isLocalMediaUri(clip.uri)) {
      setFileExists(true);
      return;
    }
    setFileExists(null);
    let cancelled = false;
    void FileSystem.getInfoAsync(clip.uri)
      .then((info) => {
        if (!cancelled) setFileExists(info.exists);
      })
      .catch(() => {
        if (!cancelled) setFileExists(false);
      });
    return () => {
      cancelled = true;
    };
  }, [clip, playbackKey]);

  const reviewLeave = leaveDecision({
    screen: "review",
    busy,
    mediaKind: clip?.mediaKind,
  });
  useLeaveGuard(clip ? reviewLeave : "allow", () => setConfirmDiscard(true));

  if (!clip) {
    return (
      <ScreenSafeArea style={{ justifyContent: "center" }}>
        <ErrorPanel kind="clip_unreadable" onPrimary={() => router.replace("/capture")} />
      </ScreenSafeArea>
    );
  }

  const take = clip;
  const imported = take.mediaKind === "imported";

  /** Retake and confirmed cancel discard a file OnFlow recorded. A library original is never touched. */
  async function discardWorkingFile() {
    if (reviewDraft(takeId, useAuthStore.getState().userId) !== take) return;
    releaseReview(takeId, owner);
    if (!mayDeleteWorkingFile(take.mediaKind)) return;
    try {
      await FileSystem.deleteAsync(take.uri, { idempotent: true });
    } catch {
      // Storage cleanup is best effort; it never blocks the skater.
    }
  }

  async function accept(useOriginal = false) {
    if (enqueueInFlight.current || !owner || reviewDraft(takeId, useAuthStore.getState().userId) !== take) return;
    enqueueInFlight.current = true;
    setBusy(true);
    setFailed(false);
    setOfferOriginal(false);
    let prepared: Awaited<ReturnType<typeof prepareVideo>> | undefined;
    try {
      if (!useOriginal) {
        try {
          prepared = await prepareVideo(take.uri);
        } catch {
          if (take.sizeBytes <= compressionContract.maxBytes) setOfferOriginal(true);
          else setFailed(true);
          return;
        }
      }
      if (reviewDraft(takeId, useAuthStore.getState().userId) !== take) return;
      const localId = await enqueueClip({
        uri: prepared?.uri ?? take.uri,
        durationSeconds: prepared?.durationSeconds ?? take.durationSeconds,
        sizeBytes: prepared?.sizeBytes ?? take.sizeBytes,
        mimeType: prepared ? "video/mp4" : mimeFromUri(take.uri),
        mediaKind: take.mediaKind,
        capturedAt: imported && prepared?.capturedAt ? prepared.capturedAt : take.capturedAt,
      });
      if (!localId) { setFailed(true); return; }
      releaseReview(takeId, owner);
      if (useAuthStore.getState().userId === owner) router.replace(`/analyzing?localId=${localId}`);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      enqueueInFlight.current = false;
      if (prepared) await prepared.cleanup().catch(() => {
        // Only a temporary derivative remains. Never retry an accepted upload for this.
        console.warn("Temporary video cleanup deferred to iOS");
      });
    }
  }

  function requestLeave() {
    const decision = leaveDecision({ screen: "review", busy, mediaKind: take.mediaKind });
    if (decision === "block") return;
    if (decision === "confirm") {
      setConfirmDiscard(true);
      return;
    }
    releaseReview(takeId, owner);
    router.replace("/flow");
  }

  return (
    <ScreenSafeArea>
      <View style={{ flex: 1, justifyContent: "center" }}>
        <MediaStage
          uri={clip.uri}
          fileExists={fileExists}
          playbackKey={playbackKey}
          accessibilityLabel={`Attempt footage, ${formatClipLength(clip.durationSeconds)}`}
          onRetry={() => setPlaybackKey((n) => n + 1)}
        />
        <TrickSlate
          name={trick?.canonicalName ?? "Untitled attempt"}
          modifiers={[trick?.stance, trick?.direction]}
          attempt={attemptNumber}
          muted={!trick}
        />
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>
          <OnFlowMeta
            items={[
              formatClipLength(clip.durationSeconds),
              formatFileSize(clip.sizeBytes),
              imported ? "Imported" : "Filmed",
            ]}
            font="mono"
            tone="tertiary"
          />
        </View>
      </View>

      <ConfirmDialog
        visible={offerOriginal}
        title="Use the original file?"
        body="OnFlow couldn’t prepare a smaller video. The original may include location and other metadata. Upload it only if you’re comfortable sharing that information."
        primaryLabel="Upload original"
        secondaryLabel="Keep reviewing"
        onPrimary={() => void accept(true)}
        onSecondary={() => setOfferOriginal(false)}
      />
      {busy && <Text accessibilityLiveRegion="polite" style={{ ...textStyle.body, color: color.textPrimary, padding: space.md }}>
        Preparing your clip…
      </Text>}
      {failed ? <ErrorPanel kind={take.sizeBytes > compressionContract.maxBytes ? "clip_too_large" : "clip_unreadable"} onPrimary={() => setFailed(false)} /> : null}

      <OnFlowDivider />
      <View
        style={{
          paddingHorizontal: space.lg,
          paddingTop: space.md,
          paddingBottom: Math.max(insets.bottom, space.md),
          gap: space.sm,
        }}
      >
        <OnFlowButton
          label="Use clip"
          size="hero"
          haptic
          loading={busy}
          disabled={fileExists !== true}
          onPress={() => void accept()}
        />
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <OnFlowButton
            label={imported ? "Choose another" : "Retake"}
            size="compact"
            variant="secondary"
            disabled={busy}
            onPress={() => {
              void discardWorkingFile();
              router.replace(imported ? "/capture?import=1" : "/capture");
            }}
          />
          <OnFlowButton
            label="Cancel"
            size="compact"
            variant="quiet"
            disabled={busy}
            onPress={requestLeave}
          />
        </View>
      </View>

      <ConfirmDialog
        visible={confirmDiscard}
        title="Discard this take?"
        body="This only deletes the clip OnFlow just recorded. Your library is untouched."
        primaryLabel="Keep clip"
        secondaryLabel="Discard"
        onPrimary={() => setConfirmDiscard(false)}
        onSecondary={() => {
          setConfirmDiscard(false);
          void discardWorkingFile().then(() => router.replace("/flow"));
        }}
      />
    </ScreenSafeArea>
  );
}
