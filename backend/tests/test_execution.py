from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy import text

from app.models.er_model import (
    AttributeInput,
    ERModelInput,
    EntityInput,
    RelationshipInput,
    SchemaPreviewRequest,
)
from app.services.er_validator import validate_preview_request
from app.services.sample_generator import generate_sample_data
from app.services.schema_compiler import compile_er_model
from app.services.sql_executor import execute_ddl_and_seed
from app.utils.error_handler import SqlExecutionError
from tests.conftest import drop_schema_if_exists


def _sample_college_payload(schema_name: str) -> dict:
    return {
        "project_id": f"proj_{schema_name}",
        "target_schema": schema_name,
        "er_model": {
            "entities": [
                {
                    "name": "Department",
                    "attributes": [
                        {"name": "dept_id", "type": "SERIAL", "primary_key": True},
                        {"name": "dept_name", "type": "VARCHAR(100)", "not_null": True},
                    ],
                },
                {
                    "name": "Student",
                    "attributes": [
                        {"name": "student_id", "type": "INTEGER", "primary_key": True},
                        {"name": "name", "type": "VARCHAR(100)", "not_null": True},
                        {"name": "email", "type": "VARCHAR(150)", "unique": True},
                    ],
                },
                {
                    "name": "Course",
                    "attributes": [
                        {"name": "course_id", "type": "INTEGER", "primary_key": True},
                        {"name": "course_name", "type": "VARCHAR(100)", "not_null": True},
                    ],
                },
            ],
            "relationships": [
                {
                    "name": "belongs_to",
                    "entity_a": "Department",
                    "entity_b": "Student",
                    "cardinality": "1:N",
                },
                {
                    "name": "Enrollment",
                    "entity_a": "Student",
                    "entity_b": "Course",
                    "cardinality": "M:N",
                },
            ],
        },
    }


def test_execution_requires_approval(authed_client) -> None:
    client, headers = authed_client
    preview_resp = client.post(
        "/api/schema/preview", json=_sample_college_payload("test_unapproved"), headers=headers
    )
    assert preview_resp.status_code == 200
    preview_id = preview_resp.json()["preview_id"]

    exec_resp = client.post(
        "/api/schema/execute-and-verify",
        json={
            "project_id": "proj_test_unapproved",
            "preview_id": preview_id,
            "approved": False,
        },
        headers=headers,
    )
    assert exec_resp.status_code == 400
    assert exec_resp.json()["error_code"] == "EXECUTION_NOT_APPROVED"


def test_execution_rejects_mismatched_project_and_missing_preview(
    authed_client,
) -> None:
    client, headers = authed_client
    preview_resp = client.post(
        "/api/schema/preview", json=_sample_college_payload("test_mismatch"), headers=headers
    )
    preview_id = preview_resp.json()["preview_id"]

    mismatch_resp = client.post(
        "/api/schema/execute-and-verify",
        json={
            "project_id": "wrong_project",
            "preview_id": preview_id,
            "approved": True,
        },
        headers=headers,
    )
    assert mismatch_resp.status_code == 422
    assert mismatch_resp.json()["error_code"] == "PROJECT_MISMATCH"

    missing_resp = client.post(
        "/api/schema/execute-and-verify",
        json={
            "project_id": "proj_test_mismatch",
            "preview_id": "preview_does_not_exist",
            "approved": True,
        },
        headers=headers,
    )
    assert missing_resp.status_code == 404
    assert missing_resp.json()["error_code"] == "PREVIEW_NOT_FOUND"


def test_end_to_end_execution_in_postgres(
    authed_client, pg_manager
) -> None:
    client, headers = authed_client
    schema_name = "test_s2s_exec"
    drop_schema_if_exists(pg_manager, schema_name)
    try:
        # Preview step
        preview_resp = client.post(
            "/api/schema/preview", json=_sample_college_payload(schema_name), headers=headers
        )
        assert preview_resp.status_code == 200
        preview_id = preview_resp.json()["preview_id"]

        # Execute & Verify step
        exec_resp = client.post(
            "/api/schema/execute-and-verify",
            json={
                "project_id": f"proj_{schema_name}",
                "preview_id": preview_id,
                "approved": True,
            },
            headers=headers,
        )
        assert exec_resp.status_code == 200
        data = exec_resp.json()
        assert data["status"] == "completed"
        assert data["schema_name"] == schema_name
        assert data["verification"]["overall_status"] == "passed"
        assert data["verification"]["table_creation"] is True
        assert data["verification"]["valid_inserts"] is True
        assert data["verification"]["duplicate_primary_key_blocked"] is True
        assert data["verification"]["invalid_foreign_key_blocked"] is True
        assert data["verification"]["null_primary_key_blocked"] is True
        assert data["verification"]["junction_table_constraints"] is True
        assert data["verification"]["relationship_correctness"] is True

        # Confirm tables & sample rows were genuinely populated
        tables_by_name = {t["name"]: t for t in data["tables"]}
        assert {"Department", "Student", "Course", "Enrollment"} == set(tables_by_name)
        assert len(tables_by_name["Student"]["sample_rows"]) == 3
        assert len(tables_by_name["Enrollment"]["sample_rows"]) == 3

        # Confirm GET /api/schemas includes the created schema
        schemas_resp = client.get("/api/schemas")
        assert schemas_resp.status_code == 200
        assert schema_name in schemas_resp.json()["schemas"]

        # Confirm GET /api/projects/{project_id}/result returns persisted result
        res_resp = client.get(f"/api/projects/proj_{schema_name}/result")
        assert res_resp.status_code == 200
        assert res_resp.json()["preview_id"] == preview_id

        # Confirm GET /api/projects/unknown/result returns 404
        not_found = client.get("/api/projects/unknown_proj_999/result")
        assert not_found.status_code == 404

        # Confirm /health and /api/connections/test
        health_resp = client.get("/health")
        assert health_resp.status_code == 200
        assert health_resp.json()["database"] == "connected"

        db_url = pg_manager.engine.url
        conn_resp = client.post(
            "/api/connections/test",
            json={
                "host": db_url.host or "localhost",
                "port": db_url.port or 5433,
                "database_name": db_url.database or "sketch2schema",
                "username": db_url.username or "postgres",
                "password": db_url.password or "postgres",
                "ssl_mode": "prefer",
            },
            headers=headers,
        )
        assert conn_resp.status_code == 200
        assert conn_resp.json()["status"] == "connected"
    finally:
        drop_schema_if_exists(pg_manager, schema_name)


def test_transaction_rollback_on_failure(pg_manager) -> None:
    schema_name = "test_s2s_rollback"
    drop_schema_if_exists(pg_manager, schema_name)
    try:
        req = SchemaPreviewRequest(
            project_id="proj_rollback",
            target_schema=schema_name,
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="Parent",
                        attributes=[
                            AttributeInput(name="parent_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="label", type="VARCHAR(50)"),
                        ],
                    ),
                    EntityInput(
                        name="Child",
                        attributes=[
                            AttributeInput(name="child_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="note", type="VARCHAR(50)"),
                        ],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="parent_child",
                        entity_a="Parent",
                        entity_b="Child",
                        cardinality="1:N",
                    )
                ],
            ),
        )
        plan = compile_er_model(validate_preview_request(req))
        # Corrupt sample data on Child to trigger FK error mid-transaction
        bad_samples = generate_sample_data(plan)
        bad_samples["Child"][0]["parent_id"] = 999999

        try:
            with pg_manager.transaction() as conn:
                execute_ddl_and_seed(conn, plan, bad_samples)
            assert False, "Expected SqlExecutionError"
        except SqlExecutionError as exc:
            assert exc.error_code == "SAMPLE_DATA_INSERTION_ERROR"

        # Verify rollback: neither Parent nor Child should exist in PostgreSQL
        with pg_manager.engine.connect() as conn:
            count = conn.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM information_schema.tables
                    WHERE table_schema = :schema_name
                    """
                ),
                {"schema_name": schema_name},
            ).scalar_one()
        assert count == 0
    finally:
        drop_schema_if_exists(pg_manager, schema_name)


def test_duplicate_table_returns_409_and_reserved_keywords_and_types_work(
    authed_client, pg_manager
) -> None:
    client, headers = authed_client
    schema_name = "test_s2s_types_kw"
    drop_schema_if_exists(pg_manager, schema_name)
    try:
        payload = {
            "project_id": "proj_types_kw",
            "target_schema": schema_name,
            "er_model": {
                "entities": [
                    {
                        "name": "user",
                        "attributes": [
                            {"name": "id", "type": "UUID", "primary_key": True},
                            {"name": "email", "type": "VARCHAR(120)", "not_null": True, "unique": True},
                            {"name": "is_active", "type": "BOOLEAN", "not_null": True},
                            {"name": "joined_on", "type": "DATE"},
                        ],
                    },
                    {
                        "name": "order",
                        "attributes": [
                            {"name": "id", "type": "SERIAL", "primary_key": True},
                            {"name": "amount", "type": "NUMERIC(10, 2)", "not_null": True},
                            {"name": "weight", "type": "DOUBLE PRECISION"},
                            {"name": "created_at", "type": "TIMESTAMP"},
                            {"name": "notes", "type": "TEXT"},
                        ],
                    },
                ],
                "relationships": [
                    {
                        "name": "places",
                        "entity_a": "user",
                        "entity_b": "order",
                        "cardinality": "1:N",
                    }
                ],
            },
        }
        p1 = client.post("/api/schema/preview", json=payload, headers=headers)
        assert p1.status_code == 200
        preview_id_1 = p1.json()["preview_id"]

        exec1 = client.post(
            "/api/schema/execute-and-verify",
            json={
                "project_id": "proj_types_kw",
                "preview_id": preview_id_1,
                "approved": True,
            },
            headers=headers,
        )
        assert exec1.status_code == 200
        assert exec1.json()["verification"]["overall_status"] == "passed"

        # Executing a second preview into the same schema with existing tables returns 409
        p2 = client.post("/api/schema/preview", json=payload, headers=headers)
        assert p2.status_code == 200
        exec2 = client.post(
            "/api/schema/execute-and-verify",
            json={
                "project_id": "proj_types_kw",
                "preview_id": p2.json()["preview_id"],
                "approved": True,
            },
            headers=headers,
        )
        assert exec2.status_code == 409
        assert exec2.json()["error_code"] == "DUPLICATE_SCHEMA_OR_TABLE"

        # Disallowed metadata host in /api/connections/test is blocked safely without leaking password
        bad_conn = client.post(
            "/api/connections/test",
            json={
                "host": "169.254.169.254",
                "port": 5432,
                "database_name": "db",
                "username": "user",
                "password": "secretpass",
                "ssl_mode": "prefer",
            },
            headers=headers,
        )
        assert bad_conn.status_code == 200
        assert bad_conn.json()["status"] == "failed"
        assert bad_conn.json()["error_category"] == "ssrf_blocked"
        assert "secretpass" not in bad_conn.text
    finally:
        drop_schema_if_exists(pg_manager, schema_name)
