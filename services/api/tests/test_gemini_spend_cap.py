"""Offline spend-cap regressions: concurrency, refusal, retries and usage accounting."""
from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException
from sqlalchemy import delete
from sqlalchemy.engine import make_url
from sqlmodel import Session

from app.core.config import get_settings
from app.services.gemini_clip_analyzer import analyze_clip_with_gemini as real_analyze
from app.core.database import create_db_tables, get_engine
from app.models import GeminiSpendDailyModel
from app.services import gemini_spend_cap as ledger
from app.services.gemini_spend_cap import (
    GeminiSpendProtectionError,
    check_daily_spend_cap,
    estimated_call_cost_cents,
    reconcile_gemini_usage,
    reserve_gemini_call,
)


@pytest.fixture(autouse=True)
def _ensure_spend_table(monkeypatch: pytest.MonkeyPatch, tmp_path):
    db = tmp_path / "spend_cap.db"
    postgres_url = os.environ.get("ONFLOW_SPEND_TEST_POSTGRES_URL")
    if postgres_url:
        url = make_url(postgres_url)
        if (url.get_backend_name() != "postgresql" or url.database != "onflow_spend_test"
                or url.host not in {"127.0.0.1", "localhost", "::1"}):
            pytest.fail("Use only a disposable, local PostgreSQL database named onflow_spend_test")
    monkeypatch.setenv("ONFLOW_ENV", "development")
    monkeypatch.setenv("ONFLOW_DATABASE_URL", postgres_url or f"sqlite:///{db.as_posix()}")
    monkeypatch.setenv("ONFLOW_GEMINI_DAILY_SPEND_CAP_USD", "0")
    monkeypatch.setenv("ONFLOW_GEMINI_SPEND_RESERVATION_CENTS", "0")
    from app.core import database

    database.dispose_engine()
    get_settings.cache_clear()
    create_db_tables()
    if postgres_url:
        # Explicitly isolated, disposable CI DB only; never target a live ledger.
        with Session(get_engine()) as session:
            session.execute(delete(GeminiSpendDailyModel))
            session.commit()
    yield
    database.dispose_engine()
    get_settings.cache_clear()


def _cap(monkeypatch, value: str) -> None:
    monkeypatch.setenv("ONFLOW_GEMINI_DAILY_SPEND_CAP_USD", value)
    get_settings.cache_clear()


def _totals(date=None):
    with Session(get_engine()) as session:
        row = session.get(GeminiSpendDailyModel, date or ledger._today_utc())
        return (row.spend_usd_cents, row.job_count) if row else (0, 0)


@pytest.mark.parametrize("returned_date, expected", [("2026-01-01", True), (None, False)])
def test_upsert_admission_uses_returned_row_not_driver_rowcount(monkeypatch, returned_date, expected) -> None:
    # PostgreSQL drivers may not report a reliable rowcount for an INSERT/upsert.
    # A conditional UPSERT returns an actual row only when it inserted or updated.
    session = MagicMock()
    result = session.execute.return_value
    result.rowcount = -1
    result.scalar_one_or_none.return_value = returned_date
    context = MagicMock()
    context.__enter__.return_value = session
    monkeypatch.setattr(ledger, "Session", lambda engine: context)
    assert ledger._increment("2026-01-01", 8, 1, cap=80) is expected
    assert "RETURNING" in str(session.execute.call_args.args[0]).upper()
    result.scalar_one_or_none.assert_called_once_with()
    session.commit.assert_called_once_with()


def test_cap_disabled_and_attempts_still_recorded() -> None:
    check_daily_spend_cap()
    reserve_gemini_call("gemini-2.5-flash-lite")
    assert _totals() == (8, 1)


def test_check_blocks_when_at_cap(monkeypatch) -> None:
    _cap(monkeypatch, "0.20")
    reserve_gemini_call("gemini-2.5-flash")
    with pytest.raises(HTTPException) as exc:
        check_daily_spend_cap()
    assert exc.value.status_code == 429
    assert "paused" in exc.value.detail.lower()


def test_headroom_smaller_than_next_call_refuses(monkeypatch) -> None:
    _cap(monkeypatch, "0.25")
    reserve_gemini_call("gemini-2.5-flash")
    with pytest.raises(GeminiSpendProtectionError, match="gemini_spend_limit"):
        reserve_gemini_call("gemini-2.5-flash-lite")
    assert _totals() == (20, 1)


def test_first_insert_cannot_exceed_cap(monkeypatch) -> None:
    _cap(monkeypatch, "0.079")
    with pytest.raises(GeminiSpendProtectionError, match="gemini_spend_limit"):
        reserve_gemini_call("gemini-2.5-flash-lite")
    assert _totals() == (0, 0)


def test_positive_subcent_budget_is_not_disabled(monkeypatch) -> None:
    _cap(monkeypatch, "0.001")
    with pytest.raises(GeminiSpendProtectionError, match="gemini_spend_limit"):
        reserve_gemini_call("gemini-2.5-flash-lite")
    assert _totals() == (0, 0)


@pytest.mark.parametrize("value", ["-1", "nan", "inf"])
def test_invalid_cap_rejected(monkeypatch, value) -> None:
    _cap(monkeypatch, value)
    with pytest.raises(ValueError):
        get_settings()


def test_concurrent_attempts_cannot_overbook_or_lose_increments(monkeypatch) -> None:
    # The row starts absent, exercising concurrent insert AND subsequent updates.
    _cap(monkeypatch, "0.80")
    cfg = get_settings()

    def attempt(_):
        try:
            return reserve_gemini_call("gemini-2.5-flash-lite", settings=cfg) is not None
        except GeminiSpendProtectionError as exc:
            assert exc.reason == "gemini_spend_limit"
            return False

    with ThreadPoolExecutor(max_workers=16) as pool:
        accepted = list(pool.map(attempt, range(40)))
    assert sum(accepted) == 10
    assert _totals() == (80, 10)


def test_disabled_ledger_concurrency_still_atomic() -> None:
    cfg = get_settings()
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda _: reserve_gemini_call("gemini-2.5-flash-lite", settings=cfg), range(24)))
    assert _totals() == (192, 24)


def test_unknown_model_refuses_protected_unless_operator_sets_allowance(monkeypatch) -> None:
    assert estimated_call_cost_cents("unknown-model") == 20
    _cap(monkeypatch, "1")
    with pytest.raises(GeminiSpendProtectionError, match="gemini_spend_unavailable"):
        reserve_gemini_call("unknown-model")
    monkeypatch.setenv("ONFLOW_GEMINI_SPEND_RESERVATION_CENTS", "30")
    get_settings.cache_clear()
    reserve_gemini_call("unknown-model")
    assert _totals() == (30, 1)


def test_ledger_failure_fails_closed_with_cap(monkeypatch) -> None:
    _cap(monkeypatch, "1")
    def broken():
        raise OSError("db unavailable")
    monkeypatch.setattr(ledger, "get_engine", broken)
    with pytest.raises(GeminiSpendProtectionError, match="gemini_spend_unavailable"):
        reserve_gemini_call("gemini-2.5-flash")
    with pytest.raises(HTTPException) as exc:
        check_daily_spend_cap()
    assert exc.value.status_code == 503
    _cap(monkeypatch, "0")
    assert reserve_gemini_call("gemini-2.5-flash") is None


def test_reconciliation_keeps_reservation_for_missing_or_low_usage() -> None:
    reservation = reserve_gemini_call("gemini-2.5-flash-lite")
    reconcile_gemini_usage(reservation, SimpleNamespace(usage_metadata=None))
    assert _totals() == (8, 1)
    usage = SimpleNamespace(prompt_token_count=1000, candidates_token_count=100)
    reconcile_gemini_usage(reservation, SimpleNamespace(usage_metadata=usage))
    assert _totals() == (8, 1)


def test_reconciliation_adds_usage_overage_to_original_day(monkeypatch) -> None:
    _cap(monkeypatch, "0.20")
    monkeypatch.setattr(ledger, "_today_utc", lambda: "2026-01-01")
    reservation = reserve_gemini_call("gemini-2.5-flash-lite")
    monkeypatch.setattr(ledger, "_today_utc", lambda: "2026-01-02")
    usage = SimpleNamespace(prompt_token_count=10000, candidates_token_count=10000, thoughts_token_count=11000)
    reconcile_gemini_usage(reservation, SimpleNamespace(usage_metadata=usage))
    assert _totals("2026-01-01") == (22, 1)
    assert _totals("2026-01-02") == (0, 0)
    reserve_gemini_call("gemini-2.5-flash-lite")
    assert _totals("2026-01-02") == (8, 1)


@pytest.mark.asyncio
async def test_analyzer_reserves_before_generation_and_counts_retry(monkeypatch, tmp_path) -> None:
    from app.services.gemini_clip_analyzer import _generate_once
    from app.services.gemini_prompt import GeminiPromptPack

    _cap(monkeypatch, "0.40")
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"offline stub")
    calls = 0

    async def generate(**kwargs):
        nonlocal calls
        calls += 1
        # Proves commit occurs before reaching the provider operation.
        assert _totals() == (calls * 20, calls)
        raise OSError("provider failed")

    client = SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=generate)))
    pack = GeminiPromptPack(system_prompt="system", user_prompt="user", response_schema_hint="")
    async def attempt():
        return await _generate_once(client=client, model="gemini-2.5-flash", file_path=str(clip),
                                    pack=pack, temperature=0, max_output_tokens=100, job_id="test")
    for _ in range(2):
        with pytest.raises(OSError):
            await attempt()
    with pytest.raises(GeminiSpendProtectionError, match="gemini_spend_limit"):
        await attempt()
    assert calls == 2
    assert _totals() == (40, 2)


@pytest.mark.asyncio
async def test_enrichment_retry_reserves_each_attempt_and_stops_on_budget(monkeypatch, tmp_path) -> None:
    from app.services import gemini_reviewer

    _cap(monkeypatch, "0.20")
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"offline stub")
    generate = AsyncMock(side_effect=OSError("provider failed"))
    client = SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=generate)))
    monkeypatch.setattr(gemini_reviewer.genai, "Client", lambda **kwargs: client)
    original_ceiling = gemini_reviewer._call_with_ceiling

    async def fast_ceiling(operation, **kwargs):
        return await original_ceiling(operation, backoff_base_seconds=0, **kwargs)
    monkeypatch.setattr(gemini_reviewer, "_call_with_ceiling", fast_ceiling)
    reviewer = gemini_reviewer.GeminiReviewer("fake-key", model="gemini-2.5-flash")
    with pytest.raises(GeminiSpendProtectionError, match="gemini_spend_limit"):
        await reviewer.enrich(file_path=str(clip), clip_label="offline")
    assert generate.await_count == 1
    assert _totals() == (20, 1)


@pytest.mark.asyncio
async def test_main_pipeline_parse_retry_cannot_escape_budget(monkeypatch, tmp_path) -> None:
    from app.services import gemini_clip_analyzer
    from app.services.gemini_prompt import ClipAnalysisMetadata
    from google.genai import types

    _cap(monkeypatch, "0.20")
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"offline stub")
    response = types.GenerateContentResponse(candidates=[types.Candidate(
        content=types.Content(parts=[types.Part.from_text(text="this is not JSON")]),
    )])
    generate = AsyncMock(return_value=response)
    client = SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=generate)))
    monkeypatch.setattr(gemini_clip_analyzer.genai, "Client", lambda **kwargs: client)
    cfg = get_settings().model_copy(update={"gemini_api_key": "fake-key"})
    with pytest.raises(GeminiSpendProtectionError, match="gemini_spend_limit"):
        await real_analyze(str(clip), ClipAnalysisMetadata.all_unknown(), settings=cfg)
    assert generate.await_count == 1
    assert _totals() == (20, 1)
