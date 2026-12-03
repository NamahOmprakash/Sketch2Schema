from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.core.security import validate_target_schema
from app.models.database_models import (
    CompiledRelationship,
    ExecutionResultResponse,
    PreviewTableSummary,
)
from app.models.er_model import ERModelInput
from app.services.ai_service import AIRuntimeOverride, ClarificationHistoryItem, ClarificationQuestion


class ProjectCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    mode: Literal["create", "update"] = Field(default="create")
    connection_id: str | None = Field(default=None, max_length=36)
    target_schema: str = Field(default="public", min_length=1, max_length=63)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("name")
    @classmethod
    def _clean_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Project name must not be empty.")
        return cleaned

    @field_validator("target_schema")
    @classmethod
    def _clean_schema(cls, v: str) -> str:
        return validate_target_schema(v)


class ProjectUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    mode: Literal["create", "update"] | None = None
    connection_id: str | None = Field(default=None, max_length=36)
    target_schema: str | None = Field(default=None, min_length=1, max_length=63)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("name")
    @classmethod
    def _clean_name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Project name must not be empty.")
        return cleaned

    @field_validator("target_schema")
    @classmethod
    def _clean_schema(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return validate_target_schema(v)


class ClarificationSubmitRequest(BaseModel):
    answers: dict[str, str] = Field(default_factory=dict)
    ai_config: AIRuntimeOverride | None = None


class ProjectERModelUpdateRequest(BaseModel):
    er_model: ERModelInput


class ProjectPreviewRequest(BaseModel):
    target_schema: str | None = Field(default=None, min_length=1, max_length=63)
    connection_id: str | None = Field(default=None, max_length=36)

    @field_validator("target_schema")
    @classmethod
    def _clean_schema(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return validate_target_schema(v)


class ProjectApproveRequest(BaseModel):
    preview_id: str = Field(..., min_length=1, max_length=128)
    sql_sha256: str | None = Field(default=None, max_length=64)


class ProjectExecuteRequest(BaseModel):
    preview_id: str = Field(..., min_length=1, max_length=128)
    approved: bool = Field(default=False)
    connection_id: str | None = Field(default=None, max_length=36)


class ProjectFileSummary(BaseModel):
    id: str
    original_filename: str
    mime_type: str
    file_size_bytes: int
    sha256_hash: str
    created_at: datetime


class ERModelStateSummary(BaseModel):
    version: int
    source_provider: str
    er_model: ERModelInput
    clarification_history: list[ClarificationHistoryItem] = Field(default_factory=list)
    pending_questions: list[ClarificationQuestion] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    logs: list[str] = Field(default_factory=list)
    updated_at: datetime


class SqlPreviewSummary(BaseModel):
    preview_id: str
    project_id: str
    connection_id: str | None = None
    target_database: str
    target_schema: str
    sql: str
    sql_sha256: str
    approved: bool
    approved_at: datetime | None = None
    expires_at: datetime
    tables: list[PreviewTableSummary]
    relationships: list[CompiledRelationship]
    warnings: list[str] = Field(default_factory=list)


class ProjectSummary(BaseModel):
    id: str
    name: str
    mode: str
    connection_id: str | None = None
    connection_name: str | None = None
    target_database: str | None = None
    target_schema: str
    notes: str | None = None
    status: str
    approval_status: str
    execution_status: str
    created_at: datetime
    updated_at: datetime


class ProjectDetailResponse(BaseModel):
    project: ProjectSummary
    file: ProjectFileSummary | None = None
    er_model_state: ERModelStateSummary | None = None
    latest_preview: SqlPreviewSummary | None = None
    latest_result: ExecutionResultResponse | None = None


class ProjectListResponse(BaseModel):
    projects: list[ProjectSummary]


class ExecutionHistoryItem(BaseModel):
    id: str
    preview_id: str | None = None
    connection_id: str | None = None
    target_database: str
    target_schema: str
    sql_final: str
    status: str
    tables_count: int
    verification: dict[str, Any] = Field(default_factory=dict)
    error_message: str | None = None
    executed_at: datetime


class ProjectHistoryResponse(BaseModel):
    project_id: str
    executions: list[ExecutionHistoryItem]
