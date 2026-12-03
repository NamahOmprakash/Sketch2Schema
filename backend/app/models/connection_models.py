from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.core.security import validate_ssl_mode, validate_target_schema

ErrorCategory = Literal[
    "none",
    "ssrf_blocked",
    "auth_failed",
    "db_not_found",
    "ssl_error",
    "timeout",
    "host_unreachable",
    "permission_denied",
    "unknown",
]


class DatabaseConnectionTestInput(BaseModel):
    connection_id: str | None = None
    host: str = Field(..., min_length=1, max_length=255)
    port: int = Field(default=5432, ge=1, le=65535)
    database_name: str = Field(..., min_length=1, max_length=128)
    username: str = Field(..., min_length=1, max_length=128)
    password: str | None = Field(default=None, max_length=512)
    ssl_mode: str = Field(default="require")

    @field_validator("host", "database_name", "username")
    @classmethod
    def _strip_required(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be empty.")
        return cleaned

    @field_validator("ssl_mode")
    @classmethod
    def _check_ssl(cls, value: str) -> str:
        return validate_ssl_mode(value)


class DatabaseConnectionCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    host: str = Field(..., min_length=1, max_length=255)
    port: int = Field(default=5432, ge=1, le=65535)
    database_name: str = Field(..., min_length=1, max_length=128)
    username: str = Field(..., min_length=1, max_length=128)
    password: str = Field(..., min_length=1, max_length=512)
    default_schema: str = Field(default="public", min_length=1, max_length=63)
    ssl_mode: str = Field(default="require")
    is_default: bool = Field(default=False)

    @field_validator("name", "host", "database_name", "username")
    @classmethod
    def _strip_fields(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be empty.")
        return cleaned

    @field_validator("default_schema")
    @classmethod
    def _check_schema(cls, value: str) -> str:
        return validate_target_schema(value)

    @field_validator("ssl_mode")
    @classmethod
    def _check_ssl(cls, value: str) -> str:
        return validate_ssl_mode(value)


class DatabaseConnectionUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    host: str | None = Field(default=None, min_length=1, max_length=255)
    port: int | None = Field(default=None, ge=1, le=65535)
    database_name: str | None = Field(default=None, min_length=1, max_length=128)
    username: str | None = Field(default=None, min_length=1, max_length=128)
    password: str | None = Field(default=None, max_length=512)
    default_schema: str | None = Field(default=None, min_length=1, max_length=63)
    ssl_mode: str | None = None
    is_default: bool | None = None

    @field_validator("name", "host", "database_name", "username")
    @classmethod
    def _strip_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be empty.")
        return cleaned

    @field_validator("default_schema")
    @classmethod
    def _check_schema(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_target_schema(value)

    @field_validator("ssl_mode")
    @classmethod
    def _check_ssl(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_ssl_mode(value)


class DatabaseConnectionSummary(BaseModel):
    """Masked user database connection returned to UI (never exposes secrets)."""

    id: str
    name: str
    host: str
    port: int
    database_name: str
    username: str
    default_schema: str
    ssl_mode: str
    is_default: bool
    has_password: bool = True
    masked_password: str = "••••••••"
    last_tested_status: str | None = None
    last_tested_version: str | None = None
    last_connected_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class ConnectionListResponse(BaseModel):
    connections: list[DatabaseConnectionSummary]


class ConnectionTestDetailedResponse(BaseModel):
    status: Literal["connected", "failed"]
    message: str
    error_category: ErrorCategory = "none"
    database_version: str | None = None
    latency_ms: int | None = None
    schemas: list[str] = Field(default_factory=list)


class ConnectionSchemasResponse(BaseModel):
    connection_id: str
    database_name: str
    default_schema: str
    schemas: list[str]
