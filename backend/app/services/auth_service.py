from __future__ import annotations

import logging
import smtplib
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.crypto import (
    create_access_token,
    generate_opaque_token,
    hash_password,
    hash_token,
    validate_password_strength,
    verify_password,
)
from app.core.db_session import record_audit_log
from app.models.db_orm import PasswordResetToken, User, UserSession
from app.utils.error_handler import (
    AuthenticationError,
    ConflictAppError,
    ValidationAppError,
)

logger = logging.getLogger("sketch2schema.auth")


@dataclass(frozen=True)
class AuthTokenBundle:
    user: User
    access_token: str
    refresh_token: str
    csrf_token: str
    remember_me: bool
    refresh_max_age_seconds: int


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _ensure_aware(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _issue_session_bundle(
    db: Session,
    user: User,
    *,
    remember_me: bool,
    family_id: str | None,
    user_agent: str | None,
    ip_address: str | None,
    settings: Settings,
) -> AuthTokenBundle:
    now = _utc_now()
    ttl_days = (
        settings.refresh_token_remember_days
        if remember_me
        else settings.refresh_token_expire_days
    )
    expires_at = now + timedelta(days=ttl_days)
    raw_refresh = generate_opaque_token(48)
    session = UserSession(
        user_id=user.id,
        family_id=family_id or str(uuid.uuid4()),
        refresh_token_hash=hash_token(raw_refresh),
        remember_me=remember_me,
        user_agent=(user_agent or "")[:512] or None,
        ip_address=(ip_address or "")[:64] or None,
        expires_at=expires_at,
        created_at=now,
        last_used_at=now,
    )
    db.add(session)
    db.flush()

    access_token = create_access_token(user.id, session.id, settings=settings)
    csrf_token = generate_opaque_token(32)
    return AuthTokenBundle(
        user=user,
        access_token=access_token,
        refresh_token=raw_refresh,
        csrf_token=csrf_token,
        remember_me=remember_me,
        refresh_max_age_seconds=ttl_days * 86400,
    )


def register_user(
    db: Session,
    *,
    full_name: str,
    email: str,
    password: str,
    remember_me: bool = False,
    user_agent: str | None = None,
    ip_address: str | None = None,
    settings: Settings | None = None,
) -> AuthTokenBundle:
    cfg = settings or get_settings()
    validate_password_strength(password)

    existing = db.scalar(select(User).where(User.email == email))
    if existing is not None:
        raise ConflictAppError(
            error_code="EMAIL_ALREADY_REGISTERED",
            message="An account with this email address already exists.",
        )

    user = User(
        full_name=full_name,
        email=email,
        password_hash=hash_password(password),
        is_active=True,
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictAppError(
            error_code="EMAIL_ALREADY_REGISTERED",
            message="An account with this email address already exists.",
        ) from exc

    bundle = _issue_session_bundle(
        db,
        user,
        remember_me=remember_me,
        family_id=None,
        user_agent=user_agent,
        ip_address=ip_address,
        settings=cfg,
    )
    record_audit_log(
        db,
        user_id=user.id,
        action="auth.signup",
        resource_type="user",
        resource_id=user.id,
        ip_address=ip_address,
    )
    db.commit()
    return bundle


def authenticate_user(
    db: Session,
    *,
    email: str,
    password: str,
    remember_me: bool = False,
    user_agent: str | None = None,
    ip_address: str | None = None,
    settings: Settings | None = None,
) -> AuthTokenBundle:
    cfg = settings or get_settings()
    user = db.scalar(select(User).where(User.email == email))
    if user is None or not verify_password(password, user.password_hash):
        record_audit_log(
            db,
            user_id=user.id if user else None,
            action="auth.login_failed",
            resource_type="user",
            resource_id=user.id if user else None,
            status="failure",
            ip_address=ip_address,
        )
        db.commit()
        raise AuthenticationError(
            error_code="INVALID_CREDENTIALS",
            message="Invalid email or password.",
        )

    if not user.is_active:
        raise AuthenticationError(
            error_code="ACCOUNT_DISABLED",
            message="This account is inactive.",
        )

    bundle = _issue_session_bundle(
        db,
        user,
        remember_me=remember_me,
        family_id=None,
        user_agent=user_agent,
        ip_address=ip_address,
        settings=cfg,
    )
    record_audit_log(
        db,
        user_id=user.id,
        action="auth.login",
        resource_type="user",
        resource_id=user.id,
        ip_address=ip_address,
    )
    db.commit()
    return bundle


def rotate_refresh_session(
    db: Session,
    *,
    raw_refresh_token: str,
    user_agent: str | None = None,
    ip_address: str | None = None,
    settings: Settings | None = None,
) -> AuthTokenBundle:
    cfg = settings or get_settings()
    if not raw_refresh_token:
        raise AuthenticationError(
            error_code="MISSING_REFRESH_TOKEN",
            message="Refresh token is missing.",
        )

    token_digest = hash_token(raw_refresh_token)
    session = db.scalar(
        select(UserSession).where(UserSession.refresh_token_hash == token_digest)
    )
    if session is None:
        raise AuthenticationError(
            error_code="INVALID_REFRESH_TOKEN",
            message="Session expired or invalid. Please sign in again.",
        )

    now = _utc_now()
    if session.revoked_at is not None:
        # Refresh token reuse detected -> revoke entire token family immediately
        db.execute(
            update(UserSession)
            .where(
                UserSession.family_id == session.family_id,
                UserSession.revoked_at.is_(None),
            )
            .values(revoked_at=now)
        )
        record_audit_log(
            db,
            user_id=session.user_id,
            action="auth.refresh_reuse_detected",
            resource_type="session_family",
            resource_id=session.family_id,
            status="failure",
            ip_address=ip_address,
        )
        db.commit()
        raise AuthenticationError(
            error_code="SESSION_REVOKED",
            message="Session revoked for security. Please sign in again.",
        )

    if _ensure_aware(session.expires_at) <= now:
        session.revoked_at = now
        db.commit()
        raise AuthenticationError(
            error_code="REFRESH_TOKEN_EXPIRED",
            message="Session has expired. Please sign in again.",
        )

    user = db.get(User, session.user_id)
    if user is None or not user.is_active:
        session.revoked_at = now
        db.commit()
        raise AuthenticationError(
            error_code="ACCOUNT_DISABLED",
            message="Account is inactive or unavailable.",
        )

    session.revoked_at = now
    session.last_used_at = now
    bundle = _issue_session_bundle(
        db,
        user,
        remember_me=session.remember_me,
        family_id=session.family_id,
        user_agent=user_agent,
        ip_address=ip_address,
        settings=cfg,
    )
    db.commit()
    return bundle


def logout_session(
    db: Session,
    *,
    raw_refresh_token: str | None,
    session_id: str | None = None,
    user_id: str | None = None,
    ip_address: str | None = None,
) -> None:
    now = _utc_now()
    target_family: str | None = None

    if raw_refresh_token:
        sess = db.scalar(
            select(UserSession).where(UserSession.refresh_token_hash == hash_token(raw_refresh_token))
        )
        if sess is not None:
            target_family = sess.family_id
            user_id = user_id or sess.user_id
    elif session_id:
        sess = db.get(UserSession, session_id)
        if sess is not None:
            target_family = sess.family_id
            user_id = user_id or sess.user_id

    if target_family:
        db.execute(
            update(UserSession)
            .where(
                UserSession.family_id == target_family,
                UserSession.revoked_at.is_(None),
            )
            .values(revoked_at=now)
        )
    if user_id:
        record_audit_log(
            db,
            user_id=user_id,
            action="auth.logout",
            resource_type="user",
            resource_id=user_id,
            ip_address=ip_address,
        )
    db.commit()


def _send_reset_email(recipient: str, reset_url: str, settings: Settings) -> None:
    msg = EmailMessage()
    msg["Subject"] = "Sketch2Schema Password Reset"
    msg["From"] = settings.smtp_from_email
    msg["To"] = recipient
    msg.set_content(
        "A password reset was requested for your Sketch2Schema account.\n\n"
        f"Reset link (expires in {settings.password_reset_expire_minutes} minutes):\n"
        f"{reset_url}\n\n"
        "If you did not request this, you can safely ignore this message."
    )
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
        if settings.smtp_use_tls:
            smtp.starttls()
        if settings.smtp_username and settings.smtp_password:
            smtp.login(settings.smtp_username, settings.smtp_password)
        smtp.send_message(msg)


def initiate_password_reset(
    db: Session,
    *,
    email: str,
    ip_address: str | None = None,
    settings: Settings | None = None,
) -> str | None:
    cfg = settings or get_settings()
    user = db.scalar(select(User).where(User.email == email))
    if user is None or not user.is_active:
        return None

    now = _utc_now()
    db.execute(
        update(PasswordResetToken)
        .where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
        )
        .values(used_at=now)
    )

    raw_token = generate_opaque_token(32)
    reset_record = PasswordResetToken(
        user_id=user.id,
        token_hash=hash_token(raw_token),
        expires_at=now + timedelta(minutes=cfg.password_reset_expire_minutes),
        created_at=now,
    )
    db.add(reset_record)
    record_audit_log(
        db,
        user_id=user.id,
        action="auth.password_reset_requested",
        resource_type="user",
        resource_id=user.id,
        ip_address=ip_address,
    )
    db.commit()

    reset_url = f"{cfg.frontend_base_url.rstrip('/')}/reset-password?token={raw_token}"
    if cfg.mail_configured:
        try:
            _send_reset_email(user.email, reset_url, cfg)
        except Exception as exc:
            logger.warning("Failed to send password reset email: %s", type(exc).__name__)

    if not cfg.is_production and cfg.dev_expose_reset_token:
        return raw_token
    return None


def complete_password_reset(
    db: Session,
    *,
    raw_token: str,
    new_password: str,
    ip_address: str | None = None,
) -> None:
    validate_password_strength(new_password)
    now = _utc_now()
    token_record = db.scalar(
        select(PasswordResetToken).where(PasswordResetToken.token_hash == hash_token(raw_token))
    )
    if (
        token_record is None
        or token_record.used_at is not None
        or _ensure_aware(token_record.expires_at) <= now
    ):
        raise ValidationAppError(
            error_code="INVALID_RESET_TOKEN",
            message="Password reset token is invalid or has expired.",
        )

    user = db.get(User, token_record.user_id)
    if user is None or not user.is_active:
        raise ValidationAppError(
            error_code="INVALID_RESET_TOKEN",
            message="Password reset token is invalid or has expired.",
        )

    user.password_hash = hash_password(new_password)
    user.updated_at = now
    token_record.used_at = now

    # Revoke all active refresh sessions so compromised sessions cannot continue
    db.execute(
        update(UserSession)
        .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    record_audit_log(
        db,
        user_id=user.id,
        action="auth.password_reset_completed",
        resource_type="user",
        resource_id=user.id,
        ip_address=ip_address,
    )
    db.commit()


def change_user_password(
    db: Session,
    *,
    user: User,
    current_password: str,
    new_password: str,
    current_session_id: str | None = None,
    ip_address: str | None = None,
) -> None:
    if not verify_password(current_password, user.password_hash):
        raise AuthenticationError(
            error_code="INVALID_CURRENT_PASSWORD",
            message="Current password is incorrect.",
        )
    if current_password == new_password:
        raise ValidationAppError(
            error_code="PASSWORD_UNCHANGED",
            message="New password must differ from your current password.",
        )
    validate_password_strength(new_password)

    now = _utc_now()
    user.password_hash = hash_password(new_password)
    user.updated_at = now

    stmt = update(UserSession).where(
        UserSession.user_id == user.id,
        UserSession.revoked_at.is_(None),
    )
    if current_session_id:
        stmt = stmt.where(UserSession.id != current_session_id)
    db.execute(stmt.values(revoked_at=now))

    record_audit_log(
        db,
        user_id=user.id,
        action="auth.password_changed",
        resource_type="user",
        resource_id=user.id,
        ip_address=ip_address,
    )
    db.commit()
