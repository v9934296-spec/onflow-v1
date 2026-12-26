import { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import * as FileSystem from "expo-file-system";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { leaveDecision } from "@/domain/leaveGuard";
import {
  formatClipLength,
  formatFileSize,
  isLocalMediaUri,
} from "@/domain/media";
import { useAuthStore } from "@/store/authStore";
import { discardDraft } from "@/store/reviewDraft";
import { getDraft } from "@/store/outbox";
import { prepareVideo } from "@/store/prepareVideo";
import { compressionContract } from "@/domain/compression";
import { enqueueClip } from "@/store/enqueueClip";


import { ConfirmDialog } from "@/ui/components/Form";
import { MediaStage } from "@/ui/components/MediaStage";
import { ReviewAllowance } from "@/ui/components/ReviewAllowance";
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
  const draft = getDraft(takeId, owner);
  const trick = draft?.trick;
  const [offerOriginal, setOfferOriginal] = useState(false);
  const [busy, setBusy] = useState(false);
  const enqueueInFlight = useRef(false);
  const [failed, setFailed] = useState(false);
  const [playbackKey, setPlaybackKey] = useState(0);
  const [fileExists, setFileExists] = useState<boolean | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const clip = draft && draft.mediaKind !== "derivative" ? draft : null;

  useEffect(() => {
    if (!clip) return;
    if (!isLocalMediaUri(clip.localUri)) {
      setFileExists(true);
      return;
    }
    setFileExists(null);
    let cancelled = false;
    void FileSystem.getInfoAsync(clip.localUri)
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
    mediaKind: clip?.mediaKind === "recorded" ? "recorded" : "imported",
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

  async function discardWorkingFile() {
    await discardDraft(take);
  }

  async function accept(useOriginal = false) {
    if (enqueueInFlight.current || !owner || getDraft(takeId, useAuthStore.getState().userId) !== take) return;
    enqueueInFlight.current = true;
    setBusy(true);
    setFailed(false);
    setOfferOriginal(false);
    let prepared: Awaited<ReturnType<typeof prepareVideo>> | undefined;
    try {
      if (!useOriginal) {
        try {
          prepared = await prepareVideo(take.localUri);
        } catch {
          if (take.sizeBytes <= compressionContract.maxBytes) setOfferOriginal(true);
          else setFailed(true);
          return;
        }
      }
      if (getDraft(takeId, useAuthStore.getState().userId) !== take) return;
      const localId = prepared
        ? await enqueueClip(take, { kind: "prepared", video: prepared })
        : useOriginal && takeId ? await enqueueClip(take, { kind: "original", takeId }) : null;
      if (!localId) { setFailed(true); return; }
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
    const decision = leaveDecision({ screen: "review", busy, mediaKind: imported ? "imported" : "recorded" });
    if (decision === "block") return;
    if (decision === "confirm") {
      setConfirmDiscard(true);
      return;
    }
    void discardDraft(take);
    router.replace("/flow");
  }

  return (
    <ScreenSafeArea>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}>
        <MediaStage
          uri={clip.localUri}
          fileExists={fileExists}
          playbackKey={playbackKey}
          accessibilityLabel={`Attempt footage, ${formatClipLength(clip.durationSeconds)}`}
          onRetry={() => setPlaybackKey((n) => n + 1)}
        />
        <TrickSlate
          name={trick?.canonicalName ?? "Untitled attempt"}
          modifiers={[trick?.stance, trick?.direction]}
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
      </ScrollView>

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

      <Text style={{ ...textStyle.bodySm, color: color.textSecondary, paddingHorizontal: space.lg, paddingBottom: space.sm }}>
        Send this clip to OnFlow and Google Gemini for coaching. Training retention is a separate account setting.
      </Text>
      <OnFlowDivider />
      <View
        style={{
          paddingHorizontal: space.lg,
          paddingTop: space.md,
          paddingBottom: Math.max(insets.bottom, space.md),
          gap: space.sm,
        }}
      >
        {!busy && <ReviewAllowance />}
        <OnFlowButton
          label="Send for review"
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
