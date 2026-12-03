"""Initial multi-user SaaS internal schema.

Revision ID: 0001_initial_saas_schema
Revises:
Create Date: 2026-12-03 17:15:00
"""
from __future__ import annotations

from alembic import context, op
import sqlalchemy as sa

from app.models.db_orm import INTERNAL_SCHEMA

revision = "0001_initial_saas_schema"
down_revision = None
branch_labels = None
depends_on = None


def _table_exists(inspector: sa.Inspector, table_name: str) -> bool:
    return inspector.has_table(table_name, schema=INTERNAL_SCHEMA)


def _index_exists(inspector: sa.Inspector, table_name: str, index_name: str) -> bool:
    indexes = inspector.get_indexes(table_name, schema=INTERNAL_SCHEMA)
    return any(idx.get("name") == index_name for idx in indexes)


def _create_index_if_missing(inspector: sa.Inspector, index_name: str, table_name: str, columns: list[str], unique: bool = False) -> None:
    if not _index_exists(inspector, table_name, index_name):
        op.create_index(index_name, table_name, columns, unique=unique, schema=INTERNAL_SCHEMA)


def upgrade() -> None:
    bind = op.get_bind()
    op.execute(sa.text(f'CREATE SCHEMA IF NOT EXISTS "{INTERNAL_SCHEMA}"'))
    inspector = sa.inspect(bind)

    if not _table_exists(inspector, "users"):
        op.create_table(
            "users",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("full_name", sa.String(length=120), nullable=False),
            sa.Column("email", sa.String(length=255), nullable=False),
            sa.Column("password_hash", sa.String(length=512), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("email"),
            schema=INTERNAL_SCHEMA,
        )
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_users_email", "users", ["email"], unique=True)

    if not _table_exists(inspector, "user_sessions"):
        op.create_table(
            "user_sessions",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("user_id", sa.String(length=36), nullable=False),
            sa.Column("family_id", sa.String(length=36), nullable=False),
            sa.Column("refresh_token_hash", sa.String(length=64), nullable=False),
            sa.Column("remember_me", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("user_agent", sa.String(length=512), nullable=True),
            sa.Column("ip_address", sa.String(length=64), nullable=True),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["user_id"], [f"{INTERNAL_SCHEMA}.users.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("refresh_token_hash"),
            schema=INTERNAL_SCHEMA,
        )
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_user_sessions_user_id", "user_sessions", ["user_id"])
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_user_sessions_family_id", "user_sessions", ["family_id"])

    if not _table_exists(inspector, "password_reset_tokens"):
        op.create_table(
            "password_reset_tokens",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("user_id", sa.String(length=36), nullable=False),
            sa.Column("token_hash", sa.String(length=64), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["user_id"], [f"{INTERNAL_SCHEMA}.users.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("token_hash"),
            schema=INTERNAL_SCHEMA,
        )
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_password_reset_tokens_user_id", "password_reset_tokens", ["user_id"])

    if not _table_exists(inspector, "database_connections"):
        op.create_table(
            "database_connections",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("user_id", sa.String(length=36), nullable=False),
            sa.Column("name", sa.String(length=120), nullable=False),
            sa.Column("host", sa.String(length=255), nullable=False),
            sa.Column("port", sa.Integer(), nullable=False, server_default=sa.text("5432")),
            sa.Column("database_name", sa.String(length=128), nullable=False),
            sa.Column("username", sa.String(length=128), nullable=False),
            sa.Column("encrypted_password", sa.Text(), nullable=False),
            sa.Column("encryption_key_id", sa.String(length=32), nullable=False, server_default="k1"),
            sa.Column("default_schema", sa.String(length=63), nullable=False, server_default="public"),
            sa.Column("ssl_mode", sa.String(length=32), nullable=False, server_default="require"),
            sa.Column("is_default", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("last_tested_status", sa.String(length=32), nullable=True),
            sa.Column("last_tested_version", sa.String(length=128), nullable=True),
            sa.Column("last_connected_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["user_id"], [f"{INTERNAL_SCHEMA}.users.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("user_id", "name", name="uq_db_conn_user_name"),
            schema=INTERNAL_SCHEMA,
        )
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_database_connections_user_id", "database_connections", ["user_id"])

    if not _table_exists(inspector, "projects"):
        op.create_table(
            "projects",
            sa.Column("id", sa.String(length=64), nullable=False),
            sa.Column("user_id", sa.String(length=36), nullable=False),
            sa.Column("connection_id", sa.String(length=36), nullable=True),
            sa.Column("name", sa.String(length=160), nullable=False),
            sa.Column("mode", sa.String(length=16), nullable=False, server_default="create"),
            sa.Column("target_schema", sa.String(length=63), nullable=False, server_default="public"),
            sa.Column("notes", sa.Text(), nullable=True),
            sa.Column("status", sa.String(length=32), nullable=False, server_default="draft"),
            sa.Column("approval_status", sa.String(length=32), nullable=False, server_default="pending"),
            sa.Column("execution_status", sa.String(length=32), nullable=False, server_default="not_run"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["user_id"], [f"{INTERNAL_SCHEMA}.users.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["connection_id"], [f"{INTERNAL_SCHEMA}.database_connections.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
            schema=INTERNAL_SCHEMA,
        )
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_projects_user_id", "projects", ["user_id"])
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_projects_connection_id", "projects", ["connection_id"])
    _create_index_if_missing(inspector, "ix_projects_user_updated", "projects", ["user_id", "updated_at"])

    if not _table_exists(inspector, "project_files"):
        op.create_table(
            "project_files",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("project_id", sa.String(length=64), nullable=False),
            sa.Column("user_id", sa.String(length=36), nullable=False),
            sa.Column("original_filename", sa.String(length=255), nullable=False),
            sa.Column("mime_type", sa.String(length=64), nullable=False),
            sa.Column("file_size_bytes", sa.Integer(), nullable=False),
            sa.Column("sha256_hash", sa.String(length=64), nullable=False),
            sa.Column("storage_path", sa.String(length=512), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["project_id"], [f"{INTERNAL_SCHEMA}.projects.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["user_id"], [f"{INTERNAL_SCHEMA}.users.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            schema=INTERNAL_SCHEMA,
        )
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_project_files_project_id", "project_files", ["project_id"])
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_project_files_user_id", "project_files", ["user_id"])

    if not _table_exists(inspector, "er_models"):
        op.create_table(
            "er_models",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("project_id", sa.String(length=64), nullable=False),
            sa.Column("user_id", sa.String(length=36), nullable=False),
            sa.Column("version", sa.Integer(), nullable=False, server_default=sa.text("1")),
            sa.Column("source_provider", sa.String(length=64), nullable=False, server_default="gemini"),
            sa.Column("er_model_json", sa.Text(), nullable=False),
            sa.Column("clarification_history_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("pending_questions_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("warnings_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("logs_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["project_id"], [f"{INTERNAL_SCHEMA}.projects.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["user_id"], [f"{INTERNAL_SCHEMA}.users.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            schema=INTERNAL_SCHEMA,
        )
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_er_models_project_id", "er_models", ["project_id"])
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_er_models_user_id", "er_models", ["user_id"])

    if not _table_exists(inspector, "sql_previews"):
        op.create_table(
            "sql_previews",
            sa.Column("preview_id", sa.String(length=128), nullable=False),
            sa.Column("project_id", sa.String(length=64), nullable=False),
            sa.Column("user_id", sa.String(length=36), nullable=False),
            sa.Column("connection_id", sa.String(length=36), nullable=True),
            sa.Column("target_database", sa.String(length=128), nullable=False, server_default=""),
            sa.Column("target_schema", sa.String(length=63), nullable=False),
            sa.Column("sql_text", sa.Text(), nullable=False),
            sa.Column("sql_sha256", sa.String(length=64), nullable=False),
            sa.Column("plan_json", sa.Text(), nullable=False),
            sa.Column("approved", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("approved_sql_sha256", sa.String(length=64), nullable=True),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["project_id"], [f"{INTERNAL_SCHEMA}.projects.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["user_id"], [f"{INTERNAL_SCHEMA}.users.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["connection_id"], [f"{INTERNAL_SCHEMA}.database_connections.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("preview_id"),
            schema=INTERNAL_SCHEMA,
        )
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_sql_previews_project_id", "sql_previews", ["project_id"])
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_sql_previews_user_id", "sql_previews", ["user_id"])

    if not _table_exists(inspector, "execution_records"):
        op.create_table(
            "execution_records",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("project_id", sa.String(length=64), nullable=False),
            sa.Column("user_id", sa.String(length=36), nullable=False),
            sa.Column("preview_id", sa.String(length=128), nullable=True),
            sa.Column("connection_id", sa.String(length=36), nullable=True),
            sa.Column("target_database", sa.String(length=128), nullable=False, server_default=""),
            sa.Column("target_schema", sa.String(length=63), nullable=False),
            sa.Column("sql_final", sa.Text(), nullable=False),
            sa.Column("status", sa.String(length=32), nullable=False),
            sa.Column("tables_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("relationships_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("verification_json", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("logs_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("error_message", sa.Text(), nullable=True),
            sa.Column("executed_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["project_id"], [f"{INTERNAL_SCHEMA}.projects.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["user_id"], [f"{INTERNAL_SCHEMA}.users.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["preview_id"], [f"{INTERNAL_SCHEMA}.sql_previews.preview_id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["connection_id"], [f"{INTERNAL_SCHEMA}.database_connections.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
            schema=INTERNAL_SCHEMA,
        )
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_execution_records_project_id", "execution_records", ["project_id"])
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_execution_records_user_id", "execution_records", ["user_id"])
    _create_index_if_missing(inspector, "ix_exec_records_project_executed", "execution_records", ["project_id", "executed_at"])

    if not _table_exists(inspector, "audit_logs"):
        op.create_table(
            "audit_logs",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("user_id", sa.String(length=36), nullable=True),
            sa.Column("action", sa.String(length=64), nullable=False),
            sa.Column("resource_type", sa.String(length=64), nullable=False),
            sa.Column("resource_id", sa.String(length=128), nullable=True),
            sa.Column("status", sa.String(length=32), nullable=False, server_default="success"),
            sa.Column("ip_address", sa.String(length=64), nullable=True),
            sa.Column("metadata_json", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["user_id"], [f"{INTERNAL_SCHEMA}.users.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
            schema=INTERNAL_SCHEMA,
        )
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_audit_logs_user_id", "audit_logs", ["user_id"])
    _create_index_if_missing(inspector, f"ix_{INTERNAL_SCHEMA}_audit_logs_action", "audit_logs", ["action"])


def downgrade() -> None:
    for table in [
        "audit_logs",
        "execution_records",
        "sql_previews",
        "er_models",
        "project_files",
        "projects",
        "database_connections",
        "password_reset_tokens",
        "user_sessions",
        "users",
    ]:
        op.execute(sa.text(f'DROP TABLE IF EXISTS "{INTERNAL_SCHEMA}"."{table}" CASCADE'))
