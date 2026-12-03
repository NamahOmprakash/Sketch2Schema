from __future__ import annotations

from fastapi import APIRouter, Depends

from app.core.config import Settings, get_settings
from app.core.deps import get_current_user
from app.models.db_orm import User
from app.services.ai_service import AIRuntimeOverride, AITestResponse, test_ai_connection

router = APIRouter(prefix="/api/ai", tags=["AI Provider"])


@router.post("/test", response_model=AITestResponse)
def test_ai_provider_connection(
    payload: AIRuntimeOverride,
    _current_user: User = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> AITestResponse:
    """Test local Ollama models or BYOK cloud credentials without storing secrets."""
    return test_ai_connection(ai_override=payload, settings=settings)
