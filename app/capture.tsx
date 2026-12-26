import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View, AppState, Pressable, ScrollView, StyleSheet } from "react-native";
import { CameraView, useCameraPermissions, useMicrophonePermissions } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import * as FileSystem from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CameraTape } from "@/ui/components/CameraTape";
import { ReviewAllowance } from "@/ui/components/ReviewAllowance";
import { startFreeSkateSession } from "@/store/sessionActions";
import { inspectVideo } from "@/store/inspectVideo";
import { OnFlowButton } from "@/ui/components/OnFlowButton";
import { color, space, textStyle } from "@/ui/tokens";
import { Button } from "@/ui/components/Button";
import { RecordControl } from "@/ui/components/RecordControl";
import { ErrorPanel } from "@/ui/components/States";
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

const LOW_STORAGE_BYTES = 200 * 1024 * 1024;

export default function CaptureScreen() {
  const router = useRouter();
  const owner = useAuthStore((s) => s.userId);
  const insets = useSafeAreaInsets();
  const { import: importParam } = useLocalSearchParams<{ import?: string }>();
  const trick = useSessionStore((s) => s.trick);
  const session = useSessionStore((s) => s.session);
  const [focused, setFocused] = useState(false);
  const [importing, setImporting] = useState(false);
  const [starting, setStarting] = useState(false);
  const hydrating = useSessionStore((s) => s.hydrating);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => { setFocused(false); setCameraReady(false); };
  }, []));
  async function pickTrick(fromLibrary = false) {
    if (starting || hydrating || picking.current || recordingInFlight.current) return;
    setStarting(true);
    try {
      if (!session && !(await startFreeSkateSession()).ok) { setError("offline"); return; }
      if (owner === useAuthStore.getState().userId) router.push(fromLibrary ? "/trick?import=1" : "/trick");
    } catch { setError("unknown"); }
    finally { setStarting(false); }
  }
  const importLaunched = useRef(false);
  const camera = useRef<CameraView>(null);
  const startedAt = useRef<number | null>(null);
  const recordingInFlight = useRef(false);
  const [permission, requestPermission, checkCamera] = useCameraPermissions();
  const [microphone, requestMicrophone, checkMicrophone] = useMicrophonePermissions();
  const [soundEnabled, setSoundEnabled] = useState(true);
  const sound = soundEnabled && !!microphone?.granted;
  async function toggleSound() {
    if (recordingInFlight.current) return;
    if (microphone?.granted) return setSoundEnabled(!soundEnabled);
    try {
      setSoundEnabled(true);
      if (microphone?.canAskAgain === false) await Linking.openSettings();
      else await requestMicrophone();
    } catch {
      setSoundEnabled(false);
    }
  }
  const [cameraReady, setCameraReady] = useState(false);
  const picking = useRef(false);
  async function openLibrary() {
    if (picking.current || recordingInFlight.current) return;
    if (!trick || !session) return pickTrick(true);
    picking.current = true;
    setImporting(true);
    try {
      await pickLibrary(finish, setError);
    } catch {
      setError("clip_unreadable");
    } finally {
      picking.current = false;
      setImporting(false);
    }
  }

  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void checkCamera().catch(() => setError("unknown"));
      void checkMicrophone().catch(() => setSoundEnabled(false));
    });
    return () => listener.remove();
  }, [checkCamera, checkMicrophone]);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<ErrorKind | null>(null);
  const [lowStorage, setLowStorage] = useState(false);
  const [saving, setSaving] = useState(false);

  useLeaveGuard(leaveDecision({ screen: "capture", recording }), () => undefined);

  useEffect(() => {
    void FileSystem.getFreeDiskStorageAsync()
      .then((free) => setLowStorage(free < LOW_STORAGE_BYTES))
      .catch(() => undefined);
  }, []);

  // Opened from IMPORT CLIP: go straight to the library, once.
  useEffect(() => {
    if (hydrating || !focused || importParam !== "1" || importLaunched.current) return;
    importLaunched.current = true;
    void openLibrary();
  }, [importParam, hydrating, focused]);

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
  async function finish(uri: string, mediaKind: MediaKind) {
    const capturedAt = new Date(mediaKind === "recorded" ? startedAt.current ?? Date.now() : Date.now()).toISOString();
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
    if (!owner || useAuthStore.getState().userId !== owner) return;
    if (!/\.(?:mov|mp4|qt)$/i.test(uri.split(/[?#]/)[0] ?? "")) {
      setError("clip_unsupported_type");
      return;
    }
    if (!session || !trick) { setError("session_missing"); return; }
    const metadata = await inspectVideo(uri);
    if (!metadata) { setError("clip_unreadable"); return; }
    if (metadata.duration > compressionContract.maxDurationSeconds) { setError("clip_too_long"); return; }
    const take = { uri, durationSeconds: metadata.duration, sizeBytes, mediaKind, capturedAt };
    const takeId = await stageReview(owner, take, session, trick);
    if (!takeId) { setError("low_storage"); return; }
    if (useAuthStore.getState().userId !== owner) return;
    router.replace(`/review?take=${takeId}`);
  }

  useEffect(() => {
    if (error || lowStorage || !permission?.granted) setCameraReady(false);
  }, [error, lowStorage, permission?.granted]);

  if (!focused || !owner) return <View style={{ flex: 1, backgroundColor: color.bg }} />;
  const menu = <OnFlowButton label="Menu" size="compact" variant="secondary" disabled={recording || importing || starting}
    onPress={() => router.push("/tools")} />;

  if (error) {
    return (
      <AsphaltSurface>
        <ScreenSafeArea style={{ justifyContent: "center" }}>
          <ErrorPanel kind={error} onPrimary={() => setError(null)} />
          {menu}
        </ScreenSafeArea>
      </AsphaltSurface>
    );
  }

  if (!permission) {
    return (
      <AsphaltSurface>
        <Text style={{ ...textStyle.body, padding: space.xl, color: color.textPrimary }}>Checking camera access…</Text>
      </AsphaltSurface>
    );
  }

  if (!permission.granted) {
    const permanent = !permission.canAskAgain;
    async function authorize() {
      try {
        await requestPermission();
      } catch {
        setError("unknown");
      }
    }
    return (
      <AsphaltSurface>
        <ScreenSafeArea>
          <ScrollView contentContainerStyle={{ padding: space.xl, flexGrow: 1, justifyContent: "center", gap: space.md }}>
          <Text style={{ ...textStyle.meta, color: color.amber }}>ONFLOW   /   01   FILM IT</Text>
          <Text style={{ ...textStyle.slate, color: color.textPrimary }}>Frame the whole trick.</Text>
          <Text style={{ ...textStyle.body, color: color.textPrimary }}>
            Allow camera access to film. Sound is optional. You can also choose a video from your library.
          </Text>
          <ReviewAllowance />
          {permanent ? (
            <>
              <Button label="Open Settings" onPress={() => void Linking.openSettings()} />
            </>
          ) : (
            <Button label="Allow camera" onPress={() => void authorize()} />
          )}
          <Button
            loading={importing}
            label="Pick from library"
            variant="secondary"
            onPress={() => void openLibrary()}
          />
          {menu}
          </ScrollView>
        </ScreenSafeArea>
      </AsphaltSurface>
    );
  }

  if (lowStorage) {
    return (
      <AsphaltSurface>
        <ScreenSafeArea style={{ justifyContent: "center" }}>
          <ReviewAllowance />
          <ErrorPanel kind="low_storage" onPrimary={() => void FileSystem.getFreeDiskStorageAsync()
            .then((bytes) => setLowStorage(bytes < LOW_STORAGE_BYTES)).catch(() => setError("low_storage"))} />
          {menu}
          <Button
            label="Pick from library"
            variant="secondary"
            onPress={() => void openLibrary()}
          />
        </ScreenSafeArea>
      </AsphaltSurface>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: color.bg }}>
      <CameraView
        ref={camera}
        style={{ flex: 1 }}
        mode="video"
        mute={!sound}
        videoQuality="720p"
        videoBitrate={4_000_000}
        onCameraReady={() => setCameraReady(true)}
        onMountError={() => { setCameraReady(false); setError("unknown"); }}
      />
      <View pointerEvents="box-none" style={{ position: "absolute", inset: 0 }}>
        <CameraScrims />
        <View style={[styles.top, { paddingTop: insets.top + space.xs }]}>
          <View style={styles.line}>
            <Text style={{ ...textStyle.h1, color: color.textPrimary }}>ONFLOW <Text style={{ color: color.amber }}>///</Text></Text>
            <Text style={{ ...textStyle.meta, color: color.amber }}>{session ? "BATTLE MODE" : "01   FILM IT"}</Text>
            {menu}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={`Change trick, ${trick?.canonicalName ?? "none selected"}`}
            disabled={recording || importing || hydrating || starting} onPress={() => void pickTrick()}
            style={{ minHeight: 52, justifyContent: "center" }}>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...textStyle.hero, color: color.textPrimary }}>
              {trick?.canonicalName ?? "Choose trick"}  <Text style={{ color: color.amber }}>⌄</Text>
            </Text>
            <Text style={{ ...textStyle.mono, color: color.textPrimary }}>
              {!trick ? "KEEP YOUR FEET AND BOARD IN FRAME" : !trick.stance ? "SELECT STANCE TO COMPARE"
                : [trick.stance, trick.direction].filter(Boolean).join("   /   ").toUpperCase()}
            </Text>
          </Pressable>
          {!recording && <View style={styles.line}>
            <ReviewAllowance />
            <OnFlowButton label={sound ? "Mic on" : "Mic off"} size="compact" variant="secondary"
              disabled={saving || importing} onPress={() => void toggleSound()} />
          </View>}
        </View>
        <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
          {!recording && session && trick && owner &&
            <ScrollView style={{ maxHeight: 168 }}><CameraTape owner={owner} session={session} trick={trick} /></ScrollView>}
          {saving && <Text accessibilityLiveRegion="polite" style={{ ...textStyle.label, color: color.textPrimary }}>Saving your clip…</Text>}
          <View style={styles.line}>
            <OnFlowButton loading={importing} label="Library" size="compact" variant="quiet" disabled={recording || starting || hydrating}
              onPress={() => void openLibrary()} style={{ flex: 1 }} />
          <RecordControl
            recording={recording && !saving}
            disabled={saving || (!cameraReady || hydrating || starting || importing) && !recording}
            onPress={() => {
              void (async () => {
                if (picking.current) return;
                if (!session || !trick) return pickTrick();
                if (!recordingInFlight.current) {
                  // Acquire synchronously; state updates can lag rapid taps.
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
                    setSaving(true);
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                    if (clip?.uri) await finish(clip.uri, "recorded");
                    else setError("clip_unreadable");
                  } catch {
                    setError("clip_unreadable");
                  } finally {
                    startedAt.current = null;
                    recordingInFlight.current = false;
                    setSaving(false);
                    setRecording(false);
                    setElapsed(0);
                  }
                  return;
                }
                camera.current?.stopRecording();
              })();
            }}
          />
            <View style={{ alignItems: "center", flex: 1 }}>
              <Text style={{ ...textStyle.monoLg, color: recording ? color.red : color.textPrimary }}>{formatElapsed(elapsed)}</Text>
              <Text style={{ ...textStyle.mono, color: color.textSecondary }}> / {compressionContract.maxDurationSeconds}S</Text>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: space.lg, gap: space.sm, paddingBottom: space.md, backgroundColor: "rgba(11,12,14,.46)" },
  line: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.sm },
  bottom: { position: "absolute", bottom: 0, left: 0, right: 0, paddingHorizontal: space.lg, gap: space.sm },
});

function formatElapsed(seconds: number): string {
  const whole = Math.floor(seconds);
  const mm = String(Math.floor(whole / 60)).padStart(2, "0");
  const ss = String(whole % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

async function pickLibrary(
  finish: (uri: string, kind: MediaKind) => Promise<void>,
  setError: (kind: ErrorKind) => void,
) {
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["videos"] });
  if (picked.canceled || !picked.assets[0]) return;
  const asset = picked.assets[0];
  if (asset.mimeType && !["video/mp4", "video/quicktime"].includes(asset.mimeType.toLowerCase())) {
    setError("clip_unsupported_type");
    return;
  }
  await finish(asset.uri, "imported");
}
