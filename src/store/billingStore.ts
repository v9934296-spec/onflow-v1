import { Platform } from "react-native";
import Purchases, {
  PURCHASES_ERROR_CODE,
  type CustomerInfo,
  type PurchasesPackage,
} from "react-native-purchases";
import { create } from "zustand";
import { syncBillingState } from "../api/billing";
import {
  hasProEntitlement,
  isPaywallPackageIdentifier,
  isReupPackage,
  paywallPlanLabel,
  PRO_ENTITLEMENT_ID,
  type PaywallPackageId,
} from "./billingRules";

export interface PaywallPlan {
  readonly identifier: PaywallPackageId;
  readonly label: ReturnType<typeof paywallPlanLabel>;
  readonly price: string;
}

type BillingStatus = "idle" | "loading" | "ready" | "unavailable" | "error";

type BillingSlice = {
  status: BillingStatus;
  plans: PaywallPlan[];
  isPro: boolean;
  owner: string | null;
  identified: boolean;
  syncing: boolean;
  remaining: number | null;
  refresh: () => Promise<void>;
  purchasing: PaywallPackageId | null;
  restoring: boolean;
  message: string | null;
  identify: (userId: string) => Promise<void>;
  disconnect: () => Promise<void>;
  loadPlans: () => Promise<void>;
  purchase: (identifier: PaywallPackageId) => Promise<boolean>;
  restore: () => Promise<boolean>;
  clearMessage: () => void;
};

let configured = false;
const packageCache = new Map<PaywallPackageId, PurchasesPackage>();

function activeEntitlementIds(info: CustomerInfo): string[] {
  return Object.keys(info.entitlements.active);
}

function revenueCatHasPro(info: CustomerInfo): boolean {
  return hasProEntitlement(activeEntitlementIds(info), PRO_ENTITLEMENT_ID);
}

function isAnonymousRevenueCatId(id: string): boolean {
  return id.startsWith("$RCAnonymousID:");
}

function isPurchaseCancelled(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { userCancelled?: unknown; code?: unknown };
  return (
    candidate.userCancelled === true ||
    candidate.code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR
  );
}

function configurePurchases(): boolean {
  if (configured) return true;
  if (Platform.OS !== "ios") return false;
  const apiKey = process.env.EXPO_PUBLIC_REVENUECAT_API_KEY?.trim();
  if (!apiKey) return false;
  Purchases.configure({ apiKey });
  configured = true;
  return true;
}

// RevenueCat has one native identity per process. Sign-out and sign-in must
// settle in order, even if the previous account still has a request in flight.
let generation = 0;
let identityTask = Promise.resolve();

const initial = {
  status: "idle" as BillingStatus,
  plans: [] as PaywallPlan[],
  isPro: false,
  owner: null as string | null,
  identified: false,
  syncing: false,
  remaining: null as number | null,
  purchasing: null as PaywallPackageId | null,
  restoring: false,
  message: null as string | null,
};

export const useBillingStore = create<BillingSlice>((set, get) => ({
  ...initial,

  identify: async (userId) => {
    const ticket = ++generation;
    packageCache.clear();
    set({ ...initial, owner: userId });
    identityTask = identityTask.then(async () => {
      if (ticket !== generation) return;
      try {
        if (!configurePurchases()) {
          set({ status: "unavailable" });
          return;
        }
        const currentId = await Purchases.getAppUserID();
        if (currentId !== userId) {
          if (!isAnonymousRevenueCatId(currentId)) await Purchases.logOut();
          await Purchases.logIn(userId);
        }
        if (ticket === generation) await get().refresh();
      } catch {
        if (ticket === generation) set({ status: "error", message: "Billing account sync failed. Try again." });
      }
    });
    await identityTask;
  },

  disconnect: async () => {
    ++generation;
    packageCache.clear();
    set(initial);
    identityTask = identityTask.then(async () => {
      if (!configured) return;
      const currentId = await Purchases.getAppUserID();
      if (!isAnonymousRevenueCatId(currentId)) await Purchases.logOut();
    }).catch(() => {
      // Future purchases still require a fresh, verified native identity.
      if (!get().owner) set({ status: "unavailable" });
    });
    await identityTask;
  },

  refresh: async () => {
    const ticket = generation;
    const { owner } = get();
    if (!owner || !configured) return;
    try {
      const info = await Purchases.getCustomerInfo();
      if (ticket === generation) await reconcileReceipt(info, owner, ticket);
    } catch {
      if (ticket === generation) set({ status: "error", identified: false, message: "Couldn’t check your plan. Try again." });
    }
  },

  loadPlans: async () => {
    const ticket = generation;
    await identityTask;
    if (ticket !== generation) return;
    if (!configurePurchases()) {
      set({ status: "unavailable", plans: [] });
      return;
    }
    set({ status: "loading", message: null });
    try {
      const offerings = await Purchases.getOfferings();
      if (ticket !== generation || get().isPro) return;
      const current = offerings.current;
      if (!current) {
        set({ status: "unavailable", plans: [] });
        return;
      }
      packageCache.clear();
      const plans: PaywallPlan[] = [];
      for (const item of current.availablePackages) {
        if (!isPaywallPackageIdentifier(item.identifier)) continue;
        if (get().isPro && !isReupPackage(item.identifier)) continue;
        if (!item.product.priceString) continue;
        packageCache.set(item.identifier, item);
        plans.push({
          identifier: item.identifier,
          label: paywallPlanLabel(item.identifier),
          price: item.product.priceString,
        });
      }
      const order = { "$rc_monthly": 0, "$rc_annual": 1, "reup_6": 2, "reup_12": 3 } as const;
      plans.sort((a, b) => order[a.identifier] - order[b.identifier]);
      const hasSubscriptions = plans.some((plan) => plan.identifier === "$rc_monthly")
        && plans.some((plan) => plan.identifier === "$rc_annual");
      set({ status: (get().isPro ? plans.length > 0 : hasSubscriptions || plans.some(p => isReupPackage(p.identifier))) ? "ready" : "unavailable", plans });
    } catch {
      if (ticket !== generation) return;
      set({ status: "error", plans: [], message: "The App Store is unavailable right now." });
    }
  },

  purchase: async (identifier) => {
    const { owner, identified, purchasing, restoring, isPro } = get();
    const item = packageCache.get(identifier);
    if (!owner || !identified || !item || purchasing || restoring || (isPro && !isReupPackage(identifier))) return false;
    const ticket = generation;
    set({ purchasing: identifier, message: null });
    try {
      if (await Purchases.getAppUserID() !== owner || generation !== ticket || (get().isPro && !isReupPackage(identifier))) return false;
      const { customerInfo } = await Purchases.purchasePackage(item);
      if (generation !== ticket) return false;
      if (isReupPackage(identifier)) {
        await reconcileReceipt(customerInfo, owner, ticket);
        if (generation !== ticket) return false;
        set({ message: "Credits purchased. Your balance updates after the store confirms the transaction." });
        return true;
      }
      return await reconcileReceipt(customerInfo, owner, ticket, "purchase");
    } catch (error) {
      if (ticket === generation && !isPurchaseCancelled(error)) {
        set({ message: "Couldn’t confirm the purchase. Try Restore purchases before buying again." });
      }
      return false;
    } finally {
      if (ticket === generation) set({ purchasing: null });
    }
  },

  restore: async () => {
    const { owner, restoring, purchasing } = get();
    if (!owner || !configured || restoring || purchasing) return false;
    const ticket = generation;
    set({ restoring: true, message: null });
    try {
      if (await Purchases.getAppUserID() !== owner || generation !== ticket) return false;
      const info = await Purchases.restorePurchases();
      if (generation !== ticket) return false;
      return await reconcileReceipt(info, owner, ticket, "restore");
    } catch {
      if (generation === ticket) set({ message: "Restore failed. Try again when the App Store is reachable." });
      return false;
    } finally {
      if (generation === ticket) set({ restoring: false });
    }
  },

  clearMessage: () => set({ message: null }),
}));

async function reconcileReceipt(
  info: CustomerInfo,
  owner: string,
  ticket: number,
  action?: "purchase" | "restore",
): Promise<boolean> {
  const store = useBillingStore;
  const id = await Purchases.getAppUserID();
  if (ticket !== generation) return false;
  if (id !== owner) {
    store.setState({ identified: false, status: "error" });
    return false;
  }
  const entitled = revenueCatHasPro(info);
  // Block repeat purchases immediately. The server alone enforces analysis quota.
  if (entitled) store.setState({ isPro: true, syncing: true, plans: store.getState().plans.filter(p => isReupPackage(p.identifier)) });
  const synced = await syncBillingState({ hasPro: entitled, rcAppUserId: owner });
  if (ticket !== generation) return false;
  const serverPro = synced.ok && synced.data.tier === "pro";
  const isPro = entitled || serverPro || (!synced.ok && store.getState().isPro);
  const syncing = isPro && (!entitled || !serverPro);
  const remaining = synced.ok && synced.data.monthly_free_remaining != null
    ? synced.data.monthly_free_remaining + synced.data.bonus_analyses
    : null;
  store.setState({
    identified: true, isPro, syncing, remaining,
    ...(isPro ? { plans: store.getState().plans.filter(p => isReupPackage(p.identifier)) } : {}),
    message: syncing ? "Your App Store and OnFlow plans are still syncing."
      : action && !isPro ? "No active Pro entitlement was found. Check your App Store account."
      : null,
  });
  return entitled && serverPro;
}
