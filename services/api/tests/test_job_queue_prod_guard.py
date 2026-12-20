"""Tier 3 hardening: clip analysis must never run in-process in production."""
from __future__ import annotations

import asyncio

import pytest

from app.services import job_queue


class _StubSettings:
    redis_url = ""
    is_production = True


def test_enqueue_refuses_in_process_in_production(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(job_queue, "_arq_pool", None, raising=False)
    monkeypatch.setattr(job_queue, "get_settings", lambda: _StubSettings())

    with pytest.raises(RuntimeError, match="ONFLOW_REDIS_URL is required in production"):
        asyncio.run(job_queue.enqueue_clip_job("job-1", "storage/key.mp4", "user-1"))


@pytest.mark.asyncio
async def test_replay_only_stalled_live_clips_without_changing_charges(client) -> None:
    from datetime import datetime, timedelta, timezone
    from unittest.mock import AsyncMock, call

    from sqlmodel import Session
    from app.core.database import get_engine
    from app.models import ClipJobModel, ClipModel

    now = datetime.now(timezone.utc)
    old = now - timedelta(hours=2)
    with Session(get_engine()) as db:
        for key in ("pending", "expired", "recent", "live", "deleted", "wrong", "moved", "done"):
            db.add(ClipModel(
                id=key, user_id="skater", storage_key=key + ".mp4",
                deleted_at=old if key == "deleted" else None,
                upload_status="pending" if key == "pending" else "analyzing",
            ))
            status = "processing" if key in ("expired", "live") else "pending"
            db.add(ClipJobModel(
                id=key, user_id="other" if key == "wrong" else "skater",
                input_reference="storage:other" if key == "moved" else f"storage:{key}.mp4",
                updated_at=now if key == "recent" else old, quota_source="bonus",
                status="completed" if key == "done" else status,
                lease_expires_at=now + timedelta(hours=1) if key == "live" else old,
            ))
        db.commit()
    pool = AsyncMock()
    pool.enqueue_job.side_effect = [object(), None]
    assert await job_queue.replay_clip_dispatch({"redis": pool}) == {"eligible": 2, "dispatched": 1}
    pool.enqueue_job.assert_has_awaits([
        call("process_clip_job", key, key + ".mp4", "skater", _job_id="clip:" + key)
        for key in ("expired", "pending")
    ], any_order=True)
    with Session(get_engine()) as db:
        for key in ("expired", "pending"):
            assert db.get(ClipJobModel, key).quota_source == "bonus"
