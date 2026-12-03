from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field


class CompiledColumn(BaseModel):
    """Compiled column definition inside a relational table."""

    name: str
    type: str
    primary_key: bool = False
    foreign_key: bool = False
    nullable: bool = True
    unique: bool = False
    references_table: str | None = None
    references_column: str | None = None
    on_delete: str = "RESTRICT"


class CompiledForeignKey(BaseModel):
    """Foreign key constraint metadata."""

    constraint_name: str
    column_name: str
    references_table: str
    references_column: str
    on_delete: str = "RESTRICT"


class CompiledTable(BaseModel):
    """Compiled relational table ready for DDL generation and sample insertion."""

    name: str
    is_junction: bool = False
    columns: list[CompiledColumn] = Field(default_factory=list)
    primary_keys: list[str] = Field(default_factory=list)
    foreign_keys: list[CompiledForeignKey] = Field(default_factory=list)
    unique_columns: list[str] = Field(default_factory=list)


class CompiledRelationship(BaseModel):
    """Relationship edge mapped to relational table columns."""

    name: str
    from_table: str
    from_column: str
    to_table: str
    to_column: str
    cardinality: Literal["1:1", "1:N", "N:1", "M:N"]


class CompiledSchemaPlan(BaseModel):
    """Complete deterministic compilation output stored server-side per preview."""

    project_id: str
    target_schema: str
    sql: str
    statements: list[str] = Field(default_factory=list)
    tables: list[CompiledTable] = Field(default_factory=list)
    relationships: list[CompiledRelationship] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class PreviewTableSummary(BaseModel):
    """Table summary returned in POST /api/schema/preview."""

    name: str
    columns: list[dict[str, Any]]


class SchemaPreviewResponse(BaseModel):
    """Response for POST /api/schema/preview."""

    status: Literal["preview_ready"] = "preview_ready"
    project_id: str
    preview_id: str
    target_schema: str
    sql: str
    tables: list[PreviewTableSummary]
    relationships: list[CompiledRelationship]
    warnings: list[str] = Field(default_factory=list)
    connection_id: str | None = None
    target_database: str | None = None
    sql_sha256: str | None = None


class VerificationCheckItem(BaseModel):
    """Single PostgreSQL verification probe result."""

    name: str
    status: Literal["passed", "failed", "skipped"]
    passed: bool | None = None
    message: str


class VerificationResult(BaseModel):
    """Structured database verification scorecard and detailed probe results."""

    table_creation: bool
    valid_inserts: bool
    duplicate_primary_key_blocked: bool
    invalid_foreign_key_blocked: bool | None = None
    null_primary_key_blocked: bool
    not_null_enforcement: bool
    junction_table_constraints: bool | None = None
    relationship_correctness: bool
    overall_status: Literal["passed", "failed"]
    checks: list[VerificationCheckItem] = Field(default_factory=list)


class TableResultColumn(BaseModel):
    """Introspected PostgreSQL column metadata."""

    name: str
    type: str
    primary_key: bool
    foreign_key: bool
    nullable: bool


class TableResult(BaseModel):
    """Introspected PostgreSQL table with sample rows."""

    name: str
    columns: list[TableResultColumn]
    sample_rows: list[dict[str, Any]] = Field(default_factory=list)


class ExecutionResultResponse(BaseModel):
    """Final structured result returned by execute-and-verify and project result."""

    status: Literal["completed"] = "completed"
    project_id: str
    preview_id: str
    schema_name: str
    target_schema: str
    sql_final: str
    tables: list[TableResult]
    relationships: list[CompiledRelationship]
    verification: VerificationResult
    executed_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    connection_id: str | None = None
    connection_name: str | None = None
    target_database: str | None = None


class SchemasListResponse(BaseModel):
    """Response for GET /api/schemas (matches frontend SchemasResponse contract)."""

    schemas: list[str]


class AIProviderInfo(BaseModel):
    """Non-sensitive active AI provider metadata exposed via GET /health."""

    orchestrator_mode: Literal["direct", "n8n"]
    vision_provider: Literal["gemini", "ollama"]
    vision_model: str
    reasoning_provider: Literal["gemini", "ollama"]
    reasoning_model: str


class HealthResponse(BaseModel):
    """Response for GET /health."""

    status: Literal["ok", "degraded"]
    service: str
    database: Literal["connected", "unavailable"]
    ai_key_configured: bool = False
    ai: AIProviderInfo | None = None


class ConnectionTestResponse(BaseModel):
    """Sanitized response for POST /api/connections/test."""

    status: Literal["connected", "failed"]
    message: str
    database_version: str | None = None
