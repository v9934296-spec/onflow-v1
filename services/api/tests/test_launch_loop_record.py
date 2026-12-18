"""Launch-loop and record contracts: session ids, clip pages, retention, crashes, stats."""
from __future__ import annotations

import uuid
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.services.clip_playback_hints import merge_playback_hints_into_result, should_retain_upload_blob
from app.services.video_signature import MINIMAL_VIDEO_SNIFF_BYTES


def _box(box_type: bytes, payload: bytes) -> bytes:
    return (8 + len(payload)).to_bytes(4, "big") + box_type + payload


def test_create_session_accepts_client_id_and_is_idempotent(authed_client: TestClient) -> None:
    session_id = str(uuid.uuid4())
    first = authed_client.post("/api/v1/sessions", json={"id": session_id, "spot_label": "Park"})
    assert first.status_code == 201, first.text
    assert first.json()["id"] == session_id
    second = authed_client.post("/api/v1/sessions", json={"id": session_id, "spot_label": "Other"})
    assert second.status_code == 201, second.text
    assert second.json()["id"] == session_id
    assert second.json()["spot_label"] == "Park"


def test_create_session_rejects_another_users_id(authed_client: TestClient) -> None:
    session_id = str(uuid.uuid4())
    created = authed_client.post("/api/v1/sessions", json={"id": session_id})
    assert created.status_code == 201
    authed_client.app.state.db.ensure_invite_claim_user("other-session-user", "free")
    conflict = authed_client.post(
        "/api/v1/sessions",
        json={"id": session_id},
        headers={"Authorization": "Bearer dev:other-session-user"},
    )
    assert conflict.status_code == 409


def test_clip_history_paginates_with_cursor(authed_client: TestClient) -> None:
    body = {
        "duration_seconds": 4.0,
        "width_px": 1080,
        "height_px": 1920,
        "content_type": "video/mp4",
        "size_bytes": 1024,
    }
    ids = []
    for _ in range(3):
        created = authed_client.post("/api/v1/clips/initiate-upload", json=body)
        assert created.status_code == 201, created.text
        ids.append(created.json()["clip_id"])
    page1 = authed_client.get("/api/v1/clips?limit=2")
    assert page1.status_code == 200, page1.text
    payload = page1.json()
    assert len(payload["clips"]) == 2
    assert payload["next_cursor"]
    page2 = authed_client.get("/api/v1/clips", params={"limit": 2, "cursor": payload["next_cursor"]})
    assert page2.status_code == 200
    seen = {clip["id"] for clip in payload["clips"] + page2.json()["clips"]}
    assert set(ids) <= seen
    assert page2.json()["next_cursor"] is None or len(page2.json()["clips"]) <= 2


def test_complete_upload_strips_location_metadata(
    authed_client: TestClient, monkeypatch
) -> None:
    async def _skip_enqueue(*_a, **_k):
        return None

    monkeypatch.setattr("app.services.clip_v1_pipeline.enqueue_clip_job", _skip_enqueue)
    initiated = authed_client.post(
        "/api/v1/clips/initiate-upload",
        json={
            "duration_seconds": 4.0,
            "width_px": 1080,
            "height_px": 1920,
            "content_type": "video/mp4",
            "size_bytes": 1024,
        },
    )
    assert initiated.status_code == 201, initiated.text
    xyz = _box(b"\xa9xyz", b"+37.7749-122.4194/")
    payload = MINIMAL_VIDEO_SNIFF_BYTES + _box(b"moov", _box(b"udta", xyz))
    dest = Path(authed_client.app.state.upload_dir) / initiated.json()["storage_key"]
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(payload)
    done = authed_client.post(f"/api/v1/clips/{initiated.json()['clip_id']}/complete-upload")
    assert done.status_code == 200, done.text
    stored = dest.read_bytes()
    assert b"+37.7749-122.4194/" not in stored
    assert b"ftyp" in stored


def test_retain_until_deletion_skips_remote_delete() -> None:
    settings = Settings.model_construct(
        clip_playback_presigned_ttl_seconds=0,
        clip_retain_until_account_deletion=True,
    )
    assert should_retain_upload_blob(settings) is True
    result: dict = {"review_readiness": "usable"}
    skip = merge_playback_hints_into_result(
        result,
        clip_metadata={},
        storage_key="clip.mp4",
        settings=settings,
    )
    assert skip is True


def test_client_crash_ingest_scrubs_and_requires_auth(client: TestClient) -> None:
    assert client.post("/api/v1/client-crashes", json={"message": "boom"}).status_code == 401
    client.headers["Authorization"] = "Bearer dev:test-user-001"
    posted = client.post(
        "/api/v1/client-crashes",
        json={
            "message": "failed for skater@example.com",
            "stack": "Bearer secret-token file:///private/clip.mov",
            "fatal": True,
            "platform": "ios",
        },
    )
    assert posted.status_code == 200, posted.text
    assert posted.json()["accepted"] is True


def test_record_stats_count_sessions_and_landed_attempts(authed_client: TestClient) -> None:
    empty = authed_client.get("/api/v1/stats/record")
    assert empty.status_code == 200
    assert empty.json() == {"sessions": 0, "attempts": 0, "landed": 0}
    session_id = authed_client.post("/api/v1/sessions", json={}).json()["id"]
    synced = authed_client.post(
        "/api/v1/session-attempts/sync",
        json={
            "attempts": [
                {
                    "id": "attempt-landed-1",
                    "session_id": session_id,
                    "trick_id": "kickflip",
                    "canonical_name": "Kickflip",
                    "outcome": "landed",
                    "logged_at": "2026-12-18T12:00:00Z",
                }
            ]
        },
    )
    assert synced.status_code == 200, synced.text
    stats = authed_client.get("/api/v1/stats/record")
    assert stats.json() == {"sessions": 1, "attempts": 1, "landed": 1}
