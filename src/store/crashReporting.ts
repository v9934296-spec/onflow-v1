import { Platform } from "react-native";
import Constants from "expo-constants";
import { apiRequest } from "../api/client";
import { scrubCrashText } from "../domain/crashScrub";
import { kv } from "./kv";
import { useAuthStore } from "./authStore";

const QUEUE_KEY = "onflow.crashQueue.v1";

interface QueuedCrash {
  readonly message: string;
  readonly stack: string | null;
  readonly fatal: boolean;
  readonly platform: string;
  readonly app_version: string | null;
}

function readQueue(): QueuedCrash[] {
  const raw = kv.get(QUEUE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as QueuedCrash[];
    return Array.isArray(parsed) ? parsed.slice(-20) : [];
  } catch {
    kv.delete(QUEUE_KEY);
    return [];
  }
}

function writeQueue(rows: QueuedCrash[]): void {
  if (rows.length === 0) kv.delete(QUEUE_KEY);
  else kv.set(QUEUE_KEY, JSON.stringify(rows.slice(-20)));
}

export function recordCrash(error: unknown, fatal: boolean): void {
  const message = error instanceof Error ? error.message : String(error ?? "unknown");
  const stack = error instanceof Error ? error.stack ?? null : null;
  const next: QueuedCrash = {
    message: scrubCrashText(message, 500),
    stack: stack ? scrubCrashText(stack, 4000) : null,
    fatal,
    platform: Platform.OS,
    app_version: Constants.expoConfig?.version ?? null,
  };
  writeQueue([...readQueue(), next]);
  void flushCrashReports();
}

export async function flushCrashReports(): Promise<void> {
  if (!useAuthStore.getState().userId) return;
  const queued = readQueue();
  if (queued.length === 0) return;
  const remaining: QueuedCrash[] = [];
  for (const row of queued) {
    const res = await apiRequest("/api/v1/client-crashes", { method: "POST", json: row });
    if (!res.ok) remaining.push(row);
  }
  writeQueue(remaining);
}

let installed = false;

export function installCrashReporting(): void {
  if (installed) return;
  installed = true;
  const errorUtils = (globalThis as { ErrorUtils?: {
    getGlobalHandler?: () => ((error: unknown, isFatal?: boolean) => void) | undefined;
    setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
  } }).ErrorUtils;
  const previous = errorUtils?.getGlobalHandler?.();
  errorUtils?.setGlobalHandler?.((error, isFatal) => {
    recordCrash(error, Boolean(isFatal));
    previous?.(error, isFatal);
  });
}
