from __future__ import annotations

from fastapi import APIRouter

from app.models.database_models import (
    ExecutionResultResponse,
    PreviewTableSummary,
    SchemaPreviewResponse,
    SchemasListResponse,
)
from app.models.er_model import ExecuteAndVerifyRequest, SchemaPreviewRequest
from app.services.connection_manager import get_connection_manager
from app.services.database_verifier import verify_database
from app.services.er_validator import validate_preview_request
from app.services.preview_store import get_state_store
from app.services.sample_generator import generate_sample_data
from app.services.schema_compiler import compile_er_model
from app.services.sql_executor import execute_ddl_and_seed, introspect_created_tables
from app.utils.error_handler import ApprovalRequiredError

router = APIRouter(prefix="/api", tags=["Schemas"])


@router.get("/schemas", response_model=SchemasListResponse)
def list_schemas() -> SchemasListResponse:
    """
    List available PostgreSQL schemas that the application is permitted to display.
    Returns string array matching frontend SchemasResponse contract.
    """
    db = get_connection_manager()
    schemas = db.list_available_schemas()
    return SchemasListResponse(schemas=schemas)


@router.post("/schema/preview", response_model=SchemaPreviewResponse)
def preview_schema(payload: SchemaPreviewRequest) -> SchemaPreviewResponse:
    """
    Validate an extracted ER model, deterministically compile PostgreSQL DDL,
    store the validated compilation server-side, and return an SQL preview without
    executing any DDL statements.
    """
    validated = validate_preview_request(payload)
    plan = compile_er_model(validated)

    store = get_state_store()
    preview_id = store.save_preview(plan)

    preview_tables = [
        PreviewTableSummary(
            name=tbl.name,
            columns=[
                {
                    "name": col.name,
                    "type": col.type,
                    "primary_key": col.primary_key,
                    "foreign_key": col.foreign_key,
                    "nullable": col.nullable,
                }
                for col in tbl.columns
            ],
        )
        for tbl in plan.tables
    ]

    return SchemaPreviewResponse(
        status="preview_ready",
        project_id=plan.project_id,
        preview_id=preview_id,
        target_schema=plan.target_schema,
        sql=plan.sql,
        tables=preview_tables,
        relationships=plan.relationships,
        warnings=plan.warnings,
    )


@router.post("/schema/execute-and-verify", response_model=ExecutionResultResponse)
def execute_and_verify(payload: ExecuteAndVerifyRequest) -> ExecutionResultResponse:
    """
    Verify user approval and execute the previously validated server-side schema plan
    inside an atomic PostgreSQL transaction, insert sample records, verify constraints,
    and return actual introspected tables, relationships, sample rows, and scorecard.
    """
    if not payload.approved:
        raise ApprovalRequiredError(
            details={
                "project_id": payload.project_id,
                "preview_id": payload.preview_id,
            }
        )

    store = get_state_store()
    plan = store.get_preview(
        preview_id=payload.preview_id,
        project_id=payload.project_id,
    )

    sample_data = generate_sample_data(plan)
    db = get_connection_manager()

    with db.transaction() as conn:
        execute_ddl_and_seed(conn, plan, sample_data)
        verification = verify_database(conn, plan, sample_data)
        tables = introspect_created_tables(conn, plan)

    result = ExecutionResultResponse(
        status="completed",
        project_id=plan.project_id,
        preview_id=payload.preview_id,
        schema_name=plan.target_schema,
        target_schema=plan.target_schema,
        sql_final=plan.sql,
        tables=tables,
        relationships=plan.relationships,
        verification=verification,
    )

    store.save_project_result(result)
    return result
