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
    assert allowance_for("pro", 3, {}, {"month"}, {"year"}, now).limit == 40
    assert allowance_for("pro", 3, {"month": dict(entry, expiration_at_ms=start)}, {"month"}, {"year"}, now).limit == 0
