from __future__ import annotations

import base64
import hashlib
import hmac
import os
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import Settings, get_settings
from app.utils.error_handler import ValidationAppError

_PASSWORD_HASHER = PasswordHasher(
    time_cost=3,
    memory_cost=65536,
    parallelism=4,
    hash_len=32,
    salt_len=16,
)


def validate_password_strength(password: str) -> None:
    """Enforce password complexity requirements for signup and password resets."""
    if not isinstance(password, str) or len(password) < 8 or len(password) > 128:
        raise ValidationAppError(
            error_code="WEAK_PASSWORD",
            message="Password must be between 8 and 128 characters long.",
        )
    missing: list[str] = []
    if not re.search(r"[A-Z]", password):
        missing.append("an uppercase letter")
    if not re.search(r"[a-z]", password):
        missing.append("a lowercase letter")
    if not re.search(r"\d", password):
        missing.append("a number")
    if not re.search(r"[^A-Za-z0-9]", password):
        missing.append("a special character")
    if missing:
        raise ValidationAppError(
            error_code="WEAK_PASSWORD",
            message=f"Password must include {', '.join(missing)}.",
        )


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _PASSWORD_HASHER.hash(password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a plaintext password against an Argon2id hash."""
    if not plain_password or not password_hash:
        return False
    try:
        return _PASSWORD_HASHER.verify(password_hash, plain_password)
    except (VerifyMismatchError, Exception):
        return False


def hash_token(raw_token: str) -> str:
    """Return a SHA-256 hex digest for storing opaque refresh or reset tokens."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_opaque_token(nbytes: int = 48) -> str:
    """Generate a URL-safe cryptographically random token."""
    return secrets.token_urlsafe(nbytes)


def _derive_aes_key(raw_secret: str) -> bytes:
    """
    Derive a 32-byte AES-256 key from either a URL-safe/standard base64 32-byte key
    or an arbitrary high-entropy secret string via SHA-256.
    """
    trimmed = raw_secret.strip()
    try:
        decoded = base64.urlsafe_b64decode(trimmed + "=" * (-len(trimmed) % 4))
        if len(decoded) == 32:
            return decoded
    except Exception:
        pass
    try:
        decoded_std = base64.b64decode(trimmed)
        if len(decoded_std) == 32:
            return decoded_std
    except Exception:
        pass
    return hashlib.sha256(trimmed.encode("utf-8")).digest()


def encrypt_secret(
    plaintext: str,
    settings: Settings | None = None,
    associated_data: str = "",
) -> tuple[str, str]:
    """
    Encrypt sensitive data (such as DB passwords) with AES-256-GCM.
    Returns (ciphertext_bundle, key_id). Format: v1:<key_id>:<nonce_b64>:<ct_b64>.
    """
    cfg = settings or get_settings()
    key_id = cfg.encryption_key_id.strip() or "k1"
    key = _derive_aes_key(cfg.encryption_master_key)
    nonce = os.urandom(12)
    aad = associated_data.encode("utf-8") if associated_data else None
    ct = AESGCM(key).encrypt(nonce, plaintext.encode("utf-8"), aad)
    bundle = (
        f"v1:{key_id}:"
        f"{base64.urlsafe_b64encode(nonce).decode('ascii')}:"
        f"{base64.urlsafe_b64encode(ct).decode('ascii')}"
    )
    return bundle, key_id


def decrypt_secret(
    ciphertext_bundle: str,
    settings: Settings | None = None,
    associated_data: str = "",
) -> str:
    """Decrypt an AES-256-GCM credential bundle, supporting rotated previous keys."""
    cfg = settings or get_settings()
    parts = ciphertext_bundle.split(":", 3)
    if len(parts) != 4 or parts[0] != "v1":
        raise ValueError("Unsupported encrypted credential format.")

    _, kid, nonce_b64, ct_b64 = parts
    nonce = base64.urlsafe_b64decode(nonce_b64)
    ct = base64.urlsafe_b64decode(ct_b64)
    aad = associated_data.encode("utf-8") if associated_data else None

    candidate_keys: list[bytes] = []
    current_kid = cfg.encryption_key_id.strip() or "k1"
    prev_map = cfg.previous_encryption_keys_map
    if kid == current_kid:
        candidate_keys.append(_derive_aes_key(cfg.encryption_master_key))
    if kid in prev_map:
        candidate_keys.append(_derive_aes_key(prev_map[kid]))
    # Always attempt current key if key_id mismatched metadata
    current_derived = _derive_aes_key(cfg.encryption_master_key)
    if current_derived not in candidate_keys:
        candidate_keys.append(current_derived)
    for k in prev_map.values():
        dk = _derive_aes_key(k)
        if dk not in candidate_keys:
            candidate_keys.append(dk)
    if cfg.app_encryption_key.strip():
        app_derived = _derive_aes_key(cfg.app_encryption_key)
        if app_derived not in candidate_keys:
            candidate_keys.append(app_derived)

    for key in candidate_keys:
        try:
            plain = AESGCM(key).decrypt(nonce, ct, aad)
            return plain.decode("utf-8")
        except Exception:
            continue
    raise ValueError("Failed to decrypt stored credential with configured keys.")


def rotate_encrypted_secret(
    ciphertext_bundle: str,
    settings: Settings | None = None,
    associated_data: str = "",
) -> tuple[str, str]:
    """Re-encrypt an existing credential under the current active master key."""
    plaintext = decrypt_secret(ciphertext_bundle, settings=settings, associated_data=associated_data)
    return encrypt_secret(plaintext, settings=settings, associated_data=associated_data)


def create_access_token(
    user_id: str,
    session_id: str,
    settings: Settings | None = None,
) -> str:
    """Create a short-lived signed JWT access token."""
    cfg = settings or get_settings()
    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "sub": user_id,
        "sid": session_id,
        "typ": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=cfg.access_token_expire_minutes)).timestamp()),
    }
    return jwt.encode(payload, cfg.jwt_secret_key, algorithm=cfg.jwt_algorithm)


def decode_access_token(token: str, settings: Settings | None = None) -> dict[str, Any]:
    """Validate signature & expiration of a JWT access token."""
    cfg = settings or get_settings()
    payload = jwt.decode(
        token,
        cfg.jwt_secret_key,
        algorithms=[cfg.jwt_algorithm],
        options={"require": ["sub", "sid", "exp", "typ"]},
    )
    if payload.get("typ") != "access":
        raise jwt.InvalidTokenError("Invalid token type.")
    return payload


def sign_s2s_request(
    user_id: str,
    project_id: str,
    timestamp: int | None = None,
    settings: Settings | None = None,
) -> tuple[str, str]:
    """Sign server-to-server requests between FastAPI and n8n with expiring HMAC."""
    cfg = settings or get_settings()
    secret = cfg.n8n_s2s_hmac_secret.strip() or cfg.jwt_secret_key
    ts = str(timestamp if timestamp is not None else int(time.time()))
    msg = f"{ts}:{user_id}:{project_id}".encode("utf-8")
    sig = hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return ts, sig


def verify_s2s_request(
    user_id: str,
    project_id: str,
    timestamp: str,
    signature: str,
    max_age_seconds: int = 300,
    settings: Settings | None = None,
) -> bool:
    """Verify expiring HMAC-SHA256 signature for internal n8n -> FastAPI callbacks."""
    try:
        ts_int = int(timestamp)
    except (TypeError, ValueError):
        return False
    now = int(time.time())
    if abs(now - ts_int) > max_age_seconds:
        return False
    _, expected = sign_s2s_request(user_id=user_id, project_id=project_id, timestamp=ts_int, settings=settings)
    return hmac.compare_digest(expected, signature.strip())
