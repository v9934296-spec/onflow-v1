import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRO_ENTITLEMENT_ID } from "../billingRules";

const syncBillingState = vi.fn();
const configure = vi.fn();
const getAppUserID = vi.fn();
const logIn = vi.fn();
const logOut = vi.fn();
const getCustomerInfo = vi.fn();
const getOfferings = vi.fn();

vi.mock("../../api/billing", () => ({
  syncBillingState: (...args: unknown[]) => syncBillingState(...args),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
}));

vi.mock("react-native-purchases", () => ({
  __esModule: true,
  default: {
    configure: (...args: unknown[]) => configure(...args),
    setLogLevel: vi.fn(),
    getAppUserID: (...args: unknown[]) => getAppUserID(...args),
    logIn: (...args: unknown[]) => logIn(...args),
    logOut: (...args: unknown[]) => logOut(...args),
    getCustomerInfo: (...args: unknown[]) => getCustomerInfo(...args),
    getOfferings: (...args: unknown[]) => getOfferings(...args),
    purchasePackage: vi.fn(),
    restorePurchases: vi.fn(),
  },
  LOG_LEVEL: { DEBUG: "DEBUG" },
  PURCHASES_ERROR_CODE: { PURCHASE_CANCELLED_ERROR: "purchase_cancelled" },
}));

const monthly = {
  identifier: "$rc_monthly",
  product: { identifier: "com.onflow.lite.monthly", subscriptionPeriod: "P1M", price: 4.99, priceString: "$4.99" },
};
const annual = {
  identifier: "$rc_annual",
  product: {
    identifier: "com.onflow.lite.yearly", subscriptionPeriod: "P1Y", price: 49.99,
    priceString: "$49.99", pricePerMonthString: "$4.17",
  },
};

async function loadFreeAccount() {
  const { useBillingStore: store } = await import("../billingStore");
  getCustomerInfo.mockResolvedValue({ entitlements: { active: {} } });
  syncBillingState.mockResolvedValue({ ok: true, data: { tier: "free", monthly_free_remaining: 2, bonus_analyses: 0 } });
  getOfferings.mockResolvedValue({ current: { availablePackages: [monthly, annual] } });
  await store.getState().identify("user-1");
  await store.getState().loadPlans();
  return store;
}

const priorRcKey = process.env.EXPO_PUBLIC_REVENUECAT_API_KEY;

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  process.env.EXPO_PUBLIC_REVENUECAT_API_KEY = "appl_test_key";
  getAppUserID.mockReset().mockResolvedValueOnce("$RCAnonymousID:abc").mockResolvedValue("user-1");
  logIn.mockResolvedValue({});
  getCustomerInfo.mockResolvedValue({
    entitlements: { active: { [PRO_ENTITLEMENT_ID]: { identifier: PRO_ENTITLEMENT_ID } } },
  });
});

afterEach(() => {
  if (priorRcKey === undefined) delete process.env.EXPO_PUBLIC_REVENUECAT_API_KEY;
  else process.env.EXPO_PUBLIC_REVENUECAT_API_KEY = priorRcKey;
});

describe("billing store", () => {
  it("marks billing unavailable when RevenueCat is not configured", async () => {
    delete process.env.EXPO_PUBLIC_REVENUECAT_API_KEY;
    const { useBillingStore } = await import("../billingStore");
    await useBillingStore.getState().identify("user-1");
    expect(useBillingStore.getState().status).toBe("unavailable");
  });

  it("syncs Pro tier from the server after identify", async () => {
    syncBillingState.mockResolvedValue({
      ok: true,
      data: { tier: "pro", bonus_analyses: 0, monthly_free_remaining: null },
    });
    const { useBillingStore } = await import("../billingStore");
    await useBillingStore.getState().identify("user-1");
    expect(logIn).toHaveBeenCalledWith("user-1");
    expect(useBillingStore.getState().isPro).toBe(true);
  });

  it("loads monthly and annual plans from the current offering", async () => {
    getOfferings.mockResolvedValue({
      current: {
        availablePackages: [
          annual,
          monthly,
        ],
      },
    });
    const { useBillingStore } = await import("../billingStore");
    await useBillingStore.getState().loadPlans();
    expect(useBillingStore.getState().status).toBe("ready");
    expect(useBillingStore.getState().plans.map((p) => p.identifier)).toEqual([
      "$rc_monthly",
      "$rc_annual",
    ]);
  });

  it.each([
    ["empty", []],
    ["incomplete", [annual]],
    ["duplicate package", [monthly, annual, annual]],
    ["wrong product", [monthly, { ...annual, product: { ...annual.product, identifier: "wrong" } }]],
    ["wrong period", [monthly, { ...annual, product: { ...annual.product, subscriptionPeriod: "P1M" } }]],
    ["missing price", [monthly, { ...annual, product: { ...annual.product, priceString: " " } }]],
    ["invalid amount", [monthly, { ...annual, product: { ...annual.product, price: 0 } }]],
  ] as const)("blocks stale checkout after a %s offering", async (_, availablePackages) => {
    const store = await loadFreeAccount();
    const sdk = (await import("react-native-purchases")).default;
    expect(store.getState().status).toBe("ready");
    getOfferings.mockResolvedValueOnce({ current: { availablePackages } });
    await store.getState().loadPlans();
    expect(store.getState()).toMatchObject({ status: "unavailable", plans: [] });
    expect(await store.getState().purchase("$rc_monthly")).toBe(false);
    expect(sdk.purchasePackage).not.toHaveBeenCalled();
  });

  it("charges the chosen annual package once and handles cancellation silently", async () => {
    const store = await loadFreeAccount();
    const sdk = (await import("react-native-purchases")).default;
    expect(store.getState().plans[1]).toMatchObject({ price: "$49.99", monthlyEquivalent: "$4.17" });
    vi.mocked(sdk.purchasePackage).mockRejectedValueOnce({ userCancelled: true });
    const checkout = store.getState().purchase("$rc_annual");
    expect(await store.getState().purchase("$rc_monthly")).toBe(false);
    expect(await store.getState().restore()).toBe(false);
    expect(await checkout).toBe(false);
    expect(sdk.purchasePackage).toHaveBeenCalledExactlyOnceWith(annual);
    expect(store.getState()).toMatchObject({ isPro: false, purchasing: null, message: null });
  });

  it("ignores a stale offering after the latest fetch fails", async () => {
    const store = await loadFreeAccount();
    let resolve!: (value: unknown) => void;
    getOfferings.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const old = store.getState().loadPlans();
    await vi.waitFor(() => expect(getOfferings).toHaveBeenCalledTimes(2));
    getOfferings.mockRejectedValueOnce(new Error("offline"));
    await store.getState().loadPlans();
    resolve({ current: { availablePackages: [monthly, annual] } });
    await old;
    expect(store.getState()).toMatchObject({ status: "error", plans: [] });
    expect(await store.getState().purchase("$rc_annual")).toBe(false);
  });

  it.each(["purchase", "restore"])("confirms Pro only after a valid %s and server sync", async (action) => {
    const store = await loadFreeAccount();
    const sdk = (await import("react-native-purchases")).default;
    const customerInfo = { entitlements: { active: { [PRO_ENTITLEMENT_ID]: {} } } };
    syncBillingState.mockResolvedValueOnce({ ok: true, data: { tier: "pro" } });
    if (action === "purchase") {
      vi.mocked(sdk.purchasePackage).mockResolvedValueOnce({ customerInfo } as never);
      expect(await store.getState().purchase("$rc_monthly")).toBe(true);
      expect(sdk.purchasePackage).toHaveBeenCalledExactlyOnceWith(monthly);
    } else {
      vi.mocked(sdk.restorePurchases).mockResolvedValueOnce(customerInfo as never);
      expect(await store.getState().restore()).toBe(true);
    }
    expect(store.getState()).toMatchObject({ isPro: true, syncing: false, plans: [], purchasing: null });
    expect(await store.getState().purchase("$rc_annual")).toBe(false);
  });

  it("blocks a repeat purchase while the webhook is pending and recovers on refresh", async () => {
    syncBillingState.mockResolvedValue({ ok: true, data: { tier: "free", monthly_free_remaining: 1, bonus_analyses: 0 } });
    const { useBillingStore: store } = await import("../billingStore");
    await store.getState().identify("user-1");
    expect(store.getState()).toMatchObject({ isPro: true, syncing: true, plans: [] });
    await store.getState().loadPlans();
    expect(getOfferings).not.toHaveBeenCalled();
    expect(await store.getState().purchase("$rc_monthly")).toBe(false);
    syncBillingState.mockResolvedValue({ ok: true, data: { tier: "pro", monthly_free_remaining: null, bonus_analyses: 0 } });
    await store.getState().refresh();
    expect(store.getState()).toMatchObject({ isPro: true, syncing: false });
  });

  it("does not apply a late customer response after sign-out", async () => {
    const { useBillingStore: store } = await import("../billingStore");
    let resolve!: (info: unknown) => void;
    const pending = new Promise((done) => { resolve = done; });
    getCustomerInfo.mockReturnValueOnce(pending);
    const login = store.getState().identify("user-1");
    await vi.waitFor(() => expect(getCustomerInfo).toHaveBeenCalled());
    const logout = store.getState().disconnect();
    resolve({ entitlements: { active: { [PRO_ENTITLEMENT_ID]: {} } } });
    await Promise.all([login, logout]);
    expect(store.getState()).toMatchObject({ owner: null, isPro: false, identified: false });
    expect(syncBillingState).not.toHaveBeenCalled();
  });

  it.each(["purchase", "restore"])("retains the live Pro receipt on an offline %s sync", async (action) => {
    const { useBillingStore: store } = await import("../billingStore");
    const purchases = (await import("react-native-purchases")).default;
    getCustomerInfo.mockResolvedValueOnce({ entitlements: { active: {} } });
    const customerInfo = { entitlements: { active: { [PRO_ENTITLEMENT_ID]: {} } } };
    syncBillingState.mockResolvedValueOnce({ ok: true, data: { tier: "free", monthly_free_remaining: 2, bonus_analyses: 1 } })
      .mockResolvedValueOnce({ ok: false, error: { kind: "offline" } });
    getOfferings.mockResolvedValue({ current: { availablePackages: [
      monthly, annual,
    ] } });
    await store.getState().identify("user-1");
    expect(store.getState().remaining).toBe(3);
    await store.getState().loadPlans();
    if (action === "purchase") {
      vi.mocked(purchases.purchasePackage).mockResolvedValueOnce({ customerInfo } as never);
      await store.getState().purchase("$rc_monthly");
      await store.getState().purchase("$rc_annual");
      expect(purchases.purchasePackage).toHaveBeenCalledOnce();
    } else {
      vi.mocked(purchases.restorePurchases).mockResolvedValueOnce(customerInfo as never);
      await store.getState().restore();
      expect(purchases.restorePurchases).toHaveBeenCalledOnce();
    }
    expect(store.getState()).toMatchObject({ isPro: true, syncing: true, plans: [], restoring: false, purchasing: null });
  });
});

describe("delayed webhook confirmation", () => {
  afterEach(() => vi.useRealTimers());

  it("stops after the server catches up without buying again", async () => {
    vi.useFakeTimers();
    const { useBillingStore: store, watchPendingPlan } = await import("../billingStore");
    syncBillingState.mockResolvedValueOnce({ ok: true, data: { tier: "free" } })
      .mockResolvedValue({ ok: true, data: { tier: "pro" } });
    await store.getState().identify("user-1");
    const stop = watchPendingPlan("user-1");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(store.getState()).toMatchObject({ isPro: true, syncing: false });
    expect(syncBillingState).toHaveBeenCalledTimes(2);
    stop();
  });

  it("limits retries and cancels them on account change", async () => {
    vi.useFakeTimers();
    const { useBillingStore: store, watchPendingPlan } = await import("../billingStore");
    syncBillingState.mockResolvedValue({ ok: true, data: { tier: "free" } });
    await store.getState().identify("user-1");
    const stop = watchPendingPlan("user-1");
    await vi.advanceTimersByTimeAsync(300_000);
    expect(syncBillingState).toHaveBeenCalledTimes(5);
    expect(store.getState().syncing).toBe(true);
    stop();
    const stopAgain = watchPendingPlan("user-1");
    await store.getState().disconnect();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(syncBillingState).toHaveBeenCalledTimes(5);
    stopAgain();
  });

  it("ignores an older response after a newer confirmed receipt", async () => {
    const { useBillingStore: store } = await import("../billingStore");
    syncBillingState.mockResolvedValue({ ok: true, data: { tier: "pro" } });
    await store.getState().identify("user-1");
    let finish!: (value: unknown) => void;
    syncBillingState.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const late = store.getState().refresh();
    await vi.waitFor(() => expect(syncBillingState).toHaveBeenCalledTimes(2));
    await store.getState().refresh();
    finish({ ok: true, data: { tier: "free" } });
    await late;
    expect(store.getState()).toMatchObject({ isPro: true, syncing: false });
  });
});
