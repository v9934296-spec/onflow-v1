from __future__ import annotations

import hashlib
import math
from datetime import datetime
from typing import Any

import cv2

from app.schemas.canvas import EVENTS, FrameObservation, Observation
from app.services.clip_upload import as_utc


def retention_allowed(user: Any, submitted: datetime) -> bool:
    # A new opt-in cannot reach back into an older upload or queued job.
    return bool(user and user.clip_retention_consent and user.clip_retention_consent_at
                and as_utc(user.clip_retention_consent_at) <= as_utc(submitted))


def verify_frame(path: str, result: dict[str, Any], event: Observation | None) -> dict | None:
    """Verify the frame exists. Event semantics remain the model's observation."""
    q = result.get("quality_signals") or {}
    if (event is None or result.get("review_readiness") != "usable"
            or q.get("motion_detected") is not True or q.get("video_readable") is not True
            or result.get("uncertainty_notes")):
        return None
    signals = [s for s in q["mechanics_dimensions"] if s["name"] == EVENTS[event.event]]
    if len(signals) != 1 or len((signals[0].get("evidence") or "").strip()) < 12:
        return None
    cap = cv2.VideoCapture(path)
    try:
        fps = cap.get(cv2.CAP_PROP_FPS)
        count = cap.get(cv2.CAP_PROP_FRAME_COUNT)
        if not (math.isfinite(fps) and fps > 0 and math.isfinite(count)
                and event.at_ms < min(count / fps, q["duration_seconds"]) * 1000):
            return None
        if not cap.set(cv2.CAP_PROP_POS_MSEC, event.at_ms):
            return None
        ok, frame = cap.read()
        if not ok or frame is None or not abs(cap.get(cv2.CAP_PROP_POS_MSEC) - event.at_ms) <= 1000 / fps:
            return None
        height, width = frame.shape[:2]
        with open(path, "rb") as video:
            source = hashlib.file_digest(video, "sha256").hexdigest()
        return FrameObservation(**event.model_dump(), width=width, height=height, source=source).model_dump()
    finally:
        cap.release()
