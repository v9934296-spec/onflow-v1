export const PRO_ENTITLEMENT_ID = "onflow-lite Pro";

export const PAYWALL_PACKAGE_IDS = ["$rc_monthly", "$rc_annual"] as const;

export type PaywallPackageId = (typeof PAYWALL_PACKAGE_IDS)[number];

export function isPaywallPackageIdentifier(identifier: string): identifier is PaywallPackageId {
  return identifier === "$rc_monthly" || identifier === "$rc_annual";
}

export function hasProEntitlement(
  activeEntitlementIds: readonly string[],
  entitlementId: string = PRO_ENTITLEMENT_ID,
): boolean {
  return activeEntitlementIds.includes(entitlementId);
}

// The server credits only the approved Apple products. A package label alone
// cannot establish what StoreKit will charge for or how often it renews.
export const PRO_SUBSCRIPTIONS = {
  $rc_monthly: { productId: "com.onflow.lite.monthly", period: "P1M", label: "Monthly" },
  $rc_annual: { productId: "com.onflow.lite.yearly", period: "P1Y", label: "Annual" },
} as const satisfies Record<PaywallPackageId, { productId: string; period: string; label: string }>;
