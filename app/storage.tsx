import { useEffect, useState } from "react";
import { Alert, FlatList, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatFileSize } from "@/domain/media";
import { useAuthStore } from "@/store/authStore";
import { subscribeOutbox } from "@/store/outbox";
import { cleanupVideos, deleteLocalVideo, intervals, inventory, removable, retentionDays, setRetention, type Interval } from "@/store/videoStorage";
import { OnFlowButton } from "@/ui/components/OnFlowButton";
import { ScreenHeader, ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { color, space, textStyle } from "@/ui/tokens";

type Copies = Awaited<ReturnType<typeof inventory>>;
const body = { ...textStyle.bodySm, color: color.textSecondary };
const warning = "Local replay and comparisons will be unavailable. Your history, calls and Photos originals stay intact. This does not delete server copies.";

export default function Storage() {
  const owner = useAuthStore((s) => s.userId);
  return owner ? <StorageList key={owner} owner={owner} /> : null;
}

function StorageList({ owner }: { owner: string }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [days, setDays] = useState(() => retentionDays(owner));
  const [copies, setCopies] = useState<Copies | null>(null);
  const [nonce, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => subscribeOutbox(() => refresh((n) => n + 1)), []);
  useEffect(() => {
    if (busy) return;
    let active = true;
    void inventory(owner).then((items) => {
      if (active) setCopies(items.reverse());
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [owner, nonce, busy]);

  async function update(action: () => Promise<void>) {
    setBusy(true);
    setError(false);
    try { await action(); }
    catch { setError(true); }
    finally { setBusy(false); }
  }

  function choose(value: Interval) {
    const save = () => void update(async () => {
      if (!setRetention(owner, value)) return;
      setDays(value);
      await cleanupVideos(owner);
    });
    if (!value) return save();
    Alert.alert("Remove old videos automatically?", "Completed and canceled videos older than " + value +
      " days will be removed now and when you return. " + warning, [
      { text: "Cancel", style: "cancel" }, { text: "Turn on", style: "destructive", onPress: save },
    ]);
  }
  const total = copies?.reduce((sum, item) => sum + item.bytes, 0);
  return <ScreenSafeArea>
    <View style={{ alignItems: "flex-start" }}>
      <OnFlowButton label="‹ Back" variant="quiet" size="compact"
        onPress={() => router.canGoBack() ? router.back() : router.replace("/capture")} />
    </View>
    <FlatList data={copies ?? []} keyExtractor={({ row }) => row.localId}
      contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + space.xl }}
      ListHeaderComponent={<View style={{ gap: space.md, marginBottom: space.lg }}>
        <ScreenHeader title="Video storage" kicker="This account · On this phone" />
        <Text accessibilityLiveRegion="polite" style={{ ...textStyle.slate, color: color.amber }}>
          {total === undefined ? error ? "Unavailable" : "Checking…" : total ? formatFileSize(total) : "0 MB"}
        </Text>
        <Text style={body}>Keep completed and canceled videos for</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
          {intervals.map((value) => <OnFlowButton key={value} size="compact" disabled={busy || value === days}
            accessibilityState={{ selected: value === days }} variant={value === days ? "primary" : "secondary"}
            label={value ? value + " days" : "Until I delete"} onPress={() => choose(value)} />)}
        </View>
        <Text style={body}>Drafts, uploads and failed attempts are protected. Older videos without a completion date need manual removal.</Text>
        {error && <><Text accessibilityRole="alert" style={body}>Some files couldn’t be checked or removed.</Text>
          <OnFlowButton label="Try again" variant="secondary" onPress={() => void update(() => cleanupVideos(owner))} /></>}
        {copies?.length === 0 && <Text style={body}>No videos stored for this account.</Text>}
      </View>}
      renderItem={({ item: { row, bytes } }) => <View style={{ paddingVertical: space.md, gap: space.sm,
        borderTopColor: color.hairlineHi, borderTopWidth: 1 }}>
        <Text style={{ ...textStyle.bodyLg, color: color.textPrimary }}>{row.trick?.canonicalName ?? "Attempt"}</Text>
        <Text style={body}>{new Date(row.capturedAt).toLocaleString()} · {formatFileSize(bytes)}</Text>
        {removable(row) ? <OnFlowButton variant="secondary" size="compact" disabled={busy}
          label={row.state === "cancelled" ? "Remove canceled video" : "Remove local video"}
          onPress={() => Alert.alert("Remove this video from your phone?", warning, [
            { text: "Keep", style: "cancel" },
            { text: "Remove", style: "destructive", onPress: () => void update(async () => {
              if (!(await deleteLocalVideo(row))) setError(true);
            }) },
          ])} /> : <Text style={body}>Protected</Text>}
      </View>} />
  </ScreenSafeArea>;
}
