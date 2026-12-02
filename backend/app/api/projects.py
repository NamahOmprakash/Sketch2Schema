from __future__ import annotations

from fastapi import APIRouter

from app.models.database_models import ExecutionResultResponse
from app.services.preview_store import get_state_store

router = APIRouter(prefix="/api/projects", tags=["Projects"])


@router.get("/{project_id}/result", response_model=ExecutionResultResponse)
def get_project_result(project_id: str) -> ExecutionResultResponse:
    """Return the latest verified database generation result for a project."""
    store = get_state_store()
    return store.get_project_result(project_id)
