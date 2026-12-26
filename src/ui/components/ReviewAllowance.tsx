import { Pressable, Text } from "react-native";
import { useRouter } from "expo-router";
import { useAuthStore } from "@/store/authStore";
import { useReviewAllowance } from "@/store/reviewAllowance";
import { useOffline } from "../hooks/useOffline";
import { color, textStyle } from "../tokens";

export function ReviewAllowance() {
  const router = useRouter();
  const owner = useAuthStore((s) => s.userId);
  const remaining = useReviewAllowance(owner, !useOffline());
  const label = remaining == null ? "Review availability unconfirmed"
    : remaining === "unlimited" ? "Unlimited reviews"
    : remaining === 0 ? "No reviews left · Upgrade"
    : `${remaining} review${remaining === 1 ? "" : "s"} left`;
  const message = <Text accessibilityLiveRegion="polite"
    style={{ ...textStyle.bodySm, flexShrink: 1, color: remaining === 0 ? color.amber : color.textPrimary }}>
    {label}
  </Text>;
  if (remaining !== 0) return message;
  return <Pressable accessibilityRole="button" onPress={() => router.push("/paywall")}
    style={{ flexShrink: 1, minHeight: 44, justifyContent: "center" }}>{message}</Pressable>;
}
