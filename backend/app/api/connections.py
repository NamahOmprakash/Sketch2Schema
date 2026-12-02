from __future__ import annotations

from fastapi import APIRouter

from app.models.database_models import ConnectionTestResponse
from app.models.er_model import ConnectionTestRequest
from app.services.connection_manager import get_connection_manager

router = APIRouter(prefix="/api/connections", tags=["Connections"])


@router.post("/test", response_model=ConnectionTestResponse)
def test_database_connection(
    payload: ConnectionTestRequest | None = None,
) -> ConnectionTestResponse:
    """
    Test connectivity to the default PostgreSQL database or a validated custom URL.
    Credentials and full DSNs are never returned in the response.
    """
    db = get_connection_manager()
    url = payload.connection_url if payload else None
    return db.test_connection(url)
