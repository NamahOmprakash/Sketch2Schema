from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db_session import get_db
from app.core.deps import get_client_ip, get_current_user, get_current_user_or_s2s
from app.models.database_models import ExecutionResultResponse
from app.models.db_orm import User
from app.models.project_models import (
    ClarificationSubmitRequest,
    ProjectApproveRequest,
    ProjectCreateRequest,
    ProjectDetailResponse,
    ProjectERModelUpdateRequest,
    ProjectExecuteRequest,
    ProjectHistoryResponse,
    ProjectListResponse,
    ProjectPreviewRequest,
    ProjectSummary,
    ProjectUpdateRequest,
    SqlPreviewSummary,
)
from app.services.ai_service import AIRuntimeOverride
from app.services.project_service import (
    analyze_project_diagram,
    approve_project_sql,
    create_project,
    delete_project,
    execute_project_sql,
    get_latest_project_result,
    get_owned_diagram_file,
    get_project_detail,
    get_project_history,
    list_user_projects,
    submit_project_clarifications,
    update_project,
    update_project_er_model,
    generate_project_preview,
)

router = APIRouter(prefix="/api/projects", tags=["Projects"])


@router.get("", response_model=ProjectListResponse)
def list_projects(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectListResponse:
    return ProjectListResponse(projects=list_user_projects(db, user_id=current_user.id))


@router.post("", response_model=ProjectSummary, status_code=status.HTTP_201_CREATED)
def create_new_project(
    payload: ProjectCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectSummary:
    return create_project(
        db,
        user=current_user,
        payload=payload,
        ip_address=get_client_ip(request),
    )


@router.get("/{project_id}", response_model=ProjectDetailResponse)
def get_project(
    project_id: str,
    current_user: User = Depends(get_current_user_or_s2s),
    db: Session = Depends(get_db),
) -> ProjectDetailResponse:
    return get_project_detail(db, user=current_user, project_id=project_id)


@router.patch("/{project_id}", response_model=ProjectSummary)
def patch_project(
    project_id: str,
    payload: ProjectUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectSummary:
    return update_project(
        db,
        user=current_user,
        project_id=project_id,
        payload=payload,
        ip_address=get_client_ip(request),
    )


@router.delete("/{project_id}")
def remove_project(
    project_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, str | bool]:
    delete_project(
        db,
        user=current_user,
        project_id=project_id,
        ip_address=get_client_ip(request),
        settings=settings,
    )
    return {"deleted": True, "id": project_id}


@router.post("/{project_id}/analyze", response_model=ProjectDetailResponse)
async def analyze_diagram(
    project_id: str,
    request: Request,
    diagram: UploadFile | None = File(default=None),
    mode: str | None = Form(default=None),
    target_schema: str | None = Form(default=None),
    connection_id: str | None = Form(default=None),
    ai_config: str | None = Form(default=None),
    current_user: User = Depends(get_current_user_or_s2s),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ProjectDetailResponse:
    parsed_ai_override = (
        AIRuntimeOverride.model_validate_json(ai_config)
        if ai_config and ai_config.strip()
        else None
    )
    return await analyze_project_diagram(
        db,
        user=current_user,
        project_id=project_id,
        diagram_file=diagram,
        mode=mode,
        target_schema=target_schema,
        connection_id=connection_id,
        ai_override=parsed_ai_override,
        ip_address=get_client_ip(request),
        settings=settings,
    )


@router.post("/{project_id}/clarifications", response_model=ProjectDetailResponse)
def submit_clarifications(
    project_id: str,
    payload: ClarificationSubmitRequest,
    request: Request,
    current_user: User = Depends(get_current_user_or_s2s),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ProjectDetailResponse:
    return submit_project_clarifications(
        db,
        user=current_user,
        project_id=project_id,
        answers=payload.answers,
        ai_override=payload.ai_config,
        ip_address=get_client_ip(request),
        settings=settings,
    )


@router.put("/{project_id}/er-model", response_model=ProjectDetailResponse)
@router.patch("/{project_id}/er-model", response_model=ProjectDetailResponse)
def update_er_model(
    project_id: str,
    payload: ProjectERModelUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectDetailResponse:
    return update_project_er_model(
        db,
        user=current_user,
        project_id=project_id,
        er_model_input=payload.er_model,
        ip_address=get_client_ip(request),
    )


@router.post("/{project_id}/preview", response_model=SqlPreviewSummary)
def preview_project(
    project_id: str,
    payload: ProjectPreviewRequest,
    request: Request,
    current_user: User = Depends(get_current_user_or_s2s),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> SqlPreviewSummary:
    return generate_project_preview(
        db,
        user=current_user,
        project_id=project_id,
        target_schema=payload.target_schema,
        connection_id=payload.connection_id,
        ip_address=get_client_ip(request),
        settings=settings,
    )


@router.post("/{project_id}/approve", response_model=SqlPreviewSummary)
def approve_preview(
    project_id: str,
    payload: ProjectApproveRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SqlPreviewSummary:
    return approve_project_sql(
        db,
        user=current_user,
        project_id=project_id,
        preview_id=payload.preview_id,
        sql_sha256=payload.sql_sha256,
        ip_address=get_client_ip(request),
    )


@router.post("/{project_id}/execute", response_model=ExecutionResultResponse)
def execute_project(
    project_id: str,
    payload: ProjectExecuteRequest,
    request: Request,
    current_user: User = Depends(get_current_user_or_s2s),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ExecutionResultResponse:
    return execute_project_sql(
        db,
        user=current_user,
        project_id=project_id,
        preview_id=payload.preview_id,
        approved=payload.approved,
        connection_id=payload.connection_id,
        ip_address=get_client_ip(request),
        settings=settings,
    )


@router.get("/{project_id}/result", response_model=ExecutionResultResponse)
def get_project_result(
    project_id: str,
    current_user: User = Depends(get_current_user_or_s2s),
    db: Session = Depends(get_db),
) -> ExecutionResultResponse:
    return get_latest_project_result(db, user=current_user, project_id=project_id)


@router.get("/{project_id}/history", response_model=ProjectHistoryResponse)
def get_execution_history(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectHistoryResponse:
    return get_project_history(db, user=current_user, project_id=project_id)


@router.get("/{project_id}/diagram")
def download_diagram(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    file_path, file_rec = get_owned_diagram_file(
        db, user=current_user, project_id=project_id, settings=settings
    )
    return FileResponse(
        path=file_path,
        media_type=file_rec.mime_type,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
            "Content-Disposition": f'inline; filename="{file_rec.original_filename}"',
        },
    )
