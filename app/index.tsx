import { useAuthStore } from "@/store/authStore";
import { Redirect } from "expo-router";

export default function Entry() {
  const owner = useAuthStore((s) => s.userId);
  return <Redirect href={owner ? "/capture" : "/sign-in"} />;
}
