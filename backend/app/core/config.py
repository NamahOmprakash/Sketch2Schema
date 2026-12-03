from __future__ import annotations

import os
import secrets
from functools import lru_cache
from typing import Literal
from urllib.parse import urlparse, urlunparse

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEV_FALLBACK_JWT_SECRET = secrets.token_urlsafe(48)
_DEV_FALLBACK_MASTER_KEY = secrets.token_urlsafe(48)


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
    frontend_base_url: str = Field(default="http://localhost:3000")

    database_url: str = Field(
        default="postgresql+psycopg://postgres:postgres@localhost:5433/sketch2schema"
    )

    cors_origins: str = Field(
        default="http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173"
    )

    max_request_size_bytes: int = Field(default=12_582_912, ge=1024)
    max_json_body_bytes: int = Field(default=2_097_152, ge=1024)
    max_upload_size_bytes: int = Field(default=10_485_760, ge=1024)
    preview_ttl_seconds: int = Field(default=3600, ge=60)

    # Connection SSRF controls (production blocks private/loopback/link-local by default)
    allowed_connection_hosts: str = Field(default="*")
    allow_custom_connections: bool = Field(default=True)
    allow_private_db_hosts: bool = Field(default=False)
    db_connect_timeout_seconds: int = Field(default=5, ge=1, le=30)

    internal_meta_schema: str = Field(default="sketch2schema_internal")
    upload_storage_dir: str = Field(default="./storage/diagrams")

    # Authentication & session settings
    jwt_secret_key: str = Field(default="")
    jwt_algorithm: str = Field(default="HS256")
    access_token_expire_minutes: int = Field(default=15, ge=1, le=120)
    refresh_token_expire_days: int = Field(default=7, ge=1, le=90)
    refresh_token_remember_days: int = Field(default=30, ge=1, le=180)
    password_reset_expire_minutes: int = Field(default=20, ge=5, le=120)
    cookie_secure: bool | None = Field(default=None)
    cookie_samesite: Literal["lax", "strict", "none"] = Field(default="lax")
    cookie_domain: str | None = Field(default=None)

    # Credential encryption (AES-256-GCM master key + APP_ENCRYPTION_KEY alias + rotated keys)
    encryption_master_key: str = Field(default="")
    app_encryption_key: str = Field(default="")
    encryption_key_id: str = Field(default="k1")
    encryption_previous_keys: str = Field(default="")

    # Rate limits
    login_rate_limit_max_attempts: int = Field(default=8, ge=3, le=100)
    login_rate_limit_window_seconds: int = Field(default=300, ge=30, le=3600)
    auth_rate_limit_max_requests: int = Field(default=20, ge=5, le=200)
    conn_test_rate_limit_max_requests: int = Field(default=20, ge=5, le=200)

    # Optional SMTP for password reset emails
    smtp_host: str = Field(default="")
    smtp_port: int = Field(default=587)
    smtp_username: str = Field(default="")
    smtp_password: str = Field(default="")
    smtp_from_email: str = Field(default="")
    smtp_use_tls: bool = Field(default=True)
    dev_expose_reset_token: bool = Field(default=True)

    # AI Orchestration & Google Gemini API (server-side only; never exposed to browser)
    ai_provider: Literal["gemini", "ollama"] = Field(default="gemini")
    vision_model_provider: str = Field(default="")
    reasoning_model_provider: str = Field(default="")
    gemini_api_key: str = Field(default="")
    gemini_vision_model: str = Field(default="gemini-3.8-flash")
    gemini_reasoning_model: str = Field(default="gemini-3.8-flash")
    gemini_timeout_seconds: int = Field(default=60, ge=5, le=300)
    ollama_base_url: str = Field(default="http://localhost:11434")
    ollama_vision_model: str = Field(default="qwen2.5vl:7b")
    ollama_reasoning_model: str = Field(default="qwen3:8b")
    ollama_timeout_seconds: int = Field(default=180, ge=10, le=600)

    # Optional n8n signed server-to-server orchestration
    orchestrator_mode: Literal["direct", "n8n"] = Field(default="direct")
    n8n_webhook_url: str = Field(default="http://localhost:5678/webhook/sketch2schema")
    n8n_s2s_hmac_secret: str = Field(default="")

    @model_validator(mode="after")
    def _validate_security_defaults(self) -> "Settings":
        db_url = self.database_url.strip()
        if db_url.startswith("postgres://"):
            self.database_url = "postgresql+psycopg://" + db_url[len("postgres://") :]
        elif db_url.startswith("postgresql://"):
            self.database_url = "postgresql+psycopg://" + db_url[len("postgresql://") :]

        if not self.encryption_master_key.strip() and self.app_encryption_key.strip():
            self.encryption_master_key = self.app_encryption_key.strip()

        if os.environ.get("VERCEL") and self.upload_storage_dir == "./storage/diagrams":
            self.upload_storage_dir = "/tmp/sketch2schema/diagrams"

        env = self.app_env.strip().lower()
        is_prod = env == "production"
        if is_prod:
            if len(self.jwt_secret_key.strip()) < 32:
                raise ValueError(
                    "JWT_SECRET_KEY must be set to at least 32 characters in production."
                )
            if len(self.encryption_master_key.strip()) < 32:
                raise ValueError(
                    "ENCRYPTION_MASTER_KEY (or APP_ENCRYPTION_KEY) must be set to at least 32 characters in production."
                )
            if self.dev_expose_reset_token:
                self.dev_expose_reset_token = False
        else:
            if not self.jwt_secret_key.strip():
                self.jwt_secret_key = _DEV_FALLBACK_JWT_SECRET
            if not self.encryption_master_key.strip():
                self.encryption_master_key = _DEV_FALLBACK_MASTER_KEY
        return self

    @property
    def using_ephemeral_master_key(self) -> bool:
        return self.encryption_master_key == _DEV_FALLBACK_MASTER_KEY

    @property
    def is_production(self) -> bool:
        return self.app_env.strip().lower() == "production"

    @property
    def effective_cookie_secure(self) -> bool:
        if self.cookie_secure is not None:
            return self.cookie_secure
        return self.is_production

    @property
    def effective_vision_provider(self) -> str:
        raw = self.vision_model_provider.strip().lower()
        return raw if raw in {"gemini", "ollama"} else self.ai_provider

    @property
    def effective_reasoning_provider(self) -> str:
        raw = self.reasoning_model_provider.strip().lower()
        return raw if raw in {"gemini", "ollama"} else self.ai_provider

    @property
    def mail_configured(self) -> bool:
        return bool(self.smtp_host.strip() and self.smtp_from_email.strip())

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def allowed_host_list(self) -> list[str]:
        return [host.strip().lower() for host in self.allowed_connection_hosts.split(",") if host.strip()]

    @property
    def previous_encryption_keys_map(self) -> dict[str, str]:
        result: dict[str, str] = {}
        for item in self.encryption_previous_keys.split(","):
            entry = item.strip()
            if not entry:
                continue
            if ":" in entry:
                kid, secret = entry.split(":", 1)
                if kid.strip() and secret.strip():
                    result[kid.strip()] = secret.strip()
        return result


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
