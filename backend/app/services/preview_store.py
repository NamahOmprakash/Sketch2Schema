from __future__ import annotations

import json
import logging
import threading
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import get_settings
from app.core.security import quote_identifier
from app.models.database_models import CompiledSchemaPlan, ExecutionResultResponse
from app.services.connection_manager import ConnectionManager, get_connection_manager
from app.utils.error_handler import NotFoundAppError, ValidationAppError

logger = logging.getLogger("sketch2schema.store")


class StateStore:
    """
    Server-side store for validated SQL previews and completed project results.
    Uses PostgreSQL (sketch2schema_internal schema) when reachable and falls back
    to an in-memory cache so unit tests without a DB continue to work cleanly.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._previews: dict[str, tuple[CompiledSchemaPlan, datetime]] = {}
        self._results: dict[str, ExecutionResultResponse] = {}
        self._meta_initialized = False

    def _ensure_meta_tables(self, db: ConnectionManager) -> bool:
        settings = get_settings()
        meta_schema = quote_identifier(settings.internal_meta_schema)
        try:
            with db.engine.begin() as conn:
                conn.execute(text(f"CREATE SCHEMA IF NOT EXISTS {meta_schema};"))
                conn.execute(
                    text(
                        f"""
                        CREATE TABLE IF NOT EXISTS {meta_schema}.previews (
                            preview_id TEXT PRIMARY KEY,
                            project_id TEXT NOT NULL,
                            plan_json TEXT NOT NULL,
                            created_at TIMESTAMPTZ NOT NULL
                        );
                        """
                    )
                )
                conn.execute(
                    text(
                        f"""
                        CREATE TABLE IF NOT EXISTS {meta_schema}.project_results (
                            project_id TEXT PRIMARY KEY,
                            result_json TEXT NOT NULL,
                            updated_at TIMESTAMPTZ NOT NULL
                        );
                        """
                    )
                )
            self._meta_initialized = True
            return True
        except SQLAlchemyError as exc:
            logger.debug("Meta table init skipped (DB unavailable): %s", type(exc).__name__)
            return False

    def save_preview(self, plan: CompiledSchemaPlan) -> str:
        preview_id = f"preview_{uuid.uuid4().hex[:12]}"
        now = datetime.now(timezone.utc)

        with self._lock:
            self._previews[preview_id] = (plan, now)

        db = get_connection_manager()
        if self._ensure_meta_tables(db):
            meta_schema = quote_identifier(get_settings().internal_meta_schema)
            try:
                with db.engine.begin() as conn:
                    conn.execute(
                        text(
                            f"""
                            INSERT INTO {meta_schema}.previews
                                (preview_id, project_id, plan_json, created_at)
                            VALUES
                                (:preview_id, :project_id, :plan_json, :created_at)
                            """
                        ),
                        {
                            "preview_id": preview_id,
                            "project_id": plan.project_id,
                            "plan_json": plan.model_dump_json(),
                            "created_at": now,
                        },
                    )
            except SQLAlchemyError as exc:
                logger.warning("Could not persist preview to DB: %s", type(exc).__name__)

        return preview_id

    def get_preview(self, preview_id: str, project_id: str) -> CompiledSchemaPlan:
        ttl = timedelta(seconds=get_settings().preview_ttl_seconds)
        now = datetime.now(timezone.utc)

        plan: CompiledSchemaPlan | None = None
        created_at: datetime | None = None

        with self._lock:
            entry = self._previews.get(preview_id)
            if entry is not None:
                plan, created_at = entry

        if plan is None:
            db = get_connection_manager()
            if self._ensure_meta_tables(db):
                meta_schema = quote_identifier(get_settings().internal_meta_schema)
                try:
                    with db.engine.connect() as conn:
                        row = conn.execute(
                            text(
                                f"""
                                SELECT plan_json, created_at
                                FROM {meta_schema}.previews
                                WHERE preview_id = :preview_id
                                """
                            ),
                            {"preview_id": preview_id},
                        ).fetchone()
                    if row is not None:
                        plan = CompiledSchemaPlan.model_validate_json(row[0])
                        created_at = row[1]
                        if created_at.tzinfo is None:
                            created_at = created_at.replace(tzinfo=timezone.utc)
                except SQLAlchemyError as exc:
                    logger.warning("Failed reading preview from DB: %s", type(exc).__name__)

        if plan is None or created_at is None:
            raise NotFoundAppError(
                error_code="PREVIEW_NOT_FOUND",
                message=f"Preview '{preview_id}' does not exist or has expired.",
                details={"preview_id": preview_id},
            )

        if now - created_at > ttl:
            raise NotFoundAppError(
                error_code="PREVIEW_EXPIRED",
                message=f"Preview '{preview_id}' has expired. Please generate a new preview.",
                details={"preview_id": preview_id},
            )

        if plan.project_id != project_id:
            raise ValidationAppError(
                error_code="PROJECT_MISMATCH",
                message=(
                    f"Preview '{preview_id}' does not belong to project '{project_id}'."
                ),
                details={"preview_id": preview_id, "project_id": project_id},
            )

        return plan

    def save_project_result(self, result: ExecutionResultResponse) -> None:
        now = datetime.now(timezone.utc)
        with self._lock:
            self._results[result.project_id] = result

        db = get_connection_manager()
        if self._ensure_meta_tables(db):
            meta_schema = quote_identifier(get_settings().internal_meta_schema)
            try:
                with db.engine.begin() as conn:
                    conn.execute(
                        text(
                            f"""
                            INSERT INTO {meta_schema}.project_results
                                (project_id, result_json, updated_at)
                            VALUES
                                (:project_id, :result_json, :updated_at)
                            ON CONFLICT (project_id)
                            DO UPDATE SET
                                result_json = EXCLUDED.result_json,
                                updated_at = EXCLUDED.updated_at
                            """
                        ),
                        {
                            "project_id": result.project_id,
                            "result_json": result.model_dump_json(),
                            "updated_at": now,
                        },
                    )
            except SQLAlchemyError as exc:
                logger.warning("Could not persist project result to DB: %s", type(exc).__name__)

    def get_project_result(self, project_id: str) -> ExecutionResultResponse:
        with self._lock:
            cached = self._results.get(project_id)
        if cached is not None:
            return cached

        db = get_connection_manager()
        if self._ensure_meta_tables(db):
            meta_schema = quote_identifier(get_settings().internal_meta_schema)
            try:
                with db.engine.connect() as conn:
                    row = conn.execute(
                        text(
                            f"""
                            SELECT result_json
                            FROM {meta_schema}.project_results
                            WHERE project_id = :project_id
                            """
                        ),
                        {"project_id": project_id},
                    ).fetchone()
                if row is not None:
                    result = ExecutionResultResponse.model_validate(json.loads(row[0]))
                    with self._lock:
                        self._results[project_id] = result
                    return result
            except SQLAlchemyError as exc:
                logger.warning("Failed reading project result from DB: %s", type(exc).__name__)

        raise NotFoundAppError(
            error_code="PROJECT_NOT_FOUND",
            message=f"No generated database result found for project '{project_id}'.",
            details={"project_id": project_id},
        )

    def clear(self) -> None:
        with self._lock:
            self._previews.clear()
            self._results.clear()


_state_store: StateStore | None = None


def get_state_store() -> StateStore:
    global _state_store
    if _state_store is None:
        _state_store = StateStore()
    return _state_store
