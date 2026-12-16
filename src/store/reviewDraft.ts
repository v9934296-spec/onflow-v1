import type { ReviewParams } from "../domain/media";
import { newLocalId } from "./outbox";

// Only CameraView and the native picker supply media. A public URL may name
// the active take, but cannot point the player, uploader or cleanup at a path.
let draft: { id: string; owner: string; take: ReviewParams } | null = null;

export function stageReview(owner: string, take: ReviewParams): string {
  const id = newLocalId();
  draft = { id, owner, take };
  return id;
}

export function reviewDraft(id: string | undefined, owner: string | null) {
  return draft && draft.id === id && draft.owner === owner ? draft.take : null;
}

export function releaseReview(id: string | undefined, owner: string | null) {
  if (reviewDraft(id, owner)) draft = null;
}
