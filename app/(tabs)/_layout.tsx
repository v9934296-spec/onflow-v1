import { Stack } from "expo-router";
import { color } from "@/ui/tokens";

// Retain the route group for existing links. The camera is the entry point.
export default function FilmStack() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bg } }}>
      <Stack.Screen name="index" options={{ gestureEnabled: false }} />
    </Stack>
  );
}
