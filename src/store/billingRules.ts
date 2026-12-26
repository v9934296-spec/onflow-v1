export const PRO_ENTITLEMENT_ID = "onflow-lite Pro";

export const PAYWALL_PACKAGE_IDS = ["$rc_monthly", "$rc_annual", "reup_6", "reup_12"] as const;

export type PaywallPackageId = (typeof PAYWALL_PACKAGE_IDS)[number];

export function isPaywallPackageIdentifier(identifier: string): identifier is PaywallPackageId {
  return (PAYWALL_PACKAGE_IDS as readonly string[]).includes(identifier);
}

export function paywallPlanLabel(identifier: PaywallPackageId): "Monthly · 40 analyses" | "Annual · 480 analyses" | "6 analysis credits" | "12 analysis credits" {
  if (identifier === "$rc_monthly") return "Monthly · 40 analyses";
  if (identifier === "$rc_annual") return "Annual · 480 analyses";
  return identifier === "reup_6" ? "6 analysis credits" : "12 analysis credits";
}

export function hasProEntitlement(
  activeEntitlementIds: readonly string[],
  entitlementId: string = PRO_ENTITLEMENT_ID,
): boolean {
  return activeEntitlementIds.includes(entitlementId);
}

export function isReupPackage(identifier: PaywallPackageId): boolean {
  return identifier === "reup_6" || identifier === "reup_12";
}
