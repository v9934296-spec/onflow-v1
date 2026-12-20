"""Queued hard-delete pipeline for user clip objects and clip job rows."""

from __future__ import annotations

import asyncio
import json
import shutil
from datetime import datetime
from typing import Any

import structlog
from sqlmodel import Session, select

from app.models import PendingMediaCleanup
from app.repositories.clip_jobs import ClipJobRepository
from app.services.object_storage import ObjectStorage

logger = structlog.get_logger(__name__)

HARD_DELETE_TIMEOUT_SECONDS = 600


def _storage_key_from_input_reference(input_reference: str) -> str | None:
    ref = (input_reference or "").strip()
    if not ref:
        return None
    if ref.startswith("storage:"):
        key = ref.removeprefix("storage:").strip()
        return key or None
    return ref


async def replay_media_cleanup(ctx: dict[str, Any]) -> int:
    """Recover missed dispatches and exhausted retries without needing a login."""
    from app.core.database import get_engine

    with Session(get_engine()) as session:
        pending = session.exec(select(PendingMediaCleanup).order_by(PendingMediaCleanup.requested_at)).all()
    for request in pending:
        try:
            await enqueue_hard_delete(
                request.user_id, request.requested_at, extra_storage_keys=json.loads(request.keys_json)
            )
        except Exception:
            logger.exception("media_cleanup_replay_failed")
    return len(pending)


def purge_retention_dir_for_user(user_id: str) -> int:
    """
    Remove consented retention copies under ``{retention_dir}/{user_id}/``.

    Returns the number of files removed (best-effort). Refuses path traversal.
    """
    uid = (user_id or "").strip()
    if not uid or ".." in uid or "/" in uid or "\\" in uid:
        return 0

    from app.core.config import get_settings

    root = get_settings().retention_dir_resolved.resolve()
    target = (root / uid).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        logger.warning(
            "hard_delete_retention_path_escape",
        )
        return 0

    if not target.is_dir():
        return 0

    file_count = 0
    for path in target.rglob("*"):
        if path.is_file():
            file_count += 1

    try:
        shutil.rmtree(target)
        logger.info(
            "hard_delete_retention_purged",
            file_count=file_count,
        )
    except OSError:
        logger.exception(
            "hard_delete_retention_purge_failed",
        )
        raise
    return file_count


async def enqueue_hard_delete(
    user_id: str,
    requested_at: datetime,
    *,
    extra_storage_keys: list[str] | None = None,
) -> None:
    """
    Enqueue hard-delete for a user.

    Redis-backed environments use ARQ. In local/dev environments without Redis,
    run synchronously in the request path: this is account deletion, so correctness
    is more important than latency and we intentionally avoid fire-and-forget.

    ``extra_storage_keys`` should include V1 clip object keys collected **before**
    clip rows are purged from the DB.
    """
    from app.services.job_queue import get_arq_pool

    keys = list(extra_storage_keys or [])

    pool = await get_arq_pool()
    if pool is not None:
        await pool.enqueue_job(
            "hard_delete_user_clips",
            user_id,
            keys,
            _job_id=f"hard_delete:{user_id}",
        )
        logger.info(
            "hard_delete_enqueued",
            requested_at=requested_at.isoformat(),
            extra_key_count=len(keys),
        )
        return

    logger.warning(
        "hard_delete_no_redis_running_sync",
        requested_at=requested_at.isoformat(),
        extra_key_count=len(keys),
    )
    await hard_delete_user_clips({}, user_id, keys)


async def hard_delete_user_clips(
    ctx: dict[str, Any],
    user_id: str,
    extra_storage_keys: list[str] | None = None,
    *,
    _max_tries: int | None = None,  # Legacy pending jobs serialized this as a kwarg.
) -> dict[str, Any]:
    """ARQ worker entrypoint. Purges object storage first, then clip job rows."""
    del _max_tries

    async def _run() -> dict[str, Any]:
        from app.core.database import get_engine
        from app.repositories.clip_jobs import SqlClipJobRepository
        from app.services.object_storage import build_storage

        engine = get_engine()
        repo = SqlClipJobRepository(lambda: Session(engine))
        storage = build_storage()
        with Session(engine) as session:
            pending = session.get(PendingMediaCleanup, user_id)
            keys = set(extra_storage_keys or [])
            if pending:
                keys.update(json.loads(pending.keys_json))
        result = await _hard_delete_user_clips_impl(
            user_id,
            repo,
            storage,
            extra_storage_keys=sorted(keys),
        )
        if pending and not result["failure_count"]:
            with Session(engine) as session:
                current = session.get(PendingMediaCleanup, user_id)
                if current and current.keys_json == pending.keys_json:
                    session.delete(current)
                    session.commit()
        return result

    try:
        report = await asyncio.wait_for(_run(), timeout=HARD_DELETE_TIMEOUT_SECONDS)
        if report["failure_count"]:
            raise RuntimeError("Account media cleanup incomplete")
    except Exception as error:
        # In-process callers see the failure. ARQ retries only explicitly deferred jobs.
        if 0 < ctx.get("job_try", 0) < 3:
            from arq import Retry

            raise Retry(defer=30) from error
        raise
    return {k: v for k, v in report.items() if k not in {"user_id", "failed_keys"}}


async def _hard_delete_user_clips_impl(
    user_id: str,
    repo: ClipJobRepository,
    storage: ObjectStorage,
    *,
    extra_storage_keys: list[str] | None = None,
) -> dict[str, Any]:
    refs = repo.list_storage_refs_for_user(user_id)
    by_key: dict[str, list[str]] = {}
    job_ids_without_storage: list[str] = []

    for job_id, input_reference in refs:
        key = _storage_key_from_input_reference(input_reference)
        if key is None:
            job_ids_without_storage.append(job_id)
            logger.warning(
                "hard_delete_clip_missing_storage_key",
            )
            continue
        by_key.setdefault(key, []).append(job_id)

    # V1 clips (including abandoned pending uploads) whose keys were captured
    # before row purge. Merge so a key shared with a clip_job is deleted once.
    for raw in extra_storage_keys or []:
        key = (raw or "").strip()
        if key:
            by_key.setdefault(key, [])

    clip_count = len(refs)
    success_job_ids: list[str] = list(job_ids_without_storage)
    failed_keys: list[str] = []
    objects_deleted = 0

    logger.info(
        "hard_delete_started",
        clip_count=clip_count,
        object_count=len(by_key),
        extra_key_count=len(extra_storage_keys or []),
    )

    for key, job_ids in by_key.items():
        try:
            await storage.delete(key)
            objects_deleted += 1
        except Exception:
            failed_keys.append(key)
            logger.warning(
                "hard_delete_storage_delete_failed",
            )
            continue
        success_job_ids.extend(job_ids)

    if success_job_ids:
        try:
            repo.delete_jobs_by_ids(success_job_ids)
        except Exception:
            logger.exception(
                "hard_delete_db_delete_failed",
            )
            raise

    retention_files = purge_retention_dir_for_user(user_id)

    success_count = len(success_job_ids)
    failure_count = len(failed_keys)
    report = {
        "user_id": user_id,
        "clip_count": clip_count,
        "object_count": len(by_key),
        "objects_deleted": objects_deleted,
        "success_count": success_count,
        "failure_count": failure_count,
        "failed_keys": failed_keys,
        "retention_files_purged": retention_files,
    }
    logger.info("hard_delete_complete", objects_deleted=objects_deleted, failure_count=failure_count)
    return report
