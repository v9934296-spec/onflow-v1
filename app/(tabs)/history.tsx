import { Pressable, ScrollView, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { color, space, textStyle } from "@/ui/tokens";
import { EmptyState } from "@/ui/components/States";
import { SyncStatus } from "@/ui/components/SyncStatus";
import { ScreenHeader, ScreenSafeArea } from "@/ui/components/ScreenChrome";
import { useAuthStore } from "@/store/authStore";
import { listOutboxForUser, listRecoverable } from "@/store/outbox";
import { useSessionAttemptsStore } from "@/store/sessionAttempts";
import { useSessionStore } from "@/store/sessionStore";
import { reconcileOwnedWork } from "@/store/reconcile";
import { useOffline } from "@/ui/hooks/useOffline";
import { useCallback, useMemo, useState } from "react";
import type { OutboxRow } from "@/domain/models";
import { historyRowHref } from "@/domain/outbox";
import { fetchServerClipHistory, fetchServerSessionHistory } from "@/store/history";
import type { ClipHistoryItem, SessionHistoryItem } from "@/domain/models";
import { readHistoryCache, writeHistoryCache } from "@/store/historyCache";
import { isResultUnread } from "@/store/unreadResults";

type HistoryView = "clips" | "sessions" | "tricks";

function mergeHistoryPage<T>(
  current: T[],
  firstPage: T[],
  idOf: (item: T) => string,
  timeOf: (item: T) => string,
): T[] {
  if (current.length === 0) return firstPage;
  const fresh = new Map(firstPage.map((item) => [idOf(item), item]));
  const merged = current.map((item) => fresh.get(idOf(item)) ?? item);
  for (const item of firstPage) {
    if (!merged.some((row) => idOf(row) === idOf(item))) merged.push(item);
  }
  return merged.sort((a, b) => Date.parse(timeOf(b)) - Date.parse(timeOf(a)));
}

export default function HistoryScreen() {
  const router = useRouter();
  const userId = useAuthStore((s) => s.userId);
  const queue = useSessionAttemptsStore((s) => s.queue);
  const retryDead = useSessionAttemptsStore((s) => s.retryDead);
  const dismissDead = useSessionAttemptsStore((s) => s.dismissDead);
  const sessionEndPending = useSessionStore((s) => s.pendingEnd != null);
  const offline = useOffline();
  const [view, setView] = useState<HistoryView>("clips");
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [rows, setRows] = useState<OutboxRow[]>([]);
  const [clipsQueued, setClipsQueued] = useState(0);
  const [serverRows, setServerRows] = useState<ClipHistoryItem[]>([]);
  const [clipCursor, setClipCursor] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionHistoryItem[]>([]);
  const [sessionCursor, setSessionCursor] = useState<string | null>(null);

  const loadClips = useCallback(async (cursor?: string | null, append = false) => {
    if (!userId) return;
    const res = await fetchServerClipHistory(cursor);
    setLoading(false);
    if (!res.ok) {
      setUnavailable(true);
      const cached = readHistoryCache<ClipHistoryItem[]>(userId, "clips");
      if (cached) setServerRows(cached);
      return;
    }
    setUnavailable(false);
    setServerRows((current) => {
      const next = append
        ? [...current, ...res.data.clips.filter((clip) => !current.some((row) => row.id === clip.id))]
        : mergeHistoryPage(current, res.data.clips, (clip) => clip.id, (clip) => clip.created_at);
      writeHistoryCache(userId, "clips", next);
      return next;
    });
    setClipCursor((current) => (append || !current ? res.data.nextCursor : current));
  }, [userId]);

  const loadSessions = useCallback(async (cursor?: string | null, append = false) => {
    if (!userId) return;
    const res = await fetchServerSessionHistory(cursor);
    if (!res.ok) {
      const cached = readHistoryCache<SessionHistoryItem[]>(userId, "sessions");
      if (cached) setSessions(cached);
      return;
    }
    setSessions((current) => {
      const next = append
        ? [...current, ...res.data.items.filter((item) => !current.some((row) => row.id === item.id))]
        : mergeHistoryPage(current, res.data.items, (item) => item.id, (item) => item.startedAt);
      writeHistoryCache(userId, "sessions", next);
      return next;
    });
    setSessionCursor((current) => (append || !current ? res.data.nextCursor : current));
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      if (!userId) {
        setRows([]);
        setClipsQueued(0);
        setServerRows([]);
        setSessions([]);
        return;
      }
      let active = true;
      const refresh = () => {
        void listOutboxForUser(userId).then((next) => {
          if (active) setRows(next.filter((r) => r.state !== "cancelled")
            .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt)));
        });
        void listRecoverable(userId).then((next) => {
          if (active) setClipsQueued(next.length);
        });
        void loadClips();
        void loadSessions();
      };
      refresh();
      void useSessionAttemptsStore.getState().load(userId, useSessionStore.getState().session?.id ?? null);
      const interval = setInterval(refresh, 5_000);
      return () => {
        active = false;
        clearInterval(interval);
      };
    }, [userId, loadClips, loadSessions]),
  );

  const tricks = useMemo(() => {
    const counts = new Map<string, { attempts: number; landed: number }>();
    for (const row of rows) {
      const name = row.trick?.canonicalName ?? "Untagged attempt";
      const current = counts.get(name) ?? { attempts: 0, landed: 0 };
      current.attempts += 1;
      if (row.outcome === "landed") current.landed += 1;
      counts.set(name, current);
    }
    for (const clip of serverRows) {
      if (rows.some((local) => local.clipId === clip.id)) continue;
      const name = clip.trick_id ?? "Untagged attempt";
      const current = counts.get(name) ?? { attempts: 0, landed: 0 };
      current.attempts += 1;
      counts.set(name, current);
    }
    return [...counts.entries()].sort((a, b) => b[1].attempts - a[1].attempts);
  }, [rows, serverRows]);

  return (
    <ScreenSafeArea>
      <ScrollView contentContainerStyle={{ padding: space.xl, gap: space.md }}>
      <ScreenHeader
        kicker="Record"
        title="HISTORY"
        subtitle="Reopen a review, a session recap, or a queued clip."
      />
      <View style={{ flexDirection: "row", gap: space.md }}>
        {(["clips", "sessions", "tricks"] as const).map((item) => (
          <Pressable key={item} onPress={() => setView(item)} accessibilityRole="button">
            <Text style={{ ...textStyle.mono, color: view === item ? color.neon : color.alum }}>
              {item.toUpperCase()}
            </Text>
          </Pressable>
        ))}
      </View>
      <SyncStatus
        queue={queue}
        clipsQueued={clipsQueued}
        sessionEndPending={sessionEndPending}
        offline={offline}
        onRetry={() => {
          if (!userId) return;
          void retryDead(userId);
          void reconcileOwnedWork(userId);
        }}
        onDismissDead={(key) => {
          if (userId) dismissDead(userId, key);
        }}
      />
      {loading || unavailable ? (
        <Text style={{ ...textStyle.bodySm, color: color.textSecondary }}>
          {loading ? "Loading history…" : "Account history unavailable. Showing clips already loaded on this phone."}
        </Text>
      ) : null}

      {view === "clips" ? (
        <>
          {!loading && !unavailable && rows.length === 0 && serverRows.length === 0 ? (
            <EmptyState title="No clips yet" body="Filmed attempts show up here with their real state — queued, uploading, analyzing, ready, or failed." />
          ) : (
            rows.map((row) => {
              const href = historyRowHref(row);
              const unread = !!(userId && row.state === "ready" && row.clipId && isResultUnread(userId, row.clipId));
              return (
                <Pressable
                  key={row.localId}
                  disabled={!href}
                  accessibilityRole={href ? "button" : undefined}
                  onPress={() => {
                    if (href) router.push(href);
                  }}
                  style={{ paddingVertical: space.md, borderBottomWidth: 1, borderBottomColor: color.hairline }}
                >
                  <Text style={{ ...textStyle.mono, color: color.alum }}>
                    {[row.state.toUpperCase(), unread ? "UNREAD" : null].filter(Boolean).join(" · ")}
                  </Text>
                  <Text style={{ ...textStyle.body, color: color.textPrimary }}>
                    {[row.trick?.canonicalName, row.trick?.stance, row.outcome, new Date(row.capturedAt).toLocaleDateString(), `${Math.round(row.durationSeconds)}s`]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </Pressable>
              );
            })
          )}
          {serverRows
            .filter((clip) => !rows.some((local) => local.clipId === clip.id))
            .map((clip) => {
              const unread = !!(userId && clip.upload_status === "analyzed" && isResultUnread(userId, clip.id));
              return (
                <Pressable
                  key={clip.id}
                  disabled={clip.upload_status !== "analyzed"}
                  accessibilityRole={clip.upload_status === "analyzed" ? "button" : undefined}
                  onPress={() => {
                    if (clip.upload_status === "analyzed") {
                      router.push(`/result?clipId=${clip.id}`);
                    }
                  }}
                  style={{ paddingVertical: space.md, borderBottomWidth: 1, borderBottomColor: color.hairline }}
                >
                  <Text style={{ ...textStyle.mono, color: color.alum }}>
                    {[clip.upload_status.toUpperCase(), unread ? "UNREAD" : null].filter(Boolean).join(" · ")}
                  </Text>
                  <Text style={{ ...textStyle.body, color: color.textPrimary }}>
                    {[clip.trick_id ?? "Untagged attempt", clip.stance, clip.duration_seconds == null ? null : `${Math.round(clip.duration_seconds)}s`, "Account history"].filter(Boolean).join(" · ")}
                  </Text>
                </Pressable>
              );
            })}
          {clipCursor ? (
            <Pressable onPress={() => void loadClips(clipCursor, true)} accessibilityRole="button">
              <Text style={{ ...textStyle.body, color: color.neon }}>Load more clips</Text>
            </Pressable>
          ) : null}
        </>
      ) : null}

      {view === "sessions" ? (
        sessions.length === 0 ? (
          <EmptyState title="No sessions yet" body="Ended and open sessions appear here with their real clip and attempt counts." />
        ) : (
          <>
            {sessions.map((session) => (
              <Pressable
                key={session.id}
                accessibilityRole="button"
                onPress={() => router.push(`/session-recap?sessionId=${session.id}`)}
                style={{ paddingVertical: space.md, borderBottomWidth: 1, borderBottomColor: color.hairline }}
              >
                <Text style={{ ...textStyle.mono, color: color.alum }}>
                  {session.endedAt ? "ENDED" : "OPEN"}
                </Text>
                <Text style={{ ...textStyle.body, color: color.textPrimary }}>
                  {[new Date(session.startedAt).toLocaleString(), session.spotLabel, `${session.clipCount} clips`, `${session.attemptCount} attempts`]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </Pressable>
            ))}
            {sessionCursor ? (
              <Pressable onPress={() => void loadSessions(sessionCursor, true)} accessibilityRole="button">
                <Text style={{ ...textStyle.body, color: color.neon }}>Load more sessions</Text>
              </Pressable>
            ) : null}
          </>
        )
      ) : null}

      {view === "tricks" ? (
        tricks.length === 0 ? (
          <EmptyState title="No tricks yet" body="Called tricks collect here as a raw attempt list. No trend is inferred." />
        ) : (
          tricks.map(([name, stats]) => (
            <View key={name} style={{ paddingVertical: space.md, borderBottomWidth: 1, borderBottomColor: color.hairline }}>
              <Text style={{ ...textStyle.body, color: color.textPrimary }}>{name}</Text>
              <Text style={{ ...textStyle.bodySm, color: color.textSecondary }}>
                {[`${stats.attempts} filmed`, stats.landed ? `${stats.landed} landed` : null].filter(Boolean).join(" · ")}
              </Text>
            </View>
          ))
        )
      ) : null}
      </ScrollView>
    </ScreenSafeArea>
  );
}
