from __future__ import annotations

from sqlalchemy import text

from app.models.er_model import (
    AttributeInput,
    ERModelInput,
    EntityInput,
    RelationshipInput,
    SchemaPreviewRequest,
)
from app.services.database_verifier import verify_database
from app.services.er_validator import validate_preview_request
from app.services.sample_generator import generate_sample_data
from app.services.schema_compiler import compile_er_model
from app.services.sql_executor import execute_ddl_and_seed
from tests.conftest import drop_schema_if_exists


def test_verification_passes_and_leaves_no_probe_rows(pg_manager) -> None:
    schema_name = "test_s2s_verify_ok"
    drop_schema_if_exists(pg_manager, schema_name)
    try:
        req = SchemaPreviewRequest(
            project_id="proj_verify_ok",
            target_schema=schema_name,
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="User",
                        attributes=[
                            AttributeInput(name="user_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="username", type="VARCHAR(50)", not_null=True),
                        ],
                    ),
                    EntityInput(
                        name="Profile",
                        attributes=[
                            AttributeInput(name="profile_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="bio", type="TEXT"),
                        ],
                    ),
                    EntityInput(
                        name="Role",
                        attributes=[
                            AttributeInput(name="role_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="role_name", type="VARCHAR(50)", not_null=True),
                        ],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="has_profile",
                        entity_a="User",
                        entity_b="Profile",
                        cardinality="1:1",
                    ),
                    RelationshipInput(
                        name="user_roles",
                        entity_a="User",
                        entity_b="Role",
                        cardinality="M:N",
                    ),
                ],
            ),
        )
        plan = compile_er_model(validate_preview_request(req))
        samples = generate_sample_data(plan)

        with pg_manager.transaction() as conn:
            execute_ddl_and_seed(conn, plan, samples)
            result = verify_database(conn, plan, samples)

        assert result.overall_status == "passed"
        assert result.table_creation is True
        assert result.valid_inserts is True
        assert result.duplicate_primary_key_blocked is True
        assert result.invalid_foreign_key_blocked is True
        assert result.null_primary_key_blocked is True
        assert result.not_null_enforcement is True
        assert result.junction_table_constraints is True
        assert result.relationship_correctness is True

        # Ensure negative/probe tests left exact sample row counts untouched
        with pg_manager.engine.connect() as conn:
            user_count = conn.execute(
                text(f'SELECT COUNT(*) FROM "{schema_name}"."User"')
            ).scalar_one()
            junction_count = conn.execute(
                text(f'SELECT COUNT(*) FROM "{schema_name}"."user_roles"')
            ).scalar_one()
        assert user_count == len(samples["User"])
        assert junction_count == len(samples["user_roles"])
    finally:
        drop_schema_if_exists(pg_manager, schema_name)


def test_verification_detects_missing_foreign_key(pg_manager) -> None:
    schema_name = "test_s2s_verify_fail"
    drop_schema_if_exists(pg_manager, schema_name)
    try:
        req = SchemaPreviewRequest(
            project_id="proj_verify_fail",
            target_schema=schema_name,
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="Author",
                        attributes=[
                            AttributeInput(name="author_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="name", type="VARCHAR(100)", not_null=True),
                        ],
                    ),
                    EntityInput(
                        name="Book",
                        attributes=[
                            AttributeInput(name="book_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="title", type="VARCHAR(100)", not_null=True),
                        ],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="writes",
                        entity_a="Author",
                        entity_b="Book",
                        cardinality="1:N",
                    )
                ],
            ),
        )
        plan = compile_er_model(validate_preview_request(req))
        samples = generate_sample_data(plan)

        with pg_manager.transaction() as conn:
            execute_ddl_and_seed(conn, plan, samples)
            # Drop the FK constraint intentionally to confirm verifier detects failure
            conn.execute(
                text(
                    f'ALTER TABLE "{schema_name}"."Book" DROP CONSTRAINT "fk_Book_author_id";'
                )
            )
            result = verify_database(conn, plan, samples)

        assert result.overall_status == "failed"
        assert result.invalid_foreign_key_blocked is False
        assert result.relationship_correctness is False
    finally:
        drop_schema_if_exists(pg_manager, schema_name)


def test_verification_passes_with_unique_non_pk_string_columns(pg_manager) -> None:
    schema_name = "test_s2s_verify_unique_str"
    drop_schema_if_exists(pg_manager, schema_name)
    try:
        req = SchemaPreviewRequest(
            project_id="proj_verify_unique_str",
            target_schema=schema_name,
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="DEPARTMENT",
                        attributes=[
                            AttributeInput(name="dept_id", type="SERIAL", primary_key=True),
                            AttributeInput(name="dept_name", type="VARCHAR(100)", not_null=True, unique=True),
                            AttributeInput(name="dept_code", type="VARCHAR(8)", not_null=True, unique=True),
                        ],
                    ),
                    EntityInput(
                        name="PROFESSOR",
                        attributes=[
                            AttributeInput(name="prof_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="full_name", type="VARCHAR(120)", not_null=True, unique=True),
                            AttributeInput(name="email", type="VARCHAR(20)", not_null=True, unique=True),
                        ],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="TEACHES",
                        entity_a="DEPARTMENT",
                        entity_b="PROFESSOR",
                        cardinality="1:N",
                    )
                ],
            ),
        )
        plan = compile_er_model(validate_preview_request(req))
        samples = generate_sample_data(plan)

        with pg_manager.transaction() as conn:
            execute_ddl_and_seed(conn, plan, samples)
            result = verify_database(conn, plan, samples)

        assert result.overall_status == "passed"
        assert result.table_creation is True
        assert result.valid_inserts is True
        assert result.duplicate_primary_key_blocked is True
        assert result.invalid_foreign_key_blocked is True
        assert result.null_primary_key_blocked is True
        assert result.not_null_enforcement is True
        assert result.relationship_correctness is True
    finally:
        drop_schema_if_exists(pg_manager, schema_name)
