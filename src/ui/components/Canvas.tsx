import { Pressable, Text } from "react-native";
import type { ComponentProps } from "react";
import { color, radius, scrim, textStyle, touchTarget } from "../tokens";
import { TabGlyph } from "./TabGlyph";

export function IconAction({
  icon,
  label,
  disabled = false,
  onPress,
}: {
  icon: ComponentProps<typeof TabGlyph>["name"];
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minWidth: touchTarget.minimum,
        minHeight: touchTarget.minimum,
        backgroundColor: pressed ? color.surfaceAlt : scrim.bottom,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: radius.pill,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <TabGlyph name={icon} color={color.textPrimary} focused={false} />
    </Pressable>
  );
}

export function StageLabel({ children }: { children: string }) {
  return (
    <Text
      accessibilityRole="header"
      style={{ ...textStyle.earnedStage, color: color.neon, textTransform: "uppercase" }}
    >
      {children}
    </Text>
  );
}
