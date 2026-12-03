from __future__ import annotations

import logging
import socket
import threading
import time
from contextlib import contextmanager
from typing import Iterator

from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL, Connection, Engine
from sqlalchemy.exc import OperationalError, SQLAlchemyError
from sqlalchemy.pool import NullPool

from app.core.config import Settings, get_settings, mask_dsn
from app.core.security import (
    resolve_and_validate_db_host,
    validate_connection_url,
    validate_ssl_mode,
)
from app.models.connection_models import ConnectionTestDetailedResponse, ErrorCategory
from app.models.database_models import ConnectionTestResponse
from app.utils.error_handler import DatabaseConnectionError, ValidationAppError

logger = logging.getLogger("sketch2schema.db")


class ConnectionManager:
    """Manages SQLAlchemy PostgreSQL engine, transactions, and health checks."""

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()
        self._engine: Engine | None = None
        self._lock = threading.Lock()

    @property
    def engine(self) -> Engine:
        if self._engine is None:
            with self._lock:
                if self._engine is None:
                    logger.info(
                        "Initializing PostgreSQL engine for %s",
                        mask_dsn(self._settings.database_url),
                    )
                    self._engine = create_engine(
                        self._settings.database_url,
                        pool_pre_ping=True,
                        pool_size=5,
                        max_overflow=10,
                        connect_args={"connect_timeout": 5},
                    )
        return self._engine

    def dispose(self) -> None:
        with self._lock:
            if self._engine is not None:
                self._engine.dispose()
                self._engine = None

    def check_health(self) -> bool:
        """Return True if PostgreSQL responds to SELECT 1."""
        try:
            with self.engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return True
        except SQLAlchemyError as exc:
            logger.warning("PostgreSQL health check failed: %s", type(exc).__name__)
            return False

    @contextmanager
    def transaction(self) -> Iterator[Connection]:
        """Yield a transactional SQLAlchemy Connection; rolls back automatically on error."""
        try:
            with self.engine.begin() as conn:
                yield conn
        except OperationalError as exc:
            logger.error("PostgreSQL connection error: %s", type(exc).__name__)
            raise DatabaseConnectionError(
                message="Could not connect to PostgreSQL database.",
                details={"reason": "Database unreachable or connection refused."},
            ) from exc

    def list_available_schemas(self) -> list[str]:
        """Return user-accessible PostgreSQL schemas excluding system/internal schemas."""
        return list_schemas_from_engine(
            self.engine,
            internal_meta_schema=self._settings.internal_meta_schema,
        )

    def test_connection(self, connection_url: str | None = None) -> ConnectionTestResponse:
        """
        Test connectivity against the configured database or a validated custom URL.
        Never exposes passwords or DSN strings in responses or logs.
        """
        if connection_url is None or not connection_url.strip():
            try:
                with self.engine.connect() as conn:
                    version = conn.execute(text("SELECT version()")).scalar_one()
                short_ver = str(version).split(",")[0]
                return ConnectionTestResponse(
                    status="connected",
                    message="Successfully connected to configured PostgreSQL instance.",
                    database_version=short_ver,
                )
            except SQLAlchemyError as exc:
                logger.warning("Default DB connection test failed: %s", type(exc).__name__)
                return ConnectionTestResponse(
                    status="failed",
                    message="Failed to connect to configured PostgreSQL instance.",
                )

        if not self._settings.allow_custom_connections:
            return ConnectionTestResponse(
                status="failed",
                message="Custom database connection testing is disabled by server policy.",
            )

        safe_url = validate_connection_url(
            connection_url,
            self._settings.allowed_host_list,
            allow_private_hosts=self._settings.allow_private_db_hosts,
        )
        temp_engine: Engine | None = None
        try:
            temp_engine = create_engine(
                safe_url,
                poolclass=NullPool,
                connect_args={"connect_timeout": self._settings.db_connect_timeout_seconds},
            )
            with temp_engine.connect() as conn:
                version = conn.execute(text("SELECT version()")).scalar_one()
            short_ver = str(version).split(",")[0]
            logger.info("Connection test succeeded for %s", mask_dsn(safe_url))
            return ConnectionTestResponse(
                status="connected",
                message="Successfully connected to PostgreSQL database.",
                database_version=short_ver,
            )
        except SQLAlchemyError as exc:
            logger.warning(
                "Connection test failed for %s (%s)",
                mask_dsn(safe_url),
                type(exc).__name__,
            )
            return ConnectionTestResponse(
                status="failed",
                message="Could not establish connection to the specified PostgreSQL server.",
            )
        finally:
            if temp_engine is not None:
                temp_engine.dispose()


def _classify_psycopg_error(exc: Exception) -> tuple[ErrorCategory, str]:
    msg = str(exc).lower()
    if "timeout" in msg or isinstance(exc, TimeoutError):
        return (
            "timeout",
            "Connection timed out before the PostgreSQL server responded. Verify host, port, and firewall rules.",
        )
    if "password authentication failed" in msg or "authentication failed" in msg or "pg_hba.conf" in msg:
        return (
            "auth_failed",
            "Authentication failed for the provided PostgreSQL username or password.",
        )
    if "does not exist" in msg and "database" in msg:
        return (
            "db_not_found",
            "The specified PostgreSQL database does not exist on the target server.",
        )
    if any(tok in msg for tok in ("ssl", "tls", "certificate", "verify-full", "verify-ca")):
        return (
            "ssl_error",
            "SSL/TLS negotiation failed with the target PostgreSQL server. Check SSL mode settings.",
        )
    if "permission denied" in msg or "must be owner" in msg:
        return (
            "permission_denied",
            "The connected user lacks required permissions on the target database or schema.",
        )
    if any(
        tok in msg
        for tok in (
            "could not translate host name",
            "name or service not known",
            "connection refused",
            "network is unreachable",
            "no route to host",
            "temporary failure in name resolution",
        )
    ):
        return (
            "host_unreachable",
            "Could not reach the target PostgreSQL server at the specified host and port.",
        )
    return (
        "unknown",
        "Could not establish connection to the target PostgreSQL database.",
    )


def list_schemas_from_engine(
    engine: Engine,
    *,
    internal_meta_schema: str = "sketch2schema_internal",
) -> list[str]:
    """List user-accessible PostgreSQL schemas from any SQLAlchemy Engine."""
    excluded = {
        "pg_catalog",
        "information_schema",
        "pg_toast",
        internal_meta_schema.lower(),
    }
    try:
        with engine.connect() as conn:
            rows = conn.execute(
                text(
                    """
                    SELECT schema_name
                    FROM information_schema.schemata
                    WHERE schema_name NOT LIKE 'pg_toast%'
                      AND schema_name NOT LIKE 'pg_temp%'
                    ORDER BY schema_name ASC
                    """
                )
            ).fetchall()
        return [row[0] for row in rows if row[0].lower() not in excluded]
    except OperationalError as exc:
        logger.error("Failed to list schemas: %s", type(exc).__name__)
        raise DatabaseConnectionError(
            message="Could not connect to PostgreSQL to list schemas."
        ) from exc
    except SQLAlchemyError as exc:
        logger.error("SQL error listing schemas: %s", type(exc).__name__)
        raise DatabaseConnectionError(
            message="Failed to query PostgreSQL schemas."
        ) from exc


def build_isolated_user_engine(
    *,
    host: str,
    port: int,
    database_name: str,
    username: str,
    password: str,
    ssl_mode: str = "require",
    settings: Settings | None = None,
) -> Engine:
    """
    Create an isolated, non-pooled SQLAlchemy Engine targeting a user's external PostgreSQL DB.
    Enforces SSRF IP/DNS validation and pins resolved IP via hostaddr to block DNS rebinding.
    """
    cfg = settings or get_settings()
    if not cfg.allow_custom_connections:
        raise ValidationAppError(
            error_code="CUSTOM_CONNECTIONS_DISABLED",
            message="Custom PostgreSQL connections are disabled by server policy.",
        )

    cleaned_host = host.strip()
    cleaned_db = database_name.strip()
    validated_ssl = validate_ssl_mode(ssl_mode)
    resolved_ip = resolve_and_validate_db_host(
        cleaned_host,
        port,
        allowed_hosts=cfg.allowed_host_list,
        allow_private_hosts=cfg.allow_private_db_hosts,
    )

    url = URL.create(
        drivername="postgresql+psycopg",
        username=username.strip(),
        password=password,
        host=cleaned_host,
        port=port,
        database=cleaned_db,
    )

    connect_args: dict[str, object] = {
        "connect_timeout": cfg.db_connect_timeout_seconds,
        "sslmode": validated_ssl,
    }
    if resolved_ip:
        connect_args["hostaddr"] = resolved_ip

    return create_engine(
        url,
        poolclass=NullPool,
        connect_args=connect_args,
    )


def test_external_connection(
    *,
    host: str,
    port: int,
    database_name: str,
    username: str,
    password: str,
    ssl_mode: str = "require",
    settings: Settings | None = None,
) -> ConnectionTestDetailedResponse:
    """
    Validate SSRF rules and test connectivity + basic schema inspection against a
    user-supplied PostgreSQL database without exposing credentials.
    """
    cfg = settings or get_settings()
    started = time.perf_counter()
    engine: Engine | None = None
    try:
        engine = build_isolated_user_engine(
            host=host,
            port=port,
            database_name=database_name,
            username=username,
            password=password,
            ssl_mode=ssl_mode,
            settings=cfg,
        )
        with engine.connect() as conn:
            version = conn.execute(text("SELECT version()")).scalar_one()
        schemas = list_schemas_from_engine(
            engine, internal_meta_schema=cfg.internal_meta_schema
        )
        elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
        short_ver = str(version).split(",")[0]
        return ConnectionTestDetailedResponse(
            status="connected",
            message="Connected to PostgreSQL server successfully.",
            error_category="none",
            database_version=short_ver,
            latency_ms=elapsed_ms,
            schemas=schemas,
        )
    except ValidationAppError as exc:
        return ConnectionTestDetailedResponse(
            status="failed",
            message=exc.message,
            error_category="ssrf_blocked",
        )
    except DatabaseConnectionError as exc:
        return ConnectionTestDetailedResponse(
            status="failed",
            message=exc.message,
            error_category="host_unreachable",
        )
    except SQLAlchemyError as exc:
        category, safe_msg = _classify_psycopg_error(exc)
        logger.warning(
            "User PostgreSQL connection test failed (%s -> %s)",
            type(exc).__name__,
            category,
        )
        return ConnectionTestDetailedResponse(
            status="failed",
            message=safe_msg,
            error_category=category,
        )
    finally:
        if engine is not None:
            engine.dispose()


_default_manager: ConnectionManager | None = None


def get_connection_manager() -> ConnectionManager:
    global _default_manager
    if _default_manager is None:
        _default_manager = ConnectionManager()
    return _default_manager


def set_connection_manager(manager: ConnectionManager | None) -> None:
    """Override the singleton ConnectionManager (primarily for tests)."""
    global _default_manager
    _default_manager = manager
