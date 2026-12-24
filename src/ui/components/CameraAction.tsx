import { Pressable } from "react-native";
import Svg, { Path } from "react-native-svg";
import { color, touchTarget } from "../tokens";

const paths = {
  torch: "M14 2L4 14H11L10 22L20 9H13Z",
  flip: "M3 12A9 9 0 0 1 19 6L21 9M16 9H21V4M21 12A9 9 0 0 1 5 18L3 15M8 15H3V20",
  library:
    "M4 3H20Q22 3 22 5V19Q22 21 20 21H4Q2 21 2 19V5Q2 3 4 3ZM3 17L9 11L15 17L18 14L22 18M16 8A1 1 0 1 1 14 8A1 1 0 1 1 16 8",
};

export function CameraAction({
  name,
  label,
  selected,
  disabled,
  onPress,
}: {
  name: keyof typeof paths;
  label: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const ink = selected ? color.orange : color.textPrimary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minWidth: touchTarget.minimum,
        minHeight: touchTarget.minimum,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed || disabled ? 0.45 : 1,
      })}
    >
      <Svg width={30} height={30} viewBox="0 0 24 24">
        <Path
          d={paths[name]}
          stroke={ink}
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill={name === "torch" ? ink : "none"}
        />
      </Svg>
    </Pressable>
  );
}
