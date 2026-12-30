"""ARQ job queue for clip processing. Falls back to asyncio.create_task when Redis is not configured."""
from __future__ import annotations

import asyncio
from typing import Any

import structlog
from arq.worker import func

from app.core.config import get_settings
from app.services.apple_revocation import replay_apple_revocations
from app.services.deletion_queue import HARD_DELETE_TIMEOUT_SECONDS, hard_delete_user_clips, replay_media_cleanup

logger = structlog.get_logger(__name__)

_arq_pool = None


async def get_arq_pool():
    """Lazy-init ARQ Redis pool."""
    global _arq_pool
    if _arq_pool is not None:
        return _arq_pool
    settings = get_settings()
    if not settings.redis_url:
        return None
    from arq import create_pool
    from arq.connections import RedisSettings

    _arq_pool = await create_pool(RedisSettings.from_dsn(settings.redis_url))
    return _arq_pool


async def close_arq_pool() -> None:
    """Close the process-scoped ARQ pool (API lifespan shutdown)."""
    global _arq_pool
    pool = _arq_pool
    _arq_pool = None
    if pool is None:
        return
    try:
        await pool.aclose()
    except Exception:
        logger.exception("arq_pool_close_failed")


async def reap_pending_clips_cron(ctx: dict[str, Any]) -> dict[str, Any]:
    """Hourly ARQ cron: delete abandoned pending uploads (storage + clip rows)."""
    del ctx
    from app.services.clip_pending_reaper import reap_abandoned_pending_clips
    from app.services.object_storage import build_storage

    report = await reap_abandoned_pending_clips(storage=build_storage())
    logger.info("cron_pending_reaper", **report)
    return report


async def replay_clip_dispatch(ctx: dict[str, Any]) -> dict[str, int]:
    """Bridge a crash between the quota transaction and ARQ delivery.

    ARQ suppresses duplicate queued deliveries by ID. The worker also takes
    the database lease before analysis. Never reserve quota during replay.
    """
    from datetime import datetime, timedelta, timezone

    from sqlalchemy import and_, or_
    from sqlmodel import Session, select

    from app.core.database import get_engine
    from app.models import ClipJobModel as Job, ClipModel as Clip

    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(minutes=5)
    legacy_cutoff = now - timedelta(seconds=max(1, get_settings().arq_job_timeout))
    expired = or_(
        Job.lease_expires_at <= now,
        and_(Job.lease_expires_at.is_(None), Job.updated_at <= legacy_cutoff),
    )
    with Session(get_engine()) as db:
        rows = db.exec(
            select(Job.id, Clip.storage_key, Job.user_id)
            .join(Clip, Clip.id == Job.id)
            .where(
                Clip.user_id == Job.user_id,
                Clip.deleted_at.is_(None),
                Clip.upload_status.in_(("pending", "analyzing")),
                Job.input_reference == "storage:" + Clip.storage_key,
                or_(
                    and_(Job.status == "pending", Job.updated_at <= cutoff),
                    and_(Job.status == "processing", expired),
                ),
            )
            .order_by(Job.updated_at)
        ).all()
    dispatched = 0
    for job_id, key, owner in rows:
        queued = await ctx["redis"].enqueue_job(
            "process_clip_job", job_id, key, owner, _job_id=f"clip:{job_id}",
        )
        if queued is not None:
            dispatched += 1
    return {"eligible": len(rows), "dispatched": dispatched}


async def enqueue_clip_job(
    job_id: str,
    storage_key: str,
    user_id: str,
    *,
    fallback_repo=None,
    fallback_storage=None,
) -> None:
    """
    Enqueue a clip processing job. Uses ARQ if Redis is configured,
    otherwise falls back to asyncio.create_task (dev mode).
    """
    pool = await get_arq_pool()

    if pool is not None:
        await pool.enqueue_job(
            "process_clip_job",
            job_id,
            storage_key,
            user_id,
            _job_id=f"clip:{job_id}",
        )
        logger.info("enqueued_to_arq job_id=%s storage_key=%s", job_id, storage_key)
        return

    # No Redis pool. Config validation already requires ONFLOW_REDIS_URL in
    # production/staging, but fail closed here too: never run heavy clip analysis
    # in-process inside the API event loop in production (mirrors the
    # get_database_url() production guard). The in-process path is dev-only.
    if get_settings().is_production:
        raise RuntimeError(
            "ONFLOW_REDIS_URL is required in production; refusing to run clip "
            "analysis in-process inside the API event loop."
        )

    logger.warning("no_redis: running clip job in-process job_id=%s", job_id)
    from app.services.clip_worker import run_clip_job

    async def _run() -> None:
        if fallback_storage:
            file_path = await fallback_storage.get_path(storage_key)
        else:
            from app.services.object_storage import build_storage
            file_path = await build_storage().get_path(storage_key)
        await run_clip_job(
            job_id, file_path, fallback_repo, user_id=user_id, storage_key=storage_key
        )

    asyncio.create_task(_run())


async def process_clip_job(ctx: dict[str, Any], job_id: str, storage_key: str, user_id: str) -> str:
    """
    ARQ worker function. This runs in the worker process, not in the API process.
    Must be idempotent: if called twice for the same job_id, the second call is a no-op.
    """
    del ctx
    from sqlmodel import Session

    from app.core.database import get_engine
    from app.repositories.clip_jobs import SqlClipJobRepository
    from app.services.clip_worker import run_clip_job
    from app.services.object_storage import build_storage

    engine = get_engine()
    repo = SqlClipJobRepository(lambda: Session(engine))
    storage = build_storage()

    existing = repo.get(job_id)
    if existing is None:
        return "skipped:missing"
    if existing.user_id != user_id:
        return "skipped:owner_mismatch"
    from app.models import UserModel

    with Session(engine) as db:
        owner = db.get(UserModel, user_id)
        if (owner is None and get_settings().is_production_or_staging) or (
            owner is not None and (owner.pending_deletion_at is not None or owner.hard_deleted_at is not None)
        ):
            return "skipped:account_deleted"
    if existing.status in ("completed", "failed"):
        logger.info("idempotent_skip job_id=%s status=%s", job_id, existing.status)
        return f"skipped:{existing.status}"

    file_path = await storage.get_path(storage_key)
    await run_clip_job(job_id, file_path, repo, user_id=user_id, storage_key=storage_key)
    return f"done:{job_id}"


def _worker_max_jobs() -> int:
    try:
        return max(1, int(get_settings().arq_max_jobs))
    except Exception:
        return 10


def _worker_job_timeout() -> int:
    try:
        return max(1, int(get_settings().arq_job_timeout))
    except Exception:
        return 300


def _worker_redis_settings():
    """ARQ reads ``redis_settings`` from the class ``__dict__``; a property would
    hand ARQ the property object itself. ``None`` (no URL) lets the API import
    this module; the worker then fails loudly connecting to the ARQ default."""
    from arq.connections import RedisSettings

    url = (get_settings().redis_url or "").strip()
    return RedisSettings.from_dsn(url) if url else None


def _worker_cron_jobs():
    from arq import cron

    return [
        cron(reap_pending_clips_cron, minute=0, unique=True),
        cron(replay_clip_dispatch, minute=set(range(2, 60, 5)), unique=True),
        cron(replay_media_cleanup, minute=set(range(0, 60, 5)), unique=True),
        cron(replay_apple_revocations, minute=set(range(1, 60, 2)), unique=True, timeout=120),
    ]


class WorkerSettings:
    """ARQ worker settings. Run with: arq app.services.job_queue.WorkerSettings

    ``max_jobs`` and ``job_timeout`` are sourced from Settings so Railway can tune
    horizontal scale (ONFLOW_ARQ_MAX_JOBS, ONFLOW_ARQ_JOB_TIMEOUT) without code
    changes. ARQ reads these as class attributes, so resolve them at import time.
    """

    functions = [
        # The DB stores the result. A cached ARQ result would block an
        # explicit retry of the same clip ID after the first job failed.
        func(process_clip_job, keep_result=0),
        func(hard_delete_user_clips, max_tries=3, timeout=HARD_DELETE_TIMEOUT_SECONDS + 10),
        reap_pending_clips_cron,
    ]
    cron_jobs = _worker_cron_jobs()
    max_jobs = _worker_max_jobs()
    job_timeout = _worker_job_timeout()
    max_tries = 2
    retry_delay = 5
    redis_settings = _worker_redis_settings()
