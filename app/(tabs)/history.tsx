import { useCallback, useMemo, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { color, space, textStyle } from "@/ui/tokens";
import { EmptyState } from "@/ui/components/States";
import { SyncStatus } from "@/ui/components/SyncStatus";
import { Button } from "@/ui/components/Button";
import { SegmentedSelector } from "@/ui/components/SegmentedSelector";
import { ScreenHeader, ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { useAuthStore } from "@/store/authStore";
import { drainRecoverable } from "@/store/upload";
import { listOutboxForUser } from "@/store/outbox";
import { useSessionAttemptsStore } from "@/store/sessionAttempts";
import { useSessionStore } from "@/store/sessionStore";
import { reconcileOwnedWork } from "@/store/reconcile";
import { useOffline } from "@/ui/hooks/useOffline";
import { groupByTrick, historyEntries, type HistoryEntry } from "@/domain/history";
import { isTerminal } from "@/domain/outbox";
import { clipPage, readViewed, sessionLog, sessionPage } from "@/store/history";
import { savedClips, savedSessions, savedRecap } from "@/store/offlineHistory";
import { formatDuration } from "@/domain/attempts";

const modes = ["Clips", "Sessions", "Tricks"] as const;
const muted = { ...textStyle.bodySm, color: color.textSecondary };
const itemStyle = { paddingVertical: space.lg, borderBottomWidth: 1, borderBottomColor: color.hairline };
const date = (iso: string) => new Date(iso).toLocaleString();

export default function HistoryScreen() {
  const owner = useAuthStore((s) => s.userId);
  return owner ? <OwnedHistory key={owner} owner={owner} /> : null;
}

function ClipRow({ item }: { item: HistoryEntry }) {
  const router = useRouter();
  return (
    <Pressable accessibilityRole={item.href ? "button" : undefined} disabled={!item.href}
      onPress={() => { if (item.href) router.push(item.href); }} style={itemStyle}>
      <Text style={{ ...textStyle.mono, color: item.unread ? color.neon : color.alum }}>
        {item.unread ? "NEW · " : ""}{item.state.toUpperCase().replace(/_/g, " ")}
      </Text>
      <Text style={{ ...textStyle.h2, color: color.textPrimary }}>{item.name}</Text>
      <Text style={muted}>{date(item.at)} · {item.details}</Text>
    </Pressable>
  );
}

function SessionRecap({ owner, id }: { owner: string; id: string }) {
  const offline = useOffline();
  const log = useQuery({
    queryKey: ["sessionLog", owner, id], queryFn: () => sessionLog(owner, id), enabled: !offline,
    initialData: () => savedRecap(owner, id), initialDataUpdatedAt: 0, staleTime: 0,
  });
  if (!log.data && offline) return <Text style={muted}>Connect to load this session’s attempts.</Text>;
  if (log.isError && !log.data) return <Button label="Retry loading attempts" onPress={() => void log.refetch()} />;
  if (!log.data) return <Text style={muted}>Loading attempts…</Text>;
  if (!log.data.length) return <Text style={muted}>No synced outcomes in this session.</Text>;
  return (
    <View style={{ gap: space.sm, paddingVertical: space.md }}>
      <Text style={{ ...textStyle.label, color: color.neon }}>
        {log.data.filter((a) => a.outcome === "landed").length} landed · {log.data.length} recorded
      </Text>
      {log.data.map((attempt) => (
        <Text key={attempt.id} style={muted}>
          {new Date(attempt.loggedAt).toLocaleTimeString()} · {attempt.canonicalName} · {attempt.outcome}
        </Text>
      ))}
    </View>
  );
}

function OwnedHistory({ owner }: { owner: string }) {
  const [mode, setMode] = useState<typeof modes[number]>("Clips");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [viewed, setViewed] = useState(() => readViewed(owner));
  const queue = useSessionAttemptsStore((s) => s.queue);
  const retryDead = useSessionAttemptsStore((s) => s.retryDead);
  const dismissDead = useSessionAttemptsStore((s) => s.dismissDead);
  const ends = useSessionStore((s) => s.pendingEnds.length);
  const offline = useOffline();
  useFocusEffect(useCallback(() => {
    setFocused(true);
    setViewed(readViewed(owner));
    void useSessionAttemptsStore.getState().load(owner, useSessionStore.getState().session?.id ?? null);
    return () => setFocused(false);
  }, [owner]));
  const local = useQuery({
    queryKey: ["localHistory", owner], queryFn: async () => {
      const rows = await listOutboxForUser(owner);
      if (focused && !offline && rows.some((row) => !isTerminal(row))) {
        void drainRecoverable(owner).catch(() => {});
      }
      return rows;
    },
    networkMode: "always", enabled: focused, staleTime: 0,
    refetchInterval: (query) => focused && !offline && query.state.data?.some((row) => !isTerminal(row)) ? 5000 : false,
  });
  const clips = useInfiniteQuery({
    queryKey: ["clips", owner], initialPageParam: null as string | null,
    initialData: () => {
      const items = savedClips.read(owner);
      return items ? { pages: [{ items, cursor: null }], pageParams: [null] } : undefined;
    },
    queryFn: ({ pageParam }) => clipPage(owner, pageParam),
    getNextPageParam: (page) => page.cursor, enabled: focused && !offline && mode !== "Sessions",
    staleTime: 0,
  });
  const sessions = useInfiniteQuery({
    queryKey: ["sessions", owner], initialPageParam: null as string | null,
    initialData: () => {
      const items = savedSessions.read(owner);
      return items ? { pages: [{ items, cursor: null }], pageParams: [null] } : undefined;
    },
    queryFn: ({ pageParam }) => sessionPage(owner, pageParam),
    getNextPageParam: (page) => page.cursor, enabled: focused && !offline && mode === "Sessions",
    staleTime: 0,
  });
  const entries = useMemo(() => historyEntries(
    local.data ?? [], clips.data?.pages.flatMap((p) => p.items) ?? [], queue, viewed,
  ), [local.data, clips.data, queue, viewed]);
  const list = mode === "Sessions" ? sessions : clips;
  const rows = useMemo(() => {
    if (mode === "Clips") return entries.map((item) => ({ kind: "clip" as const, item }));
    if (mode === "Tricks") return groupByTrick(entries).map((item) => ({ kind: "trick" as const, item }));
    return sessions.data?.pages.flatMap((page) => page.items.map((item) => ({ kind: "session" as const, item }))) ?? [];
  }, [entries, mode, sessions.data]);
  return (
    <ScreenSafeArea>
      <FlatList<(typeof rows)[number]>
        contentContainerStyle={{ padding: space.xl }}
        data={rows}
        keyExtractor={(row) => row.kind + row.item.id}
        refreshing={list.isRefetching}
        onRefresh={() => { void local.refetch(); if (!offline) void list.refetch(); }}
        ListHeaderComponent={<View style={{ gap: space.md }}>
          <ScreenHeader kicker="Record" title="HISTORY" subtitle="Reopen a review or check a queued clip." />
          <SyncStatus queue={queue} clipsQueued={local.data?.filter((row) => !isTerminal(row)).length ?? 0}
            sessionEndPending={ends} offline={offline}
            onRetry={() => void retryDead(owner).then(() => reconcileOwnedWork(owner)).then(() => local.refetch())}
            onDismissDead={(key) => { dismissDead(owner, key); void local.refetch(); }} />
          <SegmentedSelector options={modes} value={mode} accessibilityLabel="History view"
            onChange={(next) => { if (next) { setExpanded(null); setMode(next); } }} />
          {mode === "Tricks" && <Text style={muted}>Grouped by called trick across loaded clips.</Text>}
          {offline || list.isError ? <Text style={muted}>Account history unavailable. Showing saved items on this phone.</Text>
            : list.isPending ? <Text style={muted}>Loading history…</Text> : null}
          {list.isError && !offline && <Button label="Retry History" onPress={() => void list.refetch()} />}
        </View>}
        ListEmptyComponent={!offline && list.isSuccess
          ? <EmptyState title={mode === "Sessions" ? "No sessions yet" : "No clips yet"}
              body="Start a session and film a trick to build your history." /> : null}
        renderItem={({ item: row }) => {
          if (row.kind === "clip") return <ClipRow item={row.item} />;
          const open = expanded === row.item.id;
          const duration = row.kind === "session" && row.item.endedAt
            ? formatDuration((Date.parse(row.item.endedAt) - Date.parse(row.item.startedAt)) / 1000) : null;
          return (
            <View>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} style={itemStyle}
                onPress={() => setExpanded(open ? null : row.item.id)}>
                <Text style={{ ...textStyle.h2, color: color.textPrimary }}>
                  {row.kind === "trick" ? row.item.name : date(row.item.startedAt)}
                </Text>
                <Text style={muted}>{row.kind === "trick" ? `${row.item.clips.length} clips`
                  : [row.item.spotLabel, duration ?? "Open", `${row.item.clips} clips`, `${row.item.attempts} attempts`].filter(Boolean).join(" · ")}
                  {open ? "  −" : "  +"}
                </Text>
              </Pressable>
              {open && (row.kind === "session" ? <SessionRecap owner={owner} id={row.item.id} />
                : row.item.clips.map((item) => <ClipRow key={item.id} item={item} />))}
            </View>
          );
        }}
        ListFooterComponent={list.hasNextPage && !offline
          ? <Button label="Load older history" loading={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()} />
          : null}
      />
    </ScreenSafeArea>
  );
}
