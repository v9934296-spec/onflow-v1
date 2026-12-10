"""ARQ builds Worker(**WorkerSettings.__dict__); every value must be concrete."""

from __future__ import annotations

import importlib

import pytest


def test_worker_redis_settings_is_concrete(monkeypatch: pytest.MonkeyPatch) -> None:
    from arq.connections import RedisSettings
    from arq.worker import get_kwargs

    monkeypatch.setenv("ONFLOW_REDIS_URL", "redis://redis.railway.internal:6379/0")
    from app.core.config import get_settings

    get_settings.cache_clear()
    import app.services.job_queue as job_queue

    try:
        job_queue = importlib.reload(job_queue)
        kwargs = get_kwargs(job_queue.WorkerSettings)
        assert isinstance(kwargs["redis_settings"], RedisSettings)
        assert kwargs["redis_settings"].host == "redis.railway.internal"
    finally:
        monkeypatch.delenv("ONFLOW_REDIS_URL", raising=False)
        get_settings.cache_clear()
        importlib.reload(job_queue)


def test_gemini_cache_key_separates_prompt_versions_and_hint_modes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.services import clip_worker

    content_sha256 = "a" * 64
    tier = "pro"
    no_hint = clip_worker._gemini_cache_key(content_sha256, tier, includes_motion_window=False)
    with_hint = clip_worker._gemini_cache_key(content_sha256, tier, includes_motion_window=True)

    monkeypatch.setattr(clip_worker, "PROMPT_VERSION", "test-next-version")

    next_no_hint = clip_worker._gemini_cache_key(content_sha256, tier, includes_motion_window=False)
    next_with_hint = clip_worker._gemini_cache_key(content_sha256, tier, includes_motion_window=True)
    assert len({no_hint, with_hint, next_no_hint, next_with_hint}) == 4
