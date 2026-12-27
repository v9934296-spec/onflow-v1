import { useEffect, useState } from "react";
import { Image } from "react-native";
import { requireOptionalNativeModule } from "expo";
import { useAuthStore } from "@/store/authStore";
import { getOutbox } from "@/store/outbox";
import { radius } from "../tokens";

const native = requireOptionalNativeModule<{ preview?: (uri: string) => Promise<string> }>("OnflowVideo");

/** The first decodable frame identifies local footage. It is never used for coaching. */
export function ClipStill({ localId, size = 68 }: { localId?: string; size?: number }) {
  const owner = useAuthStore((s) => s.userId);
  const [still, setStill] = useState<{ owner: string; localId: string; uri: string } | null>(null);
  useEffect(() => {
    let active = true;
    if (!owner || !localId || !native?.preview) return;
    void (async () => {
      const row = await getOutbox(localId);
      if (
        !active ||
        !row ||
        row.ownerUserId !== owner ||
        row.sealedUntil != null ||
        row.state === "cancelled"
      )
        return;
      const uri = await native.preview?.(row.localUri);
      const latest = await getOutbox(localId);
      if (
        uri &&
        active &&
        useAuthStore.getState().userId === owner &&
        latest?.ownerUserId === owner &&
        latest.localUri === row.localUri &&
        latest.state !== "cancelled" &&
        latest.sealedUntil == null
      )
        setStill({ owner, localId, uri });
    })().catch(() => {
      /* Missing local media has no preview. */
    });
    return () => {
      active = false;
    };
  }, [localId, owner]);
  if (!still || still.localId !== localId || still.owner !== owner) return null;
  return (
    <Image
      accessible={false}
      source={{ uri: still.uri }}
      style={{ width: size, height: size, borderRadius: radius.md }}
    />
  );
}
