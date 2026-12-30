from __future__ import annotations

import hashlib
import math
from datetime import datetime
from typing import Any

import cv2

from app.schemas.canvas import EVENTS, FrameObservation, Observation, supports_event
from app.services.clip_upload import as_utc
from app.services.video_first_pass import decoded_timestamp_ms


def retention_allowed(user: Any, submitted: datetime) -> bool:
    # A new opt-in cannot reach back into an older upload or queued job.
    return bool(user and user.clip_retention_consent and user.clip_retention_consent_at
                and as_utc(user.clip_retention_consent_at) <= as_utc(submitted))


def discard_conflicting_signal(result: dict[str, Any], event: Observation | None) -> None:
    """Do not recycle disputed evidence as an unqualified observation."""
    quality = result.get("quality_signals")
    if not quality or event is None:
        return
    target = EVENTS[event.event]
    dimensions = quality.get("mechanics_dimensions") or []
    matches = [row for row in dimensions if row.get("name") == target]
    if len(matches) != 1 or not supports_event(event.event, matches[0].get("evidence")):
        quality["mechanics_dimensions"] = [row for row in dimensions if row.get("name") != target]


def verify_frame(path: str, result: dict[str, Any], event: Observation | None) -> dict | None:
    """Verify the frame exists. Event semantics remain the model's observation."""
    q = result.get("quality_signals") or {}
    if (event is None or result.get("review_readiness") != "usable"
            or q.get("motion_detected") is not True or q.get("video_readable") is not True
            or result.get("uncertainty_notes")):
        return None
    signals = [s for s in (q.get("mechanics_dimensions") or []) if s.get("name") == EVENTS[event.event]]
    if len(signals) != 1 or not supports_event(event.event, signals[0].get("evidence")):
        return None
    cap = cv2.VideoCapture(path)
    try:
        duration = q.get("duration_seconds")
        if not (isinstance(duration, (int, float)) and math.isfinite(duration)
                and duration > 0 and event.at_ms <= duration * 1000):
            return None
        if not cap.isOpened() or not cap.set(cv2.CAP_PROP_POS_MSEC, event.at_ms):
            return None
        # Seeking by time may land at the wrong frame on VFR files. Check
        # decoded presentation positions, never estimate from frame index/FPS.
        # A following timestamp also rules out backends returning constant 0.
        ok, frame = cap.read()
        actual_ms = decoded_timestamp_ms(cap) if ok and frame is not None else None
        if actual_ms is None or frame is None:
            return None
        for _ in range(6):
            ok, next_frame = cap.read()
            next_ms = decoded_timestamp_ms(cap) if ok and next_frame is not None else None
            if next_ms is None or next_ms <= actual_ms:
                return None
            if abs(actual_ms - event.at_ms) <= min(50.0, next_ms - actual_ms):
                actual_time = round(actual_ms)
                if not 0 <= actual_time < 30000:
                    return None
                height, width = frame.shape[:2]
                with open(path, "rb") as video:
                    source = hashlib.file_digest(video, "sha256").hexdigest()
                # The event semantics are provider observations; only the
                # decoded frame position and dimensions have been verified.
                return FrameObservation(
                    **{**event.model_dump(), "at_ms": actual_time},
                    width=width, height=height, source=source,
                ).model_dump()
            if actual_ms >= event.at_ms:
                return None
            frame, actual_ms = next_frame, next_ms
        return None
    finally:
        cap.release()
