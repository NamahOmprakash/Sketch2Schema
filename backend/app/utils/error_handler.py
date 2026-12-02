from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

logger = logging.getLogger("sketch2schema.errors")


class AppError(Exception):
    """Base structured application error."""

    def __init__(
        self,
        error_code: str,
        message: str,
        status_code: int = status.HTTP_400_BAD_REQUEST,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.error_code = error_code
        self.message = message
        self.status_code = status_code
        self.details = details or {}


class ValidationAppError(AppError):
    """Raised when ER model or input parameters fail validation."""

    def __init__(
        self,
        error_code: str = "VALIDATION_ERROR",
        message: str = "Validation failed.",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            error_code=error_code,
            message=message,
            status_code=422,
            details=details,
        )


class NotFoundAppError(AppError):
    """Raised when a requested resource (preview, project) does not exist."""

    def __init__(
        self,
        error_code: str = "NOT_FOUND",
        message: str = "Requested resource was not found.",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            error_code=error_code,
            message=message,
            status_code=status.HTTP_404_NOT_FOUND,
            details=details,
        )


class ApprovalRequiredError(AppError):
    """Raised when execution is requested without explicit approval=true."""

    def __init__(
        self,
        message: str = "Execution aborted: explicit user approval (approved=true) is required.",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            error_code="EXECUTION_NOT_APPROVED",
            message=message,
            status_code=status.HTTP_400_BAD_REQUEST,
            details=details,
        )


class DatabaseConnectionError(AppError):
    """Raised when PostgreSQL is unreachable or rejects a connection."""

    def __init__(
        self,
        message: str = "Unable to connect to PostgreSQL database.",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            error_code="DATABASE_CONNECTION_ERROR",
            message=message,
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            details=details,
        )


class SqlCompilationError(AppError):
    """Raised when deterministic SQL compilation fails."""

    def __init__(
        self,
        message: str = "Failed to compile ER model into PostgreSQL DDL.",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            error_code="SQL_COMPILATION_ERROR",
            message=message,
            status_code=status.HTTP_400_BAD_REQUEST,
            details=details,
        )


class SqlExecutionError(AppError):
    """Raised when DDL execution, sample data insertion, or verification fails."""

    def __init__(
        self,
        error_code: str = "SQL_EXECUTION_ERROR",
        message: str = "Failed to execute SQL statements in PostgreSQL.",
        status_code: int = status.HTTP_400_BAD_REQUEST,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            error_code=error_code,
            message=message,
            status_code=status_code,
            details=details,
        )


def build_error_payload(
    error_code: str,
    message: str,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Create a consistent, credential-safe JSON error payload."""
    payload: dict[str, Any] = {
        "status": "error",
        "error_code": error_code,
        "message": message,
    }
    if details:
        payload["details"] = details
    return payload


def register_exception_handlers(app: FastAPI) -> None:
    """Attach global FastAPI exception handlers."""

    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        logger.warning(
            "AppError [%s]: %s | details=%s",
            exc.error_code,
            exc.message,
            exc.details,
        )
        return JSONResponse(
            status_code=exc.status_code,
            content=build_error_payload(exc.error_code, exc.message, exc.details),
        )

    @app.exception_handler(RequestValidationError)
    async def handle_pydantic_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        errors = [
            {
                "field": ".".join(str(loc) for loc in err.get("loc", [])),
                "message": err.get("msg", "Invalid input"),
                "type": err.get("type", "value_error"),
            }
            for err in exc.errors()
        ]
        logger.warning("Request validation error: %s", errors)
        return JSONResponse(
            status_code=422,
            content=build_error_payload(
                error_code="REQUEST_VALIDATION_ERROR",
                message="Request payload failed schema validation.",
                details={"errors": errors},
            ),
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled internal error: %s", type(exc).__name__)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content=build_error_payload(
                error_code="INTERNAL_SERVER_ERROR",
                message="An unexpected internal server error occurred.",
            ),
        )
