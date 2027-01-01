"""Atomic UTC-day Gemini attempt reservations (estimated cents, not invoices)."""
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, ROUND_FLOOR
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlmodel import Session

from app.core.config import Settings, get_settings
from app.core.database import get_engine
from app.models import GeminiSpendDailyModel
from app.services.gemini_pipeline_error import GeminiPipelineError

_log = logging.getLogger(__name__)

# Conservative per-attempt planning allowances, not provider billing rates.
_COST_PER_CALL_CENTS: dict[str, int] = {
    "gemini-2.5-flash-lite": 8,
    "gemini-2.5-flash": 20,
    "gemini-3.5-flash-lite": 8,
}
_PAUSED = "High demand right now — analysis is paused. Try again in a few hours."
_UNAVAILABLE = "Analysis spending protection is temporarily unavailable. Please try again later."


class GeminiSpendProtectionError(GeminiPipelineError):
    """Budget refusal; callers must not retry this as a provider error."""


@dataclass(frozen=True)
class SpendReservation:
    spend_date: str
    cents: int
    protected: bool


def _today_utc() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def _cap_cents(settings: Settings) -> int | None:
    """None means disabled. A positive sub-cent cap allows no attempts."""
    usd = settings.gemini_daily_spend_cap_usd
    if usd == 0:
        return None
    return int((Decimal(str(usd)) * 100).to_integral_value(rounding=ROUND_FLOOR))


def estimated_call_cost_cents(model: str) -> int:
    """Legacy planning estimate; protected unknown models require an explicit override."""
    return _COST_PER_CALL_CENTS.get((model or "").strip(), 20)


def check_daily_spend_cap() -> None:
    """Non-consuming API early gate. Worker reservation is the actual arbiter."""
    cap = _cap_cents(get_settings())
    if cap is None:
        return
    try:
        with Session(get_engine()) as session:
            row = session.get(GeminiSpendDailyModel, _today_utc())
            current = row.spend_usd_cents if row else 0
    except Exception:
        _log.warning("gemini_spend_check_failed", exc_info=True)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=_UNAVAILABLE) from None
    if current >= cap:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=_PAUSED)


def _increment(date: str, cents: int, calls: int, *, cap: int | None = None) -> bool:
    """Single SQL upsert: concurrent workers cannot read the same headroom and overspend it."""
    if cap is not None and cents > cap:
        return False
    engine = get_engine()
    table = GeminiSpendDailyModel.__table__
    insert = {"postgresql": pg_insert, "sqlite": sqlite_insert}.get(engine.dialect.name)
    if insert is None:
        raise RuntimeError("unsupported spend ledger database dialect")
    now = datetime.now(timezone.utc)
    stmt = insert(table).values(
        spend_date=date, spend_usd_cents=cents, job_count=calls, updated_at=now,
    )
    stmt = stmt.on_conflict_do_update(
        index_elements=[table.c.spend_date],
        set_={
            "spend_usd_cents": table.c.spend_usd_cents + cents,
            "job_count": table.c.job_count + calls,
            "updated_at": now,
        },
        where=(table.c.spend_usd_cents <= cap - cents) if cap is not None else None,
    ).returning(table.c.spend_date)
    with Session(engine) as session:
        # A conditional UPSERT returns a row only if it inserts or updates.
        # Driver rowcount is not reliable for INSERT; consume RETURNING before commit.
        admitted = session.execute(stmt).scalar_one_or_none() is not None
        session.commit()  # never call the provider until this succeeds
    return admitted


def reserve_gemini_call(model: str, *, settings: Settings | None = None) -> SpendReservation | None:
    """Reserve before every generation request (including retries and failed attempts).

    With protection enabled, an unknown model or ledger failure blocks the provider.
    When explicitly disabled, the same ledger is populated best-effort for diagnostics.
    No refunds: a timeout, cancellation or malformed response may already be billable.
    """
    cfg = settings or get_settings()
    cap = _cap_cents(cfg)
    model_key = (model or "").strip()
    override = cfg.gemini_spend_reservation_cents
    if cap is not None and model_key not in _COST_PER_CALL_CENTS and override <= 0:
        _log.error("gemini_spend_unknown_model model=%s", model_key)
        raise GeminiSpendProtectionError("gemini_spend_unavailable", _UNAVAILABLE)
    # Operator may increase (never silently reduce) established allowances.
    cost = max(estimated_call_cost_cents(model_key), override)
    date = _today_utc()
    try:
        admitted = _increment(date, cost, 1, cap=cap)
    except Exception:
        _log.warning("gemini_spend_reservation_failed", exc_info=True)
        if cap is not None:
            raise GeminiSpendProtectionError("gemini_spend_unavailable", _UNAVAILABLE) from None
        return None
    if not admitted:
        raise GeminiSpendProtectionError("gemini_spend_limit", _PAUSED)
    return SpendReservation(date, cost, cap is not None)


def _usage_estimate_cents(usage: Any) -> int:
    """Estimate an observed token-count floor using conservative planning ceilings.

    $1/M input and $10/M generated tokens (including reasoning and any unclassified
    total tokens). These are estimates, NOT invoice prices. Never release headroom
    using metadata because cache/tiers/modalities and billing can differ.
    """
    def count(field: str) -> int:
        value = getattr(usage, field, None)
        return value if type(value) is int and value > 0 else 0

    prompt = count("prompt_token_count")
    output = max(
        count("candidates_token_count") + count("thoughts_token_count"),
        count("total_token_count") - prompt,
        0,
    )
    # 100 cents per $1 and 1000 cents per $10, with integer ceiling.
    return (100 * prompt + 1000 * output + 999_999) // 1_000_000


def reconcile_gemini_usage(reservation: SpendReservation | None, response: Any) -> None:
    """Raise the ledger to an observed usage estimate when larger than reserved.

    Reconciliation remains on the reservation's day even if a response arrives
    across midnight, and never takes estimated spend below the admitted amount.
    """
    if reservation is None:
        return
    estimate = _usage_estimate_cents(getattr(response, "usage_metadata", None))
    extra = estimate - reservation.cents
    if extra <= 0:
        return
    try:
        _increment(reservation.spend_date, extra, 0)
    except Exception:
        _log.error("gemini_spend_reconciliation_failed extra_cents=%d", extra, exc_info=True)
        if reservation.protected:
            raise GeminiSpendProtectionError("gemini_spend_unavailable", _UNAVAILABLE) from None
    else:
        _log.warning("gemini_spend_reservation_exceeded extra_cents=%d", extra)
