from __future__ import annotations

import os
import time
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.config import Settings, get_settings
from app.core.crypto import (
    decrypt_secret,
    encrypt_secret,
    rotate_encrypted_secret,
    sign_s2s_request,
    verify_password,
    verify_s2s_request,
)
from app.core.db_session import get_session_factory
from app.core.rate_limit import get_rate_limiter
from app.main import create_app
from app.models.db_orm import INTERNAL_SCHEMA, AuditLog, Base, User, UserSession
from app.services.connection_manager import ConnectionManager, get_connection_manager, set_connection_manager


def _get_test_db_url() -> str:
    return os.environ.get(
        "TEST_DATABASE_URL",
        os.environ.get(
            "DATABASE_URL",
            "postgresql+psycopg://postgres:postgres@localhost:5433/sketch2schema",
        ),
    )


@pytest.fixture()
def auth_client(monkeypatch: pytest.MonkeyPatch):
    db_url = _get_test_db_url()
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("JWT_SECRET_KEY", "test-jwt-secret-at-least-thirty-two-bytes-long!")
    monkeypatch.setenv("ENCRYPTION_MASTER_KEY", "test-master-key-at-least-thirty-two-bytes!!")
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DEV_EXPOSE_RESET_TOKEN", "true")
    get_settings.cache_clear()
    get_rate_limiter().reset()

    settings = get_settings()
    cm = ConnectionManager(settings)
    if not cm.check_health():
        pytest.skip("PostgreSQL test database is not reachable.")

    prev_cm = get_connection_manager()
    set_connection_manager(cm)

    with cm.engine.begin() as conn:
        conn.exec_driver_sql(f'CREATE SCHEMA IF NOT EXISTS "{INTERNAL_SCHEMA}"')
    Base.metadata.create_all(bind=cm.engine)

    app = create_app()
    created_emails: list[str] = []

    with TestClient(app) as client:
        yield client, created_emails

    # Clean up test users created during the test
    if created_emails:
        SessionLocal = get_session_factory(cm.engine)
        with SessionLocal() as db:
            users = db.scalars(select(User).where(User.email.in_(created_emails))).all()
            for u in users:
                db.delete(u)
            db.commit()

    set_connection_manager(prev_cm)
    cm.dispose()
    get_rate_limiter().reset()
    get_settings.cache_clear()


def _unique_email(prefix: str = "user") -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}@example.com"


def test_signup_login_me_and_argon2_hash(auth_client) -> None:
    client, created_emails = auth_client
    email = _unique_email("alice")
    created_emails.append(email)
    password = "StrongPassword123!"

    # Unauthenticated /me fails with 401
    unauth = client.get("/api/auth/me")
    assert unauth.status_code == 401

    # Weak password rejected
    weak = client.post(
        "/api/auth/signup",
        json={"full_name": "Alice", "email": email, "password": "short"},
    )
    assert weak.status_code == 422

    # Signup succeeds and sets HttpOnly cookies + CSRF token
    resp = client.post(
        "/api/auth/signup",
        json={"full_name": "Alice Engineer", "email": email, "password": password},
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["authenticated"] is True
    assert body["user"]["email"] == email
    assert "password" not in body["user"]
    csrf = body["csrf_token"]
    assert csrf

    # Check cookies flags on response headers
    set_cookies = resp.headers.get_list("set-cookie")
    joined = "\n".join(set_cookies).lower()
    assert "s2s_access_token=" in joined
    assert "s2s_refresh_token=" in joined
    assert "httponly" in joined

    # Check Argon2id hash stored in DB
    with get_session_factory()() as db:
        user = db.scalar(select(User).where(User.email == email))
        assert user is not None
        assert user.password_hash.startswith("$argon2id$")
        assert verify_password(password, user.password_hash)

    # Duplicate email returns 409
    dup = client.post(
        "/api/auth/signup",
        json={"full_name": "Alice Clone", "email": email, "password": password},
    )
    assert dup.status_code == 409

    # /me returns active profile
    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["user"]["email"] == email

    # Wrong password fails with 401
    bad_login = client.post(
        "/api/auth/login",
        json={"email": email, "password": "WrongPassword999!"},
    )
    assert bad_login.status_code == 401


def test_csrf_protection_and_refresh_token_reuse_revocation(auth_client) -> None:
    client, created_emails = auth_client
    email = _unique_email("bob")
    created_emails.append(email)
    password = "StrongPassword123!"

    signup_resp = client.post(
        "/api/auth/signup",
        json={"full_name": "Bob", "email": email, "password": password},
    )
    assert signup_resp.status_code == 201
    csrf = signup_resp.json()["csrf_token"]
    old_refresh = client.cookies.get("s2s_refresh_token")
    assert old_refresh

    # Mutation via cookie without X-CSRF-Token is blocked
    no_csrf = client.patch("/api/auth/me", json={"full_name": "Bob Hacker"})
    assert no_csrf.status_code == 403
    assert no_csrf.json()["error_code"] == "CSRF_VALIDATION_FAILED"

    # With X-CSRF-Token header it succeeds
    ok_patch = client.patch(
        "/api/auth/me",
        json={"full_name": "Bob Updated"},
        headers={"X-CSRF-Token": csrf},
    )
    assert ok_patch.status_code == 200
    assert ok_patch.json()["full_name"] == "Bob Updated"

    # Rotate refresh token legitimately
    refresh_resp = client.post("/api/auth/refresh", headers={"X-CSRF-Token": csrf})
    assert refresh_resp.status_code == 200
    new_csrf = refresh_resp.json()["csrf_token"]
    new_refresh = client.cookies.get("s2s_refresh_token")
    assert new_refresh and new_refresh != old_refresh

    # Simulate stolen old refresh token replay -> revokes entire session family!
    client.cookies.set("s2s_refresh_token", old_refresh, path="/api/auth")
    reuse_resp = client.post("/api/auth/refresh", headers={"X-CSRF-Token": new_csrf})
    assert reuse_resp.status_code == 401
    assert reuse_resp.json()["error_code"] == "SESSION_REVOKED"

    # Even the legitimate newer refresh token in that family is now revoked!
    client.cookies.set("s2s_refresh_token", new_refresh, path="/api/auth")
    followup = client.post("/api/auth/refresh", headers={"X-CSRF-Token": new_csrf})
    assert followup.status_code == 401


def test_forgot_reset_and_change_password_flow(auth_client) -> None:
    client, created_emails = auth_client
    email = _unique_email("carol")
    created_emails.append(email)
    old_pw = "CarolPass123!"
    new_pw = "CarolNewPass456!"
    final_pw = "CarolFinalPass789!"

    r = client.post(
        "/api/auth/signup",
        json={"full_name": "Carol", "email": email, "password": old_pw},
    )
    assert r.status_code == 201
    csrf = r.json()["csrf_token"]
    prior_refresh = client.cookies.get("s2s_refresh_token")

    # Unknown email still returns generic 200 without reset_token_dev
    unknown = client.post(
        "/api/auth/forgot-password",
        json={"email": "nobody-unknown@example.com"},
    )
    assert unknown.status_code == 200
    assert unknown.json()["reset_token_dev"] is None

    # Valid email produces reset token in dev mode
    forgot = client.post("/api/auth/forgot-password", json={"email": email})
    assert forgot.status_code == 200
    reset_token = forgot.json()["reset_token_dev"]
    assert reset_token

    # Reset password completes and revokes existing refresh sessions
    reset = client.post(
        "/api/auth/reset-password",
        json={"token": reset_token, "new_password": new_pw},
    )
    assert reset.status_code == 200

    # Prior refresh session is revoked
    old_client_resp = client.post(
        "/api/auth/refresh",
        headers={"X-CSRF-Token": csrf},
        cookies={"s2s_refresh_token": prior_refresh or "", "s2s_csrf_token": csrf},
    )
    assert old_client_resp.status_code == 401
    client.cookies.clear()

    # Old password fails, new password works
    assert client.post("/api/auth/login", json={"email": email, "password": old_pw}).status_code == 401
    login_ok = client.post("/api/auth/login", json={"email": email, "password": new_pw})
    assert login_ok.status_code == 200
    csrf2 = login_ok.json()["csrf_token"]

    # Change password works and invalidates subsequent old-password login
    chg = client.post(
        "/api/auth/change-password",
        json={"current_password": new_pw, "new_password": final_pw},
        headers={"X-CSRF-Token": csrf2},
    )
    assert chg.status_code == 200

    logout = client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf2})
    assert logout.status_code == 200
    assert client.get("/api/auth/me").status_code == 401

    assert client.post("/api/auth/login", json={"email": email, "password": final_pw}).status_code == 200


def test_login_rate_limiting(auth_client) -> None:
    client, _ = auth_client
    email = _unique_email("ratelimit")
    settings = get_settings()
    for _ in range(settings.login_rate_limit_max_attempts):
        resp = client.post("/api/auth/login", json={"email": email, "password": "BadPassword1!"})
        assert resp.status_code == 401

    blocked = client.post("/api/auth/login", json={"email": email, "password": "BadPassword1!"})
    assert blocked.status_code == 429
    assert blocked.json()["error_code"] == "RATE_LIMITED"
    assert "retry-after" in {k.lower() for k in blocked.headers.keys()}


def test_aes_gcm_encryption_key_rotation_and_s2s_hmac() -> None:
    cfg_v1 = Settings(
        jwt_secret_key="a" * 40,
        encryption_master_key="old-key-material-32-chars-minimum!!",
        encryption_key_id="k1",
        n8n_s2s_hmac_secret="s2s-secret-32-chars-minimum-123456",
    )
    secret_pw = "SuperSecretDbPassword#99"
    cipher_v1, kid_v1 = encrypt_secret(secret_pw, settings=cfg_v1, associated_data="user-1")
    assert kid_v1 == "k1"
    assert secret_pw not in cipher_v1
    assert decrypt_secret(cipher_v1, settings=cfg_v1, associated_data="user-1") == secret_pw

    # Associated data binding rejects cross-user decryption attempts
    with pytest.raises(ValueError):
        decrypt_secret(cipher_v1, settings=cfg_v1, associated_data="user-2")

    # Rotate to k2 while preserving decryption of k1 via encryption_previous_keys
    cfg_v2 = Settings(
        jwt_secret_key="a" * 40,
        encryption_master_key="new-key-material-32-chars-minimum!!",
        encryption_key_id="k2",
        encryption_previous_keys="k1:old-key-material-32-chars-minimum!!",
        n8n_s2s_hmac_secret="s2s-secret-32-chars-minimum-123456",
    )
    assert decrypt_secret(cipher_v1, settings=cfg_v2, associated_data="user-1") == secret_pw
    cipher_v2, kid_v2 = rotate_encrypted_secret(cipher_v1, settings=cfg_v2, associated_data="user-1")
    assert kid_v2 == "k2"
    assert decrypt_secret(cipher_v2, settings=cfg_v2, associated_data="user-1") == secret_pw

    # S2S HMAC signing verification
    now_ts = int(time.time())
    ts_str, sig = sign_s2s_request("user-1", "proj-9", timestamp=now_ts, settings=cfg_v2)
    assert verify_s2s_request("user-1", "proj-9", ts_str, sig, settings=cfg_v2)
    assert not verify_s2s_request("user-2", "proj-9", ts_str, sig, settings=cfg_v2)
    assert not verify_s2s_request("user-1", "proj-9", str(now_ts - 900), sig, settings=cfg_v2)


def test_encryption_persists_across_settings_reloads_and_restarts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import app.core.config as config_mod

    persistent_key = "persistent-test-master-key-32-chars-minimum!"
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("ENCRYPTION_MASTER_KEY", persistent_key)
    monkeypatch.delenv("APP_ENCRYPTION_KEY", raising=False)
    monkeypatch.setenv("ENCRYPTION_KEY_ID", "k1")
    get_settings.cache_clear()

    cfg_before_restart = get_settings()
    assert cfg_before_restart.using_ephemeral_master_key is False
    cipher, kid = encrypt_secret(
        "DbSecret#2026",
        settings=cfg_before_restart,
        associated_data="user-alice-uuid",
    )
    assert kid == "k1"

    # Simulate container/process restart regenerating module-level fallback key & reloading Settings
    monkeypatch.setattr(config_mod, "_DEV_FALLBACK_MASTER_KEY", "different-ephemeral-key-after-restart-32chars!")
    get_settings.cache_clear()
    cfg_after_restart = get_settings()
    assert cfg_after_restart.using_ephemeral_master_key is False
    assert (
        decrypt_secret(cipher, settings=cfg_after_restart, associated_data="user-alice-uuid")
        == "DbSecret#2026"
    )

    # Confirm missing keys trigger ephemeral dev mode and fail across simulated process restarts
    monkeypatch.setenv("ENCRYPTION_MASTER_KEY", "")
    monkeypatch.setenv("APP_ENCRYPTION_KEY", "")
    get_settings.cache_clear()
    ephemeral_cfg_1 = get_settings()
    assert ephemeral_cfg_1.using_ephemeral_master_key is True
    ephemeral_cipher, _ = encrypt_secret(
        "EphemeralSecret#1",
        settings=ephemeral_cfg_1,
        associated_data="user-alice-uuid",
    )

    monkeypatch.setattr(config_mod, "_DEV_FALLBACK_MASTER_KEY", "another-ephemeral-key-on-next-boot-32chars!!")
    get_settings.cache_clear()
    ephemeral_cfg_2 = get_settings()
    with pytest.raises(ValueError):
        decrypt_secret(ephemeral_cipher, settings=ephemeral_cfg_2, associated_data="user-alice-uuid")
    get_settings.cache_clear()


def test_app_encryption_key_alias_and_backward_compatibility(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    legacy_app_key = "legacy-app-encryption-key-32-chars-minimum!"
    # Docker Compose passes empty string ENCRYPTION_MASTER_KEY="" when unset in .env
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("ENCRYPTION_MASTER_KEY", "")
    monkeypatch.setenv("APP_ENCRYPTION_KEY", legacy_app_key)
    get_settings.cache_clear()

    cfg_alias = get_settings()
    assert cfg_alias.using_ephemeral_master_key is False
    cipher, _ = encrypt_secret(
        "AliceExternalPass#1",
        settings=cfg_alias,
        associated_data="user-alice-uuid",
    )

    # Reload after simulated restart with both ENCRYPTION_MASTER_KEY & APP_ENCRYPTION_KEY set
    new_master_key = "rotated-master-key-material-32-chars-min!"
    monkeypatch.setenv("ENCRYPTION_MASTER_KEY", new_master_key)
    monkeypatch.setenv("APP_ENCRYPTION_KEY", legacy_app_key)
    get_settings.cache_clear()
    cfg_migrated = get_settings()
    assert (
        decrypt_secret(cipher, settings=cfg_migrated, associated_data="user-alice-uuid")
        == "AliceExternalPass#1"
    )

    # Production requires at least 32 chars from either ENCRYPTION_MASTER_KEY or APP_ENCRYPTION_KEY
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("JWT_SECRET_KEY", "prod-jwt-secret-at-least-thirty-two-bytes-long!!")
    monkeypatch.setenv("ENCRYPTION_MASTER_KEY", "")
    monkeypatch.setenv("APP_ENCRYPTION_KEY", "too-short")
    get_settings.cache_clear()
    with pytest.raises(ValueError, match="ENCRYPTION_MASTER_KEY"):
        get_settings()
    get_settings.cache_clear()


def test_decrypt_connection_password_raises_structured_error_without_leaking_secret() -> None:
    from types import SimpleNamespace
    from app.services.connection_service import _decrypt_connection_password
    from app.utils.error_handler import AppError

    cfg_orig = Settings(
        jwt_secret_key="a" * 40,
        encryption_master_key="original-secret-key-32-chars-minimum!",
        encryption_key_id="k1",
    )
    secret_pw = "UltraSensitiveDbPassword!99"
    cipher, kid = encrypt_secret(secret_pw, settings=cfg_orig, associated_data="alice-id")
    fake_conn = SimpleNamespace(
        id="conn-123",
        name="Alice Demo Database",
        encrypted_password=cipher,
        encryption_key_id=kid,
    )

    cfg_other = Settings(
        jwt_secret_key="a" * 40,
        encryption_master_key="different-secret-key-32-chars-minimum!",
        encryption_key_id="k1",
    )
    with pytest.raises(AppError) as exc_info:
        _decrypt_connection_password(
            fake_conn,  # type: ignore[arg-type]
            user_id="alice-id",
            settings=cfg_other,
        )
    err = exc_info.value
    assert err.error_code == "CREDENTIAL_DECRYPTION_FAILED"
    assert err.status_code == 422
    assert "Alice Demo Database" in err.message
    assert secret_pw not in err.message
    assert cipher not in err.message
    assert "different-secret-key" not in err.message
