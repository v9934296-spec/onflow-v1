import type { selectBaseline } from "@/domain/delta";
import { breakthrough } from "@/domain/canvas";
import { CoachingCanvas } from "./CoachingCanvas";
import { OnFlowButton } from "./OnFlowButton";
import { SyncedReplay } from "./SyncedReplay";

type Pair = NonNullable<ReturnType<typeof selectBaseline>>;

export function DeltaSync({ pair, close }: { pair: Pair; close: () => void }) {
  const { previous, current, shift } = pair;
  const trophy = breakthrough(current, shift);
  return (
    <>
      <SyncedReplay
        key={JSON.stringify([previous.localId, current.localId, shift.a, shift.b])}
        previous={{ uri: previous.localUri, at: shift.a.at_ms }}
        current={{ uri: current.localUri, at: shift.b.at_ms }}
      >
        <CoachingCanvas item={shift.instrument} />
        {trophy && <CoachingCanvas item={trophy} />}
      </SyncedReplay>
      <OnFlowButton variant="secondary" label="Back to coaching" onPress={close} />
    </>
  );
}
