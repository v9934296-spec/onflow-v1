import { ActionSheetIOS, Alert, Platform, Pressable, Text, View } from "react-native";
import { usePathname, useRouter } from "expo-router";
import Svg, { Path } from "react-native-svg";
import { color, radius, space, textStyle, touchTarget } from "../tokens";

const destinations = [
  ["/flow", "Battle Mode"],
  ["/history", "Progression Tape"],
  ["/profile", "Profile & Settings"],
  ["/overview", "Session overview"],
] as const;

export function FilmActions() {
  const router = useRouter();
  const path = usePathname();
  const filming = path === "/" || path === "/capture";
  function menu() {
    const options = destinations.map(([, label]) => label);
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [...options, "Cancel"],
          cancelButtonIndex: options.length,
          userInterfaceStyle: "dark",
          tintColor: color.orange,
        },
        (index) => {
          const destination = destinations[index];
          if (destination) router.navigate(destination[0]);
        },
      );
    } else {
      Alert.alert(
        "OnFlow",
        undefined,
        destinations.slice(0, 3).map(([href, text]) => ({
          text,
          onPress: () => router.navigate(href),
        })),
        { cancelable: true },
      );
    }
  }
  if (filming)
    return (
      <Pressable
        onPress={menu}
        accessibilityRole="button"
        accessibilityLabel="Film menu, Battle Mode, tape and settings"
        style={{
          minHeight: touchTarget.minimum,
          minWidth: touchTarget.minimum,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text
          style={{
            ...textStyle.h2,
            backgroundColor: color.surface,
            color: color.textPrimary,
            overflow: "hidden",
            borderRadius: radius.md,
            padding: space.sm,
          }}
        >
          FLM
        </Text>
      </Pressable>
    );
  return (
    <BackTitle
      title={destinations.find(([href]) => href === path)?.[1] ?? "OnFlow"}
      back={() => (router.canGoBack() ? router.back() : router.replace("/"))}
    />
  );
}

export function BackTitle({
  title,
  back,
  close = false,
}: {
  title: string;
  back: () => void;
  close?: boolean;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingVertical: space.sm,
        paddingRight: space.lg,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={close ? "Close" : "Back"}
        onPress={back}
        style={{
          minWidth: touchTarget.minimum,
          minHeight: touchTarget.minimum,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Svg width={26} height={26} viewBox="0 0 24 24">
          <Path
            d={close ? "M6 6L18 18M6 18L18 6" : "M15 4L7 12L15 20"}
            stroke={color.orange}
            fill="none"
            strokeWidth={4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Pressable>
      <Text accessibilityRole="header" style={{ ...textStyle.h1, flex: 1, color: color.textPrimary }}>
        {title.toUpperCase()}
      </Text>
    </View>
  );
}

export function FlowMark({ size = 56 }: { size?: number }) {
  return (
    <Svg width={size} height={size * 0.8} viewBox="0 0 56 44" accessible={false}>
      <Path
        fill={color.orange}
        fillRule="evenodd"
        d="M2 42C8 19 18 4 34 3C49 2 57 13 51 24C44 36 27 27 2 42ZM14 31C29 21 41 31 45 19C47 12 36 8 29 12C22 15 17 23 14 31Z"
      />
    </Svg>
  );
}
