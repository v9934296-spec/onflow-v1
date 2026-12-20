from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import httpx
import jwt
import pytest
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from sqlmodel import Session, select

from app.core.database import get_engine
from app.models import PendingAppleRevocation, UserModel
from app.services import apple_revocation as apple

PATH = "/api/v1/account/apple-deletion"
BODY = {"authorization_code": "single-use-code"}


@pytest.fixture
def linked(client, auth_headers, monkeypatch):
    uid = client.get("/api/v1/account/me", headers=auth_headers).json()["user_id"]
    with Session(get_engine()) as db:
        db.get(UserModel, uid).apple_sub = "same-subject"
        db.commit()
    signing = ec.generate_private_key(ec.SECP256R1())
    pem = signing.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                serialization.NoEncryption()).decode()
    monkeypatch.setenv("ONFLOW_APPLE_TEAM_ID", "TESTTEAM")
    monkeypatch.setenv("ONFLOW_APPLE_KEY_ID", "TESTKEY")
    monkeypatch.setenv("ONFLOW_APPLE_PRIVATE_KEY", pem)
    monkeypatch.setenv("ONFLOW_APPLE_REVOCATION_KEY", Fernet.generate_key().decode())
    monkeypatch.setattr(apple, "verify_apple_id_token", lambda token: {"sub": "same-subject"})
    return uid, signing


def mock_response(status=200, body=None):
    return httpx.Response(status, request=httpx.Request("POST", apple.APPLE),
                          json=body if body is not None else {"id_token": "test", "refresh_token": "private-refresh"})


def rows():
    with Session(get_engine()) as db:
        return db.exec(select(PendingAppleRevocation)).all()


def test_requires_bearer_and_apple_link(client, auth_headers):
    assert client.post(PATH, json=BODY).status_code == 401
    assert client.post(PATH, json=BODY, headers=auth_headers).status_code == 403


def test_wrong_apple_account_cannot_delete(client, auth_headers, linked, monkeypatch):
    monkeypatch.setattr(apple, "verify_apple_id_token", lambda token: {"sub": "other"})
    with patch.object(httpx.AsyncClient, "post", return_value=mock_response()):
        response = client.post(PATH, json=BODY, headers=auth_headers)
    assert response.status_code == 403
    assert client.get("/api/v1/account/me", headers=auth_headers).status_code == 200
    assert not rows()


@pytest.mark.parametrize("status,payload,expected", [
    (400, {"error": "invalid_grant"}, 403), (400, {"error": "invalid_client"}, 503),
    (200, {}, 503), (503, {}, 503),
])
def test_exchange_failure_preserves_account(client, auth_headers, linked, status, payload, expected):
    with patch.object(httpx.AsyncClient, "post", return_value=mock_response(status, payload)):
        result = client.post(PATH, json=BODY, headers=auth_headers)
    assert result.status_code == expected
    assert client.get("/api/v1/account/me", headers=auth_headers).status_code == 200
    assert not rows()


def test_missing_key_never_calls_apple(client, auth_headers, linked, monkeypatch):
    monkeypatch.setenv("ONFLOW_APPLE_PRIVATE_KEY", "")
    with patch.object(httpx.AsyncClient, "post") as send:
        result = client.post(PATH, json=BODY, headers=auth_headers)
        send.assert_not_called()
    assert result.status_code == 503
    assert result.json()["detail"] == "apple_revocation_unconfigured"
    assert not rows()


def test_link_rechecked_inside_transaction(client, linked):
    with pytest.raises(ValueError, match="apple_account_changed"):
        client.app.state.db.request_account_deletion(linked[0], apple_revocation=("other", "encrypted"))
    assert client.app.state.db.get_user(linked[0]).apple_sub == "same-subject"
    assert not rows()


def test_deletion_revokes_only_after_commit_and_retries(client, auth_headers, linked, caplog):
    uid, key = linked
    with patch.object(httpx.AsyncClient, "post", return_value=mock_response()) as post:
        response = client.post(PATH, json=BODY, headers=auth_headers)
        assert response.status_code == 202
        post.assert_awaited_once()
        args, kwargs = post.await_args
        assert args[0] == apple.APPLE + "/auth/token"
        data = kwargs["data"]
        assert data["code"] == BODY["authorization_code"]
        claims = jwt.decode(data["client_secret"], key.public_key(), algorithms=["ES256"], audience=apple.APPLE)
        assert claims["sub"] == "com.onflow.lite" and claims["iss"] == "TESTTEAM"
    assert client.get("/api/v1/account/me", headers=auth_headers).status_code == 401
    assert client.app.state.db.get_user(uid).apple_sub is None
    [row] = rows()
    assert "private-refresh" not in row.encrypted_token
    with patch.object(httpx.AsyncClient, "post", return_value=mock_response(503)) as post:
        assert asyncio.run(apple.replay_apple_revocations({})) == {"deferred": 1, "revoked": 0}
        assert rows()[0].attempts == 1
        asyncio.run(apple.replay_apple_revocations({}))
        post.assert_awaited_once()
    with Session(get_engine()) as db:
        db.get(PendingAppleRevocation, row.id).next_attempt_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    with patch.object(httpx.AsyncClient, "post", return_value=mock_response()) as post:
        assert asyncio.run(apple.replay_apple_revocations({})) == {"deferred": 0, "revoked": 1}
        args, kwargs = post.await_args
        assert args[0] == apple.APPLE + "/auth/revoke"
        assert kwargs["data"]["token"] == "private-refresh"
    assert not rows()
    for value in ("private-refresh", BODY["authorization_code"], data["client_secret"]):
        assert value not in caplog.text + response.text


def test_release_preflight_redacts_values_and_checks_both_plans(linked, monkeypatch, capsys):
    from app.apple_preflight import main
    from app.core.config import get_settings

    monkeypatch.setenv("ONFLOW_RC_WEBHOOK_SECRET", "synthetic-sentinel")
    monkeypatch.setenv("ONFLOW_RC_PRO_PRODUCT_IDS", "com.onflow.lite.monthly")
    monkeypatch.setenv("ONFLOW_APPLE_TEAM_ID", "TEAM123456")
    monkeypatch.setenv("ONFLOW_APPLE_KEY_ID", "KEY1234567")
    get_settings.cache_clear()
    assert main() == 1
    out = capsys.readouterr().out
    assert "com.onflow.lite.yearly" in out
    assert "synthetic-sentinel" not in out and "PRIVATE KEY" not in out
    monkeypatch.setenv("ONFLOW_RC_PRO_PRODUCT_IDS", "com.onflow.lite.monthly,com.onflow.lite.yearly")
    get_settings.cache_clear()
    assert main() == 0
    assert "synthetic-sentinel" not in capsys.readouterr().out
    monkeypatch.setenv("ONFLOW_APPLE_REVOCATION_KEY", "synthetic-invalid-key")
    get_settings.cache_clear()
    assert main() == 1
    assert "synthetic-invalid-key" not in capsys.readouterr().out
