from __future__ import annotations

from fastapi.testclient import TestClient

from app.models.er_model import (
    AttributeInput,
    ERModelInput,
    EntityInput,
    RelationshipInput,
    SchemaPreviewRequest,
)
from app.services.er_validator import validate_preview_request
from app.services.schema_compiler import compile_er_model


def _compile(req: SchemaPreviewRequest):
    return compile_er_model(validate_preview_request(req))


def test_compile_simple_entity() -> None:
    plan = _compile(
        SchemaPreviewRequest(
            project_id="p1",
            target_schema="simple_db",
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="Customer",
                        attributes=[
                            AttributeInput(name="customer_id", type="SERIAL", primary_key=True),
                            AttributeInput(name="full_name", type="VARCHAR(120)", not_null=True),
                            AttributeInput(name="balance", type="NUMERIC(10, 2)"),
                        ],
                    )
                ]
            ),
        )
    )
    assert 'CREATE SCHEMA IF NOT EXISTS "simple_db";' in plan.sql
    assert 'CREATE TABLE "simple_db"."Customer"' in plan.sql
    assert '"customer_id" SERIAL NOT NULL' in plan.sql
    assert '"full_name" VARCHAR(120) NOT NULL' in plan.sql
    assert '"balance" NUMERIC(10, 2)' in plan.sql
    assert 'CONSTRAINT "pk_Customer" PRIMARY KEY ("customer_id")' in plan.sql


def test_compile_one_to_many_and_n_to_one() -> None:
    plan = _compile(
        SchemaPreviewRequest(
            project_id="p2",
            target_schema="org_db",
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="Employee",
                        attributes=[
                            AttributeInput(name="emp_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="name", type="VARCHAR(100)", not_null=True),
                        ],
                    ),
                    EntityInput(
                        name="Department",
                        attributes=[
                            AttributeInput(name="department_id", type="SERIAL", primary_key=True),
                            AttributeInput(name="dept_name", type="VARCHAR(80)", unique=True),
                        ],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="works_in",
                        entity_a="Department",
                        entity_b="Employee",
                        cardinality="1:N",
                    )
                ],
            ),
        )
    )
    # Department must appear before Employee in topological order
    table_names = [t.name for t in plan.tables]
    assert table_names.index("Department") < table_names.index("Employee")

    emp_table = next(t for t in plan.tables if t.name == "Employee")
    fk_col = next(c for c in emp_table.columns if c.name == "department_id")
    # SERIAL parent PK maps to INTEGER FK
    assert fk_col.type == "INTEGER"
    assert fk_col.foreign_key is True
    assert fk_col.references_table == "Department"
    assert 'REFERENCES "org_db"."Department" ("department_id")' in plan.sql


def test_compile_many_to_many_creates_junction_table() -> None:
    plan = _compile(
        SchemaPreviewRequest(
            project_id="p3",
            target_schema="school",
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="Student",
                        attributes=[
                            AttributeInput(name="student_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="name", type="VARCHAR(100)"),
                        ],
                    ),
                    EntityInput(
                        name="Course",
                        attributes=[
                            AttributeInput(name="course_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="course_name", type="VARCHAR(100)"),
                        ],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="Enrollment",
                        entity_a="Student",
                        entity_b="Course",
                        cardinality="M:N",
                    )
                ],
            ),
        )
    )
    table_names = [t.name for t in plan.tables]
    assert "Enrollment" in table_names
    junction = next(t for t in plan.tables if t.name == "Enrollment")
    assert junction.is_junction is True
    assert junction.primary_keys == ["student_id", "course_id"]
    assert len(junction.foreign_keys) == 2
    assert 'CONSTRAINT "pk_Enrollment" PRIMARY KEY ("student_id", "course_id")' in plan.sql


def test_compile_one_to_one_adds_unique_fk() -> None:
    plan = _compile(
        SchemaPreviewRequest(
            project_id="p4",
            target_schema="hr",
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="Person",
                        attributes=[
                            AttributeInput(name="person_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="name", type="VARCHAR(80)"),
                        ],
                    ),
                    EntityInput(
                        name="Passport",
                        attributes=[
                            AttributeInput(name="passport_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="passport_no", type="VARCHAR(30)", not_null=True),
                        ],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="holds",
                        entity_a="Person",
                        entity_b="Passport",
                        cardinality="1:1",
                    )
                ],
            ),
        )
    )
    passport_tbl = next(t for t in plan.tables if t.name == "Passport")
    assert "person_id" in passport_tbl.unique_columns
    assert 'CONSTRAINT "uq_Passport_person_id" UNIQUE ("person_id")' in plan.sql
    assert len(plan.warnings) == 1


def test_compile_multiple_relationships_and_reserved_keywords() -> None:
    plan = _compile(
        SchemaPreviewRequest(
            project_id="p5",
            target_schema="shop",
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="user",
                        attributes=[
                            AttributeInput(name="id", type="INTEGER", primary_key=True),
                            AttributeInput(name="select", type="VARCHAR(50)"),
                        ],
                    ),
                    EntityInput(
                        name="order",
                        attributes=[
                            AttributeInput(name="id", type="INTEGER", primary_key=True),
                            AttributeInput(name="total", type="NUMERIC(8,2)", not_null=True),
                        ],
                    ),
                    EntityInput(
                        name="item",
                        attributes=[
                            AttributeInput(name="id", type="INTEGER", primary_key=True),
                            AttributeInput(name="title", type="VARCHAR(100)"),
                        ],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="places",
                        entity_a="user",
                        entity_b="order",
                        cardinality="1:N",
                    ),
                    RelationshipInput(
                        name="order_items",
                        entity_a="order",
                        entity_b="item",
                        cardinality="M:N",
                    ),
                ],
            ),
        )
    )
    assert 'CREATE TABLE "shop"."user"' in plan.sql
    assert 'CREATE TABLE "shop"."order"' in plan.sql
    assert '"select" VARCHAR(50)' in plan.sql
    # Shared PK name "id" across order & item must be disambiguated in junction table
    junction = next(t for t in plan.tables if t.name == "order_items")
    assert junction.primary_keys == ["order_id", "item_id"]
    assert any("reserved keyword" in w for w in plan.warnings)


def test_preview_endpoint_returns_preview_without_db(client: TestClient) -> None:
    from app.core.config import Settings
    from app.core.deps import get_current_user_or_s2s
    from app.main import app
    from app.models.db_orm import User
    from app.services.connection_manager import (
        ConnectionManager,
        get_connection_manager,
        set_connection_manager,
    )

    fake_user = User(
        id="00000000-0000-0000-0000-000000000001",
        full_name="Unit Tester",
        email="unit@example.com",
        password_hash="not-used",
        is_active=True,
    )
    payload = {
        "project_id": "project_001",
        "target_schema": "generated",
        "er_model": {
            "entities": [
                {
                    "name": "Student",
                    "attributes": [
                        {"name": "student_id", "type": "INTEGER", "primary_key": True},
                        {"name": "name", "type": "VARCHAR(100)", "primary_key": False},
                    ],
                },
                {
                    "name": "Course",
                    "attributes": [
                        {"name": "course_id", "type": "INTEGER", "primary_key": True},
                        {"name": "course_name", "type": "VARCHAR(100)", "primary_key": False},
                    ],
                },
            ],
            "relationships": [
                {
                    "name": "enrolls",
                    "entity_a": "Student",
                    "entity_b": "Course",
                    "cardinality": "M:N",
                }
            ],
        },
    }
    prev_cm = get_connection_manager()
    offline_cm = ConnectionManager(
        Settings(database_url="postgresql+psycopg://postgres:postgres@127.0.0.1:59999/offline")
    )
    set_connection_manager(offline_cm)
    app.dependency_overrides[get_current_user_or_s2s] = lambda: fake_user
    try:
        resp = client.post("/api/schema/preview", json=payload)
    finally:
        app.dependency_overrides.pop(get_current_user_or_s2s, None)
        set_connection_manager(prev_cm)
        offline_cm.dispose()
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "preview_ready"
    assert body["project_id"] == "project_001"
    assert body["preview_id"].startswith("preview_")
    assert len(body["tables"]) == 3
    assert "CREATE TABLE" in body["sql"]


def test_compile_professor_department_one_to_one_shared_id_and_unique_fk() -> None:
    plan = _compile(
        SchemaPreviewRequest(
            project_id="p_1to1_id",
            target_schema="college",
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="Professor",
                        attributes=[
                            AttributeInput(name="id", type="INTEGER", primary_key=True),
                            AttributeInput(name="prof_name", type="VARCHAR(100)", not_null=True),
                        ],
                    ),
                    EntityInput(
                        name="Department",
                        attributes=[
                            AttributeInput(name="id", type="INTEGER", primary_key=True),
                            AttributeInput(name="dept_name", type="VARCHAR(100)", unique=True),
                        ],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="heads",
                        entity_a="Professor",
                        entity_b="Department",
                        cardinality="1:1",
                        fk_side="entity_a",
                    )
                ],
            ),
        )
    )
    table_names = [t.name for t in plan.tables]
    assert table_names.index("Department") < table_names.index("Professor")

    prof_tbl = next(t for t in plan.tables if t.name == "Professor")
    assert prof_tbl.primary_keys == ["id"]
    fk_col = next(c for c in prof_tbl.columns if c.foreign_key)
    assert fk_col.name == "department_id"
    assert fk_col.unique is True
    assert fk_col.references_table == "Department"
    assert fk_col.references_column == "id"
    assert "department_id" in prof_tbl.unique_columns
    assert 'CONSTRAINT "uq_Professor_department_id" UNIQUE ("department_id")' in plan.sql
    assert (
        'CONSTRAINT "fk_Professor_department_id" FOREIGN KEY ("department_id") '
        'REFERENCES "college"."Department" ("id")'
    ) in plan.sql


def test_compile_professor_department_one_to_one_reuses_dept_id_and_adds_unique() -> None:
    plan = _compile(
        SchemaPreviewRequest(
            project_id="p_1to1_reuse",
            target_schema="college",
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="Professor",
                        attributes=[
                            AttributeInput(name="prof_id", type="SERIAL", primary_key=True),
                            AttributeInput(name="name", type="VARCHAR(100)", not_null=True),
                            AttributeInput(name="dept_id", type="INTEGER"),
                        ],
                    ),
                    EntityInput(
                        name="Department",
                        attributes=[
                            AttributeInput(name="dept_id", type="SERIAL", primary_key=True),
                            AttributeInput(name="dept_name", type="VARCHAR(100)", unique=True),
                        ],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="leads",
                        entity_a="Professor",
                        entity_b="Department",
                        cardinality="1:1",
                    )
                ],
            ),
        )
    )
    prof_tbl = next(t for t in plan.tables if t.name == "Professor")
    col_names = [c.name for c in prof_tbl.columns]
    assert col_names.count("dept_id") == 1
    assert col_names == ["prof_id", "name", "dept_id"]
    dept_id_col = next(c for c in prof_tbl.columns if c.name == "dept_id")
    assert dept_id_col.foreign_key is True
    assert dept_id_col.unique is True
    assert "dept_id" in prof_tbl.unique_columns
    assert 'CONSTRAINT "uq_Professor_dept_id" UNIQUE ("dept_id")' in plan.sql
    assert (
        'CONSTRAINT "fk_Professor_dept_id" FOREIGN KEY ("dept_id") '
        'REFERENCES "college"."Department" ("dept_id")'
    ) in plan.sql


def test_compile_one_to_one_shared_domain_pk_still_emits_unique_and_fk() -> None:
    plan = _compile(
        SchemaPreviewRequest(
            project_id="p_1to1_shared_pk",
            target_schema="hr",
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="Employee",
                        attributes=[
                            AttributeInput(name="emp_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="name", type="VARCHAR(100)"),
                        ],
                    ),
                    EntityInput(
                        name="Badge",
                        attributes=[
                            AttributeInput(name="emp_id", type="INTEGER", primary_key=True),
                            AttributeInput(name="badge_code", type="VARCHAR(20)", not_null=True),
                        ],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="assigned_badge",
                        entity_a="Employee",
                        entity_b="Badge",
                        cardinality="1:1",
                        fk_side="entity_b",
                    )
                ],
            ),
        )
    )
    assert 'CONSTRAINT "pk_Badge" PRIMARY KEY ("emp_id")' in plan.sql
    assert 'CONSTRAINT "uq_Badge_emp_id" UNIQUE ("emp_id")' in plan.sql
    assert (
        'CONSTRAINT "fk_Badge_emp_id" FOREIGN KEY ("emp_id") '
        'REFERENCES "hr"."Employee" ("emp_id")'
    ) in plan.sql


def test_compile_professor_department_n_to_1_and_m_to_n_and_preserves_user_attributes() -> None:
    # N:1 Professor -> Department (each Professor belongs to one Department; multiple Professors per Department)
    n_to_1_plan = _compile(
        SchemaPreviewRequest(
            project_id="p_prof_dept_n1",
            target_schema="college",
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="Professor",
                        attributes=[
                            AttributeInput(name="id", type="SERIAL", primary_key=True),
                            AttributeInput(name="name", type="VARCHAR(100)", not_null=True),
                            AttributeInput(name="office_room", type="VARCHAR(30)"),
                            AttributeInput(name="department", type="VARCHAR(100)"),
                        ],
                    ),
                    EntityInput(
                        name="Department",
                        attributes=[
                            AttributeInput(name="id", type="SERIAL", primary_key=True),
                            AttributeInput(name="dept_name", type="VARCHAR(100)", unique=True),
                        ],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="belongs_to",
                        entity_a="Professor",
                        entity_b="Department",
                        cardinality="N:1",
                    )
                ],
            ),
        )
    )
    table_names = [t.name for t in n_to_1_plan.tables]
    assert table_names.index("Department") < table_names.index("Professor")

    prof_tbl = next(t for t in n_to_1_plan.tables if t.name == "Professor")
    prof_col_names = [c.name for c in prof_tbl.columns]
    # Explicit user attributes preserved, and FK uses disambiguated department_id (not id_2)
    assert "office_room" in prof_col_names
    assert "department" in prof_col_names
    assert "department_id" in prof_col_names
    assert "id_2" not in prof_col_names
    fk_col = next(c for c in prof_tbl.columns if c.name == "department_id")
    assert fk_col.unique is False
    assert 'CONSTRAINT "uq_Professor_department_id"' not in n_to_1_plan.sql
    assert (
        'CONSTRAINT "fk_Professor_department_id" FOREIGN KEY ("department_id") '
        'REFERENCES "college"."Department" ("id")'
    ) in n_to_1_plan.sql
    assert any("may be redundant" in w and '"department"' in w for w in n_to_1_plan.warnings)

    # M:N Professor <-> Department creates junction table enforcing many-to-many
    m_to_n_plan = _compile(
        SchemaPreviewRequest(
            project_id="p_prof_dept_mn",
            target_schema="college",
            er_model=ERModelInput(
                entities=[
                    EntityInput(
                        name="Professor",
                        attributes=[AttributeInput(name="id", type="INTEGER", primary_key=True)],
                    ),
                    EntityInput(
                        name="Department",
                        attributes=[AttributeInput(name="id", type="INTEGER", primary_key=True)],
                    ),
                ],
                relationships=[
                    RelationshipInput(
                        name="affiliated_with",
                        entity_a="Professor",
                        entity_b="Department",
                        cardinality="M:N",
                    )
                ],
            ),
        )
    )
    junction = next(t for t in m_to_n_plan.tables if t.name == "affiliated_with")
    assert junction.is_junction is True
    assert junction.primary_keys == ["professor_id", "department_id"]
    assert len(junction.foreign_keys) == 2


def test_health_endpoint_exposes_non_sensitive_ai_metadata(
    client: TestClient,
    monkeypatch,
) -> None:
    from app.core.config import Settings, get_settings
    from app.services.connection_manager import (
        ConnectionManager,
        get_connection_manager,
        set_connection_manager,
    )

    monkeypatch.setenv("AI_PROVIDER", "ollama")
    monkeypatch.setenv("VISION_MODEL_PROVIDER", "ollama")
    monkeypatch.setenv("REASONING_MODEL_PROVIDER", "ollama")
    monkeypatch.setenv("OLLAMA_VISION_MODEL", "qwen2.5vl:7b")
    monkeypatch.setenv("OLLAMA_REASONING_MODEL", "qwen3:8b")
    monkeypatch.setenv("ORCHESTRATOR_MODE", "direct")
    get_settings.cache_clear()

    prev_cm = get_connection_manager()
    offline_cm = ConnectionManager(
        Settings(database_url="postgresql+psycopg://postgres:postgres@127.0.0.1:59999/offline")
    )
    set_connection_manager(offline_cm)
    try:
        resp = client.get("/health")
    finally:
        set_connection_manager(prev_cm)
        offline_cm.dispose()
        get_settings.cache_clear()

    assert resp.status_code == 200
    body = resp.json()
    assert body["ai"] == {
        "orchestrator_mode": "direct",
        "vision_provider": "ollama",
        "vision_model": "qwen2.5vl:7b",
        "reasoning_provider": "ollama",
        "reasoning_model": "qwen3:8b",
    }
    serialized = str(body).lower()
    assert "gemini_api_key" not in serialized
    assert "database_url" not in serialized
    assert "11434" not in serialized
