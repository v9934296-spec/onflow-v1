import { Alert, Linking, View } from "react-native";
import { space } from "../tokens";
import { Button } from "./Button";

const pages = [
  ["Terms of Service", "terms"],
  ["Privacy Policy", "privacy"],
  ["Account deletion policy", "delete-account"],
] as const;

export function LegalLinks({ includeDeletion = false }: { includeDeletion?: boolean }) {
  return (
    <View style={{ gap: space.sm }}>
      {pages.map(([label, path]) => path !== "delete-account" || includeDeletion ? (
        <Button
          key={path}
          label={label}
          variant="secondary"
          onPress={() => {
            void Linking.openURL(`https://onflow-legal.pages.dev/${path}`).catch(() =>
              Alert.alert("Page unavailable", "Check your connection and try again."),
            );
          }}
        />
      ) : null)}
    </View>
  );
}
