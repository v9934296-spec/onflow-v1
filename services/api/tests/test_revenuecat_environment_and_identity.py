"""Production billing isolation and canonical account selection regressions."""
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

from app.core.config import get_settings
from app.models import RcWebhookDedupModel, UserModel
from app.routers import webhooks

_HEADERS = {"Authorization": "Bearer fake-test-webhook-secret"}


def _deployed_webhook(monkeypatch, env: str):
    settings = get_settings().model_copy(update={
        "env": env,
        "rc_webhook_secret": "fake-test-webhook-secret",
        "rc_pro_product_ids": "onflow_pro_monthly,onflow_pro_annual",
    })
    # Keep the test application's database and Redis configuration local, but
    # exercise the exact deployed webhook logic with a required authorization.
    monkeypatch.setattr(webhooks, "get_settings", lambda: settings)


def _post(client, user_id, *, event_id="evt", event_type="INITIAL_PURCHASE",
          product_id="onflow_pro_monthly", environment=None, **extra):
    event = {
        "id": event_id, "type": event_type, "app_user_id": user_id,
        "product_id": product_id, "event_timestamp_ms": 1000, **extra,
    }
    if environment is not None:
        event["environment"] = environment
    return client.post("/api/v1/webhooks/revenuecat", json={"event": event}, headers=_HEADERS)


def _claimed(client, event_id: str) -> bool:
    with client.app.state.db._sf() as session:
        return session.get(RcWebhookDedupModel, event_id) is not None


@pytest.mark.parametrize(("event_type", "product", "tier"), [
    ("INITIAL_PURCHASE", "onflow_pro_monthly", "free"),
    ("RENEWAL", "onflow_pro_monthly", "free"),
    ("EXPIRATION", "onflow_pro_monthly", "pro"),
    ("NON_RENEWING_PURCHASE", "onflow_reup_6", "free"),
    ("CANCELLATION", "onflow_reup_6", "free"),
])
def test_production_drops_sandbox_before_dedup_or_mutation(
    client, monkeypatch, event_type, product, tier
):
    db = client.app.state.db
    db.ensure_invite_claim_user("test-account", tier)
    _deployed_webhook(monkeypatch, "production")
    response = _post(client, "test-account", event_type=event_type, product_id=product, environment="SANDBOX")
    assert response.status_code == 200
    assert response.json()["action"] == "ignored_wrong_environment"
    assert db.get_user_tier("test-account") == tier
    assert db.get_bonus_analyses("test-account") == 0
    assert db.get_user("test-account").rc_customer_id is None
    assert not _claimed(client, "evt")


@pytest.mark.parametrize("environment", [None, "unknown", ""])
def test_deployed_paid_events_require_explicit_environment(client, monkeypatch, environment):
    db = client.app.state.db
    db.ensure_invite_claim_user("test-account", "free")
    _deployed_webhook(monkeypatch, "production")
    response = _post(client, "test-account", environment=environment)
    assert response.status_code == 400
    assert db.get_user_tier("test-account") == "free"
    assert not _claimed(client, "evt")
    retry = _post(client, "test-account", environment="PRODUCTION")
    assert retry.status_code == 200
    assert retry.json()["action"] == "tier_set_pro"


def test_staging_drops_prod_but_applies_sandbox(client, monkeypatch):
    db = client.app.state.db
    db.ensure_invite_claim_user("test-account", "free")
    _deployed_webhook(monkeypatch, "staging")
    wrong = _post(client, "test-account", environment="PRODUCTION")
    assert wrong.json()["action"] == "ignored_wrong_environment"
    assert db.get_user_tier("test-account") == "free"
    correct = _post(client, "test-account", environment="SANDBOX")
    assert correct.status_code == 200
    assert correct.json()["action"] == "tier_set_pro"
    assert db.get_user_tier("test-account") == "pro"
    assert _claimed(client, "evt")


def test_ambiguous_aliases_are_replayable_and_cannot_pick_a_winner(client):
    db = client.app.state.db
    for uid in ("first", "second"):
        db.ensure_invite_claim_user(uid, "free")
    response = _post(client, "first", aliases=["first", "second"])
    assert response.status_code == 503
    assert not _claimed(client, "evt")
    for uid in ("first", "second"):
        assert db.get_user_tier(uid) == "free"
        assert db.get_user(uid).rc_customer_id is None
    replay = _post(client, "first", aliases=["first"])
    assert replay.status_code == 200
    assert db.get_user_tier("first") == "pro"


def test_legacy_unverified_rc_link_is_not_an_account_selector(client):
    db = client.app.state.db
    db.ensure_invite_claim_user("first", "free")
    with db._sf() as session:
        row = session.get(UserModel, "first")
        row.rc_customer_id = "$RCAnonymousID:legacy"
        session.add(row)
        session.commit()
    anonymous = _post(client, "$RCAnonymousID:legacy")
    assert anonymous.status_code == 503
    assert not _claimed(client, "evt")
    assert db.get_user_tier("first") == "free"
    canonical_alias = _post(client, "$RCAnonymousID:legacy", aliases=["first"])
    assert canonical_alias.status_code == 200
    assert db.get_user_tier("first") == "pro"
    assert db.get_user("first").rc_customer_id == "first"


def test_deleting_account_cannot_receive_new_entitlement(client):
    db = client.app.state.db
    db.ensure_invite_claim_user("first", "free")
    with db._sf() as session:
        row = session.get(UserModel, "first")
        row.pending_deletion_at = datetime.now(timezone.utc)
        session.add(row)
        session.commit()
    response = _post(client, "first")
    assert response.status_code == 503
    assert db.get_user_tier("first") == "free"
    assert not _claimed(client, "evt")


def test_conflicting_legacy_account_claim_blocks_webhook_and_rolls_back(client):
    db = client.app.state.db
    db.ensure_invite_claim_user("first", "free")
    db.ensure_invite_claim_user("second", "free")
    with db._sf() as session:
        row = session.get(UserModel, "second")
        row.rc_customer_id = "first"
        session.add(row)
        session.commit()
    response = _post(client, "first")
    assert response.status_code == 503
    assert db.get_user_tier("first") == "free"
    assert db.get_user_tier("second") == "free"
    assert not _claimed(client, "evt")


def test_database_rejects_duplicate_revenuecat_binding(client):
    db = client.app.state.db
    db.ensure_invite_claim_user("first", "free")
    db.ensure_invite_claim_user("second", "free")
    assert db.link_rc_customer("first", "first")
    with db._sf() as session:
        row = session.get(UserModel, "second")
        row.rc_customer_id = "first"
        session.add(row)
        with pytest.raises(IntegrityError):
            session.commit()
        session.rollback()
    assert db.get_user_by_rc_customer("first") == "first"
    assert db.get_user("second").rc_customer_id is None


def test_pack_cancellation_requires_reconciliation_without_silent_credit_loss(client):
    db = client.app.state.db
    db.ensure_invite_claim_user("first", "free")
    db.add_bonus_analyses("first", 8)
    response = _post(client, "first", event_type="CANCELLATION", product_id="onflow_reup_6")
    assert response.status_code == 503
    assert "reconciliation" in response.json()["detail"]
    assert not _claimed(client, "evt")
    assert db.get_bonus_analyses("first") == 8


def test_deployed_transfer_without_environment_remains_fail_closed(client, monkeypatch):
    _deployed_webhook(monkeypatch, "production")
    response = _post(client, "", event_type="TRANSFER", transferred_from=["first"], transferred_to=["second"])
    assert response.status_code == 503
    assert not _claimed(client, "evt")
