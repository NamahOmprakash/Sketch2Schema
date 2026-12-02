from __future__ import annotations

from functools import lru_cache
from urllib.parse import urlparse, urlunparse

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables and .env."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = Field(default="Sketch2Schema Backend")
    app_env: str = Field(default="development")
    app_host: str = Field(default="0.0.0.0")
    app_port: int = Field(default=8000)
    log_level: str = Field(default="INFO")

    database_url: str = Field(
        default="postgresql+psycopg://postgres:postgres@localhost:5432/sketch2schema"
    )

    cors_origins: str = Field(
        default="http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173"
    )

    max_request_size_bytes: int = Field(default=1_048_576, ge=1024)
    preview_ttl_seconds: int = Field(default=3600, ge=60)

    allowed_connection_hosts: str = Field(default="localhost,127.0.0.1,postgres")
    allow_custom_connections: bool = Field(default=True)

    internal_meta_schema: str = Field(default="sketch2schema_internal")

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def allowed_host_list(self) -> list[str]:
        return [host.strip().lower() for host in self.allowed_connection_hosts.split(",") if host.strip()]


def mask_dsn(dsn: str) -> str:
    """Return a credential-safe representation of a PostgreSQL DSN for logs."""
    try:
        parsed = urlparse(dsn)
        if not parsed.scheme or not parsed.netloc:
            return "<redacted-dsn>"
        hostname = parsed.hostname or "unknown"
        port = f":{parsed.port}" if parsed.port else ""
        user = f"{parsed.username}:***@" if parsed.username else ""
        netloc = f"{user}{hostname}{port}"
        return urlunparse((parsed.scheme, netloc, parsed.path, "", "", ""))
    except Exception:
        return "<redacted-dsn>"


@lru_cache
def get_settings() -> Settings:
    return Settings()
