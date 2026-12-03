from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class AttributeInput(BaseModel):
    """Single attribute (column) belonging to an ER entity or M:N relationship."""

    model_config = ConfigDict(extra="ignore")

    name: str = Field(..., min_length=1, max_length=63)
    type: str = Field(..., min_length=1, max_length=64)
    primary_key: bool = Field(default=False)
    nullable: bool | None = Field(default=None)
    not_null: bool | None = Field(default=None)
    unique: bool = Field(default=False)

    def resolved_nullable(self) -> bool:
        """Primary keys are never nullable; explicit not_null/nullable otherwise."""
        if self.primary_key:
            return False
        if self.not_null is True:
            return False
        if self.nullable is not None:
            return self.nullable
        return True


class EntityInput(BaseModel):
    """Entity (table) extracted from the ER diagram."""

    model_config = ConfigDict(extra="ignore")

    name: str = Field(..., min_length=1, max_length=63)
    attributes: list[AttributeInput] = Field(default_factory=list)


class RelationshipInput(BaseModel):
    """Relationship between two entities in the ER model."""

    model_config = ConfigDict(extra="ignore")

    name: str | None = Field(default=None, max_length=63)
    entity_a: str = Field(..., min_length=1, max_length=63)
    entity_b: str = Field(..., min_length=1, max_length=63)
    cardinality: str = Field(..., min_length=3, max_length=10)
    junction_table_name: str | None = Field(default=None, max_length=63)
    fk_side: Literal["entity_a", "entity_b"] | None = Field(default=None)
    on_delete: Literal["RESTRICT", "CASCADE", "SET NULL", "NO ACTION"] | None = Field(
        default=None
    )
    attributes: list[AttributeInput] = Field(default_factory=list)


class ERModelInput(BaseModel):
    """Top-level ER model payload containing entities and relationships."""

    model_config = ConfigDict(extra="ignore")

    entities: list[EntityInput] = Field(default_factory=list)
    relationships: list[RelationshipInput] = Field(default_factory=list)


class SchemaPreviewRequest(BaseModel):
    """Request body for POST /api/schema/preview."""

    model_config = ConfigDict(extra="ignore")

    project_id: str = Field(..., min_length=1, max_length=128)
    target_schema: str = Field(default="generated", min_length=1, max_length=63)
    connection_id: str | None = Field(default=None, max_length=64)
    er_model: ERModelInput


class ExecuteAndVerifyRequest(BaseModel):
    """Request body for POST /api/schema/execute-and-verify."""

    model_config = ConfigDict(extra="ignore")

    project_id: str = Field(..., min_length=1, max_length=128)
    preview_id: str = Field(..., min_length=1, max_length=128)
    approved: bool
    connection_id: str | None = Field(default=None, max_length=64)


class ConnectionTestRequest(BaseModel):
    """Optional connection URL payload for POST /api/connections/test."""

    model_config = ConfigDict(extra="ignore")

    connection_url: str | None = Field(default=None, max_length=512)
