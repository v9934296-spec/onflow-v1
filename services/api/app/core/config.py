import os
from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.core.gemini_config import GeminiNotConfiguredError, get_gemini_api_key

_API_DIR = Path(__file__).resolve().parent.parent.parent

# Conventional S3 variable names accepted when the ONFLOW_S3_* name is unset.
# Production Railway stores the R2 credentials under these names (some saved
# with a stray leading space), so keys are matched after stripping whitespace.
_S3_ENV_FALLBACKS: dict[str, str] = {
    "s3_bucket": "S3_BUCKET",
    "s3_endpoint": "S3_ENDPOINT",
    "s3_access_key": "S3_ACCESS_KEY_ID",
    "s3_secret_key": "S3_SECRET_ACCESS_KEY",
}


def _env_by_stripped_name(name: str) -> str:
    for key, value in os.environ.items():
        if key.strip() == name:
            return (value or "").strip()
    return ""


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_API_DIR / ".env",
        env_file_encoding="utf-8",
        env_prefix="ONFLOW_",
        extra="ignore",
        # A failed production check must never echo secret values into logs.
        hide_input_in_errors=True,
    )

    cors_origins: str = ""  # must be set via ONFLOW_CORS_ORIGINS in production; empty = deny all non-local
    upload_dir: str = "data/uploads"
    # Clip retention for consented users (see app/services/clip_retention.py).
    retention_dir: str = "data/retained"
    # S3-compatible object storage for clip uploads (optional — falls back to local disk).
    s3_bucket: str = ""
    s3_endpoint: str = ""
    s3_access_key: str = ""
    s3_secret_key: str = ""
    # When > 0, completed jobs attach an S3 presigned GET ``video_playback_url`` (HTTPS) and skip
    # deleting the blob from object storage so the link stays valid until expiry / lifecycle rules.
    # 0 disables URL generation unless ``clip_retain_until_account_deletion`` is on, in which
    # case a 1-hour operational URL is minted and the blob is kept until the account is deleted.
    clip_playback_presigned_ttl_seconds: int = 0
    # Privacy policy: clips stay until the skater deletes the account. Default on so the
    # worker does not contradict that policy. Set false only for a measured storage rollback.
    clip_retain_until_account_deletion: bool = True
    # Redis for ARQ job queue + slowapi rate-limit storage. Required in production/staging.
    redis_url: str = ""
    # SQLite file for users, sessions, and beta feedback (always local).
    database_path: str = "data/onflow.db"
    force_job_failure: bool = False
    enable_dev_force_fail: bool = False

    # deployment: development | production (env var ONFLOW_ENV). Controls auth fail-closed rules.
    env: str = "development"

    # Database URL for clip jobs (Postgres in production). Empty = SQLite at database_path.
    database_url: str = ""

    # Auth (JWT / OAuth — see app/core/auth.py)
    jwt_secret: str = ""
    jwt_expiry_hours: int = 720  # 30 days
    # Comma-separated Google OAuth client IDs (web + iOS) for ID token verification.
    google_client_ids: str = ""
    # Apple Sign In bundle id (aud claim); Railway: ONFLOW_APPLE_BUNDLE_ID
    apple_bundle_id: str = "com.onflow.lite"
    # Separate server-side Sign in with Apple key and queue encryption key.
    apple_team_id: str = ""
    apple_key_id: str = ""
    apple_private_key: SecretStr = SecretStr("")
    apple_revocation_key: SecretStr = SecretStr("")

    # Comma-separated operator emails auto-promoted to users.is_admin on sign-in.
    # Required in production/staging; admin routes check users.is_admin (see app/deps/admin.py).
    admin_emails: str = ""
    sentry_dsn: str | None = None
    sentry_environment: str = "production"
    sentry_traces_sample_rate: float = 0.1

    # Free tier: max analyses per calendar month (enforced in clip submission).
    rate_limit_free: int = 3

    # --- Security / abuse throttles (NOT product quota; NOT Gemini tier or model routing) ---
    # Invite email session + claim: per client IP (slowapi).
    auth_rate_limit_per_minute: int = 5
    auth_rate_limit_per_hour: int = 20
    # Google / Apple token exchange: per client IP.
    oauth_rate_limit_per_minute: int = 10
    # Signed-in routes: per authenticated user id.
    feedback_rate_limit_per_minute: int = 10
    beta_event_rate_limit_per_minute: int = 60
    client_crash_rate_limit_per_minute: int = 20
    export_rate_limit_per_hour: int = 2
    delete_account_rate_limit_per_day: int = 1
    # Clip uploads: abuse ceiling (rolling windows in usage_limits + slowapi). Independent of
    # monthly free / bonus / Pro unlimited in clip_quota.py.
    clip_rate_limit_per_hour: int = 10
    clip_rate_limit_per_day: int = 30
    # Max jobs in pending+processing per user; 0 = disable concurrent guard.
    clip_concurrent_processing_limit_per_user: int = 3
    # Server-side hard ceiling on the actual uploaded clip size (bytes), verified at
    # complete-upload before quota is charged or analysis is enqueued. 0 = disabled.
    # Default 200 MiB is generous headroom for a short high-bitrate clip; tune via
    # ONFLOW_CLIP_MAX_UPLOAD_BYTES.
    clip_max_upload_bytes: int = 200 * 1024 * 1024
    # Abandon pending V1 uploads older than this many hours (no complete-upload).
    # Reaper runs on API startup (best-effort). Minimum effective value is 1 hour.
    clip_pending_reap_hours: int = 24
    # After a session ends, delayed uploads are accepted only when capture predates
    # ended_at and the complete/initiate happens within this many hours of ended_at.
    ended_session_upload_window_hours: int = 24
    # RevenueCat webhook: per IP, lenient; auth header remains mandatory in production.
    webhook_rate_limit_per_minute: int = 120

    # RevenueCat store product IDs (webhook + docs)
    rc_product_reup_pack: str = "onflow_reup_pack_399"
    rc_product_reup_6: str = "onflow_reup_6"
    rc_product_reup_12: str = "onflow_reup_12"
    rc_monthly_product_ids: str = "onflow_pro_monthly"
    rc_annual_product_ids: str = "onflow_pro_annual"
    # Comma-separated Store product IDs that grant Pro (lifetime / yearly / monthly).
    # Unknown products are acknowledged but do not change tier.
    rc_pro_product_ids: str = ""
    # Comma-separated legacy one-time pack IDs that grant +3 bonus (no Pro tier); preserves old credits via webhook.
    rc_legacy_bonus_product_ids: str = ""

    # RevenueCat webhook secret (from RC dashboard → Webhooks → Authorization header)
    rc_webhook_secret: str = ""

    # Launch switch (ONFLOW_ANALYSIS_PROVIDERS_ENABLED). Off: clip jobs never call
    # Gemini; they complete with OpenCV video checks only
    # (review_method=provider_disabled, readiness insufficient, quota released).
    # This is the single integration point for turning a review provider back on.
    analysis_providers_enabled: bool = False
    enable_motion_window: bool = False

    # Gemini — required for completed clip jobs when providers are enabled.
    # Tier selection is centralized in ``app.core.tiers.resolve_gemini_model_for_tier``.
    gemini_api_key: str = ""
    # Legacy single-model override (``ONFLOW_GEMINI_MODEL`` / bare ``GEMINI_MODEL``).
    # Prefer ``gemini_model_free`` / ``gemini_model_pro``; this is only used as a fallback
    # when a tier-specific model string is empty (see tiers.resolve_gemini_model_for_tier).
    gemini_model: str = "gemini-2.5-flash"
    gemini_timeout_seconds: float = 45.0
    gemini_max_retries: int = 1
    gemini_temperature: float = 0.2
    gemini_max_output_tokens: int = 2048
    gemini_model_free: str = "gemini-2.5-flash"
    gemini_model_pro: str = "gemini-2.5-flash"
    gemini_inline_max_bytes: int = 20 * 1024 * 1024
    # Daily estimated Gemini attempt budget (USD). 0 = explicitly disabled.
    gemini_daily_spend_cap_usd: float = Field(default=0.0, ge=0, allow_inf_nan=False)
    # Positive override may raise per-attempt allowances; required for unknown
    # model IDs when spend protection is enabled.
    gemini_spend_reservation_cents: int = Field(default=0, ge=0)

    # Legacy Twelve Labs settings are inert; no worker path invokes Pegasus.
    twelvelabs_api_key: str = ""
    twelvelabs_model: str = "pegasus1.5"
    twelvelabs_timeout_seconds: float = 90.0
    twelvelabs_max_retries: int = 1
    twelvelabs_max_output_tokens: int = 8192
    # Deprecated flag kept for older deployments; Gemini-only routing is unconditional.
    force_gemini_for_pro: bool = False

    # ARQ worker tuning. Bump arq_max_jobs as you add worker replicas / CPU.
    # ONFLOW_ARQ_MAX_JOBS, ONFLOW_ARQ_JOB_TIMEOUT.
    arq_max_jobs: int = 10
    arq_job_timeout: int = 300

    # SQLAlchemy connection pool (Postgres only; ignored for SQLite).
    # Tune in Railway env: ONFLOW_DB_POOL_SIZE, ONFLOW_DB_MAX_OVERFLOW, ONFLOW_DB_POOL_RECYCLE.
    db_pool_size: int = 10
    db_max_overflow: int = 5
    db_pool_recycle: int = 1800

    @model_validator(mode="after")
    def _s3_env_fallback(self) -> "Settings":
        for field, fallback in _S3_ENV_FALLBACKS.items():
            if not (getattr(self, field) or "").strip():
                object.__setattr__(self, field, _env_by_stripped_name(fallback))
        return self

    @model_validator(mode="after")
    def _gemini_env_fallback(self) -> "Settings":
        if not self.gemini_api_key:
            try:
                object.__setattr__(self, "gemini_api_key", get_gemini_api_key().strip())
            except GeminiNotConfiguredError:
                pass
        # Legacy bare env var overrides removed — use ONFLOW_GEMINI_* prefixed vars only.
        # If you previously relied on GEMINI_MODEL etc., rename them to ONFLOW_GEMINI_MODEL.
        return self

    @model_validator(mode="after")
    def _production_requires_jwt_secret(self) -> "Settings":
        if self.is_production_or_staging and not (self.jwt_secret or "").strip():
            raise ValueError(
                "ONFLOW_JWT_SECRET must be set when ONFLOW_ENV is "
                "production, prod, or staging."
            )
        if self.is_production and not (self.database_url or "").strip():
            # SQLite cannot handle concurrent writers across API workers + ARQ + webhooks;
            # fail-closed at startup rather than silently routing prod traffic to a file DB.
            raise ValueError(
                "ONFLOW_DATABASE_URL must be set when ONFLOW_ENV is production or prod. "
                "SQLite cannot handle concurrent writers across API workers and ARQ."
            )
        if self.is_production_or_staging and not (self.admin_emails or "").strip():
            raise ValueError(
                "ONFLOW_ADMIN_EMAILS must be set when ONFLOW_ENV is "
                "production, prod, or staging."
            )
        if self.is_production_or_staging and not (self.rc_webhook_secret or "").strip():
            raise ValueError(
                "ONFLOW_RC_WEBHOOK_SECRET must be set when ONFLOW_ENV is "
                "production, prod, or staging."
            )
        if self.is_production_or_staging and not (self.rc_pro_product_ids or "").strip():
            raise ValueError(
                "ONFLOW_RC_PRO_PRODUCT_IDS must be set when ONFLOW_ENV is "
                "production, prod, or staging (comma-separated Store product IDs)."
            )
        if self.is_production_or_staging and (self.cors_origins or "").strip() == "*":
            raise ValueError(
                "ONFLOW_CORS_ORIGINS=* is not allowed when ONFLOW_ENV is "
                "production, prod, or staging. Set explicit origins."
            )
        if (self.admin_emails or "").strip():
            from app.core.admin import parse_admin_emails_strict

            parse_admin_emails_strict(self.admin_emails)
        if self.requires_distributed_rate_limits:
            redis_url = (self.redis_url or "").strip()
            if not redis_url:
                raise ValueError(
                    "ONFLOW_REDIS_URL must be set when ONFLOW_ENV is production, prod, or staging. "
                    "Distributed rate limits require Redis; in-memory slowapi storage is not allowed."
                )
            if not redis_url.startswith(("redis://", "rediss://")):
                raise ValueError(
                    "ONFLOW_REDIS_URL must be a redis:// or rediss:// URL in production/staging."
                )
            if self.analysis_providers_enabled and not (self.gemini_api_key or "").strip():
                raise ValueError(
                    "ONFLOW_GEMINI_API_KEY must be set when ONFLOW_ENV is "
                    "production, prod, or staging (Gemini analysis)."
                )
            if not self.s3_configured:
                raise ValueError(
                    "ONFLOW_S3_BUCKET, ONFLOW_S3_ENDPOINT, ONFLOW_S3_ACCESS_KEY, and "
                    "ONFLOW_S3_SECRET_KEY must be set when ONFLOW_ENV is production, "
                    "prod, or staging. Real-device uploads require object storage."
                )
        return self

    @property
    def is_production(self) -> bool:
        return (self.env or "").strip().lower() in {"production", "prod"}

    @property
    def is_production_or_staging(self) -> bool:
        """Deployed environments where auth/admin config must fail closed at startup."""
        return (self.env or "").strip().lower() in {"production", "prod", "staging"}

    @property
    def requires_distributed_rate_limits(self) -> bool:
        """Production/staging: slowapi + delete-account limits must use shared Redis."""
        return (self.env or "").strip().lower() in {"production", "prod", "staging"}

    @property
    def s3_configured(self) -> bool:
        return bool(
            (self.s3_bucket or "").strip()
            and (self.s3_endpoint or "").strip()
            and (self.s3_access_key or "").strip()
            and (self.s3_secret_key or "").strip()
        )

    @property
    def retention_dir_resolved(self) -> Path:
        raw = (self.retention_dir or "").strip() or "data/retained"
        p = Path(raw)
        if p.is_absolute():
            return p.resolve()
        return (_API_DIR / p).resolve()

    @property
    def gemini_model_resolved(self) -> str:
        """
        Default model when call sites do not pass an account tier — not the main routing path.

        Production clip jobs must use ``resolve_gemini_model_for_tier`` so free users get
        Flash-Lite and paid users get Flash. This property stays for backward-compatible
        callers that omit tier (``legacy`` ``gemini_model`` first, then free-tier model).
        """
        return (self.gemini_model or "").strip() or (self.gemini_model_free or "").strip()

    def get_database_url(self) -> str:
        """URL for clip job storage: explicit DATABASE_URL or SQLite file (dev only)."""
        raw = (self.database_url or "").strip()
        if raw:
            return raw
        if self.is_production:
            # The model_validator above should have caught this at construction —
            # this guard exists in case Settings was built before env was set.
            raise RuntimeError(
                "ONFLOW_DATABASE_URL is not set in production. "
                "SQLite cannot handle concurrent writers; configure Postgres."
            )
        db_path = (_API_DIR / self.database_path).resolve()
        db_path.parent.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{db_path.as_posix()}"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
