from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

# Ensure `backend/` is on sys.path regardless of pytest invocation directory
BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import Settings  # noqa: E402
from app.main import app  # noqa: E402
from app.services.connection_manager import (  # noqa: E402
    ConnectionManager,
    get_connection_manager,
    set_connection_manager,
)
from app.services.preview_store import get_state_store  # noqa: E402


@pytest.fixture(autouse=True)
def reset_state_store() -> Iterator[None]:
    get_state_store().clear()
    yield
    get_state_store().clear()


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(scope="session")
def pg_manager() -> Iterator[ConnectionManager]:
    """
    Provide a live PostgreSQL ConnectionManager for integration tests.
    Reads TEST_DATABASE_URL or DATABASE_URL; skips cleanly if PostgreSQL is unreachable.
    """
    db_url = os.environ.get("TEST_DATABASE_URL") or os.environ.get(
        "DATABASE_URL",
        "postgresql+psycopg://postgres:postgres@localhost:5432/sketch2schema",
    )
    settings = Settings(database_url=db_url)
    manager = ConnectionManager(settings=settings)
    if not manager.check_health():
        manager.dispose()
        pytest.skip("PostgreSQL test database is not reachable; skipping integration test.")

    previous = get_connection_manager()
    set_connection_manager(manager)
    try:
        yield manager
    finally:
        set_connection_manager(previous)
        manager.dispose()


def drop_schema_if_exists(manager: ConnectionManager, schema_name: str) -> None:
    with manager.engine.begin() as conn:
        conn.execute(text(f'DROP SCHEMA IF EXISTS "{schema_name}" CASCADE;'))
