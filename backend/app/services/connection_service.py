from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select, update
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.crypto import decrypt_secret, encrypt_secret
from app.core.db_session import record_audit_log
from app.core.security import resolve_and_validate_db_host, validate_target_schema
from app.models.connection_models import (
    ConnectionSchemasResponse,
    ConnectionTestDetailedResponse,
    DatabaseConnectionCreateRequest,
    DatabaseConnectionSummary,
    DatabaseConnectionTestInput,
    DatabaseConnectionUpdateRequest,
)
from app.models.db_orm import DatabaseConnection
from app.services.connection_manager import (
    build_isolated_user_engine,
    list_schemas_from_engine,
    test_external_connection,
)
from app.utils.error_handler import (
    AppError,
    AuthorizationError,
    ConflictAppError,
    DatabaseConnectionError,
    NotFoundAppError,
    ValidationAppError,
)


def to_connection_summary(conn: DatabaseConnection) -> DatabaseConnectionSummary:
    return DatabaseConnectionSummary(
        id=conn.id,
        name=conn.name,
        host=conn.host,
        port=conn.port,
        database_name=conn.database_name,
        username=conn.username,
        default_schema=conn.default_schema,
        ssl_mode=conn.ssl_mode,
        is_default=conn.is_default,
        has_password=bool(conn.encrypted_password),
        masked_password="••••••••",
        last_tested_status=conn.last_tested_status,
        last_tested_version=conn.last_tested_version,
        last_connected_at=conn.last_connected_at,
        created_at=conn.created_at,
        updated_at=conn.updated_at,
    )


def get_owned_connection(
    db: Session,
    *,
    user_id: str,
    connection_id: str,
) -> DatabaseConnection:
    conn = db.get(DatabaseConnection, connection_id)
    if conn is None:
        raise NotFoundAppError(
            error_code="CONNECTION_NOT_FOUND",
            message="Database connection not found.",
        )
    if conn.user_id != user_id:
        raise AuthorizationError(
            error_code="FORBIDDEN",
            message="You do not have permission to access this database connection.",
        )
    return conn


def list_user_connections(db: Session, *, user_id: str) -> list[DatabaseConnectionSummary]:
    rows = db.scalars(
        select(DatabaseConnection)
        .where(DatabaseConnection.user_id == user_id)
        .order_by(DatabaseConnection.is_default.desc(), DatabaseConnection.updated_at.desc())
    ).all()
    return [to_connection_summary(row) for row in rows]


def _clear_default_flag(db: Session, user_id: str) -> None:
    db.execute(
        update(DatabaseConnection)
        .where(DatabaseConnection.user_id == user_id, DatabaseConnection.is_default.is_(True))
        .values(is_default=False)
    )


def create_user_connection(
    db: Session,
    *,
    user_id: str,
    payload: DatabaseConnectionCreateRequest,
    ip_address: str | None = None,
    settings: Settings | None = None,
) -> DatabaseConnectionSummary:
    cfg = settings or get_settings()
    # Validate host against SSRF rules immediately at save time
    resolve_and_validate_db_host(
        payload.host,
        payload.port,
        allowed_hosts=cfg.allowed_host_list,
        allow_private_hosts=cfg.allow_private_db_hosts,
    )

    existing_name = db.scalar(
        select(DatabaseConnection).where(
            DatabaseConnection.user_id == user_id,
            DatabaseConnection.name == payload.name,
        )
    )
    if existing_name is not None:
        raise ConflictAppError(
            error_code="CONNECTION_NAME_EXISTS",
            message=f"You already have a database connection named '{payload.name}'.",
        )

    existing_count = db.scalars(
        select(DatabaseConnection.id).where(DatabaseConnection.user_id == user_id)
    ).all()
    make_default = payload.is_default or len(existing_count) == 0
    if make_default:
        _clear_default_flag(db, user_id)

    encrypted_pw, key_id = encrypt_secret(
        payload.password, settings=cfg, associated_data=user_id
    )
    conn = DatabaseConnection(
        user_id=user_id,
        name=payload.name,
        host=payload.host,
        port=payload.port,
        database_name=payload.database_name,
        username=payload.username,
        encrypted_password=encrypted_pw,
        encryption_key_id=key_id,
        default_schema=validate_target_schema(payload.default_schema),
        ssl_mode=payload.ssl_mode,
        is_default=make_default,
    )
    db.add(conn)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictAppError(
            error_code="CONNECTION_NAME_EXISTS",
            message=f"You already have a database connection named '{payload.name}'.",
        ) from exc

    record_audit_log(
        db,
        user_id=user_id,
        action="connection.created",
        resource_type="database_connection",
        resource_id=conn.id,
        ip_address=ip_address,
        metadata={"name": conn.name, "host": conn.host, "database": conn.database_name},
    )
    db.commit()
    db.refresh(conn)
    return to_connection_summary(conn)


def update_user_connection(
    db: Session,
    *,
    user_id: str,
    connection_id: str,
    payload: DatabaseConnectionUpdateRequest,
    ip_address: str | None = None,
    settings: Settings | None = None,
) -> DatabaseConnectionSummary:
    cfg = settings or get_settings()
    conn = get_owned_connection(db, user_id=user_id, connection_id=connection_id)

    new_host = payload.host if payload.host is not None else conn.host
    new_port = payload.port if payload.port is not None else conn.port
    if payload.host is not None or payload.port is not None:
        resolve_and_validate_db_host(
            new_host,
            new_port,
            allowed_hosts=cfg.allowed_host_list,
            allow_private_hosts=cfg.allow_private_db_hosts,
        )

    if payload.name is not None and payload.name != conn.name:
        conflict = db.scalar(
            select(DatabaseConnection).where(
                DatabaseConnection.user_id == user_id,
                DatabaseConnection.name == payload.name,
                DatabaseConnection.id != conn.id,
            )
        )
        if conflict is not None:
            raise ConflictAppError(
                error_code="CONNECTION_NAME_EXISTS",
                message=f"You already have a database connection named '{payload.name}'.",
            )
        conn.name = payload.name

    if payload.host is not None:
        conn.host = payload.host
    if payload.port is not None:
        conn.port = payload.port
    if payload.database_name is not None:
        conn.database_name = payload.database_name
    if payload.username is not None:
        conn.username = payload.username
    if payload.default_schema is not None:
        conn.default_schema = validate_target_schema(payload.default_schema)
    if payload.ssl_mode is not None:
        conn.ssl_mode = payload.ssl_mode
    if payload.password is not None and payload.password != "":
        encrypted_pw, key_id = encrypt_secret(
            payload.password, settings=cfg, associated_data=user_id
        )
        conn.encrypted_password = encrypted_pw
        conn.encryption_key_id = key_id

    if payload.is_default is True:
        _clear_default_flag(db, user_id)
        conn.is_default = True
    elif payload.is_default is False:
        conn.is_default = False

    conn.updated_at = datetime.now(timezone.utc)
    record_audit_log(
        db,
        user_id=user_id,
        action="connection.updated",
        resource_type="database_connection",
        resource_id=conn.id,
        ip_address=ip_address,
    )
    db.commit()
    db.refresh(conn)
    return to_connection_summary(conn)


def delete_user_connection(
    db: Session,
    *,
    user_id: str,
    connection_id: str,
    ip_address: str | None = None,
) -> None:
    conn = get_owned_connection(db, user_id=user_id, connection_id=connection_id)
    was_default = conn.is_default
    record_audit_log(
        db,
        user_id=user_id,
        action="connection.deleted",
        resource_type="database_connection",
        resource_id=conn.id,
        ip_address=ip_address,
        metadata={"name": conn.name},
    )
    db.delete(conn)
    db.flush()

    if was_default:
        replacement = db.scalar(
            select(DatabaseConnection)
            .where(DatabaseConnection.user_id == user_id)
            .order_by(DatabaseConnection.updated_at.desc())
        )
        if replacement is not None:
            replacement.is_default = True

    db.commit()


def _decrypt_connection_password(
    conn: DatabaseConnection,
    *,
    user_id: str,
    settings: Settings,
) -> str:
    """Decrypt a stored DB connection password and raise a structured error if keys mismatch."""
    try:
        return decrypt_secret(conn.encrypted_password, settings=settings, associated_data=user_id)
    except ValueError as exc:
        raise AppError(
            error_code="CREDENTIAL_DECRYPTION_FAILED",
            message=(
                f"Stored credentials for database connection '{conn.name}' could not be decrypted "
                "with the current server encryption key. Re-enter and save the password in "
                "Connections, or configure the original key via ENCRYPTION_MASTER_KEY / "
                "ENCRYPTION_PREVIOUS_KEYS."
            ),
            status_code=422,
            details={
                "connection_id": conn.id,
                "connection_name": conn.name,
                "encryption_key_id": conn.encryption_key_id,
            },
        ) from exc


def test_connection_payload(
    db: Session,
    *,
    user_id: str,
    payload: DatabaseConnectionTestInput,
    settings: Settings | None = None,
) -> ConnectionTestDetailedResponse:
    cfg = settings or get_settings()
    password = payload.password
    if (password is None or password == "") and payload.connection_id:
        stored = get_owned_connection(db, user_id=user_id, connection_id=payload.connection_id)
        password = _decrypt_connection_password(stored, user_id=user_id, settings=cfg)
    if password is None or password == "":
        raise ValidationAppError(
            error_code="MISSING_PASSWORD",
            message="Password is required to test a database connection.",
        )

    return test_external_connection(
        host=payload.host,
        port=payload.port,
        database_name=payload.database_name,
        username=payload.username,
        password=password,
        ssl_mode=payload.ssl_mode,
        settings=cfg,
    )


def test_saved_connection(
    db: Session,
    *,
    user_id: str,
    connection_id: str,
    settings: Settings | None = None,
) -> ConnectionTestDetailedResponse:
    cfg = settings or get_settings()
    conn = get_owned_connection(db, user_id=user_id, connection_id=connection_id)
    password = _decrypt_connection_password(conn, user_id=user_id, settings=cfg)
    result = test_external_connection(
        host=conn.host,
        port=conn.port,
        database_name=conn.database_name,
        username=conn.username,
        password=password,
        ssl_mode=conn.ssl_mode,
        settings=cfg,
    )
    now = datetime.now(timezone.utc)
    conn.last_tested_status = result.status
    if result.database_version:
        conn.last_tested_version = result.database_version
    if result.status == "connected":
        conn.last_connected_at = now
    db.commit()
    return result


def open_user_target_engine(
    db: Session,
    *,
    user_id: str,
    connection_id: str,
    settings: Settings | None = None,
) -> tuple[DatabaseConnection, Engine]:
    """
    Decrypt credentials and build an ephemeral non-pooled SQLAlchemy Engine targeting
    the user's verified owned PostgreSQL connection. Caller MUST call engine.dispose().
    """
    cfg = settings or get_settings()
    conn = get_owned_connection(db, user_id=user_id, connection_id=connection_id)
    password = _decrypt_connection_password(conn, user_id=user_id, settings=cfg)
    engine = build_isolated_user_engine(
        host=conn.host,
        port=conn.port,
        database_name=conn.database_name,
        username=conn.username,
        password=password,
        ssl_mode=conn.ssl_mode,
        settings=cfg,
    )
    return conn, engine


def list_schemas_for_user_connection(
    db: Session,
    *,
    user_id: str,
    connection_id: str,
    settings: Settings | None = None,
) -> ConnectionSchemasResponse:
    cfg = settings or get_settings()
    conn, engine = open_user_target_engine(
        db, user_id=user_id, connection_id=connection_id, settings=cfg
    )
    try:
        schemas = list_schemas_from_engine(
            engine, internal_meta_schema=cfg.internal_meta_schema
        )
        return ConnectionSchemasResponse(
            connection_id=conn.id,
            database_name=conn.database_name,
            default_schema=conn.default_schema,
            schemas=schemas,
        )
    except SQLAlchemyError as exc:
        raise DatabaseConnectionError(
            message="Failed to inspect schemas on the target PostgreSQL connection."
        ) from exc
    finally:
        engine.dispose()
