"""Optional direction selected alongside stance. Existing clips keep null."""
import sqlalchemy as sa
from alembic import op

revision = "20261220_clip_direction"
down_revision = "20261220_media_cleanup"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if "direction" not in {c["name"] for c in sa.inspect(op.get_bind()).get_columns("clips")}:
        op.add_column("clips", sa.Column("direction", sa.String(16), nullable=True))


def downgrade() -> None:
    if op.get_bind().execute(sa.text("SELECT 1 FROM clips WHERE direction IS NOT NULL LIMIT 1")).first():
        raise RuntimeError("Preserve recorded direction data before downgrade")
    op.drop_column("clips", "direction")
