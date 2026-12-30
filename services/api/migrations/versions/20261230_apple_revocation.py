"""Keep encrypted revocation work independent of deleted account identifiers."""
import sqlalchemy as sa
from alembic import op

revision = "20261230_apple_revocation"
down_revision = "20261230_rc_identity_unique"
branch_labels = None
depends_on = None
TABLE = "pending_apple_revocations"


def upgrade() -> None:
    if not sa.inspect(op.get_bind()).has_table(TABLE):
        op.create_table(
            TABLE,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("encrypted_token", sa.Text(), nullable=False),
            sa.Column("attempts", sa.Integer(), nullable=False),
            sa.Column("next_attempt_at", sa.DateTime(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
        )
        op.create_index("ix_pending_apple_revocations_next_attempt_at", TABLE, ["next_attempt_at"])


def downgrade() -> None:
    if op.get_bind().execute(sa.text("SELECT 1 FROM pending_apple_revocations LIMIT 1")).first():
        raise RuntimeError("Drain Apple revocations before downgrade")
    op.drop_table(TABLE)
