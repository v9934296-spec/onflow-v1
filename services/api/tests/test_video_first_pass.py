"""Unit tests for first-pass video analysis helpers."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock, Mock

import cv2
import numpy as np
import pytest

from app.services import video_first_pass
from app.services.video_first_pass import (
    _extract_motion_window,
    _normalize_readiness,
    analyze_video_first_pass,
)


def test_readiness_insufficient_when_unreadable() -> None:
    assert (
        _normalize_readiness(
            video_readable=False,
            frames_sampled=0,
            duration_seconds=None,
            mean_brightness=None,
            motion_detected=False,
            laplacian_var_mean=None,
        )
        == "insufficient"
    )


def test_readiness_insufficient_dark() -> None:
    assert (
        _normalize_readiness(
            video_readable=True,
            frames_sampled=10,
            duration_seconds=2.0,
            mean_brightness=0.03,
            motion_detected=True,
            laplacian_var_mean=None,
        )
        == "insufficient"
    )


def test_readiness_limited_short_duration() -> None:
    assert (
        _normalize_readiness(
            video_readable=True,
            frames_sampled=10,
            duration_seconds=0.2,
            mean_brightness=0.5,
            motion_detected=True,
            laplacian_var_mean=None,
        )
        == "limited"
    )


def test_readiness_usable_typical() -> None:
    assert (
        _normalize_readiness(
            video_readable=True,
            frames_sampled=12,
            duration_seconds=2.0,
            mean_brightness=0.4,
            motion_detected=True,
            laplacian_var_mean=80.0,
        )
        == "usable"
    )


def test_readiness_insufficient_very_blurry() -> None:
    assert (
        _normalize_readiness(
            video_readable=True,
            frames_sampled=12,
            duration_seconds=2.0,
            mean_brightness=0.4,
            motion_detected=True,
            laplacian_var_mean=5.0,
        )
        == "insufficient"
    )


def test_readiness_limited_moderate_blur() -> None:
    assert (
        _normalize_readiness(
            video_readable=True,
            frames_sampled=12,
            duration_seconds=2.0,
            mean_brightness=0.4,
            motion_detected=True,
            laplacian_var_mean=20.0,
        )
        == "limited"
    )


def test_motion_window_uses_actual_frame_indices_and_breaks_ties_earlier() -> None:
    window = _extract_motion_window([0, 4, 11, 23], [1.0, 8.0, 8.0], 30.0)

    assert window == {"start_ms": 133, "end_ms": 367}


@pytest.mark.parametrize(
    ("frame_indices", "deltas", "fps"),
    [
        pytest.param([0, 10, 20], [8.0, 8.0], 30.0, id="too-few-samples"),
        pytest.param([0, 10, 20, 30], [0.0, 1.0, 0.0], 30.0, id="weak-motion"),
        pytest.param([0, 10, 20, 30], [0.0, 8.0, 0.0], None, id="unknown-fps"),
        pytest.param([0, 10, 20, 30], [0.0, 8.0, 0.0], 0.0, id="zero-fps"),
        pytest.param([0, 10, 20, 30], [0.0, 8.0, 0.0], float("nan"), id="non-finite-fps"),
        pytest.param([0, 10, 10, 30], [0.0, 8.0, 0.0], 30.0, id="repeated-frame"),
        pytest.param([0, 10, 20, 30], [0.0, 8.0], 30.0, id="missing-delta"),
        pytest.param([0, 10, 20, 30], [0.0, float("inf"), 0.0], 30.0, id="non-finite-delta"),
    ],
)
def test_motion_window_omits_unusable_signals(
    frame_indices: list[int], deltas: list[float], fps: float | None
) -> None:
    assert _extract_motion_window(frame_indices, deltas, fps) is None


def test_motion_window_fails_soft_on_extraction_error() -> None:
    frame_indices = MagicMock(spec=list)
    frame_indices.__len__.side_effect = RuntimeError("could not read frame indices")

    assert _extract_motion_window(frame_indices, [0.0, 8.0, 0.0], 30.0) is None


@pytest.mark.parametrize(
    ("enable_motion_window", "extractor_raises", "expected_window"),
    [
        pytest.param(False, False, None, id="default-off"),
        pytest.param(True, False, {"start_ms": 600, "end_ms": 667}, id="enabled"),
        pytest.param(True, True, None, id="extractor-error"),
    ],
)
def test_analyze_video_motion_window_rollout(
    monkeypatch: pytest.MonkeyPatch,
    enable_motion_window: bool,
    extractor_raises: bool,
    expected_window: dict[str, int] | None,
) -> None:
    gray = np.tile(np.array([[70, 150], [150, 70]], dtype=np.uint8), (16, 80))
    before = np.repeat(gray[:, :, None], 3, axis=2)
    after = before + 60
    # The 47 source frames are sampled at even indices, bracketing frame 19.
    frames = iter([(True, before)] * 19 + [(True, after)] * 28)
    capture = Mock()
    capture.isOpened.return_value = True
    capture.get.side_effect = {cv2.CAP_PROP_FPS: 30.0, cv2.CAP_PROP_FRAME_COUNT: 47}.get
    capture.read.side_effect = lambda: next(frames, (False, None))
    monkeypatch.setattr(cv2, "VideoCapture", Mock(return_value=capture))
    extractor = Mock(wraps=_extract_motion_window)
    if extractor_raises:
        extractor.side_effect = RuntimeError("test extractor failure")
    monkeypatch.setattr(video_first_pass, "_extract_motion_window", extractor)

    out = (
        analyze_video_first_pass("test.mp4", enable_motion_window=True)
        if enable_motion_window
        else analyze_video_first_pass("test.mp4")
    )

    assert out["frames_sampled"] == 24
    assert out["review_readiness"] == "usable"
    assert out["motion_detected"] is True
    assert out["motion_window"] == expected_window
    assert extractor.call_count == int(enable_motion_window)


def test_analyze_nonexistent_file(tmp_path: Path) -> None:
    out = analyze_video_first_pass(str(tmp_path / "missing.mp4"))
    assert out["video_readable"] is False
    assert out["review_readiness"] == "insufficient"
    assert out["motion_window"] is None
