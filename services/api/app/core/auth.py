"""Bearer resolution (session token or JWT)."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Depends, HTTPException, Query, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import get_settings

logger = logging.getLogger(__name__)

_bearer = HTTPBearer(auto_error=False)


def issue_onflow_access_token(user_id: str) -> str:
    """
    Issue a Bearer token for an existing user id.

    Production: HS256 JWT only (never ``dev:…``). Development without secret: ``dev:…`` for local use.
    """
    settings = get_settings()
    secret = settings.jwt_secret.strip()
    if not secret:
        if settings.is_production_or_staging:
            raise HTTPException(
                status_code=500,
                detail="Server misconfiguration: JWT signing is required in production/staging.",
            )
        logger.warning("ONFLOW_JWT_SECRET not set — returning unsigned dev token")
        return f"dev:{user_id}"
    payload = {
        "sub": user_id,
        "iat": datetime.now(timezone.utc),
        "exp": datetime.now(timezone.utc) + timedelta(hours=settings.jwt_expiry_hours),
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def issue_sse_access_token(user_id: str, *, ttl_seconds: int = 300) -> str:
    """Short-lived JWT for EventSource ``?token=`` only (``purpose=sse``)."""
    settings = get_settings()
    secret = settings.jwt_secret.strip()
    ttl = max(60, min(int(ttl_seconds), 900))
    if not secret:
        if settings.is_production_or_staging:
            raise HTTPException(
                status_code=500,
                detail="Server misconfiguration: JWT signing is required in production/staging.",
            )
        return f"dev-sse:{user_id}"
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "purpose": "sse",
        "iat": now,
        "exp": now + timedelta(seconds=ttl),
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def _active_user(db, user_id: str, *, allow_missing_dev: bool = False):
    """Reject revoked/deleted identities even when the token signature is valid."""
    row = db.get_user(user_id)
    if (row is None and not allow_missing_dev) or (
        row is not None and (row.pending_deletion_at is not None or row.hard_deleted_at is not None)
    ):
        raise HTTPException(status_code=401, detail="Session revoked — sign in again.")
    return row


def _validate_issued_at(row, payload: dict) -> None:
    if row is None or row.tokens_invalidated_at is None:
        return
    inv = row.tokens_invalidated_at
    if inv.tzinfo is None:
        inv = inv.replace(tzinfo=timezone.utc)
    try:
        issued = datetime.fromtimestamp(float(payload["iat"]), tz=timezone.utc)
    except (KeyError, ValueError, TypeError, OverflowError, OSError):
        raise HTTPException(status_code=401, detail="Session revoked — sign in again.") from None
    if issued <= inv:
        raise HTTPException(status_code=401, detail="Session revoked — sign in again.")


def resolve_sse_query_token(request: Request, token: str) -> str:
    """Accept only short-lived SSE tickets in the query string — never session JWTs."""
    settings = get_settings()
    cleaned = token.strip()
    if not cleaned:
        raise HTTPException(status_code=401, detail="Missing SSE stream ticket.")

    if cleaned.startswith("dev-sse:"):
        if settings.is_production_or_staging or settings.jwt_secret.strip():
            raise HTTPException(status_code=401, detail="Invalid SSE stream ticket.")
        uid = cleaned[len("dev-sse:") :]
        if not uid:
            raise HTTPException(status_code=401, detail="Invalid SSE stream ticket.")
        _active_user(request.app.state.db, uid, allow_missing_dev=True)
        return uid

    secret = settings.jwt_secret.strip()
    if not secret:
        raise HTTPException(status_code=401, detail="Invalid SSE stream ticket.")
    try:
        payload = jwt.decode(cleaned, secret, algorithms=["HS256"], options={"require": ["sub", "iat", "exp"]})
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="SSE stream ticket expired.")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid SSE stream ticket.")
    if payload.get("purpose") != "sse":
        raise HTTPException(
            status_code=401,
            detail="Use POST /api/v1/feed/sse-ticket for EventSource ?token= auth.",
        )
    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid SSE stream ticket.")
    uid = str(user_id)
    row = _active_user(request.app.state.db, uid)
    _validate_issued_at(row, payload)
    return uid


def resolve_user_id_from_token(request: Request, token: str) -> str:
    """Resolve a Bearer token string to a user id (shared by REST and SSE auth)."""
    settings = get_settings()
    secret = settings.jwt_secret.strip()
    db = request.app.state.db
    cleaned = token.strip()
    if not cleaned:
        raise HTTPException(
            status_code=401,
            detail="Sign in again — missing session. Use POST /api/v1/auth/session first.",
        )

    uid = db.validate_token(cleaned)
    if uid:
        return uid

    if secret:
        try:
            payload = jwt.decode(cleaned, secret, algorithms=["HS256"], options={"require": ["sub", "iat", "exp"]})
            if payload.get("purpose") == "sse":
                raise HTTPException(
                    status_code=401,
                    detail="SSE stream tickets cannot be used as Bearer session tokens.",
                )
            user_id = payload.get("sub")
            if not user_id:
                raise HTTPException(status_code=401, detail="Invalid token payload.")
            uid = str(user_id)
            row = _active_user(db, uid)
            _validate_issued_at(row, payload)
            return uid
        except jwt.ExpiredSignatureError:
            raise HTTPException(status_code=401, detail="Token expired.")
        except jwt.InvalidTokenError:
            raise HTTPException(status_code=401, detail="Invalid token.")

    if cleaned.startswith("dev:"):
        if settings.is_production_or_staging or secret or not cleaned[4:]:
            raise HTTPException(
                status_code=401,
                detail="Invalid or unknown session. Sign in again from the app.",
            )
        _active_user(db, cleaned[4:], allow_missing_dev=True)
        return cleaned[4:]

    raise HTTPException(
        status_code=401,
        detail="Invalid or unknown session. Sign in again from the app.",
    )


def get_current_user(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> str:
    """
    Session token (SQLite) first, then signed JWT when ONFLOW_JWT_SECRET is set.

    ``dev:…`` tokens are allowed only in non-production environments when JWT secret is unset.
    """
    if not creds or not creds.credentials.strip():
        raise HTTPException(
            status_code=401,
            detail="Sign in again — missing session. Use POST /api/v1/auth/session first.",
        )
    return resolve_user_id_from_token(request, creds.credentials)


def get_current_user_sse(
    request: Request,
    token: str | None = Query(default=None),
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> str:
    """SSE auth: Bearer header, or short-lived ``?token=`` from ``/feed/sse-ticket``."""
    if creds and creds.credentials.strip():
        return resolve_user_id_from_token(request, creds.credentials)
    if token and token.strip():
        return resolve_sse_query_token(request, token)
    raise HTTPException(
        status_code=401,
        detail="Sign in again — missing session. Use POST /api/v1/auth/session first.",
    )


def bearer_identity_for_rate_limit(request: Request) -> str | None:
    """Stable user id from Bearer token for rate-limit keys (no HTTP errors)."""
    auth = request.headers.get("authorization") or ""
    if not auth.lower().startswith("bearer "):
        return None
    try:
        return resolve_user_id_from_token(request, auth[7:].strip())
    except HTTPException:
        return None
