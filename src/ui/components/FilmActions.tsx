import { View } from "react-native";
import { usePathname, useRouter } from "expo-router";
import { IconAction } from "./Canvas";
import { space } from "../tokens";

const actions = [
  ["/", "session", "Film it"],
  ["/flow", "session", "Battle session"],
  ["/history", "history", "Progression Tape"],
  ["/profile", "profile", "Settings and account"],
  ["/overview", "home", "Session overview"],
] as const;

export function FilmActions() {
  const router = useRouter();
  const path = usePathname();
  const filming = path === "/" || path === "/capture";
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingHorizontal: space.md }}>
      {actions.map(([href, icon, label]) => {
        if (href === path || (href === "/" && filming) || (href === "/flow" && !filming)) return null;
        return (
          <IconAction
            key={href}
            icon={icon}
            label={label}
            onPress={() => (href === "/" ? router.dismissTo("/") : router.navigate(href))}
          />
        );
      })}
    </View>
  );
}
