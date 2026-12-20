"""Keep deletion work until the worker confirms object cleanup."""
import sqlalchemy as sa
from alembic import op

revision = "20261220_media_cleanup"
down_revision = "20261006_clips_stance"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if not sa.inspect(op.get_bind()).has_table("pending_media_cleanup"):
        op.create_table(
            "pending_media_cleanup",
            sa.Column("user_id", sa.String(64), primary_key=True),
            sa.Column("keys_json", sa.Text(), nullable=False),
            sa.Column("requested_at", sa.DateTime(), nullable=False),
        )


def downgrade() -> None:
    if op.get_bind().execute(sa.text("SELECT 1 FROM pending_media_cleanup LIMIT 1")).first():
        raise RuntimeError("Drain pending media cleanup before downgrade")
    op.drop_table("pending_media_cleanup")
