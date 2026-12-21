import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { PaywallPackageId } from "@/store/billingRules";
import type { PaywallPlan } from "@/store/billingStore";
import { color, radius, space, textStyle, touchTarget } from "../tokens";
import { OnFlowButton } from "./OnFlowButton";

export function SubscriptionPlans({
  plans, disabled, purchasing, onPurchase,
}: {
  plans: readonly PaywallPlan[];
  disabled: boolean;
  purchasing: PaywallPackageId | null;
  onPurchase: (identifier: PaywallPackageId) => void;
}) {
  const [choice, setChoice] = useState<PaywallPackageId>("$rc_monthly");
  const selected = plans.find((plan) => plan.identifier === choice);
  if (!selected) return null;

  return (
    <View style={{ gap: space.md }}>
      <View accessibilityRole="radiogroup" accessibilityLabel="Billing period" style={{ gap: space.sm }}>
        {plans.map((plan) => {
          const checked = choice === plan.identifier;
          const unit = plan.identifier === "$rc_monthly" ? "month" : "year";
          const amount = `${plan.price} / ${unit}`;
          const comparison = plan.monthlyEquivalent ? `About ${plan.monthlyEquivalent} per month` : null;
          return (
            <Pressable
              key={plan.identifier}
              accessibilityRole="radio"
              accessibilityLabel={[`${plan.label}, ${plan.price} per ${unit}`, comparison].filter(Boolean).join(". ")}
              accessibilityState={{ checked, disabled }}
              disabled={disabled}
              onPress={() => setChoice(plan.identifier)}
              style={({ pressed }) => ({
                minHeight: touchTarget.primaryButton, flexDirection: "row", alignItems: "center",
                gap: space.md, padding: space.lg, borderRadius: radius.md, borderWidth: 2,
                borderColor: checked ? color.textPrimary : color.hairlineHi,
                backgroundColor: checked || pressed ? color.surfaceAlt : color.surface,
              })}
            >
              <View style={{
                width: 20, height: 20, borderRadius: radius.pill, borderWidth: 2,
                borderColor: checked ? color.textPrimary : color.alum,
                justifyContent: "center", alignItems: "center",
              }}>
                {checked ? <View style={{ width: 10, height: 10, borderRadius: radius.pill, backgroundColor: color.textPrimary }} /> : null}
              </View>
              <View style={{ flex: 1, gap: space.xs }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: space.sm }}>
                  <Text style={{ ...textStyle.h2, color: color.textPrimary }}>{plan.label}</Text>
                  <Text style={{ ...textStyle.body, color: color.textPrimary }}>{amount}</Text>
                </View>
                {comparison ? <Text style={{ ...textStyle.bodySm, color: color.textSecondary }}>{comparison}</Text> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      <OnFlowButton
        label={`Start ${selected.label.toLowerCase()} plan · ${selected.price}`}
        disabled={disabled}
        loading={purchasing !== null}
        onPress={() => onPurchase(selected.identifier)}
      />
      <Text style={{ ...textStyle.bodySm, color: color.textSecondary }}>
        Apple charges your account when you confirm. Your plan renews automatically unless you cancel at least 24 hours before the end of the billing period. Manage or cancel in App Store subscriptions.
      </Text>
    </View>
  );
}
