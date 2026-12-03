from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db_session import get_db, record_audit_log
from app.core.deps import (
    ACCESS_COOKIE_NAME,
    CSRF_COOKIE_NAME,
    REFRESH_COOKIE_NAME,
    get_client_ip,
    get_current_user,
    require_csrf,
)
from app.core.rate_limit import get_rate_limiter
from app.models.auth_models import (
    AuthResponse,
    ChangePasswordRequest,
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    LoginRequest,
    LogoutResponse,
    ResetPasswordRequest,
    SignupRequest,
    UpdateProfileRequest,
    UserProfileResponse,
)
from app.models.db_orm import User
from app.services.auth_service import (
    AuthTokenBundle,
    authenticate_user,
    change_user_password,
    complete_password_reset,
    initiate_password_reset,
    logout_session,
    register_user,
    rotate_refresh_session,
)

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


def _to_user_profile(user: User) -> UserProfileResponse:
    return UserProfileResponse(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        is_active=user.is_active,
        created_at=user.created_at,
    )


def _set_auth_cookies(
    response: Response,
    bundle: AuthTokenBundle,
    settings: Settings,
) -> None:
    cookie_domain = settings.cookie_domain or None
    secure = settings.effective_cookie_secure
    samesite = settings.cookie_samesite

    response.set_cookie(
        key=ACCESS_COOKIE_NAME,
        value=bundle.access_token,
        max_age=settings.access_token_expire_minutes * 60,
        httponly=True,
        secure=secure,
        samesite=samesite,
        path="/",
        domain=cookie_domain,
    )
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=bundle.refresh_token,
        max_age=bundle.refresh_max_age_seconds,
        httponly=True,
        secure=secure,
        samesite=samesite,
        path="/api/auth",
        domain=cookie_domain,
    )
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=bundle.csrf_token,
        max_age=bundle.refresh_max_age_seconds,
        httponly=False,
        secure=secure,
        samesite=samesite,
        path="/",
        domain=cookie_domain,
    )


def _clear_auth_cookies(response: Response, settings: Settings) -> None:
    cookie_domain = settings.cookie_domain or None
    response.delete_cookie(key=ACCESS_COOKIE_NAME, path="/", domain=cookie_domain)
    response.delete_cookie(key=REFRESH_COOKIE_NAME, path="/api/auth", domain=cookie_domain)
    response.delete_cookie(key=CSRF_COOKIE_NAME, path="/", domain=cookie_domain)


@router.post("/signup", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def signup(
    payload: SignupRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthResponse:
    ip = get_client_ip(request)
    get_rate_limiter().check(
        f"signup:{ip or 'unknown'}",
        max_requests=settings.auth_rate_limit_max_requests,
        window_seconds=300,
    )
    bundle = register_user(
        db,
        full_name=payload.full_name,
        email=payload.email,
        password=payload.password,
        remember_me=payload.remember_me,
        user_agent=request.headers.get("user-agent"),
        ip_address=ip,
        settings=settings,
    )
    _set_auth_cookies(response, bundle, settings)
    return AuthResponse(
        authenticated=True,
        user=_to_user_profile(bundle.user),
        csrf_token=bundle.csrf_token,
        message="Account created successfully.",
    )


@router.post("/login", response_model=AuthResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthResponse:
    ip = get_client_ip(request)
    get_rate_limiter().check(
        f"login:{ip or 'unknown'}:{payload.email}",
        max_requests=settings.login_rate_limit_max_attempts,
        window_seconds=settings.login_rate_limit_window_seconds,
    )
    bundle = authenticate_user(
        db,
        email=payload.email,
        password=payload.password,
        remember_me=payload.remember_me,
        user_agent=request.headers.get("user-agent"),
        ip_address=ip,
        settings=settings,
    )
    _set_auth_cookies(response, bundle, settings)
    return AuthResponse(
        authenticated=True,
        user=_to_user_profile(bundle.user),
        csrf_token=bundle.csrf_token,
        message="Signed in successfully.",
    )


@router.post("/refresh", response_model=AuthResponse)
def refresh_tokens(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthResponse:
    require_csrf(request)
    ip = get_client_ip(request)
    raw_refresh = request.cookies.get(REFRESH_COOKIE_NAME, "")
    bundle = rotate_refresh_session(
        db,
        raw_refresh_token=raw_refresh,
        user_agent=request.headers.get("user-agent"),
        ip_address=ip,
        settings=settings,
    )
    _set_auth_cookies(response, bundle, settings)
    return AuthResponse(
        authenticated=True,
        user=_to_user_profile(bundle.user),
        csrf_token=bundle.csrf_token,
        message="Session refreshed.",
    )


@router.post("/logout", response_model=LogoutResponse)
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> LogoutResponse:
    require_csrf(request)
    raw_refresh = request.cookies.get(REFRESH_COOKIE_NAME)
    logout_session(
        db,
        raw_refresh_token=raw_refresh,
        ip_address=get_client_ip(request),
    )
    _clear_auth_cookies(response, settings)
    return LogoutResponse(authenticated=False, message="Signed out successfully.")


@router.get("/me", response_model=AuthResponse)
def get_me(
    request: Request,
    current_user: User = Depends(get_current_user),
) -> AuthResponse:
    csrf_token = request.cookies.get(CSRF_COOKIE_NAME, "")
    return AuthResponse(
        authenticated=True,
        user=_to_user_profile(current_user),
        csrf_token=csrf_token,
        message="Session active.",
    )


@router.patch("/me", response_model=UserProfileResponse)
def update_profile(
    payload: UpdateProfileRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserProfileResponse:
    current_user.full_name = payload.full_name
    record_audit_log(
        db,
        user_id=current_user.id,
        action="auth.profile_updated",
        resource_type="user",
        resource_id=current_user.id,
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(current_user)
    return _to_user_profile(current_user)


@router.post("/forgot-password", response_model=ForgotPasswordResponse)
def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ForgotPasswordResponse:
    ip = get_client_ip(request)
    get_rate_limiter().check(
        f"forgot:{ip or 'unknown'}",
        max_requests=settings.auth_rate_limit_max_requests,
        window_seconds=300,
    )
    dev_token = initiate_password_reset(
        db,
        email=payload.email,
        ip_address=ip,
        settings=settings,
    )
    return ForgotPasswordResponse(
        message="If an account matches that email, password reset instructions have been issued.",
        reset_token_dev=dev_token,
    )


@router.post("/reset-password")
def reset_password(
    payload: ResetPasswordRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    ip = get_client_ip(request)
    get_rate_limiter().check(
        f"reset:{ip or 'unknown'}",
        max_requests=settings.auth_rate_limit_max_requests,
        window_seconds=300,
    )
    complete_password_reset(
        db,
        raw_token=payload.token,
        new_password=payload.new_password,
        ip_address=ip,
    )
    _clear_auth_cookies(response, settings)
    return {"message": "Password reset successfully. Please sign in with your new password."}


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    change_user_password(
        db,
        user=current_user,
        current_password=payload.current_password,
        new_password=payload.new_password,
        current_session_id=getattr(request.state, "session_id", None),
        ip_address=get_client_ip(request),
    )
    return {"message": "Password updated successfully."}
