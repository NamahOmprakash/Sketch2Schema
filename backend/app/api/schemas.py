from __future__ import annotations

import hashlib
import json

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db_session import get_db, record_audit_log
from app.core.deps import get_client_ip, get_current_user_or_s2s
from app.models.database_models import (
    CompiledSchemaPlan,
    ExecutionResultResponse,
    PreviewTableSummary,
    SchemaPreviewResponse,
    SchemasListResponse,
)
from app.models.db_orm import (
    DatabaseConnection,
    ExecutionRecord,
    Project,
    SqlPreviewRecord,
    User,
)
from app.models.er_model import ExecuteAndVerifyRequest, SchemaPreviewRequest
from app.services.connection_manager import get_connection_manager
from app.services.connection_service import (
    get_owned_connection,
    list_schemas_for_user_connection,
    open_user_target_engine,
)
from app.services.database_verifier import verify_database
from app.services.er_validator import validate_preview_request
from app.services.preview_store import get_state_store
from app.services.project_service import ensure_owned_project_for_legacy_id
from app.services.sample_generator import generate_sample_data
from app.services.schema_compiler import compile_er_model
from app.services.sql_executor import execute_ddl_and_seed, introspect_created_tables
from app.utils.error_handler import (
    ApprovalRequiredError,
    AuthorizationError,
    ConflictAppError,
    ValidationAppError,
)

router = APIRouter(prefix="/api", tags=["Schemas"])


@router.get("/schemas", response_model=SchemasListResponse)
def list_schemas(
    connection_id: str | None = Query(default=None),
    current_user: User = Depends(get_current_user_or_s2s),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> SchemasListResponse:
    """
    List available PostgreSQL schemas for the user's selected or default external DB connection.
    """
    target_conn_id = connection_id
    if not target_conn_id:
        default_conn = db.scalar(
            select(DatabaseConnection)
            .where(DatabaseConnection.user_id == current_user.id)
            .order_by(DatabaseConnection.is_default.desc(), DatabaseConnection.updated_at.desc())
        )
        if default_conn is not None:
            target_conn_id = default_conn.id

    if target_conn_id:
        resp = list_schemas_for_user_connection(
            db, user_id=current_user.id, connection_id=target_conn_id, settings=settings
        )
        return SchemasListResponse(schemas=resp.schemas)

    if settings.is_production:
        return SchemasListResponse(schemas=[])

    # Development-mode convenience fallback when a user hasn't added a connection yet
    schemas = get_connection_manager().list_available_schemas()
    return SchemasListResponse(schemas=schemas)


@router.post("/schema/preview", response_model=SchemaPreviewResponse)
def preview_schema(
    payload: SchemaPreviewRequest,
    request: Request,
    current_user: User = Depends(get_current_user_or_s2s),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> SchemaPreviewResponse:
    """
    Validate ER model, deterministically compile PostgreSQL DDL, enforce project &
    connection ownership, store preview server-side, and return SQL preview.
    """
    s2s_project = getattr(request.state, "s2s_project_id", None)
    if s2s_project and s2s_project != payload.project_id:
        raise AuthorizationError(
            error_code="FORBIDDEN",
            message="S2S token project scope mismatch.",
        )

    validated = validate_preview_request(payload)
    plan = compile_er_model(validated)

    store = get_state_store()
    # Unit-test mode support when internal PostgreSQL DB is intentionally unavailable
    if not get_connection_manager().check_health():
        preview_id = store.save_preview(plan)
        sql_sha = hashlib.sha256(plan.sql.encode("utf-8")).hexdigest()
        return SchemaPreviewResponse(
            status="preview_ready",
            project_id=plan.project_id,
            preview_id=preview_id,
            target_schema=plan.target_schema,
            sql=plan.sql,
            tables=[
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
            ],
            relationships=plan.relationships,
            warnings=plan.warnings,
            sql_sha256=sql_sha,
        )

    project = ensure_owned_project_for_legacy_id(
        db,
        user_id=current_user.id,
        project_id=plan.project_id,
        target_schema=plan.target_schema,
        connection_id=payload.connection_id,
    )

    conn_id = payload.connection_id or project.connection_id
    target_db_name = ""
    if conn_id:
        conn_row = get_owned_connection(db, user_id=current_user.id, connection_id=conn_id)
        target_db_name = conn_row.database_name

    preview_id = store.save_preview(plan)
    from datetime import datetime, timedelta, timezone

    now = datetime.now(timezone.utc)
    sql_sha = hashlib.sha256(plan.sql.encode("utf-8")).hexdigest()
    rec = SqlPreviewRecord(
        preview_id=preview_id,
        project_id=project.id,
        user_id=current_user.id,
        connection_id=conn_id,
        target_database=target_db_name,
        target_schema=plan.target_schema,
        sql_text=plan.sql,
        sql_sha256=sql_sha,
        plan_json=plan.model_dump_json(),
        approved=False,
        approved_at=None,
        approved_sql_sha256=None,
        expires_at=now + timedelta(seconds=settings.preview_ttl_seconds),
        created_at=now,
    )
    db.add(rec)
    project.status = "preview_ready"
    project.approval_status = "pending"
    db.commit()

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
        connection_id=conn_id,
        target_database=target_db_name or None,
        sql_sha256=sql_sha,
    )


@router.post("/schema/execute-and-verify", response_model=ExecutionResultResponse)
def execute_and_verify(
    payload: ExecuteAndVerifyRequest,
    request: Request,
    current_user: User = Depends(get_current_user_or_s2s),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ExecutionResultResponse:
    """
    Verify user approval + preview/project/connection ownership and execute the
    compiled schema plan inside an atomic PostgreSQL transaction.
    """
    if not payload.approved:
        raise ApprovalRequiredError(
            details={
                "project_id": payload.project_id,
                "preview_id": payload.preview_id,
            }
        )

    s2s_project = getattr(request.state, "s2s_project_id", None)
    if s2s_project and s2s_project != payload.project_id:
        raise AuthorizationError(
            error_code="FORBIDDEN",
            message="S2S token project scope mismatch.",
        )

    preview_rec = db.get(SqlPreviewRecord, payload.preview_id)
    if preview_rec is not None:
        from datetime import datetime, timezone

        if preview_rec.user_id != current_user.id:
            raise AuthorizationError(
                error_code="FORBIDDEN",
                message="You do not have permission to execute this SQL preview.",
            )
        expires_at = (
            preview_rec.expires_at.replace(tzinfo=timezone.utc)
            if preview_rec.expires_at.tzinfo is None
            else preview_rec.expires_at
        )
        if expires_at <= datetime.now(timezone.utc):
            from app.utils.error_handler import NotFoundAppError

            raise NotFoundAppError(
                error_code="PREVIEW_EXPIRED",
                message=f"Preview '{payload.preview_id}' has expired. Please generate a new preview.",
                details={"preview_id": payload.preview_id},
            )
        if preview_rec.project_id != payload.project_id:
            raise ValidationAppError(
                error_code="PROJECT_MISMATCH",
                message=(
                    f"Preview '{payload.preview_id}' does not belong to project '{payload.project_id}'."
                ),
                details={"preview_id": payload.preview_id, "project_id": payload.project_id},
            )
        if payload.connection_id and preview_rec.connection_id and payload.connection_id != preview_rec.connection_id:
            raise ConflictAppError(
                error_code="CONNECTION_MISMATCH",
                message="Connection does not match preview binding.",
            )
        plan = CompiledSchemaPlan.model_validate_json(preview_rec.plan_json)
        target_conn_id = payload.connection_id or preview_rec.connection_id
    else:
        existing_project = db.get(Project, payload.project_id)
        if existing_project is not None and existing_project.user_id != current_user.id:
            raise AuthorizationError(
                error_code="FORBIDDEN",
                message="You do not have permission to access this project.",
            )
        store = get_state_store()
        plan = store.get_preview(
            preview_id=payload.preview_id,
            project_id=payload.project_id,
        )
        target_conn_id = payload.connection_id

    if settings.is_production and not target_conn_id:
        raise ValidationAppError(
            error_code="NO_CONNECTION_SELECTED",
            message="A saved PostgreSQL connection is required in production.",
        )

    sample_data = generate_sample_data(plan)
    conn_name: str | None = None
    target_database: str | None = None

    if target_conn_id:
        conn_row, ext_engine = open_user_target_engine(
            db, user_id=current_user.id, connection_id=target_conn_id, settings=settings
        )
        conn_name = conn_row.name
        target_database = conn_row.database_name
        try:
            with ext_engine.begin() as conn:
                execute_ddl_and_seed(conn, plan, sample_data)
                verification = verify_database(conn, plan, sample_data)
                tables = introspect_created_tables(conn, plan)
        finally:
            ext_engine.dispose()
    else:
        cm = get_connection_manager()
        with cm.transaction() as conn:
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
        connection_id=target_conn_id,
        connection_name=conn_name,
        target_database=target_database,
    )

    project = db.get(Project, plan.project_id)
    if project is not None and project.user_id == current_user.id:
        if preview_rec is not None:
            from datetime import datetime, timezone

            now = datetime.now(timezone.utc)
            preview_rec.approved = True
            preview_rec.approved_at = now
            preview_rec.approved_sql_sha256 = preview_rec.sql_sha256
        exec_record = ExecutionRecord(
            project_id=project.id,
            user_id=current_user.id,
            preview_id=preview_rec.preview_id if preview_rec else None,
            connection_id=target_conn_id,
            target_database=target_database or "",
            target_schema=plan.target_schema,
            sql_final=plan.sql,
            status="completed",
            tables_json=json.dumps([t.model_dump(mode="json") for t in tables], default=str),
            relationships_json=json.dumps([r.model_dump(mode="json") for r in plan.relationships]),
            verification_json=verification.model_dump_json(),
            logs_json="[]",
        )
        db.add(exec_record)
        project.approval_status = "approved"
        project.execution_status = "completed"
        project.status = "completed"
        record_audit_log(
            db,
            user_id=current_user.id,
            action="schema.executed",
            resource_type="project",
            resource_id=project.id,
            ip_address=get_client_ip(request),
            metadata={"connection_id": target_conn_id, "target_schema": plan.target_schema},
        )
        db.commit()

    get_state_store().save_project_result(result)
    return result
