from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.schemas.canvas import Observation
from app.services.canvas import retention_allowed, verify_frame
from tests.conftest import _UPLOAD_INIT_BODY


def test_replayed_presign_and_conflicting_trick(authed_client):
    post = lambda body: authed_client.post("/api/v1/clips/initiate-upload", json=body)
    body = {**_UPLOAD_INIT_BODY, "size_bytes": 1024, "attempt_key": "take-27", "client_hint_trick_id": "ollie"}
    first = post(body)
    assert first.status_code == 201
    assert post(body).json()["clip_id"] == first.json()["clip_id"]
    for key, value in [("client_hint_trick_id", "kickflip"), ("size_bytes", 321), ("stance", "switch")]:
        assert post({**body, key: value}).status_code == 409
    assert post({**body, "attempt_key": "take-28"}).json()["clip_id"] != first.json()["clip_id"]


def test_retention_excludes_prior_clips_and_withdrawal():
    now = datetime.now(timezone.utc)
    user = SimpleNamespace(clip_retention_consent=True, clip_retention_consent_at=now)
    assert not retention_allowed(user, now - timedelta(seconds=1))
    assert retention_allowed(user, now.replace(tzinfo=None))
    user.clip_retention_consent = False
    assert not retention_allowed(user, now)
    assert not retention_allowed(None, now)


@pytest.mark.parametrize("extra", [{"at_ms": True}, {"at_ms": -1}, {"view": "unknown"},
                                  {"component": "Text"}, {"width": 999}, {"event": "improved"}])
def test_provider_cannot_supply_layout_or_verification(extra):
    with pytest.raises(ValidationError):
        Observation.model_validate(dict({"event": "both_on", "view": "rear", "at_ms": 200}, **extra))


def test_decodes_actual_frame_and_abstains_on_missing_evidence(tmp_path, sample_valid_mp4_bytes):
    path = tmp_path / "clip.mp4"
    path.write_bytes(sample_valid_mp4_bytes)
    result = dict(review_readiness="usable", quality_signals=dict(
        duration_seconds=5, motion_detected=True, video_readable=True,
        mechanics_dimensions=[dict(name="landing_control", evidence="Both feet are on the deck at first contact.")]))
    event = Observation(event="both_on", view="rear", at_ms=0)
    frame = verify_frame(str(path), result, event)
    assert frame and frame["width"] > 0 and frame["height"] > 0
    assert not verify_frame(str(path), result, event.model_copy(update={"at_ms": 9000}))
    assert not verify_frame(str(path), dict(result, review_readiness="limited"), event)
    assert not verify_frame(str(path), dict(result, uncertainty_notes=["occluded"]), event)
    result["quality_signals"]["mechanics_dimensions"] = []
    assert not verify_frame(str(path), result, event)


@pytest.mark.parametrize("incomplete", [False, True])
def test_no_provider_cost_or_final_charge_for_unusable_video(client, monkeypatch, incomplete):
    from app.services import clip_worker
    from tests.test_analysis_providers_disabled import _free_user, _initiate
    from tests.conftest import wait_for_terminal_job
    from tests.test_clip_quota_release import READABLE_FIRST_PASS

    user, headers = _free_user(client, "video-check@onflow.test")
    monkeypatch.setattr(
        clip_worker, "analyze_video_first_pass",
        lambda *a, **kw: {**READABLE_FIRST_PASS, "motion_detected": incomplete,
                          "coverage_complete": not incomplete},
    )
    called = []
    monkeypatch.setattr(clip_worker, "analyze_clip_with_gemini", lambda *a, **kw: called.append(1))
    clip = _initiate(client, headers)["clip_id"]
    assert client.post(f"/api/v1/clips/{clip}/complete-upload", headers=headers).status_code == 200
    result = wait_for_terminal_job(client, clip, headers)["result"]
    assert not called and result["review_readiness"] == "insufficient"
    if incomplete:
        assert "full clip" in result["review_summary"]
    assert not result.get("frame_observation") and not result.get("best_cue")
    assert client.app.state.repo.count_monthly_free_jobs(user) == 0


@pytest.mark.parametrize("event,detail,eligible", [
    ("front_off", "The front foot steps off the deck at first contact.", True),
    ("both_on", "Both feet aren't on the board at first contact.", False),
    ("both_on", "Both feet are on the deck during setup.", False),
])
def test_worker_roundtrip_keeps_verified_event_and_one_job(
    client, auth_headers, sample_valid_mp4_bytes, monkeypatch, event, detail, eligible,
):
    from app.services import clip_worker
    from app.schemas.gemini_analysis import GeminiClipAnalysis
    from tests.test_gemini_prompt_pack import SAMPLE_GOOD
    from tests.test_clip_quota_release import READABLE_FIRST_PASS
    from tests.conftest import wait_for_terminal_job, write_presigned_upload

    calls = []

    async def analyze(*args, **kwargs):
        calls.append(1)
        return GeminiClipAnalysis.model_validate({
            **SAMPLE_GOOD, "uncertainty_notes": [],
            "frame_observation": {"event": event, "at_ms": 0, "view": "rear"},
            "quality_signals": [{"name": "landing_control", "assessment": "Front step",
                                 "evidence": detail}],
        })

    monkeypatch.setattr(clip_worker, "analyze_clip_with_gemini", analyze)
    monkeypatch.setattr(clip_worker, "analyze_video_first_pass",
                        lambda *a, **kw: {**READABLE_FIRST_PASS, "duration_seconds": 3, "review_readiness": "usable"})
    init = client.post("/api/v1/clips/initiate-upload", headers=auth_headers, json={
        **_UPLOAD_INIT_BODY, "size_bytes": len(sample_valid_mp4_bytes),
        "attempt_key": "roundtrip", "stance": "regular", "client_hint_trick_id": "ollie",
    }).json()
    write_presigned_upload(client, init["storage_key"], sample_valid_mp4_bytes)
    clip_id = init["clip_id"]
    complete = f"/api/v1/clips/{clip_id}/complete-upload"
    assert client.post(complete, headers=auth_headers).status_code == 200
    result = wait_for_terminal_job(client, clip_id, auth_headers)["result"]
    if eligible:
        assert result["frame_observation"]["event"] == event
        assert result["frame_observation"]["width"] > 0
    else:
        assert not result.get("frame_observation")
        assert not result["quality_signals"]["mechanics_dimensions"]
    assert client.post(complete, headers=auth_headers).status_code == 409
    assert calls == [1]


def test_frame_verification_rejects_unsupported_timestamp_backend(tmp_path, monkeypatch):
    from unittest.mock import Mock
    import cv2
    import numpy as np

    path = tmp_path / "clip.mp4"
    path.write_bytes(b"not-a-real-video")
    result = dict(review_readiness="usable", quality_signals=dict(
        duration_seconds=2, motion_detected=True, video_readable=True,
        mechanics_dimensions=[dict(name="landing_control", evidence="Both feet are on the deck at first contact.")]))
    event = Observation(event="both_on", view="rear", at_ms=0)
    cap = Mock()
    cap.isOpened.return_value = True
    cap.set.return_value = True
    cap.get.return_value = 0  # backend with no usable timestamps
    cap.read.return_value = (True, np.zeros((90,160,3), dtype=np.uint8))
    monkeypatch.setattr(cv2, "VideoCapture", lambda path: cap)
    assert verify_frame(str(path), result, event) is None
    cap.release.assert_called_once()
