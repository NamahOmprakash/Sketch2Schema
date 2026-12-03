from __future__ import annotations

import os
import socket
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text

from app.core.config import get_settings
from app.core.crypto import decrypt_secret
from app.core.db_session import get_session_factory
from app.core.rate_limit import get_rate_limiter
from app.core.security import resolve_and_validate_db_host
from app.main import create_app
from app.models.db_orm import INTERNAL_SCHEMA, Base, DatabaseConnection, User
from app.services.connection_manager import ConnectionManager, get_connection_manager, set_connection_manager
from app.utils.error_handler import ValidationAppError


def _get_test_db_url() -> str:
    return os.environ.get(
        "TEST_DATABASE_URL",
        os.environ.get(
            "DATABASE_URL",
            "postgresql+psycopg://postgres:postgres@localhost:5433/sketch2schema",
        ),
    )


def _unique_email(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}@example.com"


def _signup(client: TestClient, full_name: str, email: str, password: str = "StrongPass123!") -> str:
    resp = client.post(
        "/api/auth/signup",
        json={"full_name": full_name, "email": email, "password": password},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["csrf_token"]


@pytest.fixture()
def conn_env(monkeypatch: pytest.MonkeyPatch):
    db_url = _get_test_db_url()
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("JWT_SECRET_KEY", "test-jwt-secret-at-least-thirty-two-bytes-long!")
    monkeypatch.setenv("ENCRYPTION_MASTER_KEY", "test-master-key-at-least-thirty-two-bytes!!")
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("ALLOW_PRIVATE_DB_HOSTS", "false")
    get_settings.cache_clear()
    get_rate_limiter().reset()

    cm = ConnectionManager(get_settings())
    if not cm.check_health():
        pytest.skip("PostgreSQL test database is not reachable.")
    prev_cm = get_connection_manager()
    set_connection_manager(cm)

    with cm.engine.begin() as conn:
        conn.exec_driver_sql(f'CREATE SCHEMA IF NOT EXISTS "{INTERNAL_SCHEMA}"')
    Base.metadata.create_all(bind=cm.engine)

    app = create_app()
    created_emails: list[str] = []
    yield app, cm, created_emails

    if created_emails:
        with get_session_factory(cm.engine)() as db:
            for u in db.scalars(select(User).where(User.email.in_(created_emails))).all():
                db.delete(u)
            db.commit()

    set_connection_manager(prev_cm)
    cm.dispose()
    get_rate_limiter().reset()
    get_settings.cache_clear()


@pytest.mark.parametrize(
    "blocked_host",
    [
        "169.254.169.254",
        "127.0.0.1",
        "localhost",
        "10.0.0.5",
        "172.16.5.4",
        "192.168.1.10",
        "::1",
        "::ffff:169.254.169.254",
        "metadata.google.internal",
    ],
)
def test_ssrf_blocks_private_and_metadata_hosts_by_default(conn_env, blocked_host: str) -> None:
    app, _, created_emails = conn_env
    with TestClient(app) as client:
        email = _unique_email("ssrf")
        created_emails.append(email)
        csrf = _signup(client, "SSRF Tester", email)

        # Blocked on test endpoint
        test_resp = client.post(
            "/api/connections/test",
            json={
                "host": blocked_host,
                "port": 5432,
                "database_name": "postgres",
                "username": "postgres",
                "password": "secret",
                "ssl_mode": "prefer",
            },
            headers={"X-CSRF-Token": csrf},
        )
        assert test_resp.status_code == 200
        assert test_resp.json()["status"] == "failed"
        assert test_resp.json()["error_category"] == "ssrf_blocked"

        # Blocked on create endpoint
        create_resp = client.post(
            "/api/connections",
            json={
                "name": f"Bad {blocked_host}",
                "host": blocked_host,
                "port": 5432,
                "database_name": "postgres",
                "username": "postgres",
                "password": "secret",
                "default_schema": "public",
                "ssl_mode": "prefer",
            },
            headers={"X-CSRF-Token": csrf},
        )
        assert create_resp.status_code == 422


def test_ssrf_blocks_dns_rebinding_dual_record(monkeypatch: pytest.MonkeyPatch) -> None:
    def _fake_getaddrinfo(host, port, *args, **kwargs):
        return [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port)),
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("169.254.169.254", port)),
        ]

    monkeypatch.setattr(socket, "getaddrinfo", _fake_getaddrinfo)
    with pytest.raises(ValidationAppError) as exc_info:
        resolve_and_validate_db_host(
            "rebind-attack.example.com",
            5432,
            allowed_hosts=["*"],
            allow_private_hosts=False,
        )
    assert exc_info.value.error_code == "DISALLOWED_CONNECTION_HOST"


def test_metadata_always_blocked_even_when_private_allowed() -> None:
    for meta in ("169.254.169.254", "::ffff:169.254.169.254", "metadata.google.internal", "0.0.0.0"):
        with pytest.raises(ValidationAppError):
            resolve_and_validate_db_host(
                meta,
                5432,
                allowed_hosts=["*"],
                allow_private_hosts=True,
            )


def test_connection_crud_encryption_isolation_and_live_db_tests(
    conn_env, monkeypatch: pytest.MonkeyPatch
) -> None:
    app, cm, created_emails = conn_env
    # Enable private loopback DB connection for local Docker PostgreSQL integration testing
    monkeypatch.setenv("ALLOW_PRIVATE_DB_HOSTS", "true")
    get_settings.cache_clear()

    # Create a dedicated temporary PostgreSQL role & database for testing isolated schema inspection
    temp_db_name = f"s2s_conn_{uuid.uuid4().hex[:8]}"
    role_name = f"s2s_role_{uuid.uuid4().hex[:8]}"
    role_pw = f"SecretDbPw_{uuid.uuid4().hex[:12]}"
    admin_url = cm.engine.url.set(database="postgres")
    admin_engine = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    with admin_engine.connect() as conn:
        conn.execute(text(f"CREATE ROLE \"{role_name}\" WITH LOGIN PASSWORD '{role_pw}'"))
        conn.execute(text(f'CREATE DATABASE "{temp_db_name}" OWNER "{role_name}"'))
    admin_engine.dispose()

    try:
        alice_email = _unique_email("alice-conn")
        bob_email = _unique_email("bob-conn")
        created_emails.extend([alice_email, bob_email])

        with TestClient(app) as alice, TestClient(app) as bob:
            # Unauthenticated access rejected
            assert TestClient(app).get("/api/connections").status_code == 401

            alice_csrf = _signup(alice, "Alice Conn", alice_email)
            bob_csrf = _signup(bob, "Bob Conn", bob_email)

            db_host = cm.engine.url.host or "localhost"
            db_port = cm.engine.url.port or 5433
            db_user = role_name
            db_pw = role_pw

            # Wrong password error category
            wrong_pw = alice.post(
                "/api/connections/test",
                json={
                    "host": db_host,
                    "port": db_port,
                    "database_name": temp_db_name,
                    "username": db_user,
                    "password": "definitely-wrong-password",
                    "ssl_mode": "prefer",
                },
                headers={"X-CSRF-Token": alice_csrf},
            )
            assert wrong_pw.status_code == 200
            assert wrong_pw.json()["status"] == "failed"
            assert wrong_pw.json()["error_category"] == "auth_failed"

            # Missing DB error category
            missing_db = alice.post(
                "/api/connections/test",
                json={
                    "host": db_host,
                    "port": db_port,
                    "database_name": "nonexistent_db_999999",
                    "username": db_user,
                    "password": db_pw,
                    "ssl_mode": "prefer",
                },
                headers={"X-CSRF-Token": alice_csrf},
            )
            assert missing_db.status_code == 200
            assert missing_db.json()["status"] == "failed"
            assert missing_db.json()["error_category"] == "db_not_found"

            # Save valid connection for Alice
            created = alice.post(
                "/api/connections",
                json={
                    "name": "Alice Analytics DB",
                    "host": db_host,
                    "port": db_port,
                    "database_name": temp_db_name,
                    "username": db_user,
                    "password": db_pw,
                    "default_schema": "public",
                    "ssl_mode": "prefer",
                    "is_default": True,
                },
                headers={"X-CSRF-Token": alice_csrf},
            )
            assert created.status_code == 201, created.text
            conn_data = created.json()
            conn_id = conn_data["id"]
            assert conn_data["is_default"] is True
            assert conn_data["masked_password"] == "••••••••"
            assert db_pw not in created.text

            # Verify AES-256-GCM encryption at rest with user_id AAD
            with get_session_factory(cm.engine)() as db:
                row = db.get(DatabaseConnection, conn_id)
                assert row is not None
                assert row.encrypted_password.startswith("v1:")
                assert db_pw not in row.encrypted_password
                assert decrypt_secret(
                    row.encrypted_password, settings=get_settings(), associated_data=row.user_id
                ) == db_pw

            # Test saved connection & list schemas
            test_saved = alice.post(
                f"/api/connections/{conn_id}/test",
                headers={"X-CSRF-Token": alice_csrf},
            )
            assert test_saved.status_code == 200
            assert test_saved.json()["status"] == "connected"
            assert "public" in test_saved.json()["schemas"]
            assert test_saved.json()["database_version"]

            schemas_resp = alice.get(f"/api/connections/{conn_id}/schemas")
            assert schemas_resp.status_code == 200
            assert "public" in schemas_resp.json()["schemas"]

            # Update name without changing password preserves encrypted password
            updated = alice.patch(
                f"/api/connections/{conn_id}",
                json={"name": "Alice Primary DB"},
                headers={"X-CSRF-Token": alice_csrf},
            )
            assert updated.status_code == 200
            assert updated.json()["name"] == "Alice Primary DB"

            # Bob cannot list, read, test, update, list schemas, or delete Alice's connection
            assert bob.get("/api/connections").json()["connections"] == []
            assert bob.get(f"/api/connections/{conn_id}").status_code == 403
            assert bob.get(f"/api/connections/{conn_id}/schemas").status_code == 403
            assert bob.patch(
                f"/api/connections/{conn_id}",
                json={"name": "Hacked"},
                headers={"X-CSRF-Token": bob_csrf},
            ).status_code == 403
            assert bob.post(
                f"/api/connections/{conn_id}/test",
                headers={"X-CSRF-Token": bob_csrf},
            ).status_code == 403
            assert bob.delete(
                f"/api/connections/{conn_id}",
                headers={"X-CSRF-Token": bob_csrf},
            ).status_code == 403

            # Alice deletes her connection cleanly
            deleted = alice.delete(
                f"/api/connections/{conn_id}",
                headers={"X-CSRF-Token": alice_csrf},
            )
            assert deleted.status_code == 200
            assert deleted.json()["deleted"] is True
    finally:
        cleanup_engine = create_engine(admin_url, isolation_level="AUTOCOMMIT")
        with cleanup_engine.connect() as conn:
            conn.execute(
                text(
                    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                    "WHERE datname = :db AND pid <> pg_backend_pid()"
                ),
                {"db": temp_db_name},
            )
            conn.execute(text(f'DROP DATABASE IF EXISTS "{temp_db_name}"'))
            conn.execute(text(f'DROP ROLE IF EXISTS "{role_name}"'))
        cleanup_engine.dispose()
