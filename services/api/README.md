# OnFlow API (`services/api`)

FastAPI backend for the launch client in this repo. Copied from the working Onflow Demo tree, then extended with skater personalization (`GET`/`PATCH /api/v1/account/skater-profile`).

## Local run (Windows)

From this directory:

```powershell
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

`GET http://127.0.0.1:8000/health` should return 200.

Point the Expo client at that origin (repo-root `.env`):

```
EXPO_PUBLIC_API_URL=http://127.0.0.1:8000
```

On a physical iPhone, use your machine's LAN IP instead of `127.0.0.1`, and set Cloudflare R2 (`ONFLOW_S3_*`) so initiate-upload is not a `local://` URL.

Empty `ONFLOW_JWT_SECRET` in development allows unsigned `dev:{user_id}` tokens and `POST /api/v1/auth/session`. Production/staging require JWT, Redis, and R2.

Without `ONFLOW_GEMINI_API_KEY`, clip jobs can complete as `provider_unavailable`. That is honest, not a fake review.

## Schema

Local SQLite creates tables on boot (`create_db_tables`). Production/staging skip that — Alembic owns schema:

```powershell
python -m alembic upgrade head
```

Latest personalization revision: `20260908_skater_profiles`.

## Tests

From repo root (matches CI):

```powershell
npm run api:test
```

From this directory:

```powershell
python -m pytest tests/test_skater_profile.py -q
python -m pytest tests -q
```

GitHub Actions runs `python -m pytest tests -q` on every push/PR (job `api`). Live Gemini (`test_gemini_integration.py`) and token regression (`tests/regression/`) skip unless you set `ONFLOW_GEMINI_API_KEY` / `GEMINI_REGRESSION_ENABLED=1`.

The full suite is large (OpenCV). Run a named file unless you mean to wait.

## Deploy

Railway reads `railway.toml` (API) and `railway.worker.toml` (ARQ worker) at the **repo root**. Pre-deploy runs `python3.12 -m alembic upgrade head`. Set env on both services; a repo `.env` does not change Railway.


### Daily Gemini attempt budget

`ONFLOW_GEMINI_DAILY_SPEND_CAP_USD` defaults to `0` (disabled) for backward compatibility.
This is an estimated per-UTC-day budget, not an exact provider invoice cap. Before paid launch:
choose an explicit positive budget based on measured usage, set it identically on the API and
worker, and deploy both together. The existing `gemini_spend_daily` migration must already be
applied; no schema migration is needed for atomic reservations. Retain existing ledger totals.
`job_count` now counts admitted generation attempts (including failed attempts, retries and
Pro enrichment), not successful jobs; old rows used successful calls, so today's mixed total may
understate exposure during rollout. At UTC midnight the next day's ledger begins fresh.

Each paid generation commits its reservation first using an atomic conditional upsert; if the
next attempt would exceed the budget it is skipped, and a ledger/unknown-model error blocks
configured-cap generation. The early upload gate returns 429 at the cap (503 if the ledger
cannot be read); already queued jobs may finish with technical video checks only, with quota
released by the degraded-result path. Optional enrichment can be skipped without failing the
primary review. Cache hits do not incur a generation reservation. SDK automatic retries are
disabled; application retries each require their own reservation. With the cap disabled,
ledger writes are best effort.

Existing conservative per-attempt estimates are 8 cents for Flash-Lite and 20 cents for Flash;
configure `ONFLOW_GEMINI_SPEND_RESERVATION_CENTS` to increase these allowances or explicitly
budget a new model. Recheck rate assumptions whenever model routing, video sampling, or generation
limits change. Usage metadata when present can only increase the reserved estimate (planning
ceilings of $1 per million input tokens and $10 per million generated tokens including reasoning);
no estimates are refunded for timeouts, failures, missing metadata or cheaper token counts. A
single unexpectedly expensive operation can exceed its reservation. Confirm measured costs,
set provider-side usage quotas and billing alerts, and monitor reconciliation errors. Exact
invoice reconciliation and provider-side cost enforcement are outside this application ledger.
