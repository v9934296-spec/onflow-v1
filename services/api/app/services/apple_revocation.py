"""Exchange a fresh native authorization code at deletion. Never persist a code
or a plaintext token. Apple revocation is idempotent and may be redelivered.
"""
from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime, timedelta, timezone

import httpx
import jwt
from cryptography.exceptions import UnsupportedAlgorithm
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives.asymmetric.ec import EllipticCurvePrivateKey, SECP256R1
from cryptography.hazmat.primitives.serialization import load_pem_private_key
from sqlmodel import Session, select

from app.core.config import get_settings
from app.core.database import get_engine
from app.models import PendingAppleRevocation
from app.services.apple_auth import AppleAuthError, AppleAuthUnavailableError, verify_apple_id_token

log = logging.getLogger(__name__)
APPLE = "https://appleid.apple.com"
MAX_ATTEMPTS = 12


class AppleConfigurationError(Exception):
    pass


def _credentials() -> tuple[dict[str, str], Fernet]:
    settings = get_settings()
    team = settings.apple_team_id.strip()
    kid = settings.apple_key_id.strip()
    bundle = settings.apple_bundle_id.strip()
    if not (team and kid and bundle):
        raise AppleConfigurationError()
    try:
        raw = settings.apple_private_key.get_secret_value().replace("\\n", "\n").strip()
        signing_key = load_pem_private_key(raw.encode(), password=None)
        if not isinstance(signing_key, EllipticCurvePrivateKey) or not isinstance(signing_key.curve, SECP256R1):
            raise AppleConfigurationError()
        cipher = Fernet(settings.apple_revocation_key.get_secret_value().strip().encode())
        now = int(time.time())
        secret = jwt.encode(
            {"iss": team, "sub": bundle, "aud": APPLE, "iat": now, "exp": now + 300},
            signing_key, algorithm="ES256", headers={"kid": kid},
        )
    except (ValueError, TypeError, UnsupportedAlgorithm, jwt.PyJWTError):
        raise AppleConfigurationError() from None
    return {"client_id": bundle, "client_secret": secret}, cipher


def validate_revocation_config() -> None:
    """Check signing and encryption locally without returning secrets."""
    _credentials()


async def prepare_revocation(code: str, expected_subject: str) -> str:
    credentials, cipher = _credentials()
    try:
        async with httpx.AsyncClient(timeout=6) as client:
            response = await client.post(
                APPLE + "/auth/token",
                data={**credentials, "grant_type": "authorization_code", "code": code},
            )
        body = response.json()
        if not isinstance(body, dict):
            raise AppleAuthUnavailableError()
        if response.status_code == 400 and body.get("error") == "invalid_grant":
            raise AppleAuthError()
        response.raise_for_status()
    except (httpx.HTTPError, ValueError):
        raise AppleAuthUnavailableError() from None
    token = body.get("refresh_token")
    identity = body.get("id_token")
    if not isinstance(token, str) or not token.strip() or not isinstance(identity, str):
        raise AppleAuthUnavailableError()
    claims = await asyncio.to_thread(verify_apple_id_token, identity)
    if not expected_subject or claims.get("sub") != expected_subject:
        raise AppleAuthError()
    return cipher.encrypt(token.encode()).decode()


async def replay_apple_revocations(ctx: dict) -> dict[str, int]:
    del ctx
    now = datetime.now(timezone.utc)
    with Session(get_engine()) as db:
        rows = db.exec(
            select(PendingAppleRevocation)
            .where(PendingAppleRevocation.next_attempt_at <= now, PendingAppleRevocation.attempts < MAX_ATTEMPTS)
            .order_by(PendingAppleRevocation.next_attempt_at).limit(20)
        ).all()
    stats = {"revoked": 0, "deferred": 0}
    if not rows:
        return stats
    try:
        credentials, cipher = _credentials()
    except AppleConfigurationError:
        log.error("apple_revocation_configuration_missing")
        return {**stats, "deferred": len(rows)}

    async with httpx.AsyncClient(timeout=5) as client:
        for row in rows:
            try:
                token = cipher.decrypt(row.encrypted_token.encode()).decode()
                result = await client.post(
                    APPLE + "/auth/revoke",
                    data={**credentials, "token": token, "token_type_hint": "refresh_token"},
                )
                success = result.status_code == 200
            except (InvalidToken, ValueError, httpx.HTTPError):
                success = False
            # No DB connection or lock is held during an Apple request.
            with Session(get_engine()) as db:
                current = db.get(PendingAppleRevocation, row.id, with_for_update=True)
                if current is None:
                    continue
                if success:
                    db.delete(current)
                    stats["revoked"] += 1
                elif current.attempts == row.attempts:
                    current.attempts += 1
                    current.next_attempt_at = now + timedelta(minutes=min(360, 2 ** current.attempts))
                    stats["deferred"] += 1
                    if current.attempts >= MAX_ATTEMPTS:
                        log.error("apple_revocation_needs_operator")
                    else:
                        log.warning("apple_revocation_deferred")
                db.commit()
    return stats
