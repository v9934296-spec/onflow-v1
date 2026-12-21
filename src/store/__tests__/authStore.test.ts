import { beforeEach, describe, expect, it, vi } from "vitest";

const revoked = vi.fn(async () => false);
const loadSession = vi.fn();
const clearSession = vi.fn();
const saveSession = vi.fn();
const fetchMe = vi.fn();
const signInWithApple = vi.fn();

vi.mock("../secureSession", () => ({
  appleCredentialRevoked: () => revoked(),
  loadSession: (...args: unknown[]) => loadSession(...args),
  clearSession: (...args: unknown[]) => clearSession(...args),
  saveSession: (...args: unknown[]) => saveSession(...args),
}));

vi.mock("../../api/endpoints", () => ({
  fetchMe: (...args: unknown[]) => fetchMe(...args),
  signInWithApple: (...args: unknown[]) => signInWithApple(...args),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
});

describe("auth store", () => {
  it("hydrates to signed_out when secure storage is empty", async () => {
    loadSession.mockResolvedValue(null);
    const { useAuthStore } = await import("../authStore");
    await useAuthStore.getState().hydrate();
    expect(useAuthStore.getState().phase).toBe("signed_out");
    expect(useAuthStore.getState().userId).toBeNull();
  });

  it("clears the session when the server rejects the token", async () => {
    loadSession.mockResolvedValue({ token: "t", userId: "u1" });
    fetchMe.mockResolvedValue({ ok: false, error: { kind: "unauthorized", status: 401 } });
    const { useAuthStore } = await import("../authStore");
    await useAuthStore.getState().hydrate();
    expect(clearSession).toHaveBeenCalled();
    expect(useAuthStore.getState().phase).toBe("signed_out");
  });

  it("keeps a cached user id when the API is unreachable but the token is present", async () => {
    loadSession.mockResolvedValue({ token: "t", userId: "u1" });
    fetchMe.mockResolvedValue({ ok: false, error: { kind: "configuration" } });
    const { useAuthStore } = await import("../authStore");
    await useAuthStore.getState().hydrate();
    expect(useAuthStore.getState().phase).toBe("signed_in");
    expect(useAuthStore.getState().userId).toBe("u1");
  });

  it("persists a successful Apple sign-in", async () => {
    signInWithApple.mockResolvedValue({
      ok: true,
      data: { token: "jwt", user_id: "apple-user" },
    });
    const { useAuthStore } = await import("../authStore");
    const ok = await useAuthStore.getState().completeApple("apple-id-token");
    expect(ok).toBe(true);
    expect(saveSession).toHaveBeenCalledWith("jwt", "apple-user");
    expect(useAuthStore.getState().userId).toBe("apple-user");
  });

  it("signs out and clears secure storage", async () => {
    loadSession.mockResolvedValue({ token: "t", userId: "u1" });
    const { useAuthStore } = await import("../authStore");
    useAuthStore.setState({ phase: "signed_in", userId: "u1" });
    await useAuthStore.getState().signOut();
    expect(clearSession).toHaveBeenCalled();
    expect(useAuthStore.getState().phase).toBe("signed_out");
  });

  it("does not adopt a token belonging to a different account", async () => {
    loadSession.mockResolvedValue({ token: "t", userId: "u1" });
    fetchMe.mockResolvedValue({ ok: true, data: { user_id: "u2" } });
    const { useAuthStore } = await import("../authStore");
    await useAuthStore.getState().hydrate();
    expect(clearSession).toHaveBeenCalled();
    expect(useAuthStore.getState().userId).toBeNull();
  });

  it("drops projections immediately and clears private reads and attempt timers on sign-out", async () => {
    const { useAuthStore } = await import("../authStore");
    const { queryClient } = await import("../queryClient");
    const { kv, kvUserKeys } = await import("../kv");
    kv.set(kvUserKeys.history("u1", "reviews"), "saved");
    const { useSessionAttemptsStore } = await import("../sessionAttempts");
    useAuthStore.setState({ phase: "signed_in", userId: "u1" });
    useSessionAttemptsStore.setState({ userId: "u1", sessionId: "session" });
    queryClient.setQueryData(["result", "clip"], { status: "completed" });
    const exit = useAuthStore.getState().signOut();
    expect(useAuthStore.getState().userId).toBeNull();
    await exit;
    expect(useSessionAttemptsStore.getState().userId).toBeNull();
    expect(queryClient.getQueryData(["result", "clip"])).toBeUndefined();
    expect(kv.get(kvUserKeys.history("u1", "reviews"))).toBeNull();
  });
});

it("checks Apple revocation before making authenticated requests", async () => {
  loadSession.mockResolvedValue({ token: "test", userId: "u1" });
  revoked.mockResolvedValueOnce(true);
  const { useAuthStore } = await import("../authStore");
  await useAuthStore.getState().hydrate();
  expect(fetchMe).not.toHaveBeenCalled();
  expect(useAuthStore.getState().phase).toBe("signed_out");
  expect(clearSession).toHaveBeenCalled();
});

describe("session recovery", () => {
  it("recovers from a locked Keychain without clearing the saved login", async () => {
    loadSession.mockRejectedValueOnce(new Error("locked")).mockResolvedValueOnce({ userId: "user", token: "test" });
    fetchMe.mockResolvedValueOnce({ ok: true, data: { user_id: "user" } });
    const { useAuthStore: store } = await import("../authStore");
    await store.getState().hydrate();
    expect(store.getState()).toMatchObject({ phase: "loading", recovery: "startup", userId: null });
    expect(clearSession).not.toHaveBeenCalled();
    await store.getState().hydrate();
    expect(store.getState()).toMatchObject({ phase: "signed_in", recovery: null, userId: "user" });
  });

  it("retries a failed sign-out without reloading private data", async () => {
    clearSession.mockRejectedValueOnce(new Error("locked"));
    const { useAuthStore: store } = await import("../authStore");
    store.setState({ phase: "signed_in", userId: "user" });
    await store.getState().signOut();
    expect(store.getState()).toMatchObject({ phase: "loading", recovery: "sign_out", userId: null });
    expect(await store.getState().completeApple("new")).toBe(false);
    await store.getState().hydrate();
    expect(clearSession).toHaveBeenCalledTimes(2);
    expect(loadSession).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ phase: "signed_out", recovery: null, userId: null });
  });

  it("keeps the app locked when the queue cannot be read and lets the user retry", async () => {
    const { kv } = await import("../kv");
    const read = vi.spyOn(kv, "get").mockImplementationOnce(() => { throw new Error("storage"); });
    loadSession.mockResolvedValue(null);
    const { useAuthStore: store } = await import("../authStore");
    await store.getState().hydrate();
    expect(store.getState().recovery).toBe("startup");
    read.mockRestore();
    await store.getState().hydrate();
    expect(store.getState().phase).toBe("signed_out");
  });

  it("does not accept two concurrent Apple tokens", async () => {
    signInWithApple.mockResolvedValueOnce({ ok: true, data: { user_id: "one", token: "test" } });
    const { useAuthStore: store } = await import("../authStore");
    const first = store.getState().completeApple("one", "apple");
    expect(await store.getState().completeApple("two")).toBe(false);
    expect(await first).toBe(true);
    expect(signInWithApple).toHaveBeenCalledOnce();
    expect(saveSession).toHaveBeenCalledExactlyOnceWith("test", "one", "apple");
    expect(store.getState().userId).toBe("one");
  });

  it("never reopens the account after a delayed login write", async () => {
    let done!: () => void;
    saveSession.mockReturnValueOnce(new Promise<void>((resolve) => { done = resolve; }));
    signInWithApple.mockResolvedValueOnce({ ok: true, data: { user_id: "one", token: "test" } });
    const { useAuthStore: store } = await import("../authStore");
    const first = store.getState().completeApple("one", "apple");
    await vi.waitFor(() => expect(saveSession).toHaveBeenCalledOnce());
    const exit = store.getState().signOut();
    expect(clearSession).not.toHaveBeenCalled();
    done();
    await exit;
    expect(await first).toBe(false);
    expect(clearSession).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ phase: "signed_out", userId: null });
  });

  it("locks the app on a failed foreground credential read", async () => {
    const { useAuthStore: store } = await import("../authStore");
    store.setState({ phase: "signed_in", userId: "one" });
    revoked.mockRejectedValueOnce(new Error("locked"));
    await store.getState().verifyApple();
    expect(store.getState()).toMatchObject({ phase: "loading", recovery: "startup", userId: null });
    expect(clearSession).not.toHaveBeenCalled();
  });
});

it("finishes an interrupted sign-out across a cold start before reading Keychain", async () => {
  const { kv, kvKeys } = await import("../kv");
  const { useAuthStore: store } = await import("../authStore");
  store.setState({ phase: "signed_in", userId: "previous" });
  clearSession.mockRejectedValueOnce(new Error("locked"));
  await store.getState().signOut();
  expect(kv.get(kvKeys.pendingSignOut)).toBe("previous");

  // Simulate the durable marker surviving a fresh JS runtime.
  vi.resetModules();
  const fresh = await import("../kv");
  fresh.kv.set(kvKeys.pendingSignOut, "previous");
  const { useAuthStore: next } = await import("../authStore");
  await next.getState().hydrate();
  expect(loadSession).not.toHaveBeenCalled();
  expect(fetchMe).not.toHaveBeenCalled();
  expect(clearSession).toHaveBeenCalledTimes(2);
  expect(fresh.kv.get(kvKeys.pendingSignOut)).toBeNull();
  expect(next.getState()).toMatchObject({ phase: "signed_out", userId: null, recovery: null });
});

it("locks and cancels a protected request when Keychain becomes unavailable mid-session", async () => {
  const { useAuthStore: store } = await import("../authStore");
  const { apiRequest } = await import("../../api/client");
  signInWithApple.mockResolvedValueOnce({ ok: true, data: { user_id: "one", token: "fixture" } });
  expect(await store.getState().completeApple("one")).toBe(true);
  loadSession.mockRejectedValueOnce(new Error("locked"));
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  vi.stubEnv("EXPO_PUBLIC_API_URL", "https://api.onflow.test");
  try {
    expect(await apiRequest("/api/v1/account/me")).toMatchObject({ ok: false, error: { kind: "cancelled" } });
    expect(send).not.toHaveBeenCalled();
    expect(clearSession).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ phase: "loading", recovery: "startup", userId: null });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("ignores a delayed Keychain failure belonging to the previous sign-in", async () => {
  const { useAuthStore: store } = await import("../authStore");
  const { apiRequest } = await import("../../api/client");
  signInWithApple.mockResolvedValueOnce({ ok: true, data: { user_id: "one", token: "first" } })
    .mockResolvedValueOnce({ ok: true, data: { user_id: "two", token: "second" } });
  expect(await store.getState().completeApple("one")).toBe(true);
  let rejectRead!: (error: Error) => void;
  loadSession.mockReturnValueOnce(new Promise((_, reject) => { rejectRead = reject; }));
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  vi.stubEnv("EXPO_PUBLIC_API_URL", "https://api.onflow.test");
  try {
    const request = apiRequest("/api/v1/account/me");
    await store.getState().signOut();
    expect(await store.getState().completeApple("two")).toBe(true);
    rejectRead(new Error("locked"));
    expect(await request).toMatchObject({ ok: false, error: { kind: "cancelled" } });
    expect(send).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ phase: "signed_in", recovery: null, userId: "two" });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
