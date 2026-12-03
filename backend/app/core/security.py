from __future__ import annotations

import ipaddress
import re
import socket
from urllib.parse import urlparse

from app.utils.error_handler import DatabaseConnectionError, ValidationAppError

# PostgreSQL SQL identifier rules: start with letter or underscore, up to 63 chars
IDENTIFIER_REGEX = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]{0,62}$")

# Protected system and internal schemas that user operations may never target
PROTECTED_SCHEMAS: frozenset[str] = frozenset(
    {
        "pg_catalog",
        "information_schema",
        "pg_toast",
        "sketch2schema_internal",
    }
)

# PostgreSQL reserved keywords (must be safely double-quoted if used as identifiers)
PG_RESERVED_KEYWORDS: frozenset[str] = frozenset(
    {
        "all",
        "analyse",
        "analyze",
        "and",
        "any",
        "array",
        "as",
        "asc",
        "asymmetric",
        "authorization",
        "binary",
        "both",
        "case",
        "cast",
        "check",
        "collate",
        "collation",
        "column",
        "concurrently",
        "constraint",
        "create",
        "cross",
        "current_catalog",
        "current_date",
        "current_role",
        "current_schema",
        "current_time",
        "current_timestamp",
        "current_user",
        "default",
        "deferrable",
        "desc",
        "distinct",
        "do",
        "else",
        "end",
        "except",
        "false",
        "fetch",
        "for",
        "foreign",
        "freeze",
        "from",
        "full",
        "grant",
        "group",
        "having",
        "ilike",
        "in",
        "initially",
        "inner",
        "intersect",
        "into",
        "is",
        "isnull",
        "join",
        "lateral",
        "leading",
        "left",
        "like",
        "limit",
        "localtime",
        "localtimestamp",
        "natural",
        "not",
        "notnull",
        "null",
        "offset",
        "on",
        "only",
        "or",
        "order",
        "outer",
        "overlaps",
        "placing",
        "primary",
        "references",
        "returning",
        "right",
        "select",
        "session_user",
        "similar",
        "some",
        "symmetric",
        "table",
        "tablesample",
        "then",
        "to",
        "trailing",
        "true",
        "union",
        "unique",
        "user",
        "using",
        "variadic",
        "verbose",
        "when",
        "where",
        "window",
        "with",
    }
)

# Type parameter regexes
_SIMPLE_TYPE_ALIASES: dict[str, str] = {
    "INT": "INTEGER",
    "INT4": "INTEGER",
    "INTEGER": "INTEGER",
    "INT8": "BIGINT",
    "BIGINT": "BIGINT",
    "INT2": "SMALLINT",
    "SMALLINT": "SMALLINT",
    "SERIAL": "SERIAL",
    "BIGSERIAL": "BIGSERIAL",
    "TEXT": "TEXT",
    "BOOL": "BOOLEAN",
    "BOOLEAN": "BOOLEAN",
    "DATE": "DATE",
    "TIMESTAMP": "TIMESTAMP",
    "TIMESTAMPTZ": "TIMESTAMPTZ",
    "TIMESTAMP WITH TIME ZONE": "TIMESTAMPTZ",
    "TIMESTAMP WITHOUT TIME ZONE": "TIMESTAMP",
    "FLOAT": "FLOAT",
    "REAL": "REAL",
    "DOUBLE PRECISION": "DOUBLE PRECISION",
    "UUID": "UUID",
}

_VARCHAR_RE = re.compile(r"^(?:VARCHAR|CHARACTER VARYING)(?:\(\s*(\d+)\s*\))?$")
_CHAR_RE = re.compile(r"^(?:CHAR|CHARACTER)(?:\(\s*(\d+)\s*\))?$")
_NUMERIC_RE = re.compile(r"^(?:NUMERIC|DECIMAL)(?:\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\))?$")


def is_valid_identifier(name: str) -> bool:
    """Return True if name is a valid, safe SQL identifier."""
    if not isinstance(name, str):
        return False
    if len(name.encode("utf-8")) > 63:
        return False
    return bool(IDENTIFIER_REGEX.match(name))


def validate_identifier(name: str, kind: str = "identifier") -> str:
    """Validate and return a safe SQL identifier, or raise ValidationAppError."""
    if not is_valid_identifier(name):
        raise ValidationAppError(
            error_code="INVALID_IDENTIFIER",
            message=(
                f"Invalid {kind} '{name}'. Identifiers must start with a letter or "
                "underscore, contain only ASCII letters, digits, or underscores, and "
                "be at most 63 characters."
            ),
            details={"kind": kind, "value": name},
        )
    return name


def validate_target_schema(schema_name: str) -> str:
    """Validate target schema name and ensure it is not a protected system schema."""
    cleaned = schema_name.strip()
    validate_identifier(cleaned, kind="schema name")
    lower = cleaned.lower()
    if lower in PROTECTED_SCHEMAS or lower.startswith("pg_"):
        raise ValidationAppError(
            error_code="PROTECTED_SCHEMA",
            message=f"Schema '{cleaned}' is protected and cannot be modified.",
            details={"schema": cleaned},
        )
    return cleaned


def is_reserved_keyword(name: str) -> bool:
    """Return True if identifier matches a PostgreSQL reserved keyword."""
    return name.lower() in PG_RESERVED_KEYWORDS


def quote_identifier(name: str) -> str:
    """Validate an identifier against strict regex and safely double-quote it."""
    validate_identifier(name)
    escaped = name.replace('"', '""')
    return f'"{escaped}"'


def validate_and_normalize_type(raw_type: str) -> str:
    """
    Validate raw_type against an explicit PostgreSQL type whitelist and return
    a canonical, safe SQL type string.
    """
    if not isinstance(raw_type, str) or not raw_type.strip():
        raise ValidationAppError(
            error_code="UNSUPPORTED_DATA_TYPE",
            message="Attribute data type must be a non-empty string.",
            details={"type": raw_type},
        )

    normalized = " ".join(raw_type.strip().upper().split())

    if normalized in _SIMPLE_TYPE_ALIASES:
        return _SIMPLE_TYPE_ALIASES[normalized]

    varchar_match = _VARCHAR_RE.match(normalized)
    if varchar_match:
        length_str = varchar_match.group(1)
        if length_str is None:
            return "VARCHAR(255)"
        length = int(length_str)
        if length < 1 or length > 10_485_760:
            raise ValidationAppError(
                error_code="UNSUPPORTED_DATA_TYPE",
                message=f"VARCHAR length {length} out of valid range (1..10485760).",
                details={"type": raw_type},
            )
        return f"VARCHAR({length})"

    char_match = _CHAR_RE.match(normalized)
    if char_match:
        length_str = char_match.group(1)
        if length_str is None:
            return "CHAR(1)"
        length = int(length_str)
        if length < 1 or length > 10_485_760:
            raise ValidationAppError(
                error_code="UNSUPPORTED_DATA_TYPE",
                message=f"CHAR length {length} out of valid range (1..10485760).",
                details={"type": raw_type},
            )
        return f"CHAR({length})"

    numeric_match = _NUMERIC_RE.match(normalized)
    if numeric_match:
        p_str, s_str = numeric_match.group(1), numeric_match.group(2)
        if p_str is None:
            return "NUMERIC"
        precision = int(p_str)
        if precision < 1 or precision > 1000:
            raise ValidationAppError(
                error_code="UNSUPPORTED_DATA_TYPE",
                message=f"NUMERIC precision {precision} out of valid range (1..1000).",
                details={"type": raw_type},
            )
        if s_str is None:
            return f"NUMERIC({precision})"
        scale = int(s_str)
        if scale < 0 or scale > precision:
            raise ValidationAppError(
                error_code="UNSUPPORTED_DATA_TYPE",
                message=(
                    f"NUMERIC scale {scale} must be between 0 and precision ({precision})."
                ),
                details={"type": raw_type},
            )
        return f"NUMERIC({precision}, {scale})"

    raise ValidationAppError(
        error_code="UNSUPPORTED_DATA_TYPE",
        message=f"Unsupported PostgreSQL data type: '{raw_type}'.",
        details={
            "type": raw_type,
            "supported_types": [
                "INTEGER",
                "BIGINT",
                "SMALLINT",
                "SERIAL",
                "BIGSERIAL",
                "VARCHAR(n)",
                "CHAR(n)",
                "TEXT",
                "BOOLEAN",
                "DATE",
                "TIMESTAMP",
                "TIMESTAMPTZ",
                "NUMERIC(p,s)",
                "FLOAT",
                "REAL",
                "DOUBLE PRECISION",
                "UUID",
            ],
        },
    )


ALLOWED_SSL_MODES: frozenset[str] = frozenset(
    {"disable", "allow", "prefer", "require", "verify-ca", "verify-full"}
)
_BLOCKED_METADATA_HOSTS: frozenset[str] = frozenset(
    {"metadata.google.internal", "metadata", "169.254.169.254", "fd00:ec2::254"}
)
_CGNAT_NETWORK = ipaddress.ip_network("100.64.0.0/10")


def validate_ssl_mode(ssl_mode: str) -> str:
    cleaned = (ssl_mode or "require").strip().lower()
    if cleaned not in ALLOWED_SSL_MODES:
        raise ValidationAppError(
            error_code="INVALID_SSL_MODE",
            message=f"Unsupported SSL mode '{ssl_mode}'.",
            details={"allowed": sorted(ALLOWED_SSL_MODES)},
        )
    return cleaned


def is_blocked_ip(ip_str: str, allow_private_hosts: bool = False) -> bool:
    """
    Determine whether an IPv4/IPv6 address is forbidden for outbound DB connections.
    Cloud metadata, link-local, multicast, and unspecified addresses are ALWAYS blocked.
    When allow_private_hosts=False, loopback, RFC1918/ULA private, reserved, and CGNAT
    ranges are also blocked.
    """
    try:
        ip_obj = ipaddress.ip_address(ip_str.strip())
    except ValueError:
        return True

    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        ip_obj = ip_obj.ipv4_mapped

    if (
        ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_unspecified
    ):
        return True

    if isinstance(ip_obj, ipaddress.IPv6Address) and str(ip_obj).lower() == "fd00:ec2::254":
        return True

    if allow_private_hosts:
        return False

    if (
        ip_obj.is_loopback
        or ip_obj.is_private
        or ip_obj.is_reserved
        or not ip_obj.is_global
    ):
        return True

    if isinstance(ip_obj, ipaddress.IPv4Address) and ip_obj in _CGNAT_NETWORK:
        return True

    return False


def resolve_and_validate_db_host(
    host: str,
    port: int,
    *,
    allowed_hosts: list[str],
    allow_private_hosts: bool = False,
) -> str:
    """
    Resolve host via DNS and verify EVERY returned IP against SSRF policies before
    returning the pinned IPv4/IPv6 address (to prevent DNS rebinding TOCTOU attacks).
    """
    cleaned = (host or "").strip().lower().strip("[]")
    if not cleaned or any(ch in cleaned for ch in (" ", "\t", "\n", "\r", "/", "?", "@", "#", "\\")):
        raise ValidationAppError(
            error_code="INVALID_CONNECTION_HOST",
            message="Database host is invalid.",
        )

    if cleaned in _BLOCKED_METADATA_HOSTS:
        raise ValidationAppError(
            error_code="DISALLOWED_CONNECTION_HOST",
            message="Connection to internal metadata or link-local endpoints is forbidden.",
        )

    normalized_allowlist = [h.strip().lower() for h in allowed_hosts if h.strip()]
    if "*" not in normalized_allowlist and cleaned not in normalized_allowlist:
        raise ValidationAppError(
            error_code="DISALLOWED_CONNECTION_HOST",
            message=f"Host '{cleaned}' is not permitted by server policy.",
        )

    # Check IP literals directly before getaddrinfo
    try:
        ip_literal = ipaddress.ip_address(cleaned)
        if is_blocked_ip(str(ip_literal), allow_private_hosts=allow_private_hosts):
            raise ValidationAppError(
                error_code="DISALLOWED_CONNECTION_HOST",
                message="Target database IP address belongs to a restricted network range.",
            )
        return str(ip_literal)
    except ValueError:
        pass

    try:
        addr_info = socket.getaddrinfo(cleaned, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise DatabaseConnectionError(
            error_code="HOST_UNREACHABLE",
            message=f"Could not resolve database hostname '{cleaned}'.",
            status_code=400,
        ) from exc

    ipv4_ips: list[str] = []
    ipv6_ips: list[str] = []
    for family, _socktype, _proto, _canonname, sockaddr in addr_info:
        if not sockaddr:
            continue
        ip_candidate = str(sockaddr[0]).split("%", 1)[0]
        if is_blocked_ip(ip_candidate, allow_private_hosts=allow_private_hosts):
            raise ValidationAppError(
                error_code="DISALLOWED_CONNECTION_HOST",
                message="Target database host resolves to a restricted network address.",
            )
        if family == socket.AF_INET:
            if ip_candidate not in ipv4_ips:
                ipv4_ips.append(ip_candidate)
        else:
            if ip_candidate not in ipv6_ips:
                ipv6_ips.append(ip_candidate)

    if ipv4_ips:
        return ipv4_ips[0]
    if ipv6_ips:
        return ipv6_ips[0]
    raise DatabaseConnectionError(
        error_code="HOST_UNREACHABLE",
        message=f"No reachable network address returned for '{cleaned}'.",
        status_code=400,
    )


def validate_connection_url(
    connection_url: str,
    allowed_hosts: list[str],
    *,
    allow_private_hosts: bool = True,
) -> str:
    """
    Validate a PostgreSQL connection URL before testing it.
    Prevents non-PostgreSQL schemes and blocks restricted/SSRF hosts.
    """
    trimmed = connection_url.strip()
    if not trimmed:
        raise ValidationAppError(
            error_code="INVALID_CONNECTION_URL",
            message="Connection URL must not be empty.",
        )

    parsed = urlparse(trimmed)
    if parsed.scheme.lower() not in {"postgresql", "postgres", "postgresql+psycopg"}:
        raise ValidationAppError(
            error_code="INVALID_CONNECTION_URL",
            message="Connection URL must start with postgresql:// or postgres://.",
            details={"scheme": parsed.scheme},
        )

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        raise ValidationAppError(
            error_code="INVALID_CONNECTION_URL",
            message="Connection URL must include a valid hostname.",
        )

    port = parsed.port or 5432
    resolve_and_validate_db_host(
        hostname,
        port,
        allowed_hosts=allowed_hosts,
        allow_private_hosts=allow_private_hosts,
    )

    if parsed.scheme.lower() in {"postgres", "postgresql"}:
        rest = trimmed.split("://", 1)[1]
        return f"postgresql+psycopg://{rest}"
    return trimmed
