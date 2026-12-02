from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.connections import router as connections_router
from app.api.projects import router as projects_router
from app.api.schemas import router as schemas_router
from app.core.config import get_settings
from app.models.database_models import HealthResponse
from app.services.connection_manager import get_connection_manager
from app.utils.error_handler import build_error_payload, register_exception_handlers

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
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
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def enforce_request_size_limit(request: Request, call_next):
        content_length = request.headers.get("content-length")
        if content_length is not None:
            try:
                if int(content_length) > settings.max_request_size_bytes:
                    return JSONResponse(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        content=build_error_payload(
                            error_code="PAYLOAD_TOO_LARGE",
                            message=(
                                f"Request body exceeds limit of "
                                f"{settings.max_request_size_bytes} bytes."
                            ),
                        ),
                    )
            except ValueError:
                pass
        return await call_next(request)

    register_exception_handlers(app)

    @app.get("/health", response_model=HealthResponse, tags=["Health"])
    def health_check() -> HealthResponse:
        db_ok = get_connection_manager().check_health()
        return HealthResponse(
            status="ok",
            service="Sketch2Schema Backend",
            database="connected" if db_ok else "unavailable",
        )

    app.include_router(schemas_router)
    app.include_router(connections_router)
    app.include_router(projects_router)

    return app


app = create_app()
