from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db_session import get_db
from app.core.deps import get_client_ip, get_current_user
from app.core.rate_limit import get_rate_limiter
from app.models.connection_models import (
    ConnectionListResponse,
    ConnectionSchemasResponse,
    ConnectionTestDetailedResponse,
    DatabaseConnectionCreateRequest,
    DatabaseConnectionSummary,
    DatabaseConnectionTestInput,
    DatabaseConnectionUpdateRequest,
)
from app.models.db_orm import User
from app.services.connection_service import (
    create_user_connection,
    delete_user_connection,
    get_owned_connection,
    list_schemas_for_user_connection,
    list_user_connections,
    test_connection_payload,
    test_saved_connection,
    to_connection_summary,
    update_user_connection,
)

router = APIRouter(prefix="/api/connections", tags=["Connections"])


@router.get("", response_model=ConnectionListResponse)
def get_connections(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ConnectionListResponse:
    return ConnectionListResponse(
        connections=list_user_connections(db, user_id=current_user.id)
    )


@router.post("", response_model=DatabaseConnectionSummary, status_code=status.HTTP_201_CREATED)
def create_connection(
    payload: DatabaseConnectionCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DatabaseConnectionSummary:
    return create_user_connection(
        db,
        user_id=current_user.id,
        payload=payload,
        ip_address=get_client_ip(request),
        settings=settings,
    )


@router.post("/test", response_model=ConnectionTestDetailedResponse)
def test_unsaved_connection(
    payload: DatabaseConnectionTestInput,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ConnectionTestDetailedResponse:
    get_rate_limiter().check(
        f"conn_test:{current_user.id}",
        max_requests=settings.conn_test_rate_limit_max_requests,
        window_seconds=60,
    )
    return test_connection_payload(
        db, user_id=current_user.id, payload=payload, settings=settings
    )


@router.get("/{connection_id}", response_model=DatabaseConnectionSummary)
def get_connection(
    connection_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DatabaseConnectionSummary:
    conn = get_owned_connection(db, user_id=current_user.id, connection_id=connection_id)
    return to_connection_summary(conn)


@router.patch("/{connection_id}", response_model=DatabaseConnectionSummary)
def update_connection(
    connection_id: str,
    payload: DatabaseConnectionUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DatabaseConnectionSummary:
    return update_user_connection(
        db,
        user_id=current_user.id,
        connection_id=connection_id,
        payload=payload,
        ip_address=get_client_ip(request),
        settings=settings,
    )


@router.delete("/{connection_id}")
def delete_connection(
    connection_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, str | bool]:
    delete_user_connection(
        db,
        user_id=current_user.id,
        connection_id=connection_id,
        ip_address=get_client_ip(request),
    )
    return {"deleted": True, "id": connection_id}


@router.post("/{connection_id}/test", response_model=ConnectionTestDetailedResponse)
def test_existing_connection(
    connection_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ConnectionTestDetailedResponse:
    get_rate_limiter().check(
        f"conn_test:{current_user.id}",
        max_requests=settings.conn_test_rate_limit_max_requests,
        window_seconds=60,
    )
    return test_saved_connection(
        db, user_id=current_user.id, connection_id=connection_id, settings=settings
    )


@router.get("/{connection_id}/schemas", response_model=ConnectionSchemasResponse)
def get_connection_schemas(
    connection_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ConnectionSchemasResponse:
    return list_schemas_for_user_connection(
        db, user_id=current_user.id, connection_id=connection_id, settings=settings
    )
