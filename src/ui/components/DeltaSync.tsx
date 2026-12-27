import { useState } from "react";
import type { selectBaseline } from "@/domain/delta";
import { breakthrough, compare, type Alignment } from "@/domain/canvas";
import { CoachingCanvas } from "./CoachingCanvas";
import { OnFlowButton } from "./OnFlowButton";
import { SyncedReplay } from "./SyncedReplay";

type Pair = NonNullable<ReturnType<typeof selectBaseline>>;

export function DeltaSync({ pair, close }: { pair: Pair; close: () => void }) {
  const { previous, current, candidate } = pair;
  const [alignment, setAlignment] = useState<Alignment | null>(null);
  const shift = compare(previous, current, alignment);
  const trophy = shift.verified ? breakthrough(current, shift) : null;
  return (
    <>
      <SyncedReplay
        key={candidate.key}
        pair={candidate}
        previous={previous.localUri}
        current={current.localUri}
        aligned={shift.verified}
        onAlignment={setAlignment}
      />
      {shift.verified && <CoachingCanvas item={shift.instrument} />}
      {trophy && <CoachingCanvas item={trophy} />}
      <OnFlowButton variant="secondary" label="Back to coaching" onPress={close} />
    </>
  );
}
