import { Alert, View } from "react-native";
import { Tabs, useFocusEffect, useRouter } from "expo-router";
import { color, fontFamily, touchTarget } from "@/ui/tokens";
import { TabGlyph } from "@/ui/components/TabGlyph";
import { resolveCenterAction } from "@/domain/centerAction";
import { resumeHref } from "@/domain/outbox";
import { useSessionStore } from "@/store/sessionStore";
import { cancelOutbox, listRecoverable } from "@/store/outbox";
import { useAuthStore } from "@/store/authStore";
import { startFreeSkateSession } from "@/store/sessionActions";
import { CenterActionButton } from "@/ui/components/CenterActionButton";
import { useCallback, useRef, useState } from "react";
import type { LocalId } from "@/domain/types/ids";
import { toCatalogErrorKind } from "@/domain/outbox";
import { errorCopy } from "@/ui/copy/errors";

export default function TabsLayout() {
  const router = useRouter();
  const session = useSessionStore((s) => s.session);
  const trick = useSessionStore((s) => s.trick);
  const hydrating = useSessionStore((s) => s.hydrating);
  const userId = useAuthStore((s) => s.userId);
  const [drafts, setDrafts] = useState(0);
  const startInFlight = useRef(false);
  const [resumeId, setResumeId] = useState<LocalId | null>(null);

  const refreshDrafts = useCallback(async () => {
    if (!userId) {
      setDrafts(0);
      setResumeId(null);
      return;
    }
    const rows = await listRecoverable(userId);
    if (useAuthStore.getState().userId !== userId) return;
    setDrafts(rows.length);
    setResumeId(rows[0]?.localId ?? null);
  }, [userId]);

  useFocusEffect(useCallback(() => {
    void refreshDrafts();
  }, [refreshDrafts]));

  function confirmResume() {
    if (!userId || !resumeId) return;
    // Pin the displayed clip. A later refresh must never retarget Discard.
    Alert.alert("Resume queued clip?", "Discard removes this clip from your queue. Your library original stays untouched.", [
      { text: "Cancel", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: () => {
        if (useAuthStore.getState().userId === userId) {
          void cancelOutbox(resumeId, userId).then(refreshDrafts);
        }
      } },
      { text: "Resume", onPress: () => {
        if (useAuthStore.getState().userId === userId) router.push(resumeHref(resumeId));
      } },
    ]);
  }

  const action = resolveCenterAction({
    hydrating,
    hasSession: session != null,
    hasTrick: trick != null,
    hasRecoverableDraft: drafts > 0,
  });

  return (
    <>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarStyle: {
            backgroundColor: color.bg,
            borderTopColor: color.hairline,
            borderTopWidth: 1,
            paddingTop: 6,
          },
          tabBarActiveTintColor: color.neon,
          tabBarInactiveTintColor: color.textTertiary,
          tabBarLabelStyle: {
            fontFamily: fontFamily.bodySemiBold,
            fontSize: 10,
            letterSpacing: 0.6,
            textTransform: "uppercase",
          },
          tabBarItemStyle: {
            minHeight: touchTarget.minimum,
          },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: "Home",
            tabBarAccessibilityLabel: "Home",
            tabBarIcon: ({ color: tint, focused }) => <TabGlyph name="home" color={tint} focused={focused} />,
          }}
        />
        <Tabs.Screen
          name="flow"
          options={{
            title: "Session",
            tabBarAccessibilityLabel: "Session",
            tabBarIcon: ({ color: tint, focused }) => <TabGlyph name="session" color={tint} focused={focused} />,
          }}
        />
        <Tabs.Screen
          name="center"
          options={{
            title: action === "HYDRATING" ? "…" : action,
            tabBarLabel: () => null,
            tabBarButton: () => (
              <View style={{ flex: 1, alignItems: "center", justifyContent: "flex-start" }}>
                <CenterActionButton
                  action={action}
                  onPress={() => {
                    void (async () => {
                      if (action === "START") {
                        if (startInFlight.current) return;
                        startInFlight.current = true;
                        try {
                          const created = await startFreeSkateSession();
                          if (created.ok) router.push("/trick");
                          else {
                            const kind = toCatalogErrorKind(created.error.code ?? created.error.kind);
                            Alert.alert("Couldn't start session", errorCopy[kind].body);
                          }
                        } catch {
                          Alert.alert("Couldn't start session", "Check your connection and try again.");
                        } finally {
                          startInFlight.current = false;
                        }
                        return;
                      }
                      if (action === "CHOOSE TRICK") {
                        router.push("/trick");
                        return;
                      }
                      if (action === "FILM") {
                        router.push("/capture");
                        return;
                      }
                      if (action === "RESUME") {
                        confirmResume();
                      }
                    })();
                  }}
                />
              </View>
            ),
          }}
        />
        <Tabs.Screen
          name="history"
          options={{
            title: "History",
            tabBarAccessibilityLabel: "History",
            tabBarIcon: ({ color: tint, focused }) => <TabGlyph name="history" color={tint} focused={focused} />,
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: "Profile",
            tabBarAccessibilityLabel: "Profile",
            tabBarIcon: ({ color: tint, focused }) => <TabGlyph name="profile" color={tint} focused={focused} />,
          }}
        />
      </Tabs>
    </>
  );
}
