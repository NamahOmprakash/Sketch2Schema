from __future__ import annotations

import re
from datetime import datetime
from pydantic import BaseModel, Field, field_validator

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def normalize_and_validate_email(value: str) -> str:
    cleaned = value.strip().lower()
    if len(cleaned) < 5 or len(cleaned) > 255 or not _EMAIL_RE.match(cleaned):
        raise ValueError("Please provide a valid email address.")
    return cleaned


class SignupRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=8, max_length=128)
    remember_me: bool = Field(default=False)

    @field_validator("full_name")
    @classmethod
    def _clean_name(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return cleaned

    @field_validator("email")
    @classmethod
    def _clean_email(cls, v: str) -> str:
        return normalize_and_validate_email(v)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=1, max_length=128)
    remember_me: bool = Field(default=False)

    @field_validator("email")
    @classmethod
    def _clean_email(cls, v: str) -> str:
        return normalize_and_validate_email(v)


class ForgotPasswordRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=255)

    @field_validator("email")
    @classmethod
    def _clean_email(cls, v: str) -> str:
        return normalize_and_validate_email(v)


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=16, max_length=512)
    new_password: str = Field(..., min_length=8, max_length=128)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=8, max_length=128)


class UpdateProfileRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)

    @field_validator("full_name")
    @classmethod
    def _clean_name(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return cleaned


class UserProfileResponse(BaseModel):
    id: str
    full_name: str
    email: str
    is_active: bool
    created_at: datetime


class AuthResponse(BaseModel):
    authenticated: bool
    user: UserProfileResponse
    csrf_token: str
    message: str


class LogoutResponse(BaseModel):
    authenticated: bool = False
    message: str


class ForgotPasswordResponse(BaseModel):
    message: str
    reset_token_dev: str | None = None
