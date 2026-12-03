from __future__ import annotations

import hashlib
import hmac
import io
import json
import logging
import os
import shutil
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import UploadFile
from PIL import Image, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db_session import record_audit_log
from app.core.security import validate_target_schema
from app.models.database_models import (
    CompiledRelationship,
    CompiledSchemaPlan,
    ExecutionResultResponse,
    PreviewTableSummary,
    TableResult,
    VerificationResult,
)
from app.models.db_orm import (
    DatabaseConnection,
    ERModelRecord,
    ExecutionRecord,
    Project,
    ProjectFile,
    SqlPreviewRecord,
    User,
)
from app.models.er_model import ERModelInput, SchemaPreviewRequest
from app.models.project_models import (
    ERModelStateSummary,
    ExecutionHistoryItem,
    ProjectCreateRequest,
    ProjectDetailResponse,
    ProjectFileSummary,
    ProjectHistoryResponse,
    ProjectSummary,
    ProjectUpdateRequest,
    SqlPreviewSummary,
)
from app.services.ai_service import (
    AIRuntimeOverride,
    ClarificationHistoryItem,
    ClarificationQuestion,
    extract_er_from_diagram,
    process_clarification_round,
)
from app.services.connection_service import get_owned_connection, open_user_target_engine
from app.services.database_verifier import verify_database
from app.services.er_validator import validate_er_model, validate_preview_request
from app.services.sample_generator import generate_sample_data
from app.services.schema_compiler import compile_er_model
from app.services.sql_executor import execute_ddl_and_seed, introspect_created_tables
from app.utils.error_handler import (
    AppError,
    ApprovalRequiredError,
    AuthorizationError,
    ConflictAppError,
    NotFoundAppError,
    ValidationAppError,
)

logger = logging.getLogger("sketch2schema.projects")

_ALLOWED_FORMAT_TO_MIME: dict[str, tuple[str, str]] = {
    "PNG": ("image/png", ".png"),
    "JPEG": ("image/jpeg", ".jpg"),
    "WEBP": ("image/webp", ".webp"),
}


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _ensure_aware(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def get_owned_project(
    db: Session,
    *,
    user_id: str,
    project_id: str,
) -> Project:
    project = db.get(Project, project_id)
    if project is None:
        raise NotFoundAppError(
            error_code="PROJECT_NOT_FOUND",
            message="Project not found.",
        )
    if project.user_id != user_id:
        raise AuthorizationError(
            error_code="FORBIDDEN",
            message="You do not have permission to access this project.",
        )
    return project


def ensure_owned_project_for_legacy_id(
    db: Session,
    *,
    user_id: str,
    project_id: str,
    target_schema: str,
    connection_id: str | None = None,
) -> Project:
    """
    Resolve an existing project by ID (verifying ownership) or create one bound
    to the caller when invoked via /api/schema/preview or signed S2S callbacks.
    """
    existing = db.get(Project, project_id)
    if existing is not None:
        if existing.user_id != user_id:
            raise AuthorizationError(
                error_code="FORBIDDEN",
                message="You do not have permission to access or modify this project.",
            )
        if connection_id is not None:
            get_owned_connection(db, user_id=user_id, connection_id=connection_id)
            existing.connection_id = connection_id
        existing.target_schema = validate_target_schema(target_schema)
        existing.updated_at = _utc_now()
        return existing

    resolved_conn_id: str | None = None
    if connection_id is not None:
        get_owned_connection(db, user_id=user_id, connection_id=connection_id)
        resolved_conn_id = connection_id
    else:
        default_conn = db.scalar(
            select(DatabaseConnection)
            .where(DatabaseConnection.user_id == user_id)
            .order_by(DatabaseConnection.is_default.desc(), DatabaseConnection.updated_at.desc())
        )
        if default_conn is not None:
            resolved_conn_id = default_conn.id

    proj = Project(
        id=project_id[:64],
        user_id=user_id,
        connection_id=resolved_conn_id,
        name=project_id[:160],
        mode="create",
        target_schema=validate_target_schema(target_schema),
        status="draft",
    )
    db.add(proj)
    db.flush()
    return proj


def _to_project_summary(db: Session, project: Project) -> ProjectSummary:
    conn_name: str | None = None
    target_db: str | None = None
    if project.connection_id:
        conn = db.get(DatabaseConnection, project.connection_id)
        if conn is not None and conn.user_id == project.user_id:
            conn_name = conn.name
            target_db = conn.database_name
    return ProjectSummary(
        id=project.id,
        name=project.name,
        mode=project.mode,
        connection_id=project.connection_id,
        connection_name=conn_name,
        target_database=target_db,
        target_schema=project.target_schema,
        notes=project.notes,
        status=project.status,
        approval_status=project.approval_status,
        execution_status=project.execution_status,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


def _resolve_project_connection(
    db: Session,
    *,
    user_id: str,
    requested_connection_id: str | None,
    project: Project | None = None,
) -> DatabaseConnection | None:
    if requested_connection_id:
        return get_owned_connection(db, user_id=user_id, connection_id=requested_connection_id)
    if project is not None and project.connection_id:
        return get_owned_connection(db, user_id=user_id, connection_id=project.connection_id)
    default_conn = db.scalar(
        select(DatabaseConnection)
        .where(DatabaseConnection.user_id == user_id)
        .order_by(DatabaseConnection.is_default.desc(), DatabaseConnection.updated_at.desc())
    )
    return default_conn


def list_user_projects(db: Session, *, user_id: str) -> list[ProjectSummary]:
    rows = db.scalars(
        select(Project)
        .where(Project.user_id == user_id)
        .order_by(Project.updated_at.desc())
    ).all()
    return [_to_project_summary(db, row) for row in rows]


def create_project(
    db: Session,
    *,
    user: User,
    payload: ProjectCreateRequest,
    ip_address: str | None = None,
) -> ProjectSummary:
    conn = _resolve_project_connection(
        db, user_id=user.id, requested_connection_id=payload.connection_id
    )
    project = Project(
        id=str(uuid.uuid4()),
        user_id=user.id,
        connection_id=conn.id if conn else None,
        name=payload.name,
        mode=payload.mode,
        target_schema=payload.target_schema,
        notes=payload.notes,
        status="draft",
    )
    db.add(project)
    db.flush()
    record_audit_log(
        db,
        user_id=user.id,
        action="project.created",
        resource_type="project",
        resource_id=project.id,
        ip_address=ip_address,
        metadata={"name": project.name, "connection_id": project.connection_id},
    )
    db.commit()
    db.refresh(project)
    return _to_project_summary(db, project)


def update_project(
    db: Session,
    *,
    user: User,
    project_id: str,
    payload: ProjectUpdateRequest,
    ip_address: str | None = None,
) -> ProjectSummary:
    project = get_owned_project(db, user_id=user.id, project_id=project_id)
    if payload.name is not None:
        project.name = payload.name
    if payload.mode is not None:
        project.mode = payload.mode
    if payload.notes is not None:
        project.notes = payload.notes
    if payload.target_schema is not None:
        project.target_schema = payload.target_schema
    if payload.connection_id is not None:
        if payload.connection_id == "":
            project.connection_id = None
        else:
            conn = get_owned_connection(
                db, user_id=user.id, connection_id=payload.connection_id
            )
            project.connection_id = conn.id
            project.approval_status = "pending"

    project.updated_at = _utc_now()
    record_audit_log(
        db,
        user_id=user.id,
        action="project.updated",
        resource_type="project",
        resource_id=project.id,
        ip_address=ip_address,
    )
    db.commit()
    db.refresh(project)
    return _to_project_summary(db, project)


def delete_project(
    db: Session,
    *,
    user: User,
    project_id: str,
    ip_address: str | None = None,
    settings: Settings | None = None,
) -> None:
    cfg = settings or get_settings()
    project = get_owned_project(db, user_id=user.id, project_id=project_id)
    base_dir = Path(cfg.upload_storage_dir).resolve()
    project_dir = (base_dir / user.id / project.id).resolve()

    record_audit_log(
        db,
        user_id=user.id,
        action="project.deleted",
        resource_type="project",
        resource_id=project.id,
        ip_address=ip_address,
    )
    db.delete(project)
    db.commit()

    if project_dir.is_relative_to(base_dir) and project_dir.exists():
        shutil.rmtree(project_dir, ignore_errors=True)


def _validate_image_upload(raw_bytes: bytes, max_bytes: int) -> tuple[str, str]:
    if not raw_bytes:
        raise ValidationAppError(
            error_code="EMPTY_FILE",
            message="Uploaded diagram file is empty.",
        )
    if len(raw_bytes) > max_bytes:
        raise AppError(
            error_code="FILE_TOO_LARGE",
            message=f"Uploaded diagram exceeds maximum size of {max_bytes} bytes.",
            status_code=413,
        )
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            fmt = (img.format or "").upper()
            img.verify()
        # Re-open briefly to ensure full pixel decode sanity without decompression bombs
        with Image.open(io.BytesIO(raw_bytes)) as img2:
            width, height = img2.size
            if width < 8 or height < 8 or width * height > 40_000_000:
                raise ValidationAppError(
                    error_code="INVALID_IMAGE_DIMENSIONS",
                    message="Uploaded image dimensions are invalid or exceed limits.",
                )
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise ValidationAppError(
            error_code="INVALID_IMAGE_FILE",
            message="Uploaded file is not a valid PNG, JPEG, or WEBP image.",
        ) from exc

    mapping = _ALLOWED_FORMAT_TO_MIME.get(fmt)
    if mapping is None:
        raise ValidationAppError(
            error_code="UNSUPPORTED_IMAGE_FORMAT",
            message="Only PNG, JPEG, and WEBP diagram images are permitted.",
        )
    return mapping


def _save_diagram_file(
    db: Session,
    *,
    user_id: str,
    project_id: str,
    original_filename: str,
    raw_bytes: bytes,
    settings: Settings,
) -> ProjectFile:
    mime_type, ext = _validate_image_upload(raw_bytes, settings.max_upload_size_bytes)
    safe_original = os.path.basename(original_filename or f"diagram{ext}")[:255] or f"diagram{ext}"

    base_dir = Path(settings.upload_storage_dir).resolve()
    target_dir = (base_dir / user_id / project_id).resolve()
    if not target_dir.is_relative_to(base_dir):
        raise ValidationAppError(
            error_code="INVALID_STORAGE_PATH",
            message="Invalid file storage path.",
        )
    target_dir.mkdir(parents=True, exist_ok=True)
    disk_path = (target_dir / f"{uuid.uuid4().hex}{ext}").resolve()
    if not disk_path.is_relative_to(target_dir):
        raise ValidationAppError(
            error_code="INVALID_STORAGE_PATH",
            message="Invalid file storage destination.",
        )
    disk_path.write_bytes(raw_bytes)

    digest = hashlib.sha256(raw_bytes).hexdigest()
    record = ProjectFile(
        project_id=project_id,
        user_id=user_id,
        original_filename=safe_original,
        mime_type=mime_type,
        file_size_bytes=len(raw_bytes),
        sha256_hash=digest,
        storage_path=str(disk_path),
    )
    db.add(record)
    db.flush()
    return record


def _load_er_state(record: ERModelRecord) -> tuple[ERModelStateSummary, list[str]]:
    raw_model = json.loads(record.er_model_json)
    ambiguities = [
        str(x) for x in raw_model.get("_ambiguities", []) if isinstance(x, str)
    ]
    er_model = ERModelInput.model_validate(raw_model)
    history = [
        ClarificationHistoryItem.model_validate(item)
        for item in json.loads(record.clarification_history_json or "[]")
    ]
    pending = [
        ClarificationQuestion.model_validate(item)
        for item in json.loads(record.pending_questions_json or "[]")
    ]
    warnings = [str(x) for x in json.loads(record.warnings_json or "[]")]
    logs = [str(x) for x in json.loads(record.logs_json or "[]")]
    summary = ERModelStateSummary(
        version=record.version,
        source_provider=record.source_provider,
        er_model=er_model,
        clarification_history=history,
        pending_questions=pending,
        warnings=warnings,
        logs=logs,
        updated_at=record.updated_at,
    )
    return summary, ambiguities


def _save_er_state(
    db: Session,
    *,
    project_id: str,
    user_id: str,
    source_provider: str,
    er_model: ERModelInput,
    ambiguities: list[str],
    clarification_history: list[ClarificationHistoryItem],
    pending_questions: list[ClarificationQuestion],
    warnings: list[str],
    logs: list[str],
) -> ERModelRecord:
    latest = db.scalar(
        select(ERModelRecord)
        .where(ERModelRecord.project_id == project_id, ERModelRecord.user_id == user_id)
        .order_by(ERModelRecord.version.desc())
    )
    next_version = (latest.version + 1) if latest else 1
    model_payload = er_model.model_dump()
    model_payload["_ambiguities"] = ambiguities

    record = ERModelRecord(
        project_id=project_id,
        user_id=user_id,
        version=next_version,
        source_provider=source_provider[:64],
        er_model_json=json.dumps(model_payload),
        clarification_history_json=json.dumps([c.model_dump() for c in clarification_history]),
        pending_questions_json=json.dumps([q.model_dump() for q in pending_questions]),
        warnings_json=json.dumps(warnings),
        logs_json=json.dumps(logs),
    )
    db.add(record)
    db.flush()
    return record


def _to_preview_summary(record: SqlPreviewRecord) -> SqlPreviewSummary:
    plan = CompiledSchemaPlan.model_validate_json(record.plan_json)
    tables = [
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
    return SqlPreviewSummary(
        preview_id=record.preview_id,
        project_id=record.project_id,
        connection_id=record.connection_id,
        target_database=record.target_database,
        target_schema=record.target_schema,
        sql=record.sql_text,
        sql_sha256=record.sql_sha256,
        approved=record.approved,
        approved_at=record.approved_at,
        expires_at=record.expires_at,
        tables=tables,
        relationships=plan.relationships,
        warnings=plan.warnings,
    )


def _to_execution_response(
    db: Session,
    record: ExecutionRecord,
) -> ExecutionResultResponse:
    conn_name: str | None = None
    if record.connection_id:
        conn = db.get(DatabaseConnection, record.connection_id)
        if conn is not None and conn.user_id == record.user_id:
            conn_name = conn.name
    tables = [
        TableResult.model_validate(item)
        for item in json.loads(record.tables_json or "[]")
    ]
    relationships = [
        CompiledRelationship.model_validate(item)
        for item in json.loads(record.relationships_json or "[]")
    ]
    verification = VerificationResult.model_validate(
        json.loads(record.verification_json or "{}")
    )
    return ExecutionResultResponse(
        status="completed",
        project_id=record.project_id,
        preview_id=record.preview_id or "",
        schema_name=record.target_schema,
        target_schema=record.target_schema,
        sql_final=record.sql_final,
        tables=tables,
        relationships=relationships,
        verification=verification,
        executed_at=_ensure_aware(record.executed_at).isoformat(),
        connection_id=record.connection_id,
        connection_name=conn_name,
        target_database=record.target_database or None,
    )


def get_project_detail(
    db: Session,
    *,
    user: User,
    project_id: str,
) -> ProjectDetailResponse:
    project = get_owned_project(db, user_id=user.id, project_id=project_id)
    latest_file = db.scalar(
        select(ProjectFile)
        .where(ProjectFile.project_id == project.id, ProjectFile.user_id == user.id)
        .order_by(ProjectFile.created_at.desc())
    )
    latest_er = db.scalar(
        select(ERModelRecord)
        .where(ERModelRecord.project_id == project.id, ERModelRecord.user_id == user.id)
        .order_by(ERModelRecord.version.desc())
    )
    latest_preview = db.scalar(
        select(SqlPreviewRecord)
        .where(SqlPreviewRecord.project_id == project.id, SqlPreviewRecord.user_id == user.id)
        .order_by(SqlPreviewRecord.created_at.desc())
    )
    latest_exec = db.scalar(
        select(ExecutionRecord)
        .where(
            ExecutionRecord.project_id == project.id,
            ExecutionRecord.user_id == user.id,
            ExecutionRecord.status == "completed",
        )
        .order_by(ExecutionRecord.executed_at.desc())
    )

    er_state = _load_er_state(latest_er)[0] if latest_er else None
    return ProjectDetailResponse(
        project=_to_project_summary(db, project),
        file=(
            ProjectFileSummary(
                id=latest_file.id,
                original_filename=latest_file.original_filename,
                mime_type=latest_file.mime_type,
                file_size_bytes=latest_file.file_size_bytes,
                sha256_hash=latest_file.sha256_hash,
                created_at=latest_file.created_at,
            )
            if latest_file
            else None
        ),
        er_model_state=er_state,
        latest_preview=_to_preview_summary(latest_preview) if latest_preview else None,
        latest_result=_to_execution_response(db, latest_exec) if latest_exec else None,
    )


async def analyze_project_diagram(
    db: Session,
    *,
    user: User,
    project_id: str,
    diagram_file: UploadFile | None,
    mode: str | None = None,
    target_schema: str | None = None,
    connection_id: str | None = None,
    ai_override: AIRuntimeOverride | None = None,
    ip_address: str | None = None,
    settings: Settings | None = None,
) -> ProjectDetailResponse:
    cfg = settings or get_settings()
    project = get_owned_project(db, user_id=user.id, project_id=project_id)

    if mode in {"create", "update"}:
        project.mode = mode
    if target_schema:
        project.target_schema = validate_target_schema(target_schema)
    if connection_id:
        conn = get_owned_connection(db, user_id=user.id, connection_id=connection_id)
        project.connection_id = conn.id

    if diagram_file is not None:
        raw_bytes = await diagram_file.read(cfg.max_upload_size_bytes + 1)
        stored_file = _save_diagram_file(
            db,
            user_id=user.id,
            project_id=project.id,
            original_filename=diagram_file.filename or "diagram.png",
            raw_bytes=raw_bytes,
            settings=cfg,
        )
        mime_type = stored_file.mime_type
        image_bytes = raw_bytes
    else:
        existing_file = db.scalar(
            select(ProjectFile)
            .where(ProjectFile.project_id == project.id, ProjectFile.user_id == user.id)
            .order_by(ProjectFile.created_at.desc())
        )
        if existing_file is None:
            raise ValidationAppError(
                error_code="MISSING_DIAGRAM_FILE",
                message="Please upload an ER diagram image before running analysis.",
            )
        file_path = Path(existing_file.storage_path).resolve()
        if not file_path.exists():
            raise NotFoundAppError(
                error_code="DIAGRAM_FILE_MISSING",
                message="Previously uploaded diagram file could not be found.",
            )
        image_bytes = file_path.read_bytes()
        mime_type = existing_file.mime_type

    project.status = "analyzing"
    db.flush()

    ai_result = extract_er_from_diagram(
        image_bytes=image_bytes,
        mime_type=mime_type,
        settings=cfg,
        ai_override=ai_override,
    )
    _save_er_state(
        db,
        project_id=project.id,
        user_id=user.id,
        source_provider=ai_result.source_provider,
        er_model=ai_result.er_model,
        ambiguities=ai_result.ambiguities,
        clarification_history=ai_result.clarification_history,
        pending_questions=ai_result.pending_questions,
        warnings=ai_result.warnings,
        logs=ai_result.logs,
    )
    project.status = (
        "clarification_needed" if ai_result.pending_questions else "er_review"
    )
    project.approval_status = "pending"
    project.updated_at = _utc_now()
    record_audit_log(
        db,
        user_id=user.id,
        action="project.diagram_analyzed",
        resource_type="project",
        resource_id=project.id,
        ip_address=ip_address,
        metadata={
            "provider": ai_result.source_provider,
            "entities": len(ai_result.er_model.entities),
            "relationships": len(ai_result.er_model.relationships),
            "pending_questions": len(ai_result.pending_questions),
        },
    )
    db.commit()
    return get_project_detail(db, user=user, project_id=project.id)


def submit_project_clarifications(
    db: Session,
    *,
    user: User,
    project_id: str,
    answers: dict[str, str],
    ai_override: AIRuntimeOverride | None = None,
    ip_address: str | None = None,
    settings: Settings | None = None,
) -> ProjectDetailResponse:
    cfg = settings or get_settings()
    project = get_owned_project(db, user_id=user.id, project_id=project_id)
    latest_er = db.scalar(
        select(ERModelRecord)
        .where(ERModelRecord.project_id == project.id, ERModelRecord.user_id == user.id)
        .order_by(ERModelRecord.version.desc())
    )
    if latest_er is None:
        raise NotFoundAppError(
            error_code="ER_MODEL_NOT_FOUND",
            message="No extracted ER model found for this project yet.",
        )

    state, ambiguities = _load_er_state(latest_er)
    ai_result = process_clarification_round(
        er_model=state.er_model,
        answers=answers,
        pending_questions=state.pending_questions,
        clarification_history=state.clarification_history,
        raw_ambiguities=ambiguities,
        source_provider=state.source_provider,
        settings=cfg,
        ai_override=ai_override,
    )
    _save_er_state(
        db,
        project_id=project.id,
        user_id=user.id,
        source_provider=state.source_provider,
        er_model=ai_result.er_model,
        ambiguities=ai_result.ambiguities,
        clarification_history=ai_result.clarification_history,
        pending_questions=ai_result.pending_questions,
        warnings=ai_result.warnings,
        logs=state.logs + ai_result.logs,
    )
    project.status = (
        "clarification_needed" if ai_result.pending_questions else "er_review"
    )
    project.approval_status = "pending"
    project.updated_at = _utc_now()
    record_audit_log(
        db,
        user_id=user.id,
        action="project.clarification_submitted",
        resource_type="project",
        resource_id=project.id,
        ip_address=ip_address,
    )
    db.commit()
    return get_project_detail(db, user=user, project_id=project.id)


def update_project_er_model(
    db: Session,
    *,
    user: User,
    project_id: str,
    er_model_input: ERModelInput,
    ip_address: str | None = None,
) -> ProjectDetailResponse:
    project = get_owned_project(db, user_id=user.id, project_id=project_id)
    validate_er_model(er_model_input)

    latest_er = db.scalar(
        select(ERModelRecord)
        .where(ERModelRecord.project_id == project.id, ERModelRecord.user_id == user.id)
        .order_by(ERModelRecord.version.desc())
    )
    history: list[ClarificationHistoryItem] = []
    logs: list[str] = ["ER model edited and validated manually."]
    provider = "manual"
    if latest_er is not None:
        old_state, _ = _load_er_state(latest_er)
        history = old_state.clarification_history
        logs = old_state.logs + ["ER model edited and validated manually."]
        provider = old_state.source_provider

    _save_er_state(
        db,
        project_id=project.id,
        user_id=user.id,
        source_provider=provider,
        er_model=er_model_input,
        ambiguities=[],
        clarification_history=history,
        pending_questions=[],
        warnings=[],
        logs=logs,
    )
    project.status = "er_review"
    project.approval_status = "pending"
    project.updated_at = _utc_now()
    record_audit_log(
        db,
        user_id=user.id,
        action="project.er_model_updated",
        resource_type="project",
        resource_id=project.id,
        ip_address=ip_address,
    )
    db.commit()
    return get_project_detail(db, user=user, project_id=project.id)


def persist_sql_preview_record(
    db: Session,
    *,
    user_id: str,
    project_id: str,
    connection_id: str | None,
    target_database: str,
    plan: CompiledSchemaPlan,
    settings: Settings,
) -> SqlPreviewRecord:
    preview_id = f"preview_{uuid.uuid4().hex[:16]}"
    now = _utc_now()
    sql_sha = hashlib.sha256(plan.sql.encode("utf-8")).hexdigest()
    record = SqlPreviewRecord(
        preview_id=preview_id,
        project_id=project_id,
        user_id=user_id,
        connection_id=connection_id,
        target_database=target_database,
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
    db.add(record)
    db.flush()
    return record


def generate_project_preview(
    db: Session,
    *,
    user: User,
    project_id: str,
    target_schema: str | None = None,
    connection_id: str | None = None,
    ip_address: str | None = None,
    settings: Settings | None = None,
) -> SqlPreviewSummary:
    cfg = settings or get_settings()
    project = get_owned_project(db, user_id=user.id, project_id=project_id)

    conn = _resolve_project_connection(
        db, user_id=user.id, requested_connection_id=connection_id, project=project
    )
    if conn is None:
        raise ValidationAppError(
            error_code="NO_CONNECTION_SELECTED",
            message="Select or configure a PostgreSQL database connection before generating an SQL preview.",
        )

    project.connection_id = conn.id
    resolved_schema = validate_target_schema(target_schema or project.target_schema)
    project.target_schema = resolved_schema

    latest_er = db.scalar(
        select(ERModelRecord)
        .where(ERModelRecord.project_id == project.id, ERModelRecord.user_id == user.id)
        .order_by(ERModelRecord.version.desc())
    )
    if latest_er is None:
        raise NotFoundAppError(
            error_code="ER_MODEL_NOT_FOUND",
            message="No ER model exists for this project. Upload and analyze a diagram or save an ER model first.",
        )

    state, ambiguities = _load_er_state(latest_er)
    if state.pending_questions or any(a.startswith("UNKNOWN_CARDINALITY::") for a in ambiguities):
        raise ValidationAppError(
            error_code="CLARIFICATION_REQUIRED",
            message="Resolve pending ER clarifications or edit relationships before generating SQL preview.",
        )

    req = SchemaPreviewRequest(
        project_id=project.id,
        target_schema=resolved_schema,
        connection_id=conn.id,
        er_model=state.er_model,
    )
    validated = validate_preview_request(req)
    plan = compile_er_model(validated)

    preview_record = persist_sql_preview_record(
        db,
        user_id=user.id,
        project_id=project.id,
        connection_id=conn.id,
        target_database=conn.database_name,
        plan=plan,
        settings=cfg,
    )
    project.status = "preview_ready"
    project.approval_status = "pending"
    project.updated_at = _utc_now()
    record_audit_log(
        db,
        user_id=user.id,
        action="project.preview_generated",
        resource_type="sql_preview",
        resource_id=preview_record.preview_id,
        ip_address=ip_address,
        metadata={
            "project_id": project.id,
            "connection_id": conn.id,
            "target_schema": resolved_schema,
        },
    )
    db.commit()
    db.refresh(preview_record)
    return _to_preview_summary(preview_record)


def approve_project_sql(
    db: Session,
    *,
    user: User,
    project_id: str,
    preview_id: str,
    sql_sha256: str | None = None,
    ip_address: str | None = None,
) -> SqlPreviewSummary:
    project = get_owned_project(db, user_id=user.id, project_id=project_id)
    preview = db.get(SqlPreviewRecord, preview_id)
    if preview is None:
        raise NotFoundAppError(
            error_code="PREVIEW_NOT_FOUND",
            message=f"SQL preview '{preview_id}' does not exist.",
        )
    if preview.user_id != user.id:
        raise AuthorizationError(
            error_code="FORBIDDEN",
            message="You do not have permission to approve this SQL preview.",
        )
    if preview.project_id != project.id:
        raise ValidationAppError(
            error_code="PROJECT_MISMATCH",
            message="SQL preview does not belong to this project.",
        )
    now = _utc_now()
    if _ensure_aware(preview.expires_at) <= now:
        raise NotFoundAppError(
            error_code="PREVIEW_EXPIRED",
            message="SQL preview has expired. Please regenerate SQL preview.",
        )
    if sql_sha256 and not hmac.compare_digest(sql_sha256, preview.sql_sha256):
        raise ConflictAppError(
            error_code="PREVIEW_SQL_MISMATCH",
            message="SQL preview digest mismatch. Regenerate preview and review again.",
        )

    preview.approved = True
    preview.approved_at = now
    preview.approved_sql_sha256 = preview.sql_sha256
    project.approval_status = "approved"
    project.updated_at = now
    record_audit_log(
        db,
        user_id=user.id,
        action="project.sql_approved",
        resource_type="sql_preview",
        resource_id=preview.preview_id,
        ip_address=ip_address,
        metadata={"project_id": project.id, "sql_sha256": preview.sql_sha256},
    )
    db.commit()
    db.refresh(preview)
    return _to_preview_summary(preview)


def _execute_plan_against_engine(
    *,
    engine: Engine,
    plan: CompiledSchemaPlan,
) -> tuple[VerificationResult, list[TableResult]]:
    sample_data = generate_sample_data(plan)
    with engine.begin() as ext_conn:
        execute_ddl_and_seed(ext_conn, plan, sample_data)
        verification = verify_database(ext_conn, plan, sample_data)
        tables = introspect_created_tables(ext_conn, plan)
    return verification, tables


def execute_project_sql(
    db: Session,
    *,
    user: User,
    project_id: str,
    preview_id: str,
    approved: bool,
    connection_id: str | None = None,
    ip_address: str | None = None,
    settings: Settings | None = None,
) -> ExecutionResultResponse:
    cfg = settings or get_settings()
    if not approved:
        raise ApprovalRequiredError(
            details={"project_id": project_id, "preview_id": preview_id}
        )

    project = get_owned_project(db, user_id=user.id, project_id=project_id)
    preview = db.get(SqlPreviewRecord, preview_id)
    if preview is None:
        raise NotFoundAppError(
            error_code="PREVIEW_NOT_FOUND",
            message=f"Preview '{preview_id}' does not exist or has expired.",
        )
    if preview.user_id != user.id:
        raise AuthorizationError(
            error_code="FORBIDDEN",
            message="You do not have permission to execute this SQL preview.",
        )
    if preview.project_id != project.id:
        raise ValidationAppError(
            error_code="PROJECT_MISMATCH",
            message=f"Preview '{preview_id}' does not belong to project '{project_id}'.",
        )
    now = _utc_now()
    if _ensure_aware(preview.expires_at) <= now:
        raise NotFoundAppError(
            error_code="PREVIEW_EXPIRED",
            message="Preview has expired. Generate a fresh SQL preview first.",
        )
    if (
        not preview.approved
        or not preview.approved_sql_sha256
        or not hmac.compare_digest(preview.approved_sql_sha256, preview.sql_sha256)
    ):
        raise ApprovalRequiredError(
            message="This SQL preview has not been explicitly approved yet.",
            details={"project_id": project.id, "preview_id": preview.preview_id},
        )

    if connection_id and preview.connection_id and connection_id != preview.connection_id:
        raise ConflictAppError(
            error_code="CONNECTION_MISMATCH",
            message="Requested database connection does not match the approved preview. Generate a new preview for the selected connection.",
        )

    target_conn_id = preview.connection_id or connection_id or project.connection_id
    if not target_conn_id:
        raise ValidationAppError(
            error_code="NO_CONNECTION_SELECTED",
            message="No target PostgreSQL database connection is bound to this project.",
        )

    plan = CompiledSchemaPlan.model_validate_json(preview.plan_json)
    if not hmac.compare_digest(
        hashlib.sha256(plan.sql.encode("utf-8")).hexdigest(), preview.approved_sql_sha256
    ):
        raise ConflictAppError(
            error_code="PREVIEW_SQL_MISMATCH",
            message="Compiled plan integrity verification failed.",
        )

    conn_row, ext_engine = open_user_target_engine(
        db, user_id=user.id, connection_id=target_conn_id, settings=cfg
    )
    try:
        verification, tables = _execute_plan_against_engine(engine=ext_engine, plan=plan)
    except Exception as exc:
        err_msg = getattr(exc, "message", None) or f"{type(exc).__name__}"
        failed_exec = ExecutionRecord(
            project_id=project.id,
            user_id=user.id,
            preview_id=preview.preview_id,
            connection_id=conn_row.id,
            target_database=conn_row.database_name,
            target_schema=plan.target_schema,
            sql_final=plan.sql,
            status="failed",
            error_message=err_msg[:2000],
            executed_at=_utc_now(),
        )
        db.add(failed_exec)
        project.execution_status = "failed"
        project.updated_at = _utc_now()
        record_audit_log(
            db,
            user_id=user.id,
            action="project.execution_failed",
            resource_type="project",
            resource_id=project.id,
            status="failure",
            ip_address=ip_address,
            metadata={"connection_id": conn_row.id, "error": err_msg[:255]},
        )
        db.commit()
        raise
    finally:
        ext_engine.dispose()

    exec_now = _utc_now()
    exec_record = ExecutionRecord(
        project_id=project.id,
        user_id=user.id,
        preview_id=preview.preview_id,
        connection_id=conn_row.id,
        target_database=conn_row.database_name,
        target_schema=plan.target_schema,
        sql_final=plan.sql,
        status="completed",
        tables_json=json.dumps([t.model_dump(mode="json") for t in tables], default=str),
        relationships_json=json.dumps([r.model_dump(mode="json") for r in plan.relationships]),
        verification_json=verification.model_dump_json(),
        logs_json=json.dumps([f"Executed against {conn_row.name} ({conn_row.database_name})."]),
        executed_at=exec_now,
    )
    db.add(exec_record)
    conn_row.last_connected_at = exec_now
    conn_row.last_tested_status = "connected"
    project.execution_status = "completed"
    project.status = "completed"
    project.updated_at = exec_now
    record_audit_log(
        db,
        user_id=user.id,
        action="project.executed",
        resource_type="execution_record",
        resource_id=project.id,
        ip_address=ip_address,
        metadata={
            "preview_id": preview.preview_id,
            "connection_id": conn_row.id,
            "target_database": conn_row.database_name,
            "target_schema": plan.target_schema,
        },
    )
    db.commit()

    return ExecutionResultResponse(
        status="completed",
        project_id=project.id,
        preview_id=preview.preview_id,
        schema_name=plan.target_schema,
        target_schema=plan.target_schema,
        sql_final=plan.sql,
        tables=tables,
        relationships=plan.relationships,
        verification=verification,
        executed_at=exec_now.isoformat(),
        connection_id=conn_row.id,
        connection_name=conn_row.name,
        target_database=conn_row.database_name,
    )


def get_latest_project_result(
    db: Session,
    *,
    user: User,
    project_id: str,
) -> ExecutionResultResponse:
    project = get_owned_project(db, user_id=user.id, project_id=project_id)
    latest = db.scalar(
        select(ExecutionRecord)
        .where(
            ExecutionRecord.project_id == project.id,
            ExecutionRecord.user_id == user.id,
            ExecutionRecord.status == "completed",
        )
        .order_by(ExecutionRecord.executed_at.desc())
    )
    if latest is None:
        raise NotFoundAppError(
            error_code="PROJECT_RESULT_NOT_FOUND",
            message=f"No completed execution result found for project '{project_id}'.",
            details={"project_id": project_id},
        )
    return _to_execution_response(db, latest)


def get_project_history(
    db: Session,
    *,
    user: User,
    project_id: str,
) -> ProjectHistoryResponse:
    project = get_owned_project(db, user_id=user.id, project_id=project_id)
    records = db.scalars(
        select(ExecutionRecord)
        .where(ExecutionRecord.project_id == project.id, ExecutionRecord.user_id == user.id)
        .order_by(ExecutionRecord.executed_at.desc())
    ).all()
    items: list[ExecutionHistoryItem] = []
    for rec in records:
        tables = json.loads(rec.tables_json or "[]")
        ver = json.loads(rec.verification_json or "{}")
        items.append(
            ExecutionHistoryItem(
                id=rec.id,
                preview_id=rec.preview_id,
                connection_id=rec.connection_id,
                target_database=rec.target_database,
                target_schema=rec.target_schema,
                sql_final=rec.sql_final,
                status=rec.status,
                tables_count=len(tables) if isinstance(tables, list) else 0,
                verification=ver if isinstance(ver, dict) else {},
                error_message=rec.error_message,
                executed_at=rec.executed_at,
            )
        )
    return ProjectHistoryResponse(project_id=project.id, executions=items)


def get_owned_diagram_file(
    db: Session,
    *,
    user: User,
    project_id: str,
    settings: Settings | None = None,
) -> tuple[Path, ProjectFile]:
    cfg = settings or get_settings()
    project = get_owned_project(db, user_id=user.id, project_id=project_id)
    file_rec = db.scalar(
        select(ProjectFile)
        .where(ProjectFile.project_id == project.id, ProjectFile.user_id == user.id)
        .order_by(ProjectFile.created_at.desc())
    )
    if file_rec is None:
        raise NotFoundAppError(
            error_code="DIAGRAM_FILE_NOT_FOUND",
            message="No diagram image uploaded for this project.",
        )
    base_dir = Path(cfg.upload_storage_dir).resolve()
    file_path = Path(file_rec.storage_path).resolve()
    if not file_path.is_relative_to(base_dir) or not file_path.exists():
        raise NotFoundAppError(
            error_code="DIAGRAM_FILE_NOT_FOUND",
            message="Diagram image file does not exist.",
        )
    return file_path, file_rec
