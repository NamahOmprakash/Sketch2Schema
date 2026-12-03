from __future__ import annotations

import hashlib
import io
import os
import time
import uuid

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, select, text

from app.core.config import get_settings
from app.core.crypto import sign_s2s_request
from app.core.db_session import get_session_factory
from app.core.rate_limit import get_rate_limiter
from app.main import create_app
from app.models.db_orm import INTERNAL_SCHEMA, AuditLog, Base, User
from app.services import ai_service
from app.services.connection_manager import ConnectionManager, get_connection_manager, set_connection_manager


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


def _make_png_bytes(color: tuple[int, int, int] = (24, 119, 242)) -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", (64, 64), color=color)
    img.save(buf, format="PNG")
    return buf.getvalue()


def _signup(client: TestClient, name: str, email: str) -> tuple[str, dict[str, str]]:
    r = client.post(
        "/api/auth/signup",
        json={"full_name": name, "email": email, "password": "StrongPassword123!"},
    )
    assert r.status_code == 201, r.text
    data = r.json()
    return data["user"]["id"], {"X-CSRF-Token": data["csrf_token"]}


def test_two_user_two_database_end_to_end_isolation(
    monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    db_url = _get_test_db_url()
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("JWT_SECRET_KEY", "test-jwt-secret-at-least-thirty-two-bytes-long!")
    monkeypatch.setenv("ENCRYPTION_MASTER_KEY", "test-master-key-at-least-thirty-two-bytes!!")
    monkeypatch.setenv("N8N_S2S_HMAC_SECRET", "test-s2s-secret-at-least-thirty-two-bytes!!")
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("ALLOW_PRIVATE_DB_HOSTS", "true")
    monkeypatch.setenv("UPLOAD_STORAGE_DIR", str(tmp_path / "diagrams"))
    monkeypatch.setenv("AI_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "fake-gemini-key-for-unit-mock")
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

    # Create TWO distinct isolated target PostgreSQL databases & roles (Alice DB & Bob DB)
    suffix = uuid.uuid4().hex[:8]
    alice_db = f"s2s_alice_db_{suffix}"
    bob_db = f"s2s_bob_db_{suffix}"
    alice_role = f"s2s_alice_u_{suffix}"
    bob_role = f"s2s_bob_u_{suffix}"
    alice_db_pw = f"AliceDbPw_{suffix}!"
    bob_db_pw = f"BobDbPw_{suffix}!"

    admin_url = cm.engine.url.set(database="postgres")
    admin_engine = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    with admin_engine.connect() as conn:
        conn.execute(text(f"CREATE ROLE \"{alice_role}\" WITH LOGIN PASSWORD '{alice_db_pw}'"))
        conn.execute(text(f"CREATE ROLE \"{bob_role}\" WITH LOGIN PASSWORD '{bob_db_pw}'"))
        conn.execute(text(f'CREATE DATABASE "{alice_db}" OWNER "{alice_role}"'))
        conn.execute(text(f'CREATE DATABASE "{bob_db}" OWNER "{bob_role}"'))
    admin_engine.dispose()

    alice_email = _unique_email("alice-e2e")
    bob_email = _unique_email("bob-e2e")

    # Mock Gemini extraction & reasoning output based on distinct diagrams per call
    call_counter = {"vision": 0}

    def _fake_gemini(*, model, parts, system_instruction, settings):
        import json as _json

        if not any("inline_data" in p for p in parts):
            ctx = _json.loads(parts[0]["text"])
            return {"er_model": ctx["er_model"], "pending_questions": [], "warnings": []}

        call_counter["vision"] += 1
        if call_counter["vision"] == 1:
            # Alice's ERP diagram with an UNKNOWN cardinality requiring clarification
            return {
                "confidence": 0.91,
                "entities": [
                    {
                        "name": "Department",
                        "attributes": [
                            {"name": "dept_id", "type": "SERIAL", "primary_key": True},
                            {"name": "dept_name", "type": "VARCHAR(100)", "nullable": False},
                        ],
                    },
                    {
                        "name": "Professor",
                        "attributes": [
                            {"name": "prof_id", "type": "INTEGER", "primary_key": True},
                            {"name": "full_name", "type": "VARCHAR(120)", "nullable": False},
                        ],
                    },
                ],
                "relationships": [
                    {
                        "name": "employs",
                        "entity_a": "Department",
                        "entity_b": "Professor",
                        "cardinality": "UNKNOWN",
                    }
                ],
                "ambiguities": ["Arrow direction unclear on employs diamond"],
            }
        # Bob's Shop diagram
        return {
            "confidence": 0.96,
            "entities": [
                {
                    "name": "Customer",
                    "attributes": [
                        {"name": "customer_id", "type": "SERIAL", "primary_key": True},
                        {"name": "email", "type": "VARCHAR(150)", "nullable": False, "unique": True},
                    ],
                },
                {
                    "name": "Invoice",
                    "attributes": [
                        {"name": "invoice_id", "type": "INTEGER", "primary_key": True},
                        {"name": "total_amount", "type": "NUMERIC(10, 2)", "nullable": False},
                    ],
                },
            ],
            "relationships": [
                {
                    "name": "billed_to",
                    "entity_a": "Customer",
                    "entity_b": "Invoice",
                    "cardinality": "1:N",
                }
            ],
            "ambiguities": [],
        }

    monkeypatch.setattr(ai_service, "_call_gemini_generate_content", _fake_gemini)

    app = create_app()
    db_host = cm.engine.url.host or "localhost"
    db_port = cm.engine.url.port or 5433

    try:
        with TestClient(app) as alice_client, TestClient(app) as bob_client:
            alice_id, alice_hdrs = _signup(alice_client, "Alice Architect", alice_email)
            bob_id, bob_hdrs = _signup(bob_client, "Bob Builder", bob_email)

            # 1. Both users register separate external PostgreSQL connections
            c_alice = alice_client.post(
                "/api/connections",
                json={
                    "name": "Alice University DB",
                    "host": db_host,
                    "port": db_port,
                    "database_name": alice_db,
                    "username": alice_role,
                    "password": alice_db_pw,
                    "default_schema": "alice_uni",
                    "ssl_mode": "prefer",
                    "is_default": True,
                },
                headers=alice_hdrs,
            )
            assert c_alice.status_code == 201, c_alice.text
            alice_conn_id = c_alice.json()["id"]

            c_bob = bob_client.post(
                "/api/connections",
                json={
                    "name": "Bob Billing DB",
                    "host": db_host,
                    "port": db_port,
                    "database_name": bob_db,
                    "username": bob_role,
                    "password": bob_db_pw,
                    "default_schema": "bob_shop",
                    "ssl_mode": "prefer",
                    "is_default": True,
                },
                headers=bob_hdrs,
            )
            assert c_bob.status_code == 201, c_bob.text
            bob_conn_id = c_bob.json()["id"]

            # 2. Alice creates her project and tries invalid spoofed image first
            p_alice = alice_client.post(
                "/api/projects",
                json={
                    "name": "University Registry",
                    "mode": "create",
                    "connection_id": alice_conn_id,
                    "target_schema": "alice_uni",
                },
                headers=alice_hdrs,
            )
            assert p_alice.status_code == 201
            alice_proj_id = p_alice.json()["id"]

            bad_upload = alice_client.post(
                f"/api/projects/{alice_proj_id}/analyze",
                files={"diagram": ("malicious.png", b"<script>alert(1)</script>", "image/png")},
                headers=alice_hdrs,
            )
            assert bad_upload.status_code == 422
            assert bad_upload.json()["error_code"] == "INVALID_IMAGE_FILE"

            # 3. Alice uploads real PNG diagram -> triggers clarification question
            ok_upload = alice_client.post(
                f"/api/projects/{alice_proj_id}/analyze",
                files={"diagram": ("university.png", _make_png_bytes((20, 80, 200)), "image/png")},
                data={"target_schema": "alice_uni", "connection_id": alice_conn_id},
                headers=alice_hdrs,
            )
            assert ok_upload.status_code == 200, ok_upload.text
            detail = ok_upload.json()
            assert detail["project"]["status"] == "clarification_needed"
            pending = detail["er_model_state"]["pending_questions"]
            assert len(pending) == 1
            q_id = pending[0]["id"]

            # Private diagram download works for Alice
            diag_resp = alice_client.get(f"/api/projects/{alice_proj_id}/diagram")
            assert diag_resp.status_code == 200
            assert diag_resp.headers["content-type"].startswith("image/png")

            # Cannot generate SQL preview until clarification is answered
            early_preview = alice_client.post(
                f"/api/projects/{alice_proj_id}/preview",
                json={},
                headers=alice_hdrs,
            )
            assert early_preview.status_code == 422
            assert early_preview.json()["error_code"] == "CLARIFICATION_REQUIRED"

            # 4. Alice submits clarification -> transitions cleanly to er_review
            clar = alice_client.post(
                f"/api/projects/{alice_proj_id}/clarifications",
                json={"answers": {q_id: "1:N"}},
                headers=alice_hdrs,
            )
            assert clar.status_code == 200, clar.text
            assert clar.json()["project"]["status"] == "er_review"
            assert clar.json()["er_model_state"]["pending_questions"] == []

            # Alice edits ER model manually via PUT /er-model (adds office_code attribute)
            edited_model = clar.json()["er_model_state"]["er_model"]
            edited_model["entities"][1]["attributes"].append(
                {"name": "office_code", "type": "VARCHAR(20)", "primary_key": False, "nullable": True}
            )
            edit_resp = alice_client.put(
                f"/api/projects/{alice_proj_id}/er-model",
                json={"er_model": edited_model},
                headers=alice_hdrs,
            )
            assert edit_resp.status_code == 200
            assert edit_resp.json()["er_model_state"]["version"] == 3

            # 5. Alice generates bound SQL preview
            prev_resp = alice_client.post(
                f"/api/projects/{alice_proj_id}/preview",
                json={"target_schema": "alice_uni", "connection_id": alice_conn_id},
                headers=alice_hdrs,
            )
            assert prev_resp.status_code == 200, prev_resp.text
            prev_data = prev_resp.json()
            preview_id = prev_data["preview_id"]
            assert prev_data["connection_id"] == alice_conn_id
            assert prev_data["target_database"] == alice_db
            assert prev_data["approved"] is False
            assert '"office_code"' in prev_data["sql"]

            # Execution BEFORE explicit /approve MUST fail
            unapproved_exec = alice_client.post(
                f"/api/projects/{alice_proj_id}/execute",
                json={"preview_id": preview_id, "approved": True},
                headers=alice_hdrs,
            )
            assert unapproved_exec.status_code == 400
            assert unapproved_exec.json()["error_code"] == "EXECUTION_NOT_APPROVED"

            # Tampered sql_sha256 during approval MUST fail
            bad_approve = alice_client.post(
                f"/api/projects/{alice_proj_id}/approve",
                json={"preview_id": preview_id, "sql_sha256": "0" * 64},
                headers=alice_hdrs,
            )
            assert bad_approve.status_code == 409
            assert bad_approve.json()["error_code"] == "PREVIEW_SQL_MISMATCH"

            # Explicit approval succeeds
            ok_approve = alice_client.post(
                f"/api/projects/{alice_proj_id}/approve",
                json={"preview_id": preview_id, "sql_sha256": prev_data["sql_sha256"]},
                headers=alice_hdrs,
            )
            assert ok_approve.status_code == 200
            assert ok_approve.json()["approved"] is True

            # 6. Execute approved plan strictly against Alice's external DB
            exec_alice = alice_client.post(
                f"/api/projects/{alice_proj_id}/execute",
                json={"preview_id": preview_id, "approved": True, "connection_id": alice_conn_id},
                headers=alice_hdrs,
            )
            assert exec_alice.status_code == 200, exec_alice.text
            exec_data = exec_alice.json()
            assert exec_data["target_database"] == alice_db
            assert exec_data["schema_name"] == "alice_uni"
            assert exec_data["verification"]["overall_status"] == "passed"

            # History & Result endpoints return completed execution for Alice
            assert alice_client.get(f"/api/projects/{alice_proj_id}/result").status_code == 200
            hist = alice_client.get(f"/api/projects/{alice_proj_id}/history")
            assert hist.status_code == 200
            assert len(hist.json()["executions"]) == 1

            # 7. Bob creates his own project & executes in bob_db
            p_bob = bob_client.post(
                "/api/projects",
                json={
                    "name": "Billing System",
                    "mode": "create",
                    "connection_id": bob_conn_id,
                    "target_schema": "bob_shop",
                },
                headers=bob_hdrs,
            )
            assert p_bob.status_code == 201
            bob_proj_id = p_bob.json()["id"]

            bob_analyze = bob_client.post(
                f"/api/projects/{bob_proj_id}/analyze",
                files={"diagram": ("shop.png", _make_png_bytes((220, 90, 40)), "image/png")},
                headers=bob_hdrs,
            )
            assert bob_analyze.status_code == 200
            bob_prev = bob_client.post(
                f"/api/projects/{bob_proj_id}/preview",
                json={},
                headers=bob_hdrs,
            ).json()
            assert bob_client.post(
                f"/api/projects/{bob_proj_id}/approve",
                json={"preview_id": bob_prev["preview_id"], "sql_sha256": bob_prev["sql_sha256"]},
                headers=bob_hdrs,
            ).status_code == 200
            bob_exec = bob_client.post(
                f"/api/projects/{bob_proj_id}/execute",
                json={"preview_id": bob_prev["preview_id"], "approved": True},
                headers=bob_hdrs,
            )
            assert bob_exec.status_code == 200, bob_exec.text
            assert bob_exec.json()["target_database"] == bob_db

            # 8. Verify PHYSICAL DATABASE ISOLATION on PostgreSQL server!
            alice_eng = create_engine(
                cm.engine.url.set(database=alice_db, username=alice_role, password=alice_db_pw)
            )
            bob_eng = create_engine(
                cm.engine.url.set(database=bob_db, username=bob_role, password=bob_db_pw)
            )
            try:
                with alice_eng.connect() as conn:
                    a_tables = {
                        r[0]
                        for r in conn.execute(
                            text(
                                "SELECT table_name FROM information_schema.tables "
                                "WHERE table_schema = 'alice_uni'"
                            )
                        ).fetchall()
                    }
                    b_in_a = conn.execute(
                        text(
                            "SELECT COUNT(*) FROM information_schema.tables "
                            "WHERE table_schema = 'bob_shop'"
                        )
                    ).scalar_one()
                    assert a_tables == {"Department", "Professor"}
                    assert b_in_a == 0

                with bob_eng.connect() as conn:
                    b_tables = {
                        r[0]
                        for r in conn.execute(
                            text(
                                "SELECT table_name FROM information_schema.tables "
                                "WHERE table_schema = 'bob_shop'"
                            )
                        ).fetchall()
                    }
                    a_in_b = conn.execute(
                        text(
                            "SELECT COUNT(*) FROM information_schema.tables "
                            "WHERE table_schema = 'alice_uni'"
                        )
                    ).scalar_one()
                    assert b_tables == {"Customer", "Invoice"}
                    assert a_in_b == 0
            finally:
                alice_eng.dispose()
                bob_eng.dispose()

            # Confirm internal SaaS DB itself did NOT receive user schemas
            with cm.engine.connect() as conn:
                internal_count = conn.execute(
                    text(
                        "SELECT COUNT(*) FROM information_schema.tables "
                        "WHERE table_schema IN ('alice_uni', 'bob_shop')"
                    )
                ).scalar_one()
                assert internal_count == 0

            # 9. Cross-tenant attack matrix: Bob CANNOT access ANY resource of Alice
            assert alice_proj_id not in [p["id"] for p in bob_client.get("/api/projects").json()["projects"]]
            assert bob_client.get(f"/api/projects/{alice_proj_id}").status_code == 403
            assert bob_client.get(f"/api/projects/{alice_proj_id}/diagram").status_code == 403
            assert bob_client.get(f"/api/projects/{alice_proj_id}/result").status_code == 403
            assert bob_client.get(f"/api/projects/{alice_proj_id}/history").status_code == 403
            assert bob_client.patch(
                f"/api/projects/{alice_proj_id}", json={"name": "Pwned"}, headers=bob_hdrs
            ).status_code == 403
            assert bob_client.post(
                f"/api/projects/{alice_proj_id}/preview", json={}, headers=bob_hdrs
            ).status_code == 403
            assert bob_client.post(
                f"/api/projects/{alice_proj_id}/approve",
                json={"preview_id": preview_id},
                headers=bob_hdrs,
            ).status_code == 403
            assert bob_client.post(
                f"/api/projects/{alice_proj_id}/execute",
                json={"preview_id": preview_id, "approved": True},
                headers=bob_hdrs,
            ).status_code == 403
            # Bob cannot attach Alice's connection ID to Bob's project
            assert bob_client.patch(
                f"/api/projects/{bob_proj_id}",
                json={"connection_id": alice_conn_id},
                headers=bob_hdrs,
            ).status_code == 403
            assert bob_client.delete(
                f"/api/projects/{alice_proj_id}", headers=bob_hdrs
            ).status_code == 403

            # 10. Signed S2S HMAC check on /api/projects/{alice_proj_id}/result
            with TestClient(app) as s2s_client:
                ts, sig = sign_s2s_request(alice_id, alice_proj_id, settings=get_settings())
                s2s_ok = s2s_client.get(
                    f"/api/projects/{alice_proj_id}/result",
                    headers={
                        "X-S2S-User-Id": alice_id,
                        "X-S2S-Project-Id": alice_proj_id,
                        "X-S2S-Timestamp": ts,
                        "X-S2S-Signature": sig,
                    },
                )
                assert s2s_ok.status_code == 200

                # Forged signature rejected
                s2s_bad = s2s_client.get(
                    f"/api/projects/{alice_proj_id}/result",
                    headers={
                        "X-S2S-User-Id": alice_id,
                        "X-S2S-Project-Id": alice_proj_id,
                        "X-S2S-Timestamp": ts,
                        "X-S2S-Signature": "deadbeef",
                    },
                )
                assert s2s_bad.status_code == 401

            # Delete project removes uploaded diagram folder safely
            assert alice_client.delete(
                f"/api/projects/{alice_proj_id}", headers=alice_hdrs
            ).status_code == 200
            assert alice_client.get(f"/api/projects/{alice_proj_id}").status_code == 404
    finally:
        with get_session_factory(cm.engine)() as db:
            for u in db.scalars(select(User).where(User.email.in_([alice_email, bob_email]))).all():
                db.delete(u)
            db.commit()

        clean_eng = create_engine(admin_url, isolation_level="AUTOCOMMIT")
        with clean_eng.connect() as conn:
            for db_name in (alice_db, bob_db):
                conn.execute(
                    text(
                        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                        "WHERE datname = :db AND pid <> pg_backend_pid()"
                    ),
                    {"db": db_name},
                )
                conn.execute(text(f'DROP DATABASE IF EXISTS "{db_name}"'))
            conn.execute(text(f'DROP ROLE IF EXISTS "{alice_role}"'))
            conn.execute(text(f'DROP ROLE IF EXISTS "{bob_role}"'))
        clean_eng.dispose()

        set_connection_manager(prev_cm)
        cm.dispose()
        get_rate_limiter().reset()
        get_settings.cache_clear()
