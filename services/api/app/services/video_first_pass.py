"""
Honest first-pass skate clip analysis from the file alone (no trick detection).

Uses OpenCV to open the container, estimate timing, sample frames, and derive
simple motion / brightness heuristics. All outputs are tied to what we actually computed.
"""
from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any, Literal

import cv2
import numpy as np
import structlog

logger = structlog.get_logger(__name__)

Readiness = Literal["usable", "limited", "insufficient"]

# Sequential decoding remains bounded. Longer clips use sparse, verified seeks
# across the reported frame range. 7200 covers 30 seconds at 240 fps; clips
# beyond that bound abstain instead of spending unbounded decode time.
MAX_FRAMES_TO_READ = 420
MAX_SEEK_FRAME_COUNT = 7200
MAX_SAMPLES = 24
TARGET_WIDTH = 160
MIN_DURATION_INSUFFICIENT = 0.12
MIN_DURATION_LIMITED = 0.35
BRIGHTNESS_INSUFFICIENT = 0.05
BRIGHTNESS_LIMITED = 0.09
MOTION_THRESHOLD = 2.1  # mean |Δ| on 0–255 grayscale between consecutive samples
# Laplacian variance on downscaled grayscale (160px wide). Lower = softer / blurrier samples.
BLUR_INSUFFICIENT = 10.0
BLUR_LIMITED = 28.0


def _normalize_readiness(
    *,
    video_readable: bool,
    frames_sampled: int,
    duration_seconds: float | None,
    mean_brightness: float | None,
    motion_detected: bool,
    laplacian_var_mean: float | None,
) -> Readiness:
    if not video_readable or frames_sampled < 2:
        return "insufficient"
    if duration_seconds is not None and duration_seconds < MIN_DURATION_INSUFFICIENT:
        return "insufficient"
    if mean_brightness is not None and mean_brightness < BRIGHTNESS_INSUFFICIENT:
        return "insufficient"
    if laplacian_var_mean is not None and laplacian_var_mean < BLUR_INSUFFICIENT:
        return "insufficient"
    if duration_seconds is not None and duration_seconds < MIN_DURATION_LIMITED:
        return "limited"
    if mean_brightness is not None and mean_brightness < BRIGHTNESS_LIMITED:
        return "limited"
    if laplacian_var_mean is not None and laplacian_var_mean < BLUR_LIMITED:
        return "limited"
    if frames_sampled < 6:
        return "limited"
    if not motion_detected:
        return "limited"
    return "usable"


def _extract_motion_window(
    sample_timestamps_ms: Sequence[float | None],
    motion_deltas: Sequence[float],
) -> dict[str, int] | None:
    """Bound the strongest sampled image change in approximate clip time."""
    try:
        if (len(sample_timestamps_ms) < 4
                or len(motion_deltas) != len(sample_timestamps_ms) - 1
                or not _valid_timestamps(sample_timestamps_ms)):
            return None

        peak_index, peak_delta = max(enumerate(motion_deltas), key=lambda item: item[1])
        if not math.isfinite(peak_delta) or peak_delta < MOTION_THRESHOLD * 1.5:
            return None

        start_ms = sample_timestamps_ms[peak_index]
        end_ms = sample_timestamps_ms[peak_index + 1]
        if start_ms is None or end_ms is None:
            return None
        return {
            "start_ms": math.floor(round(start_ms, 6)),
            "end_ms": math.ceil(round(end_ms, 6)),
        }
    except Exception:
        # This optional hint must never interrupt the existing quality pass.
        return None


def _finite_nonnegative(value: object) -> float | None:
    """OpenCV returns 0 or nonfinite numbers for unsupported properties."""
    if isinstance(value, (int, float)) and math.isfinite(value) and value >= 0:
        return float(value)
    return None


def decoded_timestamp_ms(cap: cv2.VideoCapture) -> float | None:
    """Read the presentation position *after* decoding; never use frame/FPS."""
    return _finite_nonnegative(cap.get(cv2.CAP_PROP_POS_MSEC))


def _valid_timestamps(values: Sequence[float | None]) -> bool:
    if len(values) < 2 or any(v is None or not math.isfinite(v) or v < 0 for v in values):
        return False
    # Repeated zero (unsupported backend) and nonmonotonic positions are not
    # evidence of video timing. No nominal-FPS fallback for a motion window.
    return all(a is not None and b is not None and a < b for a, b in zip(values, values[1:]))


def _gray_frame(frame: np.ndarray) -> np.ndarray:
    small = cv2.resize(
        frame, (TARGET_WIDTH, max(2, int(TARGET_WIDTH * frame.shape[0] / frame.shape[1])))
    )
    return cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)


def _sample_clip(
    cap: cv2.VideoCapture, frame_count: int | None,
) -> tuple[list[np.ndarray], list[float | None], bool]:
    """Return bounded samples, measured timestamps and decoder endpoint coverage.

    Coverage means the samples span the first and final frames and the decoder
    reports EOF, not that every intervening frame has been inspected.
    """
    frames: list[np.ndarray] = []
    times: list[float | None] = []
    if frame_count is not None and frame_count > MAX_FRAMES_TO_READ:
        # Unknown/absurd seek targets or failed/inexact seeks must not become
        # a usable whole-clip quality pass.
        if frame_count > MAX_SEEK_FRAME_COUNT:
            ok, frame = cap.read()
            if ok and frame is not None:
                frames.append(_gray_frame(frame))
                times.append(decoded_timestamp_ms(cap))
            return frames, times, False
        indices = np.linspace(0, frame_count - 1, num=MAX_SAMPLES, dtype=int).tolist()
        for index in indices:
            if index != 0 and not cap.set(cv2.CAP_PROP_POS_FRAMES, index):
                return frames, times, False
            ok, frame = cap.read()
            if not ok or frame is None:
                return frames, times, False
            frames.append(_gray_frame(frame))
            times.append(decoded_timestamp_ms(cap))
            # A decoder may acknowledge a seek even if it lands elsewhere.
            pos = _finite_nonnegative(cap.get(cv2.CAP_PROP_POS_FRAMES))
            if pos is None or abs(pos - (index + 1)) > 0.01:
                return frames, times, False
        # Some VFR containers report an estimated frame count rather than the
        # actual one. If the endpoint isn't EOF or timestamps can't establish
        # ordering after seeking, do not claim coverage.
        return frames, times, not cap.grab() and _valid_timestamps(times)

    # Small or unknown clips: preserve the original bounded scan, but explicitly
    # check for EOF. An unknown clip reaching the bound is not a full scan.
    eof = False
    for _ in range(MAX_FRAMES_TO_READ):
        ok, frame = cap.read()
        if not ok or frame is None:
            eof = True
            break
        frames.append(_gray_frame(frame))
        times.append(decoded_timestamp_ms(cap))
    if len(frames) == MAX_FRAMES_TO_READ:
        eof = not cap.grab()
    complete = eof and (frame_count is None or len(frames) == frame_count)
    if len(frames) > MAX_SAMPLES:
        indices = np.linspace(0, len(frames) - 1, num=MAX_SAMPLES, dtype=int).tolist()
        frames = [frames[i] for i in indices]
        times = [times[i] for i in indices]
    return frames, times, complete


def analyze_video_first_pass(
    file_path: str, *, enable_motion_window: bool = False
) -> dict[str, Any]:
    """
    Inspect an on-disk video file. Returns a dict used to build the public API result.
    """
    video_readable = False
    duration_seconds: float | None = None
    fps: float | None = None
    frame_count_prop: int | None = None
    frames_sampled = 0
    motion_detected = False
    mean_brightness: float | None = None
    observations: list[str] = []
    processing_notes: list[str] = [
        "OnFlow does not classify tricks in this build.",
        "This pass uses real frame sampling and simple motion/brightness checks — not coaching scores.",
    ]

    cap = cv2.VideoCapture(file_path)
    if not cap.isOpened():
        logger.info("video_first_pass: could not open %s", file_path)
        return _unreadable_outcome()

    try:
        fps_raw = _finite_nonnegative(cap.get(cv2.CAP_PROP_FPS))
        fps = fps_raw if fps_raw is not None and fps_raw > 0.5 else None
        fc_raw = _finite_nonnegative(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        frame_count_prop = int(fc_raw) if fc_raw is not None and fc_raw >= 1 else None
        if fps and frame_count_prop:
            duration_seconds = frame_count_prop / fps

        sampled, sample_times, coverage_complete = _sample_clip(cap, frame_count_prop)
        if not sampled:
            return _unreadable_outcome()
        video_readable = True
        trustworthy_timestamps = _valid_timestamps(sample_times)
        duration_is_lower_bound = False
        if coverage_complete and trustworthy_timestamps:
            # VFR clips do not necessarily have a final frame lasting 1/FPS.
            # Keep a plausible container duration; otherwise report only the
            # measured presentation span, which excludes that unknown tail.
            last_ms = sample_times[-1]
            if last_ms is not None:
                last_time = last_ms / 1000
                if (duration_seconds is None
                        or not last_time <= duration_seconds <= last_time + max(1.0, 2 / fps if fps else 1.0)):
                    duration_seconds = last_time
                    duration_is_lower_bound = True
        # A partial scan has no measured full duration. Keep explicitly labeled
        # container metadata only, never extrapolate a partial read loop.
        frames_sampled = len(sampled)
        mean_brightness = float(np.mean([float(np.mean(gray)) for gray in sampled])) / 255.0

        laplacian_vars: list[float] = []
        for gray in sampled:
            lap = cv2.Laplacian(gray, cv2.CV_64F)
            laplacian_vars.append(float(lap.var()))
        laplacian_var_mean = float(np.mean(laplacian_vars)) if laplacian_vars else None

        deltas: list[float] = []
        if frames_sampled >= 2:
            for a, b in zip(sampled[:-1], sampled[1:]):
                if a.shape != b.shape:
                    # Unexpected frame geometry prevents reliable motion comparison.
                    coverage_complete = False
                    deltas.clear()
                    break
                deltas.append(float(np.mean(cv2.absdiff(a, b))))
            mean_delta = float(np.mean(deltas)) if deltas else 0.0
            motion_detected = mean_delta >= MOTION_THRESHOLD

        readiness = _normalize_readiness(
            video_readable=True,
            frames_sampled=frames_sampled,
            duration_seconds=duration_seconds,
            mean_brightness=mean_brightness,
            motion_detected=motion_detected,
            laplacian_var_mean=laplacian_var_mean,
        )

        if not coverage_complete:
            readiness = "insufficient"
            observations.append(
                "Could not establish sampled coverage through the clip endpoint; only partial video checks are available."
            )
        if video_readable:
            observations.append("Video container opened and frames were read.")
        if duration_seconds is not None:
            if duration_is_lower_bound:
                observations.append(f"Measured presentation span at least {duration_seconds:.2f}s; final frame duration is unknown.")
            else:
                observations.append(f"Estimated duration ~{duration_seconds:.2f}s (from container metadata).")
        observations.append(
            f"Sampled {frames_sampled} frame(s) {'across the clip' if coverage_complete else 'from the available portion'} "
            "for motion and brightness checks."
        )
        if coverage_complete and frame_count_prop and frame_count_prop > MAX_FRAMES_TO_READ:
            observations.append("Coverage is sparse: sampled endpoints and intervening positions, not every frame.")
        if not trustworthy_timestamps:
            observations.append("Reliable presentation timestamps were unavailable; no timed motion hint was produced.")
        if motion_detected:
            observations.append("Frame-to-frame difference suggests visible motion in sampled frames.")
        else:
            observations.append("Little frame-to-frame change in samples — static camera, very short clip, or low motion.")

        if mean_brightness is not None and mean_brightness < BRIGHTNESS_LIMITED:
            observations.append("Average brightness in samples is low — the clip may be hard to review visually.")
        if laplacian_var_mean is not None:
            if laplacian_var_mean < BLUR_INSUFFICIENT:
                observations.append(
                    "Sampled frames look very soft or blurry (low edge sharpness) — detail for review is likely poor."
                )
            elif laplacian_var_mean < BLUR_LIMITED:
                observations.append(
                    "Sampled frames are somewhat soft — fine mechanics may be harder to judge than on a crisp capture."
                )

        review_summary_base = _summary_for_readiness(readiness, motion_detected, mean_brightness)

        motion_window = None
        if enable_motion_window and coverage_complete:
            try:
                motion_window = _extract_motion_window(sample_times, deltas)
            except Exception:
                logger.debug("video_first_pass: optional motion window failed", exc_info=True)

        return {
            "video_readable": True,
            "coverage_complete": coverage_complete,
            "duration_seconds": duration_seconds,
            "fps": fps,
            "frame_count_estimated": frame_count_prop,
            "frames_sampled": frames_sampled,
            "motion_detected": motion_detected,
            "motion_window": motion_window,
            "mean_brightness_0_1": mean_brightness,
            "laplacian_var_mean": laplacian_var_mean,
            "review_readiness": readiness,
            "observations": observations,
            "processing_notes": processing_notes,
            "review_summary_base": review_summary_base,
        }
    finally:
        cap.release()


def _unreadable_outcome() -> dict[str, Any]:
    return {
        "video_readable": False,
        "coverage_complete": False,
        "duration_seconds": None,
        "fps": None,
        "frame_count_estimated": None,
        "frames_sampled": 0,
        "motion_detected": False,
        "motion_window": None,
        "mean_brightness_0_1": None,
        "laplacian_var_mean": None,
        "review_readiness": "insufficient",
        "observations": ["Could not decode video frames from this file."],
        "processing_notes": [
            "OnFlow does not classify tricks in this build.",
        ],
        "review_summary_base": "We could not read frames from this clip.",
    }


def _summary_for_readiness(
    readiness: Readiness,
    motion_detected: bool,
    mean_brightness: float | None,
) -> str:
    if readiness == "insufficient":
        return (
            "Clip technical pass: readability or length/brightness is below what we treat as review-ready in this beta."
        )
    if readiness == "limited":
        parts = [
            "Clip technical pass: processed with frame sampling.",
            "Useful for basic quality checks; deeper skate-specific interpretation is still limited in this build.",
        ]
        if not motion_detected:
            parts.append("Motion across samples was weak — interpret that as a capture limitation, not a trick call.")
        if mean_brightness is not None and mean_brightness < BRIGHTNESS_LIMITED:
            parts.append("Image exposure looks marginal in samples.")
        return " ".join(parts)
    return (
        "Clip technical pass: readable duration, sampling, and motion check look usable for continued beta review. "
        "This is infrastructure-level analysis — not trick naming or scoring."
    )
