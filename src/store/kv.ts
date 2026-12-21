import { SQLiteStorage } from "expo-sqlite/kv-store";
import { MMKV } from "react-native-mmkv";

const native = new MMKV();
const preferences = {
  get(key: string): string | null { return native.getString(key) ?? null; },
  set(key: string, value: string): void { native.set(key, value); },
  delete(key: string): void { native.delete(key); },
};

export const kvKeys = {
  pendingSignOut: "onflow.pendingSignOut.v1",
  activeSessionId: "onflow.activeSessionId",
  activeSession: "onflow.activeSession",
  selectedTrick: "onflow.selectedTrick",
  onboardingDone: "onflow.onboardingDone",
  outbox: "onflow.outbox.v1",
  trickCatalog: "onflow.trickCatalog",
  recentTrickIds: "onflow.recentTrickIds",
  /** How often each trick has been called. Frequency, not recency. */
  trickUsage: "onflow.trickUsage.v1",
  /** A session the skater ended while the server was unreachable. */
  pendingSessionEnd: "onflow.pendingSessionEnd.v1",
} as const;

/**
 * Per-account keys. Sign-out purges the profile and draft; pending attempts
 * stay sealed to their owner like outbox rows and sync when that account
 * returns.
 */
export const kvUserKeys = {
  recentTrickIds: (userId: string) => `onflow.recentTrickIds.v2.${userId}`,
  trickUsage: (userId: string) => `onflow.trickUsage.v2.${userId}`,
  skaterProfile: (userId: string) => `onflow.skaterProfile.v1.${userId}`,
  onboardingDraft: (userId: string) => `onflow.onboardingDraft.v1.${userId}`,
  history: (userId: string, kind: string) => `onflow.history.v1.${kind}.${userId}`,
  viewed: (userId: string) => `onflow.viewed.v1.${userId}`,
  recoveryStarts: (userId: string) => `onflow.recovery.starts.${userId}`,
  recoveryEnds: (userId: string) => `onflow.recovery.ends.${userId}`,
  pendingStarts: (userId: string) => `onflow.pendingStarts.v1.${userId}`,
  pendingAttempts: (userId: string) => `onflow.pendingAttempts.v1.${userId}`,
  activeSessionId: (userId: string) => `onflow.activeSessionId.v2.${userId}`,
  activeSession: (userId: string) => `onflow.activeSession.v2.${userId}`,
  selectedTrick: (userId: string) => `onflow.selectedTrick.v2.${userId}`,
  pendingSessionEnd: (userId: string) => `onflow.pendingSessionEnd.v2.${userId}`,
} as const;

const durable = new SQLiteStorage("onflow-work.db");

function isDurable(key: string) {
  return key.startsWith("onflow.history.") || key.startsWith("onflow.pendingStarts.") || key === kvKeys.outbox || key.startsWith("onflow.pendingAttempts.") ||
    key.startsWith("onflow.pendingSessionEnd.") || key.startsWith("onflow.recovery.");
}

/** Copy each legacy queue only after the database is available. A failed
 * SQLite write leaves the MMKV copy intact. SQLite wins after a restart. */
export const kv = {
  get(key: string): string | null {
    if (!isDurable(key)) return preferences.get(key);
    const stored = durable.getItemSync(key);
    if (stored != null) return stored;
    const legacy = preferences.get(key);
    if (legacy == null) return null;
    durable.setItemSync(key, legacy);
    preferences.delete(key);
    return legacy;
  },
  set(key: string, value: string): void {
    if (!isDurable(key)) return preferences.set(key, value);
    durable.setItemSync(key, value);
    preferences.delete(key);
  },
  delete(key: string): void {
    preferences.delete(key);
    if (isDurable(key)) durable.removeItemSync(key);
  },
};
