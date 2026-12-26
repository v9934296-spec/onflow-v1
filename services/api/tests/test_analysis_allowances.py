from datetime import datetime, timezone

from app.core.quota_policy import allowance_for, counts_for


def test_free_and_expired_trial_share_lifetime_cap():
    for tier in ("free", "trial", "free_expired", "session_reup"):
        a = allowance_for(tier, 3, {}, set(), set())
        assert a.limit == 3 and a.start is None and a.end is None
        assert counts_for("monthly", tier, a)
        assert counts_for("unlimited", "trial", a)
        assert not counts_for("monthly_refunded", tier, a)
        assert not counts_for("bonus", tier, a)


def test_paid_cycles_and_legacy_fallback():
    now = datetime(2026, 12, 26, tzinfo=timezone.utc)
    start = int(datetime(2026, 12, 1, tzinfo=timezone.utc).timestamp() * 1000)
    end = int(datetime(2027, 1, 1, tzinfo=timezone.utc).timestamp() * 1000)
    entry = {"active": True, "purchased_at_ms": start, "expiration_at_ms": end}
    monthly = allowance_for("pro", 3, {"month": entry}, {"month"}, {"year"}, now)
    annual = allowance_for("pro", 3, {"year": entry}, {"month"}, {"year"}, now)
    assert monthly.limit == 40 and annual.limit == 480
    assert monthly.start.timestamp() * 1000 == start
    assert counts_for("pro_period", "pro", annual)
    assert counts_for("unlimited", "pro", annual)
    assert not counts_for("monthly", "free", annual)
    assert not counts_for("monthly_refunded", "pro", annual)
    assert allowance_for("pro", 3, {}, {"month"}, {"year"}, now).limit == 0
    assert allowance_for("pro", 3, {}, {"month"}, {"year"}, now, legacy_limit=40).limit == 40
    assert allowance_for("pro", 3, {"month": dict(entry, expiration_at_ms=start)}, {"month"}, {"year"}, now).limit == 0


def test_free_lifetime_cap_and_paid_cycle_resets(client, monkeypatch):
    """Exercise real database reservations and webhook billing periods, not a mocked counter."""
    from datetime import timedelta
    from types import SimpleNamespace
    import uuid
    import pytest
    from fastapi import HTTPException
    from app.core.config import get_settings
    from app.domain.clip_job import ClipJobRecord
    from app.services.clip_quota import create_job_charging_quota, allowance_remaining, begin_quota_release

    monkeypatch.setenv("ONFLOW_RATE_LIMIT_FREE", "3")
    monkeypatch.setenv("ONFLOW_RC_PRO_PRODUCT_IDS", "onflow_pro_monthly,onflow_pro_annual")
    get_settings.cache_clear()
    response = client.post("/api/v1/auth/session", json={"email":"caps-boundaries@onflow.test"})
    assert response.status_code == 200, response.text
    uid = response.json()["user_id"]
    db, repo = client.app.state.db, client.app.state.repo
    request = SimpleNamespace(app=client.app)
    now = datetime.now(timezone.utc)

    def reserve(created_at=None):
        stamp = created_at or datetime.now(timezone.utc)
        def build(tier, source):
            return ClipJobRecord(id=str(uuid.uuid4()), user_id=uid, status="pending",
                created_at=stamp, updated_at=stamp, input_reference="storage:cap-test.mp4",
                failure_reason=None, result_json=None, clip_label="test", tier=tier,
                clip_metadata={}, quota_source=source)
        return create_job_charging_quota(request, uid, build)

    # Older clips still count toward the lifetime free allowance.
    assert reserve(now - timedelta(days=45)).quota_source == "monthly"
    assert reserve().quota_source == "monthly"
    third = reserve()
    with pytest.raises(HTTPException) as denied:
        reserve()
    assert denied.value.status_code == 429
    assert allowance_remaining(db, repo, uid, 3) == 0
    begin_quota_release(third)
    repo.update(third)
    assert allowance_remaining(db, repo, uid, 3) == 1
    assert reserve().quota_source == "monthly"

    def event(event_id, event_type, product, start, end, event_time):
        body = {"event":{"id":event_id,"type":event_type,"app_user_id":uid,
            "product_id":product,"event_timestamp_ms":int(event_time.timestamp()*1000),
            "purchased_at_ms":int(start.timestamp()*1000),"expiration_at_ms":int(end.timestamp()*1000)}}
        result = client.post("/api/v1/webhooks/revenuecat",json=body)
        assert result.status_code == 200, result.text
        assert result.json()["action"] == "tier_set_pro"

    product = "onflow_pro_monthly"
    event("caps-purchase","INITIAL_PURCHASE",product,now-timedelta(days=20),now+timedelta(days=10),now)
    assert allowance_remaining(db, repo, uid, 3) == 40
    for _ in range(40):
        assert reserve(now-timedelta(days=1)).quota_source == "pro_period"
    with pytest.raises(HTTPException) as denied:
        reserve()
    assert denied.value.status_code == 429
    db.add_bonus_analyses(uid, 6)
    assert reserve().quota_source == "bonus"
    assert db.get_bonus_analyses(uid) == 5
    # A new authoritative billing period resets included usage, not purchased credits.
    event("caps-renewal","RENEWAL",product,now-timedelta(hours=1),now+timedelta(days=29),now+timedelta(seconds=1))
    assert allowance_remaining(db, repo, uid, 3) == 40
    assert db.get_bonus_analyses(uid) == 5

    event("caps-annual","INITIAL_PURCHASE","onflow_pro_annual",now-timedelta(hours=1),now+timedelta(days=364),now+timedelta(seconds=2))
    assert allowance_remaining(db, repo, uid, 3) == 480
    for _ in range(480):
        assert reserve().quota_source == "pro_period"
    assert allowance_remaining(db, repo, uid, 3) == 0
    assert reserve().quota_source == "bonus"
    assert db.get_bonus_analyses(uid) == 4
