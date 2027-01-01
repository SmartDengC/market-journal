"""Drop unused Sina market quote config table."""
# ruff: noqa: I001

from alembic import op


revision = "0012_drop_market_quote_configs"
down_revision = "0011_normalize_trading_rule_text"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("DROP INDEX IF EXISTS market_quote_configs_enabled_sort_idx")
    op.execute("DROP INDEX IF EXISTS market_quote_configs_sina_symbol_uidx")
    op.execute("DROP TABLE IF EXISTS market_quote_configs")


def downgrade() -> None:
    op.execute(
        """
        CREATE TABLE market_quote_configs (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            display_name varchar(80) NOT NULL,
            market varchar(32) NOT NULL,
            sina_symbol varchar(80) NOT NULL,
            unit varchar(32) NOT NULL,
            sort_order integer NOT NULL DEFAULT 0,
            enabled boolean NOT NULL DEFAULT true,
            version integer NOT NULL DEFAULT 1,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX market_quote_configs_sina_symbol_uidx ON market_quote_configs (sina_symbol)"
    )
    op.execute(
        "CREATE INDEX market_quote_configs_enabled_sort_idx ON market_quote_configs (enabled, sort_order)"
    )
