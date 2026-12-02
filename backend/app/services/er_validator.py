from __future__ import annotations

from dataclasses import dataclass

from app.core.security import (
    validate_and_normalize_type,
    validate_identifier,
    validate_target_schema,
)
from app.models.er_model import (
    AttributeInput,
    ERModelInput,
    EntityInput,
    RelationshipInput,
    SchemaPreviewRequest,
)
from app.utils.error_handler import ValidationAppError

VALID_CARDINALITIES = frozenset({"1:1", "1:N", "N:1", "M:N"})


@dataclass(frozen=True)
class ValidatedAttribute:
    name: str
    sql_type: str
    primary_key: bool
    nullable: bool
    unique: bool


@dataclass(frozen=True)
class ValidatedEntity:
    name: str
    attributes: list[ValidatedAttribute]
    primary_keys: list[str]


@dataclass(frozen=True)
class ValidatedRelationship:
    name: str
    entity_a: str
    entity_b: str
    cardinality: str
    junction_table_name: str | None
    fk_side: str | None
    on_delete: str | None
    attributes: list[ValidatedAttribute]


@dataclass(frozen=True)
class ValidatedERModel:
    project_id: str
    target_schema: str
    entities: list[ValidatedEntity]
    relationships: list[ValidatedRelationship]


def normalize_cardinality(raw: str) -> str:
    """Normalize and validate ER relationship cardinality."""
    cleaned = raw.strip().upper().replace(" ", "")
    if cleaned not in VALID_CARDINALITIES:
        raise ValidationAppError(
            error_code="INVALID_CARDINALITY",
            message=(
                f"Unsupported cardinality '{raw}'. Must be one of: 1:1, 1:N, N:1, M:N."
            ),
            details={
                "cardinality": raw,
                "allowed": sorted(VALID_CARDINALITIES),
            },
        )
    return cleaned


def _validate_attributes(
    entity_or_rel_label: str,
    attributes: list[AttributeInput],
    require_primary_key: bool,
) -> tuple[list[ValidatedAttribute], list[str]]:
    seen_attrs: set[str] = set()
    validated_attrs: list[ValidatedAttribute] = []
    primary_keys: list[str] = []

    for attr in attributes:
        attr_name = attr.name.strip()
        validate_identifier(attr_name, kind="attribute name")
        lower_name = attr_name.lower()
        if lower_name in seen_attrs:
            raise ValidationAppError(
                error_code="DUPLICATE_ATTRIBUTE",
                message=(
                    f"Duplicate attribute '{attr_name}' found in '{entity_or_rel_label}'."
                ),
                details={"entity": entity_or_rel_label, "attribute": attr_name},
            )
        seen_attrs.add(lower_name)

        sql_type = validate_and_normalize_type(attr.type)
        nullable = attr.resolved_nullable()
        unique = bool(attr.unique) and not attr.primary_key
        if attr.primary_key:
            primary_keys.append(attr_name)

        validated_attrs.append(
            ValidatedAttribute(
                name=attr_name,
                sql_type=sql_type,
                primary_key=attr.primary_key,
                nullable=nullable,
                unique=unique,
            )
        )

    if require_primary_key and not primary_keys:
        raise ValidationAppError(
            error_code="MISSING_PRIMARY_KEY",
            message=f"Entity '{entity_or_rel_label}' must define at least one primary key attribute.",
            details={"entity": entity_or_rel_label},
        )

    return validated_attrs, primary_keys


def validate_preview_request(request: SchemaPreviewRequest) -> ValidatedERModel:
    """Validate project metadata, target schema, entities, attributes, and relationships."""
    project_id = request.project_id.strip()
    if not project_id:
        raise ValidationAppError(
            error_code="MISSING_PROJECT_ID",
            message="project_id must not be empty.",
        )

    target_schema = validate_target_schema(request.target_schema)
    return validate_er_model(
        er_model=request.er_model,
        project_id=project_id,
        target_schema=target_schema,
    )


def validate_er_model(
    er_model: ERModelInput,
    project_id: str = "default_project",
    target_schema: str = "generated",
) -> ValidatedERModel:
    """Validate an ERModelInput instance and return a normalized ValidatedERModel."""
    if not er_model.entities:
        raise ValidationAppError(
            error_code="EMPTY_MODEL",
            message="ER model must contain at least one entity.",
        )

    validated_entities: list[ValidatedEntity] = []
    entity_lookup: dict[str, str] = {}

    for entity in er_model.entities:
        entity_name = entity.name.strip()
        validate_identifier(entity_name, kind="entity name")
        lower_name = entity_name.lower()
        if lower_name in entity_lookup:
            raise ValidationAppError(
                error_code="DUPLICATE_ENTITY",
                message=f"Duplicate entity name '{entity_name}' in ER model.",
                details={"entity": entity_name},
            )
        if not entity.attributes:
            raise ValidationAppError(
                error_code="EMPTY_ENTITY",
                message=f"Entity '{entity_name}' must contain at least one attribute.",
                details={"entity": entity_name},
            )

        attrs, pks = _validate_attributes(
            entity_or_rel_label=entity_name,
            attributes=entity.attributes,
            require_primary_key=True,
        )
        entity_lookup[lower_name] = entity_name
        validated_entities.append(
            ValidatedEntity(name=entity_name, attributes=attrs, primary_keys=pks)
        )

    validated_relationships: list[ValidatedRelationship] = []
    for idx, rel in enumerate(er_model.relationships):
        entity_a_raw = rel.entity_a.strip()
        entity_b_raw = rel.entity_b.strip()

        if entity_a_raw.lower() not in entity_lookup:
            raise ValidationAppError(
                error_code="INVALID_RELATIONSHIP",
                message=f"Relationship references an entity that does not exist: '{rel.entity_a}'.",
                details={"entity": rel.entity_a, "relationship_index": idx},
            )
        if entity_b_raw.lower() not in entity_lookup:
            raise ValidationAppError(
                error_code="INVALID_RELATIONSHIP",
                message=f"Relationship references an entity that does not exist: '{rel.entity_b}'.",
                details={"entity": rel.entity_b, "relationship_index": idx},
            )

        canonical_a = entity_lookup[entity_a_raw.lower()]
        canonical_b = entity_lookup[entity_b_raw.lower()]
        cardinality = normalize_cardinality(rel.cardinality)

        rel_name = (rel.name or f"{canonical_a}_{canonical_b}").strip()
        validate_identifier(rel_name, kind="relationship name")

        junction_name: str | None = None
        if rel.junction_table_name is not None and rel.junction_table_name.strip():
            junction_name = rel.junction_table_name.strip()
            validate_identifier(junction_name, kind="junction table name")
            if junction_name.lower() in entity_lookup:
                raise ValidationAppError(
                    error_code="INVALID_RELATIONSHIP",
                    message=(
                        f"Junction table name '{junction_name}' conflicts with an existing entity."
                    ),
                    details={"junction_table_name": junction_name},
                )

        rel_attrs: list[ValidatedAttribute] = []
        if rel.attributes:
            rel_attrs, _ = _validate_attributes(
                entity_or_rel_label=rel_name,
                attributes=rel.attributes,
                require_primary_key=False,
            )

        validated_relationships.append(
            ValidatedRelationship(
                name=rel_name,
                entity_a=canonical_a,
                entity_b=canonical_b,
                cardinality=cardinality,
                junction_table_name=junction_name,
                fk_side=rel.fk_side,
                on_delete=rel.on_delete,
                attributes=rel_attrs,
            )
        )

    return ValidatedERModel(
        project_id=project_id,
        target_schema=target_schema,
        entities=validated_entities,
        relationships=validated_relationships,
    )
