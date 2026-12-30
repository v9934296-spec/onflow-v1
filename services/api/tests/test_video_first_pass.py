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


def test_motion_window_uses_measured_timestamps_and_breaks_ties_earlier() -> None:
    window = _extract_motion_window([0, 137.2, 515.6, 740], [1.0, 8.0, 8.0])
    assert window == {"start_ms": 137, "end_ms": 516}


@pytest.mark.parametrize(
    ("timestamps", "deltas"),
    [
        pytest.param([0, 10, 20], [8.0, 8.0], id="too-few-samples"),
        pytest.param([0, 10, 20, 30], [0.0, 1.0, 0.0], id="weak-motion"),
        pytest.param([0, None, 20, 30], [0.0, 8.0, 0.0], id="unknown-timing"),
        pytest.param([0, 0, 0, 0], [0.0, 8.0, 0.0], id="unsupported-timestamps"),
        pytest.param([0, 10, float("nan"), 30], [0.0, 8.0, 0.0], id="non-finite-time"),
        pytest.param([0, 10, 10, 30], [0.0, 8.0, 0.0], id="repeated-time"),
        pytest.param([0, 20, 10, 30], [0.0, 8.0, 0.0], id="nonmonotonic-time"),
        pytest.param([0, 10, 20, 30], [0.0, 8.0], id="missing-delta"),
        pytest.param([0, 10, 20, 30], [0.0, float("inf"), 0.0], id="non-finite-delta"),
    ],
)
def test_motion_window_omits_unusable_signals(
    timestamps: list[float | None], deltas: list[float]
) -> None:
    assert _extract_motion_window(timestamps, deltas) is None


def test_motion_window_fails_soft_on_extraction_error() -> None:
    timestamps = MagicMock(spec=list)
    timestamps.__len__.side_effect = RuntimeError("could not read timestamps")
    assert _extract_motion_window(timestamps, [0.0, 8.0, 0.0]) is None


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
    frames = [(True, before)] * 19 + [(True, after)] * 28
    capture = Mock()
    capture.isOpened.return_value = True
    position = 0

    def read():
        nonlocal position
        if position == len(frames):
            return False, None
        result = frames[position]
        position += 1
        return result

    capture.read.side_effect = read
    capture.get.side_effect = lambda prop: {
        cv2.CAP_PROP_FPS: 30.0,
        cv2.CAP_PROP_FRAME_COUNT: 47,
        cv2.CAP_PROP_POS_MSEC: (position - 1) * 1000 / 30,
    }.get(prop)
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


class _SyntheticCapture:
    def __init__(self, *, count: int, reported_count: int, seek_ok: bool = True,
                 timestamps: bool = True, inexact_seek: bool = False):
        self.count = count
        self.reported_count = reported_count
        self.seek_ok = seek_ok
        self.timestamps = timestamps
        self.inexact_seek = inexact_seek
        self.position = 0
        self.read_count = 0
        gray = np.tile(np.array([[70, 150], [150, 70]], dtype=np.uint8), (16, 80))
        self.before = np.repeat(gray[:, :, None], 3, axis=2)
        self.after = self.before + 60

    def get(self, prop):
        # Deliberately nonuniform presentation times; transition is past 420.
        return {
            cv2.CAP_PROP_FPS: 30.0,
            cv2.CAP_PROP_FRAME_COUNT: self.reported_count,
            cv2.CAP_PROP_POS_FRAMES: self.position,
            cv2.CAP_PROP_POS_MSEC: (
                20 * (self.position - 1) + max(0, self.position - 501) * 10
                if self.timestamps else 0
            ),
        }.get(prop, 0)

    def set(self, prop, value):
        if not self.seek_ok:
            return False
        assert prop == cv2.CAP_PROP_POS_FRAMES
        self.position = value - int(self.inexact_seek)
        return True

    def read(self):
        self.read_count += 1
        if self.position >= self.count:
            return False, None
        frame = self.before if self.position < 500 else self.after
        self.position += 1
        return True, frame

    def grab(self):
        ok = self.position < self.count
        if ok:
            self.position += 1
        return ok

    def isOpened(self):
        return True

    def release(self):
        pass


def test_long_clip_samples_tail_with_bounded_reads_and_measured_timing(monkeypatch):
    capture = _SyntheticCapture(count=701, reported_count=701)
    monkeypatch.setattr(cv2, "VideoCapture", lambda path: capture)
    result = analyze_video_first_pass("test.mp4", enable_motion_window=True)
    assert result["coverage_complete"] is True
    assert capture.read_count == video_first_pass.MAX_SAMPLES
    assert result["motion_detected"] is True
    assert result["review_readiness"] == "usable"
    # 486 and 517 are the nearest sampled indices around the change. Its
    # measured time is just over 10 seconds, not index / nominal 30 fps.
    assert result["motion_window"] == {"start_ms": 9720, "end_ms": 10510}
    assert result["duration_seconds"] == pytest.approx(16.0)
    assert "not every frame" in " ".join(result["observations"])
    assert "final frame duration is unknown" in " ".join(result["observations"])


@pytest.mark.parametrize("settings", [
    {"count": 701, "reported_count": 701, "seek_ok": False},
    {"count": 701, "reported_count": 701, "inexact_seek": True},
    {"count": 701, "reported_count": 701, "timestamps": False},
    {"count": 701, "reported_count": 650},
    {"count": 701, "reported_count": 800},
    {"count": 701, "reported_count": 0},
    {"count": 701, "reported_count": 1000000},
])
def test_unestablished_coverage_abstains_without_timed_hint(monkeypatch, settings):
    capture = _SyntheticCapture(**settings)
    monkeypatch.setattr(cv2, "VideoCapture", lambda path: capture)
    result = analyze_video_first_pass("test.mp4", enable_motion_window=True)
    assert result["video_readable"]
    assert not result["coverage_complete"]
    assert result["review_readiness"] == "insufficient"
    assert result["motion_window"] is None
    assert "partial video checks" in " ".join(result["observations"])
    assert capture.read_count <= video_first_pass.MAX_FRAMES_TO_READ


def test_exact_scan_bound_with_eof_is_not_a_partial_clip(monkeypatch):
    capture = _SyntheticCapture(count=420, reported_count=0)
    monkeypatch.setattr(cv2, "VideoCapture", lambda path: capture)
    result = analyze_video_first_pass("test.mp4", enable_motion_window=True)
    assert result["coverage_complete"] is True


def test_real_sixty_fps_clip_contains_tail_motion(tmp_path):
    path = tmp_path / "long.mp4"
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 60, (160, 90))
    if not writer.isOpened():
        pytest.skip("OpenCV MP4 encoding unavailable")
    gray = np.tile(np.array([[70, 150], [150, 70]], dtype=np.uint8), (45, 80))
    before = np.repeat(gray[:, :, None], 3, axis=2)
    try:
        for i in range(701):
            writer.write(before if i < 500 else before + 60)
    finally:
        writer.release()
    result = analyze_video_first_pass(str(path), enable_motion_window=True)
    assert result["coverage_complete"] is True
    assert result["frames_sampled"] == 24
    assert result["review_readiness"] == "usable"
    assert result["motion_window"]["start_ms"] > 8000
    assert result["motion_window"]["start_ms"] < 500 / 60 * 1000
    assert result["motion_window"]["end_ms"] > 500 / 60 * 1000


@pytest.fixture
def actual_vfr_clip(tmp_path):
    import shutil
    import subprocess
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("FFmpeg and FFprobe are needed for the real VFR fixture")
    gray = np.tile(np.array([[70, 150], [150, 70]], dtype=np.uint8), (45, 80))
    before = np.repeat(gray[:, :, None], 3, axis=2)
    assert cv2.imwrite(str(tmp_path / "before.png"), before)
    assert cv2.imwrite(str(tmp_path / "after.png"), before + 60)
    script = tmp_path / "frames.txt"
    script.write_text(
        "file 'before.png'\nduration 0.12\n"
        "file 'before.png'\nduration 0.32\n"
        "file 'before.png'\nduration 0.96\n"
        "file 'after.png'\nduration 0.24\n"
        "file 'after.png'\nduration 0.16\n"
        "file 'after.png'\n"
    )
    path = tmp_path / "vfr.mp4"
    subprocess.run([
        "ffmpeg", "-v", "error", "-f", "concat", "-safe", "0",
        "-i", str(script), "-vsync", "vfr", "-c:v", "mpeg4", "-pix_fmt", "yuv420p", str(path),
    ], check=True, timeout=15)
    return path


def test_real_vfr_uses_pts_not_frame_index_divided_by_fps(actual_vfr_clip):
    import json
    import subprocess

    probe = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_frames", "-show_entries", "frame=best_effort_timestamp_time", "-of", "json",
        str(actual_vfr_clip),
    ], timeout=15)
    pts = [round(float(f["best_effort_timestamp_time"]) * 1000)
           for f in json.loads(probe)["frames"]]
    assert pts == [0, 120, 440, 1400, 1640, 1800]
    result = analyze_video_first_pass(str(actual_vfr_clip), enable_motion_window=True)
    assert result["coverage_complete"] is True
    assert result["motion_window"] == {"start_ms": pts[2], "end_ms": pts[3]}
    assert abs(pts[3] - 3 / result["fps"] * 1000) > 100
    assert result["duration_seconds"] == pytest.approx(1.84, abs=0.15)


def test_real_vfr_canvas_verifies_only_a_decoded_nearby_frame(actual_vfr_clip):
    from app.schemas.canvas import Observation
    from app.services.canvas import verify_frame

    result = dict(review_readiness="usable", quality_signals=dict(
        duration_seconds=1.88, motion_detected=True, video_readable=True,
        mechanics_dimensions=[dict(name="landing_control", evidence="Both feet are on the deck at first contact.")]))
    event = Observation(event="both_on", view="rear", at_ms=440)
    verified = verify_frame(str(actual_vfr_clip), result, event)
    assert verified and verified["at_ms"] == 440
    # There is no presentation frame anywhere near this unsupported position.
    assert verify_frame(
        str(actual_vfr_clip), result, event.model_copy(update={"at_ms": 1000})
    ) is None
