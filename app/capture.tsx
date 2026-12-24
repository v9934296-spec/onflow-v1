import { CameraAction } from "@/ui/components/CameraAction";
import { useSkaterProfileStore } from "@/store/skaterProfileStore";
import { Pressable } from "react-native";
import { BattleCue } from "@/ui/components/BattleCue";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, Text, View, AppState } from "react-native";
import { CameraView, useCameraPermissions, useMicrophonePermissions } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import * as FileSystem from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { color, scrim, space, textStyle } from "@/ui/tokens";
import { Button } from "@/ui/components/Button";
import { RecordControl } from "@/ui/components/RecordControl";
import { ErrorPanel } from "@/ui/components/States";
import { inspectVideo } from "@/store/inspectVideo";
import { CameraScrims } from "@/ui/components/CameraScrims";
import { AsphaltSurface } from "@/ui/components/AsphaltSurface";
import { ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { useSessionStore } from "@/store/sessionStore";
import { compressionContract } from "@/domain/compression";
import { leaveDecision } from "@/domain/leaveGuard";
import { stageReview } from "@/store/reviewDraft";
import { useAuthStore } from "@/store/authStore";
import type { MediaKind } from "@/domain/media";
import { useLeaveGuard } from "@/ui/hooks/useLeaveGuard";
import type { ErrorKind } from "@/ui/copy/errors";

import { FilmActions } from "@/ui/components/FilmActions";
import { StageLabel } from "@/ui/components/Canvas";
import { OnFlowButton } from "@/ui/components/OnFlowButton";
import { startFreeSkateSession } from "@/store/sessionActions";

const LOW_STORAGE_BYTES = 200 * 1024 * 1024;

export default function CaptureScreen() {
  const [focused, setFocused] = useState(false);
  const owner = useAuthStore((s) => s.userId);
  const hydrating = useSessionStore((s) => s.hydrating);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  // Only the foreground route may own a native camera.
  return focused && owner && !hydrating ? <Film key={owner} /> : null;
}

function Film() {
  const router = useRouter();
  const owner = useAuthStore((s) => s.userId);
  const insets = useSafeAreaInsets();
  const { import: importParam } = useLocalSearchParams<{ import?: string }>();
  const trick = useSessionStore((s) => s.trick);
  const session = useSessionStore((s) => s.session);
  const choosing = useRef(false);
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function chooseTrick() {
    if (choosing.current || recordingInFlight.current || picking.current) return;
    choosing.current = true;
    setStarting(true);
    try {
      if (!session && !(await startFreeSkateSession()).ok) {
        setError("unknown");
        return;
      }
      if (active.current && owner === useAuthStore.getState().userId) router.push("/trick");
    } catch {
      setError("unknown");
    } finally {
      choosing.current = false;
      setStarting(false);
    }
  }
  const importLaunched = useRef(false);
  const naturalStance = useSkaterProfileStore((s) => s.profile?.naturalStance);
  const [front, setFront] = useState(false);
  const [torch, setTorch] = useState(false);
  const camera = useRef<CameraView>(null);
  const startedAt = useRef<number | null>(null);
  const recordingInFlight = useRef(false);
  const [permission, requestPermission, checkCamera] = useCameraPermissions();
  const [microphone, requestMicrophone, checkMicrophone] = useMicrophonePermissions();
  const [cameraReady, setCameraReady] = useState(false);
  const picking = useRef(false);
  async function openLibrary() {
    if (picking.current || recordingInFlight.current || choosing.current) return;
    picking.current = true;
    try {
      await pickLibrary(finish, setError);
    } catch {
      setError("clip_unreadable");
    } finally {
      setChecking(false);
      picking.current = false;
    }
  }

  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active")
        void Promise.all([checkCamera(), checkMicrophone()]).catch(() => setError("unknown"));
    });
    return () => listener.remove();
  }, [checkCamera, checkMicrophone]);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<ErrorKind | null>(null);
  const [lowStorage, setLowStorage] = useState(false);
  const discardRecording = useRef(false);

  useLeaveGuard(leaveDecision({ screen: "capture", recording }), () => undefined);

  useEffect(() => {
    void FileSystem.getFreeDiskStorageAsync()
      .then((free) => setLowStorage(free < LOW_STORAGE_BYTES))
      .catch(() => undefined);
  }, []);

  // Opened from IMPORT CLIP: go straight to the library, once.
  useEffect(() => {
    if (!session || !trick || importParam !== "1" || importLaunched.current) return;
    importLaunched.current = true;
    router.setParams({ import: undefined });
    void openLibrary();
  }, [importParam, session, trick]);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      if (startedAt.current == null) return;
      setElapsed(Math.min(compressionContract.maxDurationSeconds, (Date.now() - startedAt.current) / 1000));
    }, 200);
    return () => clearInterval(timer);
  }, [recording]);

  /**
   * Ceilings are checked here, before review: there is no point watching a
   * clip the server would reject. A clip that passes goes to review, where
   * the skater decides whether to keep it. Nothing uploads from this screen.
   */
  async function finish(uri: string, durationSeconds: number, mediaKind: MediaKind) {
    setChecking(true);
    const capturedAt = new Date(
      mediaKind === "recorded" ? (startedAt.current ?? Date.now()) : Date.now(),
    ).toISOString();
    const info = await FileSystem.getInfoAsync(uri, { size: true });
    if (!info.exists || !("size" in info) || typeof info.size !== "number" || info.size <= 0) {
      setError("clip_unreadable");
      return;
    }
    const sizeBytes = info.size;

    if (mediaKind !== "imported" && sizeBytes > compressionContract.maxBytes) {
      setError("clip_too_large");
      return;
    }
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      setError("clip_unreadable");
      return;
    }
    if (durationSeconds > compressionContract.maxDurationSeconds) {
      setError("clip_too_long");
      return;
    }
    if (!active.current || !owner || useAuthStore.getState().userId !== owner) return;
    if (!/\.(?:mov|mp4|qt)$/i.test(uri.split(/[?#]/)[0] ?? "")) {
      setError("clip_unsupported_type");
      return;
    }
    const metadata = await inspectVideo(uri);
    if (!active.current || useAuthStore.getState().userId !== owner) return;
    if (mediaKind === "recorded" && discardRecording.current) {
      await FileSystem.deleteAsync(uri, { idempotent: true });
      return;
    }
    if (!metadata) return setError("clip_unreadable");
    if (metadata.duration > compressionContract.maxDurationSeconds) return setError("clip_too_long");
    const take = {
      uri,
      durationSeconds: metadata.duration,
      sizeBytes,
      mediaKind,
      capturedAt,
      trick,
      session,
    };
    const takeId = stageReview(owner, take);
    router.replace(`/review?take=${takeId}`);
  }

  useEffect(() => {
    if (checking || error || lowStorage || !permission?.granted || !microphone?.granted)
      setCameraReady(false);
  }, [checking, error, lowStorage, permission?.granted, microphone?.granted]);

  const setup =
    !recording && (!session || !trick) ? (
      <OnFlowButton
        label={session ? "Choose trick" : "Start session"}
        loading={starting}
        onPress={() => void chooseTrick()}
      />
    ) : null;

  if (checking) {
    return (
      <ScreenSafeArea style={{ justifyContent: "center", padding: space.xl }}>
        <Text accessibilityLiveRegion="polite" style={{ ...textStyle.instruction, color: color.textPrimary }}>
          Checking video playback and duration…
        </Text>
      </ScreenSafeArea>
    );
  }

  if (error) {
    return (
      <AsphaltSurface>
        <ScreenSafeArea style={{ justifyContent: "center" }}>
          <ErrorPanel kind={error} onPrimary={() => setError(null)} />
          <Button label="Session" variant="secondary" onPress={() => router.navigate("/flow")} />
        </ScreenSafeArea>
      </AsphaltSurface>
    );
  }

  if (!permission || !microphone) {
    return (
      <AsphaltSurface>
        <ActivityIndicator
          accessibilityLabel="Checking camera access"
          color={color.neon}
          style={{ flex: 1 }}
        />
      </AsphaltSurface>
    );
  }

  if (!permission.granted || !microphone.granted) {
    const permanent =
      (!permission.granted && !permission.canAskAgain) || (!microphone.granted && !microphone.canAskAgain);
    async function authorize() {
      try {
        const cameraAllowed = permission?.granted || (await requestPermission()).granted;
        if (cameraAllowed && !microphone?.granted) await requestMicrophone();
      } catch {
        setError("unknown");
      }
    }
    return (
      <AsphaltSurface>
        <ScreenSafeArea style={{ padding: space.xl, justifyContent: "center", gap: space.md }}>
          <ScrollView contentContainerStyle={{ gap: space.lg, flexGrow: 1, justifyContent: "center" }}>
            <StageLabel>Film it</StageLabel>
            <Text style={{ ...textStyle.body, color: color.textPrimary }}>
              OnFlow needs camera and microphone access to record your attempt with sound. You can also choose
              a video from your library.
            </Text>
            {permanent ? (
              <>
                <Button label="Open Settings" onPress={() => void Linking.openSettings()} />
              </>
            ) : (
              <Button label="Allow recording" onPress={() => void authorize()} />
            )}
            <FilmActions />
            {setup ?? (
              <Button label="Pick from library" variant="secondary" onPress={() => void openLibrary()} />
            )}
          </ScrollView>
        </ScreenSafeArea>
      </AsphaltSurface>
    );
  }

  if (lowStorage) {
    return (
      <AsphaltSurface>
        <ScreenSafeArea style={{ justifyContent: "center" }}>
          <ErrorPanel
            kind="low_storage"
            onPrimary={() => {
              void FileSystem.getFreeDiskStorageAsync()
                .then((free) => setLowStorage(free < LOW_STORAGE_BYTES))
                .catch(() => setError("unknown"));
            }}
          />
          <FilmActions />
          {setup ?? (
            <Button label="Pick from library" variant="secondary" onPress={() => void openLibrary()} />
          )}
        </ScreenSafeArea>
      </AsphaltSurface>
    );
  }

  const overlayScale = { maxFontSizeMultiplier: 1.3 } as const;
  return (
    <View style={{ flex: 1, backgroundColor: color.bg }}>
      <CameraView
        key={front ? "front" : "back"}
        facing={front ? "front" : "back"}
        enableTorch={torch && !front}
        ref={camera}
        style={{ flex: 1 }}
        mode="video"
        mute={false}
        videoQuality="720p"
        videoBitrate={4_000_000}
        onCameraReady={() => setCameraReady(true)}
        onMountError={() => {
          setCameraReady(false);
          setError("unknown");
        }}
      />
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          inset: 0,
          justifyContent: "space-between",
          paddingTop: insets.top + space.sm,
          paddingBottom: Math.max(insets.bottom, space.md),
        }}
      >
        <CameraScrims />
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: space.md,
            gap: space.sm,
            backgroundColor: scrim.bottom,
          }}
        >
          {recording ? (
            <Text
              accessibilityLiveRegion="polite"
              style={{ ...textStyle.evidence, color: color.textPrimary }}
            >
              REC {formatElapsed(elapsed)} / {compressionContract.maxDurationSeconds}s
            </Text>
          ) : (
            <FilmActions />
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Choose trick and stance"
            disabled={recording || starting}
            style={{ flex: 1, minHeight: 48, justifyContent: "center" }}
            onPress={() => void chooseTrick()}
          >
            <Text
              {...overlayScale}
              numberOfLines={2}
              style={{
                ...textStyle.label,
                color: color.textPrimary,
                textAlign: "center",
                padding: space.sm,
                backgroundColor: color.surfaceAlt,
                borderRadius: 12,
                overflow: "hidden",
              }}
            >
              {[trick?.direction, trick?.canonicalName ?? "Choose trick"].filter(Boolean).join(" ")}
              {recording ? "" : "  ⌄"}
            </Text>
          </Pressable>
          {!recording && (trick?.stance || naturalStance) && (
            <Text
              {...overlayScale}
              style={{
                ...textStyle.label,
                color: color.textPrimary,
                textTransform: "capitalize",
                padding: space.sm,
                backgroundColor: color.surfaceAlt,
                borderRadius: 12,
                overflow: "hidden",
              }}
            >
              {trick?.stance ?? naturalStance}
            </Text>
          )}
          <CameraAction
            name="torch"
            label={torch ? "Turn torch off" : "Turn torch on"}
            selected={torch}
            disabled={front || !cameraReady}
            onPress={() => setTorch((v) => !v)}
          />
        </View>
        <View
          style={{
            flexShrink: 1,
            paddingVertical: space.sm,
            alignItems: "center",
            gap: space.sm,
            paddingHorizontal: space.lg,
          }}
        >
          {!recording && !setup && (
            <ScrollView style={{ flexShrink: 1, maxHeight: 94 }}>
              <BattleCue compact />
            </ScrollView>
          )}
          {setup ?? (
            <>
              {!recording && (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    backgroundColor: scrim.bottom,
                    borderRadius: 32,
                  }}
                >
                  <Text
                    style={{
                      ...textStyle.label,
                      color: color.bg,
                      backgroundColor: color.textPrimary,
                      paddingVertical: space.sm,
                      paddingHorizontal: space.lg,
                      borderRadius: 24,
                      overflow: "hidden",
                    }}
                  >
                    Record
                  </Text>
                  <OnFlowButton
                    size="compact"
                    variant="quiet"
                    label="Import"
                    onPress={() => void openLibrary()}
                  />
                </View>
              )}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  alignSelf: "stretch",
                  justifyContent: recording ? "center" : "space-around",
                }}
              >
                {!recording && (
                  <CameraAction
                    name="library"
                    label="Choose video from library"
                    onPress={() => void openLibrary()}
                  />
                )}
                <RecordControl
                  recording={recording}
                  disabled={!cameraReady && !recording}
                  onPress={() => {
                    void (async () => {
                      if (picking.current || choosing.current) return;
                      if (!recordingInFlight.current) {
                        // Acquire synchronously; state updates can lag rapid taps.
                        discardRecording.current = false;
                        recordingInFlight.current = true;
                        setRecording(true);
                        startedAt.current = Date.now();
                        setElapsed(0);
                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                        try {
                          const clip = await camera.current?.recordAsync({
                            maxDuration: compressionContract.maxDurationSeconds,
                            maxFileSize: compressionContract.maxBytes,
                            codec: "avc1",
                          });
                          const seconds = startedAt.current
                            ? Math.min(
                                compressionContract.maxDurationSeconds,
                                Math.max(1, (Date.now() - startedAt.current) / 1000),
                              )
                            : compressionContract.maxDurationSeconds;
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                          if (discardRecording.current) {
                            if (clip?.uri) await FileSystem.deleteAsync(clip.uri, { idempotent: true });
                            return;
                          }
                          if (clip?.uri) await finish(clip.uri, seconds, "recorded");
                          else setError("clip_unreadable");
                        } catch {
                          if (!discardRecording.current) setError("clip_unreadable");
                        } finally {
                          startedAt.current = null;
                          recordingInFlight.current = false;
                          setChecking(false);
                          setRecording(false);
                          setElapsed(0);
                        }
                        return;
                      }
                      camera.current?.stopRecording();
                    })();
                  }}
                />
                {!recording && (
                  <CameraAction
                    name="flip"
                    label="Switch camera"
                    onPress={() => {
                      if (recordingInFlight.current || picking.current) return;
                      setTorch(false);
                      setCameraReady(false);
                      setFront((v) => !v);
                    }}
                  />
                )}
              </View>
              {recording && (
                <Button
                  label="Cancel recording"
                  variant="secondary"
                  onPress={() => {
                    discardRecording.current = true;
                    camera.current?.stopRecording();
                  }}
                />
              )}
            </>
          )}
        </View>
      </View>
    </View>
  );
}

function formatElapsed(seconds: number): string {
  const whole = Math.floor(seconds);
  const mm = String(Math.floor(whole / 60)).padStart(2, "0");
  const ss = String(whole % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

async function pickLibrary(
  finish: (uri: string, durationSeconds: number, kind: MediaKind) => Promise<void>,
  setError: (kind: ErrorKind) => void,
) {
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["videos"] });
  if (picked.canceled || !picked.assets[0]) return;
  const asset = picked.assets[0];
  if (asset.mimeType && !["video/mp4", "video/quicktime"].includes(asset.mimeType.toLowerCase())) {
    setError("clip_unsupported_type");
    return;
  }
  if (asset.duration == null || !Number.isFinite(asset.duration) || asset.duration <= 0) {
    setError("clip_unreadable");
    return;
  }
  const duration = asset.duration / 1000;
  if (duration > compressionContract.maxDurationSeconds) {
    setError("clip_too_long");
    return;
  }
  await finish(asset.uri, duration, "imported");
}
