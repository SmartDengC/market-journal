from pathlib import Path

import pytest

from app.migration.legacy import BUSINESS_TABLE_NAMES, canonical_hash, validate_source_integrity

ROOT = Path(__file__).resolve().parents[1]


def test_business_ddl_contains_every_migrated_table() -> None:
    ddl = (ROOT / "sql/business_schema.sql").read_text(encoding="utf-8")
    for table in (*BUSINESS_TABLE_NAMES, "auth_sessions"):
        assert f"CREATE TABLE {table} (" in ddl
    assert "CREATE TABLE market_quote_configs (" not in ddl
    seed = (ROOT / "sql/business_seed.sql").read_text(encoding="utf-8")
    assert "market_quote_configs" not in seed
    assert "blob_url" not in ddl
    assert "object_key text NOT NULL" in ddl
    assert "CREATE TABLE trading_rules (" in ddl
    assert "comment text NOT NULL DEFAULT ''" in ddl
    assert "rule_type text NOT NULL DEFAULT ''" in ddl


def test_initial_migrations_use_revision_pinned_sql() -> None:
    initial = (ROOT / "alembic/versions/0001_initial.py").read_text(encoding="utf-8")
    memos = (ROOT / "alembic/versions/0002_memos.py").read_text(encoding="utf-8")
    assert ' / "sql" / "0001_business_schema.sql"' in initial
    assert 'with_name("0001_business_seed.sql")' in initial
    assert ' / "sql" / "0002_memory_schema.sql"' in memos
    assert ' / "sql" / "business_schema.sql"' not in initial
    assert ' / "sql" / "memory_schema.sql"' not in memos


def test_pinned_0001_sql_omits_later_objects() -> None:
    ddl = (ROOT / "alembic/sql/0001_business_schema.sql").read_text(encoding="utf-8")
    seed = (ROOT / "alembic/sql/0001_business_seed.sql").read_text(encoding="utf-8")
    for table in (
        "trade_executions",
        "market_quote_configs",
        "quant_strategies",
        "quant_backtests",
    ):
        assert f"CREATE TABLE {table} (" not in ddl
    assert "rule_type" not in ddl
    assert "comment text" not in ddl
    assert "market_quote_configs" not in seed


def test_pinned_0002_sql_omits_pinning() -> None:
    ddl = (ROOT / "alembic/sql/0002_memory_schema.sql").read_text(encoding="utf-8")
    assert "pinned_at" not in ddl
    assert "memos_owner_pinned_idx" not in ddl


def test_trading_rule_null_normalization_migration_exists() -> None:
    migration = (
        ROOT / "alembic/versions/0011_normalize_trading_rule_text.py"
    ).read_text(encoding="utf-8")
    assert "UPDATE trading_rules SET rule_type = '' WHERE rule_type IS NULL" in migration
    assert "ALTER TABLE trading_rules ALTER COLUMN rule_type SET NOT NULL" in migration


def test_drop_market_quote_configs_migration_exists() -> None:
    migration = (
        ROOT / "alembic/versions/0012_drop_market_quote_configs.py"
    ).read_text(encoding="utf-8")
    assert "DROP TABLE IF EXISTS market_quote_configs" in migration
    assert 'down_revision = "0011_normalize_trading_rule_text"' in migration


def test_seed_is_separate_and_idempotent() -> None:
    ddl = (ROOT / "sql/business_schema.sql").read_text(encoding="utf-8")
    seed = (ROOT / "sql/business_seed.sql").read_text(encoding="utf-8")
    assert "趋势突破" not in ddl
    assert "趋势突破" in seed
    assert "ON CONFLICT" in seed


def test_canonical_hash_is_order_independent() -> None:
    rows = [{"id": 2, "value": "b"}, {"id": 1, "value": "a"}]
    assert canonical_hash(rows, ("id", "value")) == canonical_hash(list(reversed(rows)), ("id", "value"))


def test_source_integrity_rejects_orphan_attachments() -> None:
    source = {
        "research_reviews": [],
        "trades": [],
        "daily_reviews": [],
        "trading_options": [],
        "trade_error_tags": [],
        "trading_settings": [],
        "import_batches": [],
    }
    attachments = [{"id": "attachment", "trade_id": "missing", "pathname": "legacy/path.png"}]
    with pytest.raises(RuntimeError, match="trade_attachments:attachment:trade_id"):
        validate_source_integrity(source, attachments)
