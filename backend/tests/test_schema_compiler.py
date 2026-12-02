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
    resp = client.post("/api/schema/preview", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "preview_ready"
    assert body["project_id"] == "project_001"
    assert body["preview_id"].startswith("preview_")
    assert len(body["tables"]) == 3
    assert "CREATE TABLE" in body["sql"]
