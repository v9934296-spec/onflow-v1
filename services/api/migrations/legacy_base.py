"""Frozen definitions for tables that predate the Alembic chain."""

import sqlalchemy as sa
from alembic import op


def create_legacy_base() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("email", sa.String(length=256), nullable=False),
        sa.Column("tier", sa.String(length=16), nullable=False),
        sa.Column("trial_started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("trial_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("subscription_status", sa.String(length=32), nullable=False),
        sa.Column("subscription_product_id", sa.String(length=128), nullable=True),
        sa.Column("rc_app_user_id", sa.String(length=128), nullable=True),
        sa.Column("reup_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("rc_customer_id", sa.String(length=128), nullable=True),
        sa.Column("bonus_analyses", sa.Integer(), nullable=False),
        sa.Column("auth_provider", sa.String(length=32), nullable=True),
        sa.Column("google_sub", sa.String(length=128), nullable=True),
        sa.Column("apple_sub", sa.String(length=128), nullable=True),
        sa.Column("email_verified", sa.Boolean(), nullable=False),
        sa.Column("bonus_analyses_granted", sa.Integer(), nullable=False),
        sa.Column("bonus_analyses_used", sa.Integer(), nullable=False),
        sa.Column("profile_image_url", sa.String(length=400000), nullable=True),
        sa.Column("clip_retention_consent", sa.Boolean(), nullable=False),
        sa.Column(
            "clip_retention_consent_at", sa.DateTime(timezone=True), nullable=True
        ),
        sa.Column("consent_granted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("consent_copy_version", sa.String(length=32), nullable=True),
        sa.Column("consent_source", sa.String(length=32), nullable=True),
        sa.Column("pending_deletion_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("hard_deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("deletion_source", sa.String(length=32), nullable=True),
        sa.Column("tokens_invalidated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("is_admin", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_users_apple_sub"), "users", ["apple_sub"], unique=True)
    op.create_index(op.f("ix_users_email"), "users", ["email"], unique=False)
    op.create_index(op.f("ix_users_google_sub"), "users", ["google_sub"], unique=True)
    op.create_table(
        "clip_jobs",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("input_reference", sa.String(), nullable=False),
        sa.Column("failure_reason", sa.String(), nullable=True),
        sa.Column("result_json_text", sa.Text(), nullable=True),
        sa.Column("clip_label", sa.String(), nullable=False),
        sa.Column("tier", sa.String(), nullable=False),
        sa.Column("quota_source", sa.String(), nullable=True),
        sa.Column("metadata_json", sa.Text(), nullable=True),
        sa.Column("claim_token", sa.String(length=64), nullable=True),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lease_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("attempt_number", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_clip_jobs_status"), "clip_jobs", ["status"], unique=False)
    op.create_index(
        op.f("ix_clip_jobs_user_id"), "clip_jobs", ["user_id"], unique=False
    )
    op.create_table(
        "trick_stats",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("job_id", sa.String(), nullable=False),
        sa.Column("trick_name", sa.String(), nullable=False),
        sa.Column("stance", sa.String(), nullable=False),
        sa.Column("obstacle", sa.String(), nullable=False),
        sa.Column("landed", sa.String(), nullable=True),
        sa.Column("review_readiness", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("primary_issue_key", sa.String(), nullable=True),
        sa.Column("primary_issue_label", sa.String(), nullable=True),
        sa.Column("best_cue", sa.String(), nullable=True),
        sa.Column("best_drill", sa.String(), nullable=True),
        sa.Column("review_method", sa.String(), nullable=False),
        sa.Column("gemini_used", sa.Boolean(), nullable=False),
        sa.Column("session_id", sa.String(), nullable=True),
        sa.Column("technical_limit_summary", sa.String(), nullable=True),
        sa.Column("land_score", sa.Float(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_trick_stats_job_id"), "trick_stats", ["job_id"], unique=False
    )
    op.create_index(
        op.f("ix_trick_stats_trick_name"), "trick_stats", ["trick_name"], unique=False
    )
    op.create_index(
        op.f("ix_trick_stats_user_id"), "trick_stats", ["user_id"], unique=False
    )
    op.create_table(
        "milestones",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("milestone_key", sa.String(), nullable=False),
        sa.Column("trick_name", sa.String(), nullable=True),
        sa.Column("session_id", sa.String(), nullable=True),
        sa.Column("job_id", sa.String(), nullable=True),
        sa.Column("achieved_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_milestones_milestone_key"),
        "milestones",
        ["milestone_key"],
        unique=False,
    )
    op.create_index(
        op.f("ix_milestones_user_id"), "milestones", ["user_id"], unique=False
    )
    op.create_table(
        "custom_lines",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("line_name", sa.String(), nullable=False),
        sa.Column("trick_sequence_json", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_custom_lines_user_id"), "custom_lines", ["user_id"], unique=False
    )
    op.create_table(
        "line_attempts",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("line_id", sa.String(), nullable=False),
        sa.Column("job_id", sa.String(), nullable=False),
        sa.Column("landed", sa.String(), nullable=True),
        sa.Column("session_id", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_line_attempts_job_id"), "line_attempts", ["job_id"], unique=False
    )
    op.create_index(
        op.f("ix_line_attempts_line_id"), "line_attempts", ["line_id"], unique=False
    )
    op.create_index(
        op.f("ix_line_attempts_user_id"), "line_attempts", ["user_id"], unique=False
    )
    op.create_table(
        "sessions",
        sa.Column("token", sa.String(length=128), nullable=False),
        sa.Column("user_id", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("token"),
    )
    op.create_index(op.f("ix_sessions_user_id"), "sessions", ["user_id"], unique=False)
    op.create_table(
        "beta_feedback",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(length=64), nullable=True),
        sa.Column("job_id", sa.String(length=64), nullable=True),
        sa.Column("useful", sa.Boolean(), nullable=True),
        sa.Column("accurate", sa.Boolean(), nullable=True),
        sa.Column("issue_kind", sa.String(length=64), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("client_kind", sa.String(length=32), nullable=True),
        sa.Column("coaching_helped_next_try", sa.Boolean(), nullable=True),
        sa.Column("coaching_too_generic", sa.Boolean(), nullable=True),
        sa.Column("coaching_wrong_read", sa.Boolean(), nullable=True),
        sa.Column("best_cue_clear", sa.Boolean(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_beta_feedback_job_id"), "beta_feedback", ["job_id"], unique=False
    )
    op.create_index(
        op.f("ix_beta_feedback_user_id"), "beta_feedback", ["user_id"], unique=False
    )
    op.create_table(
        "rc_webhook_dedup",
        sa.Column("event_id", sa.String(length=256), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("event_id"),
    )
    op.create_table(
        "client_funnel_events",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(length=64), nullable=False),
        sa.Column("kind", sa.String(length=64), nullable=False),
        sa.Column("job_id", sa.String(length=80), nullable=True),
        sa.Column("share_target", sa.String(length=32), nullable=True),
        sa.Column("error_detail", sa.Text(), nullable=True),
        sa.Column("ref_source", sa.String(length=32), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_client_funnel_events_kind"),
        "client_funnel_events",
        ["kind"],
        unique=False,
    )
    op.create_index(
        op.f("ix_client_funnel_events_user_id"),
        "client_funnel_events",
        ["user_id"],
        unique=False,
    )
