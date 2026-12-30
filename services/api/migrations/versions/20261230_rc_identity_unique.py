"""Make RevenueCat account bindings unique without silently changing existing data."""

from alembic import op
import sqlalchemy as sa

revision = "20261230_rc_identity_unique"
down_revision = "20261220_clip_direction"
branch_labels = None
depends_on = None

_INDEX = "ix_users_rc_customer_id"


def upgrade() -> None:
    conn = op.get_bind()
    # The old API accepted any unclaimed RC ID. Reassigning a legacy duplicate
    # could transfer paid access to the wrong person. Stop before an index DDL
    # or any data changes and require operator reconciliation.
    if conn.execute(sa.text("""
        SELECT 1 FROM users WHERE rc_customer_id IS NOT NULL
        GROUP BY rc_customer_id HAVING COUNT(*) > 1 LIMIT 1
    """)).first():
        raise RuntimeError("Duplicate RevenueCat customer IDs: reconcile ownership before migration")
    if conn.execute(sa.text("""
        SELECT 1 FROM users AS claimant
        JOIN users AS owner ON claimant.rc_customer_id = owner.id
        WHERE claimant.id <> owner.id LIMIT 1
    """)).first():
        raise RuntimeError("Cross-account RevenueCat customer ID: reconcile ownership before migration")
    indexes = sa.inspect(conn).get_indexes("users")
    existing = next((index for index in indexes if index["name"] == _INDEX), None)
    if existing is None:
        op.create_index(_INDEX, "users", ["rc_customer_id"], unique=True)
    elif not existing["unique"] or existing["column_names"] != ["rc_customer_id"]:
        raise RuntimeError("Unexpected RevenueCat customer ID index; reconcile schema before migration")


def downgrade() -> None:
    op.drop_index(_INDEX, table_name="users")
