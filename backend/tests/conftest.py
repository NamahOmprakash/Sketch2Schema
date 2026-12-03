from __future__ import annotations

import os
import sys
import uuid
from pathlib import Path
from typing import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text

# Ensure `backend/` is on sys.path regardless of pytest invocation directory
BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import Settings, get_settings  # noqa: E402
from app.core.db_session import get_session_factory  # noqa: E402
from app.core.rate_limit import get_rate_limiter  # noqa: E402
from app.main import app  # noqa: E402
from app.models.db_orm import INTERNAL_SCHEMA, Base, User  # noqa: E402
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
        "postgresql+psycopg://postgres:postgres@localhost:5433/sketch2schema",
    )
    settings = Settings(database_url=db_url, allow_private_db_hosts=True)
    manager = ConnectionManager(settings=settings)
    if not manager.check_health():
        manager.dispose()
        pytest.skip("PostgreSQL test database is not reachable; skipping integration test.")

    with manager.engine.begin() as conn:
        conn.execute(text(f'CREATE SCHEMA IF NOT EXISTS "{INTERNAL_SCHEMA}"'))
    Base.metadata.create_all(bind=manager.engine)

    previous = get_connection_manager()
    set_connection_manager(manager)
    try:
        yield manager
    finally:
        set_connection_manager(previous)
        manager.dispose()


@pytest.fixture
def authed_client(
    pg_manager: ConnectionManager,
    monkeypatch: pytest.MonkeyPatch,
) -> Iterator[tuple[TestClient, dict[str, str]]]:
    """Authenticated TestClient + CSRF headers backed by PostgreSQL."""
    db_url = str(pg_manager.engine.url.render_as_string(hide_password=False))
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("ALLOW_PRIVATE_DB_HOSTS", "true")
    monkeypatch.setenv("JWT_SECRET_KEY", "test-jwt-secret-at-least-thirty-two-bytes-long!")
    monkeypatch.setenv("ENCRYPTION_MASTER_KEY", "test-master-key-at-least-thirty-two-bytes!!")
    get_settings.cache_clear()
    get_rate_limiter().reset()

    email = f"exec-test-{uuid.uuid4().hex[:10]}@example.com"
    with TestClient(app) as test_client:
        signup = test_client.post(
            "/api/auth/signup",
            json={
                "full_name": "Execution Test User",
                "email": email,
                "password": "StrongPassword123!",
            },
        )
        assert signup.status_code == 201, signup.text
        headers = {"X-CSRF-Token": signup.json()["csrf_token"]}
        try:
            yield test_client, headers
        finally:
            with get_session_factory(pg_manager.engine)() as db:
                user = db.scalar(select(User).where(User.email == email))
                if user is not None:
                    db.delete(user)
                    db.commit()
    get_settings.cache_clear()


def drop_schema_if_exists(manager: ConnectionManager, schema_name: str) -> None:
    with manager.engine.begin() as conn:
        conn.execute(text(f'DROP SCHEMA IF EXISTS "{schema_name}" CASCADE;'))
