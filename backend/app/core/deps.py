from __future__ import annotations

import hmac
from datetime import datetime, timezone

import jwt
from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.crypto import decode_access_token, verify_s2s_request
from app.core.db_session import get_db
from app.models.db_orm import User, UserSession
from app.utils.error_handler import AuthenticationError, AuthorizationError

ACCESS_COOKIE_NAME = "s2s_access_token"
REFRESH_COOKIE_NAME = "s2s_refresh_token"
CSRF_COOKIE_NAME = "s2s_csrf_token"


def get_client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    if request.client:
        return (request.client.host or "")[:64]
    return None


def _extract_access_token(request: Request) -> tuple[str | None, bool]:
    """Return (token, came_from_cookie)."""
    cookie_token = request.cookies.get(ACCESS_COOKIE_NAME)
    if cookie_token:
        return cookie_token, True
    auth_header = request.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        bearer = auth_header[7:].strip()
        if bearer:
            return bearer, False
    return None, False


def _ensure_csrf_if_cookie_auth(request: Request) -> None:
    if request.method.upper() in {"GET", "HEAD", "OPTIONS"}:
        return
    cookie_csrf = request.cookies.get(CSRF_COOKIE_NAME, "")
    header_csrf = request.headers.get("x-csrf-token", "")
    if not cookie_csrf or not header_csrf or not hmac.compare_digest(cookie_csrf, header_csrf):
        raise AuthorizationError(
            error_code="CSRF_VALIDATION_FAILED",
            message="Missing or invalid CSRF token.",
        )


def require_csrf(request: Request) -> None:
    """Validate double-submit CSRF cookie vs X-CSRF-Token header when cookie auth is present."""
    has_auth_cookie = bool(
        request.cookies.get(ACCESS_COOKIE_NAME) or request.cookies.get(REFRESH_COOKIE_NAME)
    )
    if has_auth_cookie:
        _ensure_csrf_if_cookie_auth(request)


def get_current_user(
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> User:
    token, from_cookie = _extract_access_token(request)
    if not token:
        raise AuthenticationError(
            error_code="AUTHENTICATION_REQUIRED",
            message="Authentication required. Please sign in.",
        )

    if from_cookie:
        _ensure_csrf_if_cookie_auth(request)

    try:
        payload = decode_access_token(token, settings=settings)
    except jwt.ExpiredSignatureError as exc:
        raise AuthenticationError(
            error_code="TOKEN_EXPIRED",
            message="Access token expired.",
        ) from exc
    except jwt.InvalidTokenError as exc:
        raise AuthenticationError(
            error_code="INVALID_TOKEN",
            message="Invalid authentication token.",
        ) from exc

    user_id = str(payload["sub"])
    session_id = str(payload["sid"])
    session = db.get(UserSession, session_id)
    now = datetime.now(timezone.utc)
    if (
        session is None
        or session.user_id != user_id
        or session.revoked_at is not None
        or (session.expires_at.replace(tzinfo=timezone.utc) if session.expires_at.tzinfo is None else session.expires_at) <= now
    ):
        raise AuthenticationError(
            error_code="SESSION_INVALID",
            message="Session has expired or been revoked.",
        )

    user = db.get(User, user_id)
    if user is None or not user.is_active:
        raise AuthenticationError(
            error_code="ACCOUNT_DISABLED",
            message="Account not found or inactive.",
        )

    request.state.session_id = session.id
    return user


def get_current_user_or_s2s(
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> User:
    """
    Authenticate either an interactive browser user (JWT cookie/Bearer + CSRF)
    or an internal n8n server-to-server callback signed with expiring HMAC.
    """
    s2s_sig = request.headers.get("x-s2s-signature")
    s2s_ts = request.headers.get("x-s2s-timestamp")
    s2s_user = request.headers.get("x-s2s-user-id")
    s2s_project = request.headers.get("x-s2s-project-id", "")
    if s2s_sig and s2s_ts and s2s_user:
        if not verify_s2s_request(
            user_id=s2s_user,
            project_id=s2s_project,
            timestamp=s2s_ts,
            signature=s2s_sig,
            settings=settings,
        ):
            raise AuthenticationError(
                error_code="INVALID_S2S_SIGNATURE",
                message="Invalid or expired internal service signature.",
            )
        user = db.get(User, s2s_user)
        if user is None or not user.is_active:
            raise AuthenticationError(
                error_code="ACCOUNT_DISABLED",
                message="Associated user account is unavailable.",
            )
        request.state.s2s_authenticated = True
        request.state.s2s_project_id = s2s_project
        request.state.session_id = None
        return user

    return get_current_user(request=request, db=db, settings=settings)
