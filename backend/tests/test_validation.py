from __future__ import annotations

import pytest

from app.models.er_model import (
    AttributeInput,
    ERModelInput,
    EntityInput,
    RelationshipInput,
    SchemaPreviewRequest,
)
from app.services.er_validator import validate_er_model, validate_preview_request
from app.utils.error_handler import ValidationAppError


def test_valid_er_model_passes() -> None:
    req = SchemaPreviewRequest(
        project_id="project_001",
        target_schema="generated",
        er_model=ERModelInput(
            entities=[
                EntityInput(
                    name="Student",
                    attributes=[
                        AttributeInput(name="student_id", type="INTEGER", primary_key=True),
                        AttributeInput(name="name", type="VARCHAR(100)", primary_key=False),
                        AttributeInput(name="email", type="VARCHAR(150)", primary_key=False),
                    ],
                ),
                EntityInput(
                    name="Course",
                    attributes=[
                        AttributeInput(name="course_id", type="INTEGER", primary_key=True),
                        AttributeInput(name="course_name", type="VARCHAR(100)", primary_key=False),
                    ],
                ),
            ],
            relationships=[
                RelationshipInput(
                    name="enrolls",
                    entity_a="Student",
                    entity_b="Course",
                    cardinality="M:N",
                )
            ],
        ),
    )

    validated = validate_preview_request(req)
    assert validated.project_id == "project_001"
    assert validated.target_schema == "generated"
    assert len(validated.entities) == 2
    assert len(validated.relationships) == 1
    assert validated.relationships[0].cardinality == "M:N"


def test_empty_entities_rejected() -> None:
    model = ERModelInput(entities=[], relationships=[])
    with pytest.raises(ValidationAppError) as exc_info:
        validate_er_model(model)
    assert exc_info.value.error_code == "EMPTY_MODEL"


def test_duplicate_entity_names_rejected() -> None:
    model = ERModelInput(
        entities=[
            EntityInput(
                name="Student",
                attributes=[AttributeInput(name="id", type="INTEGER", primary_key=True)],
            ),
            EntityInput(
                name="student",
                attributes=[AttributeInput(name="id", type="INTEGER", primary_key=True)],
            ),
        ]
    )
    with pytest.raises(ValidationAppError) as exc_info:
        validate_er_model(model)
    assert exc_info.value.error_code == "DUPLICATE_ENTITY"


def test_duplicate_attribute_names_rejected() -> None:
    model = ERModelInput(
        entities=[
            EntityInput(
                name="Student",
                attributes=[
                    AttributeInput(name="student_id", type="INTEGER", primary_key=True),
                    AttributeInput(name="Email", type="VARCHAR(100)"),
                    AttributeInput(name="email", type="VARCHAR(150)"),
                ],
            )
        ]
    )
    with pytest.raises(ValidationAppError) as exc_info:
        validate_er_model(model)
    assert exc_info.value.error_code == "DUPLICATE_ATTRIBUTE"


def test_missing_primary_key_rejected() -> None:
    model = ERModelInput(
        entities=[
            EntityInput(
                name="Student",
                attributes=[
                    AttributeInput(name="name", type="VARCHAR(100)", primary_key=False)
                ],
            )
        ]
    )
    with pytest.raises(ValidationAppError) as exc_info:
        validate_er_model(model)
    assert exc_info.value.error_code == "MISSING_PRIMARY_KEY"


@pytest.mark.parametrize(
    "bad_type",
    [
        "UNKNOWN_TYPE",
        "VARCHAR(0)",
        "NUMERIC(4, 10)",
        "TEXT; DROP TABLE users;--",
        "INTEGER CHECK (1=1)",
    ],
)
def test_unsupported_data_type_rejected(bad_type: str) -> None:
    model = ERModelInput(
        entities=[
            EntityInput(
                name="Item",
                attributes=[
                    AttributeInput(name="id", type="INTEGER", primary_key=True),
                    AttributeInput(name="val", type=bad_type),
                ],
            )
        ]
    )
    with pytest.raises(ValidationAppError) as exc_info:
        validate_er_model(model)
    assert exc_info.value.error_code == "UNSUPPORTED_DATA_TYPE"


def test_invalid_relationship_endpoint_rejected() -> None:
    model = ERModelInput(
        entities=[
            EntityInput(
                name="Student",
                attributes=[AttributeInput(name="student_id", type="INTEGER", primary_key=True)],
            )
        ],
        relationships=[
            RelationshipInput(
                name="belongs_to",
                entity_a="Department",
                entity_b="Student",
                cardinality="1:N",
            )
        ],
    )
    with pytest.raises(ValidationAppError) as exc_info:
        validate_er_model(model)
    assert exc_info.value.error_code == "INVALID_RELATIONSHIP"
    assert exc_info.value.details["entity"] == "Department"


@pytest.mark.parametrize("bad_card", ["1:M", "MANY", "1-1", "2:N"])
def test_invalid_cardinality_rejected(bad_card: str) -> None:
    model = ERModelInput(
        entities=[
            EntityInput(
                name="A",
                attributes=[AttributeInput(name="a_id", type="INTEGER", primary_key=True)],
            ),
            EntityInput(
                name="B",
                attributes=[AttributeInput(name="b_id", type="INTEGER", primary_key=True)],
            ),
        ],
        relationships=[
            RelationshipInput(name="rel", entity_a="A", entity_b="B", cardinality=bad_card)
        ],
    )
    with pytest.raises(ValidationAppError) as exc_info:
        validate_er_model(model)
    assert exc_info.value.error_code == "INVALID_CARDINALITY"


@pytest.mark.parametrize(
    "bad_ident",
    ["123bad", "bad-name", "bad name", 'bad"ident', "a; DROP TABLE x;--"],
)
def test_invalid_identifiers_rejected(bad_ident: str) -> None:
    model = ERModelInput(
        entities=[
            EntityInput(
                name=bad_ident,
                attributes=[AttributeInput(name="id", type="INTEGER", primary_key=True)],
            )
        ]
    )
    with pytest.raises(ValidationAppError) as exc_info:
        validate_er_model(model)
    assert exc_info.value.error_code == "INVALID_IDENTIFIER"


def test_protected_schema_rejected() -> None:
    req = SchemaPreviewRequest(
        project_id="proj_1",
        target_schema="pg_catalog",
        er_model=ERModelInput(
            entities=[
                EntityInput(
                    name="Student",
                    attributes=[AttributeInput(name="id", type="INTEGER", primary_key=True)],
                )
            ]
        ),
    )
    with pytest.raises(ValidationAppError) as exc_info:
        validate_preview_request(req)
    assert exc_info.value.error_code == "PROTECTED_SCHEMA"
