import { AppState, Platform } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import { bindNetworkRestored, subscribeWindowConnectivity } from "../domain/connectivity";

let offline = false;

export function isApiConfigured(): boolean {
  return Boolean((process.env.EXPO_PUBLIC_API_URL ?? "").trim());
}

/** Use native reachability. navigator.onLine is not reliable on iOS/Android. */
export function isOffline(): boolean {
  return offline;
}

const listeners = new Set<() => void>();
let stopWatching: (() => void) | undefined;

function publish() {
  for (const listener of [...listeners]) listener();
}

function watchReachability() {
  let active = true;
  const unsubscribe = NetInfo.addEventListener((state) => {
    const next = state.isConnected === false || state.isInternetReachable === false;
    if (active && next !== offline) {
      offline = next;
      publish();
    }
  });
  const stopWindow = Platform.OS === "web"
    ? subscribeWindowConnectivity(globalThis, publish)
    : () => undefined;
  const app = AppState.addEventListener("change", (next) => {
    if (next !== "active") return;
    void NetInfo.refresh().then((state) => {
      if (!active) return;
      offline = state.isConnected === false || state.isInternetReachable === false;
      publish();
    }).catch(() => { if (active) publish(); });
  });
  return () => {
    active = false;
    unsubscribe();
    stopWindow();
    app.remove();
  };
}

/** One native observer publishes each transition to both UI and queued work. */
export function subscribeConnectivity(onChange: () => void): () => void {
  const listener = () => onChange();
  listeners.add(listener);
  stopWatching ??= watchReachability();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopWatching?.();
      stopWatching = undefined;
    }
  };
}

/** Fires only on the offline-to-online edge; resumes the durable outbox. */
export function subscribeNetworkRestored(onRestored: () => void): () => void {
  const onChange = bindNetworkRestored(isOffline, onRestored);
  return subscribeConnectivity(onChange);
}
