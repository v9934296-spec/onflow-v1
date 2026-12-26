export const PRO_ENTITLEMENT_ID = "onflow-lite Pro";

export const PAYWALL_PACKAGE_IDS = ["$rc_monthly", "$rc_annual", "$rc_lifetime"] as const;

export type PaywallPackageId = (typeof PAYWALL_PACKAGE_IDS)[number];

export function isPaywallPackageIdentifier(identifier: string): identifier is PaywallPackageId {
  return identifier === "$rc_monthly" || identifier === "$rc_annual" || identifier === "$rc_lifetime";
}

export function paywallPlanLabel(identifier: PaywallPackageId): "Monthly" | "Annual" | "Lifetime" {
  if (identifier === "$rc_monthly") return "Monthly";
  if (identifier === "$rc_annual") return "Annual";
  return "Lifetime";
}

export function hasProEntitlement(
  activeEntitlementIds: readonly string[],
  entitlementId: string = PRO_ENTITLEMENT_ID,
): boolean {
  return activeEntitlementIds.includes(entitlementId);
}
