"""Pure analysis allowance policy. Dates come from authenticated RevenueCat events."""
from datetime import datetime, timezone
from typing import NamedTuple


class Allowance(NamedTuple):
    source: str
    limit: int
    start: datetime | None = None
    end: datetime | None = None


def _timestamp(value):
    if not isinstance(value, int) or isinstance(value, bool):
        return None
    try:
        return datetime.fromtimestamp(value / 1000, tz=timezone.utc)
    except (ValueError, OverflowError, OSError):
        return None


def allowance_for(tier, free_cap, states, monthly_ids, annual_ids, now=None, *, legacy_limit=0):
    """Fail closed on missing authoritative periods; development can opt in to a legacy allowance."""
    if tier != "pro":
        return Allowance("monthly", free_cap)
    now = now or datetime.now(timezone.utc)
    candidates = []
    for product, state in states.items():
        if not isinstance(state, dict) or not state.get("active"):
            continue
        limit = 480 if product in annual_ids else 40 if product in monthly_ids else 0
        if not limit:
            continue
        start = _timestamp(state.get("purchased_at_ms"))
        end = _timestamp(state.get("expiration_at_ms"))
        if start is not None and end is not None and start <= now < end:
            candidates.append(Allowance("pro_period", limit, start, end))
    if candidates:
        # Don't stack concurrent subscriptions. Annual takes priority.
        return max(candidates, key=lambda a: (a.limit, a.start))
    if any(isinstance(s, dict) and s.get("active") and
           _timestamp(s.get("expiration_at_ms")) is not None
           for s in states.values()):
        return Allowance("pro_period", 0)
    return Allowance("pro_period", legacy_limit)


def counts_for(source, job_tier, allowance):
    if allowance.source == "pro_period":
        return source == "pro_period" or (source in (None, "unlimited") and job_tier in ("pro", "coach"))
    return source == "monthly" or (source in (None, "unlimited") and job_tier not in ("pro", "coach"))
