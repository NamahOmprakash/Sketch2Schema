from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.ai import router as ai_router
from app.api.auth import router as auth_router
from app.api.connections import router as connections_router
from app.api.projects import router as projects_router
from app.api.schemas import router as schemas_router
from app.core.config import get_settings
from app.models.database_models import AIProviderInfo, HealthResponse
from app.models.db_orm import INTERNAL_SCHEMA, Base
from app.services.connection_manager import get_connection_manager
from app.utils.error_handler import build_error_payload, register_exception_handlers

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("sketch2schema.app")
if settings.using_ephemeral_master_key:
    logger.warning(
        "Neither ENCRYPTION_MASTER_KEY nor APP_ENCRYPTION_KEY is configured; "
        "using an ephemeral in-memory dev key. Saved database credentials will not decrypt after restart/rebuild."
    )


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    if os.environ.get("VERCEL"):
        try:
            manager = get_connection_manager()
            if manager.check_health():
                with manager.engine.begin() as conn:
                    conn.execute(text(f'CREATE SCHEMA IF NOT EXISTS "{INTERNAL_SCHEMA}"'))
                Base.metadata.create_all(bind=manager.engine, checkfirst=True)
        except Exception as exc:
            logger.warning("Vercel schema bootstrap skipped: %s", type(exc).__name__)
    yield
    get_connection_manager().dispose()


def create_app() -> FastAPI:
    app = FastAPI(
        title="Sketch2Schema Backend",
        description=(
            "Deterministic ER-to-PostgreSQL compiler, executor, sample data "
            "generator, and constraint verification API for Sketch2Schema."
        ),
        version="1.0.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def add_security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if (
            request.url.path.startswith("/api/auth")
            or request.url.path.startswith("/api/connections")
            or request.url.path.startswith("/api/ai")
        ):
            response.headers.setdefault("Cache-Control", "no-store")
        return response

    @app.middleware("http")
    async def enforce_request_size_limit(request: Request, call_next):
        content_length = request.headers.get("content-length")
        content_type = (request.headers.get("content-type") or "").lower()
        limit = (
            settings.max_json_body_bytes
            if "application/json" in content_type
            else settings.max_request_size_bytes
        )
        if content_length is not None:
            try:
                if int(content_length) > limit:
                    return JSONResponse(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        content=build_error_payload(
                            error_code="PAYLOAD_TOO_LARGE",
                            message=f"Request body exceeds limit of {limit} bytes.",
                        ),
                    )
            except ValueError:
                pass
        return await call_next(request)

    register_exception_handlers(app)

    @app.get("/health", response_model=HealthResponse, tags=["Health"])
    @app.get("/api/health", response_model=HealthResponse, tags=["Health"])
    def health_check() -> HealthResponse:
        db_ok = get_connection_manager().check_health()
        cfg = get_settings()
        vision_provider = cfg.effective_vision_provider
        reasoning_provider = cfg.effective_reasoning_provider
        vision_model = (
            cfg.ollama_vision_model
            if vision_provider == "ollama"
            else cfg.gemini_vision_model
        )
        reasoning_model = (
            cfg.ollama_reasoning_model
            if reasoning_provider == "ollama"
            else cfg.gemini_reasoning_model
        )
        server_key_ok = (
            True
            if vision_provider == "ollama"
            else bool(cfg.gemini_api_key.strip())
        )
        return HealthResponse(
            status="ok",
            service="Sketch2Schema Backend",
            database="connected" if db_ok else "unavailable",
            ai_key_configured=server_key_ok,
            ai=AIProviderInfo(
                orchestrator_mode=cfg.orchestrator_mode,
                vision_provider=vision_provider,  # type: ignore[arg-type]
                vision_model=vision_model,
                reasoning_provider=reasoning_provider,  # type: ignore[arg-type]
                reasoning_model=reasoning_model,
            ),
        )

    app.include_router(auth_router)
    app.include_router(ai_router)
    app.include_router(schemas_router)
    app.include_router(connections_router)
    app.include_router(projects_router)

    return app


app = create_app()
