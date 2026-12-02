from __future__ import annotations

import logging
import threading
from contextlib import contextmanager
from typing import Iterator

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import OperationalError, SQLAlchemyError

from app.core.config import Settings, get_settings, mask_dsn
from app.core.security import validate_connection_url
from app.models.database_models import ConnectionTestResponse
from app.utils.error_handler import DatabaseConnectionError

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
        excluded = {
            "pg_catalog",
            "information_schema",
            "pg_toast",
            self._settings.internal_meta_schema.lower(),
        }
        try:
            with self.engine.connect() as conn:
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
            connection_url, self._settings.allowed_host_list
        )
        temp_engine: Engine | None = None
        try:
            temp_engine = create_engine(
                safe_url,
                pool_pre_ping=False,
                connect_args={"connect_timeout": 5},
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
