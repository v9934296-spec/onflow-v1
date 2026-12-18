"""First-party client crash ingest. No third-party SDK required on device."""
from __future__ import annotations

import re

from fastapi import APIRouter, Depends, Request

from app.core.rate_limit import client_crash_limit_per_minute, limiter, signed_in_user_key
from app.deps.auth import get_current_user_id
from app.schemas.client_crash import ClientCrashRequest, ClientCrashResponse
from app.services.beta_observability import log_beta

router = APIRouter(prefix="/api/v1", tags=["client-crash"])

_EMAIL = re.compile(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", re.I)
_BEARER = re.compile(r"Bearer\s+\S+", re.I)
_FILE = re.compile(r"file://\S+")


def _scrub(value: str | None, limit: int) -> str | None:
    if not value:
        return None
    cleaned = _BEARER.sub("Bearer [redacted]", value)
    cleaned = _EMAIL.sub("[email]", cleaned)
    cleaned = _FILE.sub("[file]", cleaned)
    return cleaned[:limit]


@router.post("/client-crashes", response_model=ClientCrashResponse)
@limiter.limit(client_crash_limit_per_minute, key_func=signed_in_user_key)
def post_client_crash(
    request: Request,
    body: ClientCrashRequest,
    user_id: str = Depends(get_current_user_id),
) -> ClientCrashResponse:
    log_beta(
        "client_crash",
        user_id=user_id,
        fatal=body.fatal,
        platform=body.platform,
        app_version=body.app_version,
        message=_scrub(body.message, 500),
        stack=_scrub(body.stack, 2000),
    )
    return ClientCrashResponse()
