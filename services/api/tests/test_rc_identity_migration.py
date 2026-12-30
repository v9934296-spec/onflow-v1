"""Exercise the unique binding migration with pre-existing databases.

Set ONFLOW_MIGRATION_TEST_POSTGRES_URL to a disposable PostgreSQL test database
to run the same checks against PostgreSQL. Every test creates its own random
schema, works only inside that schema, and rolls back the transaction.
"""
from importlib import import_module
import os
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError

_migration = import_module("migrations.versions.20261230_rc_identity_unique")


@pytest.fixture(params=["sqlite", "postgresql"])
def migration_conn(request):
    if request.param == "sqlite":
        url = "sqlite://"
    else:
        url = os.getenv("ONFLOW_MIGRATION_TEST_POSTGRES_URL")
        if not url:
            pytest.skip("Set isolated ONFLOW_MIGRATION_TEST_POSTGRES_URL to verify PostgreSQL")
        if not url.startswith(("postgresql://", "postgresql+")):
            pytest.fail("ONFLOW_MIGRATION_TEST_POSTGRES_URL must be a PostgreSQL URL")
    engine = create_engine(url)
    try:
        with engine.connect() as conn:
            transaction = conn.begin()
            try:
                if request.param == "postgresql":
                    # An isolated, unguessable schema and schema-only search path
                    # protect existing tables even if a database has other users.
                    schema = "onflow_rc_test_" + uuid4().hex
                    conn.execute(text(f'CREATE SCHEMA "{schema}"'))
                    conn.execute(text(f'SET LOCAL search_path TO "{schema}"'))
                yield conn
            finally:
                if transaction.is_active:
                    transaction.rollback()
    finally:
        engine.dispose()


def _seed(conn, rows):
    conn.execute(text("CREATE TABLE users (id VARCHAR(64) PRIMARY KEY, rc_customer_id VARCHAR(128))"))
    conn.execute(text("INSERT INTO users (id, rc_customer_id) VALUES (:id, :rc)"),
                 [{"id": uid, "rc": rc} for uid, rc in rows])


@pytest.mark.parametrize(("rows", "reason"), [
    ([("first", "legacy"), ("second", "legacy")], "Duplicate"),
    ([("first", "second"), ("second", None)], "Cross-account"),
])
def test_migration_conflict_stops_without_changing_rows(migration_conn, rows, reason):
    conn = migration_conn
    _seed(conn, rows)
    with Operations.context(MigrationContext.configure(conn)):
        with pytest.raises(RuntimeError, match=reason):
            _migration.upgrade()
    assert conn.execute(text("SELECT id, rc_customer_id FROM users ORDER BY id")).all() == rows
    assert not inspect(conn).get_indexes("users")


def test_migration_preserves_unique_legacy_ids_and_guards_future_writes(migration_conn):
    conn = migration_conn
    rows = [("first", "legacy"), ("second", None), ("third", None)]
    _seed(conn, rows)
    with Operations.context(MigrationContext.configure(conn)):
        _migration.upgrade()
        _migration.upgrade()  # idempotent on a local bootstrap
    assert conn.execute(text("SELECT id, rc_customer_id FROM users ORDER BY id")).all() == rows
    assert any(i["name"] == "ix_users_rc_customer_id" and i["unique"]
               for i in inspect(conn).get_indexes("users"))
    with pytest.raises(IntegrityError):
        with conn.begin_nested():  # PostgreSQL requires a rollback after a constraint failure.
            conn.execute(text("UPDATE users SET rc_customer_id='legacy' WHERE id='second'"))
    with Operations.context(MigrationContext.configure(conn)):
        _migration.downgrade()
    assert not inspect(conn).get_indexes("users")
