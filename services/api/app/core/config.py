from __future__ import annotations

import re
from functools import lru_cache
from typing import Literal
from urllib.parse import urlparse

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

AppEnv = Literal["development", "staging", "production", "test"]


def _validate_http_url(value: str, field_name: str, *, require_https: bool = False) -> str:
    cleaned = value.strip().rstrip("/")
    parsed = urlparse(cleaned)
    allowed_schemes = ("https",) if require_https else ("http", "https")
    if parsed.scheme not in allowed_schemes or not parsed.netloc:
        expected = "https://" if require_https else "http:// or https://"
        raise ValueError(f"{field_name} must be a valid URL starting with {expected}.")
    return cleaned


class Settings(BaseSettings):
    """Fail-fast application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    app_env: AppEnv = "development"

    supabase_url: str | None = None
    supabase_service_role_key: SecretStr | None = None
    supabase_jwt_secret: SecretStr | None = None
    supabase_jwks_url: str | None = None
    supabase_jwt_audience: str = "authenticated"
    supabase_jwt_issuer: str | None = None

    allowed_origins: str | None = None

    rate_limit_requests: int = Field(default=60, ge=1, le=100_000)
    rate_limit_window_seconds: int = Field(default=60, ge=1, le=86_400)
    rate_limit_max_clients: int = Field(default=10_000, ge=1, le=1_000_000)
    rate_limit_submit_requests: int = Field(default=12, ge=1, le=10_000)
    rate_limit_submit_window_seconds: int = Field(default=60, ge=1, le=86_400)
    rate_limit_ai_requests: int = Field(default=8, ge=1, le=10_000)
    rate_limit_ai_window_seconds: int = Field(default=60, ge=1, le=86_400)
    trusted_proxy_count: int = Field(default=0, ge=0, le=10)

    runner_max_concurrency: int = Field(default=3, ge=1, le=32)
    supabase_http_timeout_seconds: float = Field(default=10.0, gt=0.0, le=60.0)

    # Optional Gemini configuration (falls back deterministically when omitted)
    gemini_api_key: SecretStr | None = None
    gemini_model: str = "gemini-2.5-flash"

    @model_validator(mode="after")
    def validate_environment_requirements(self) -> Settings:
        require_https = self.app_env in ("staging", "production")

        if self.supabase_url is not None and self.supabase_url.strip() == "":
            self.supabase_url = None
        if self.supabase_jwks_url is not None and self.supabase_jwks_url.strip() == "":
            self.supabase_jwks_url = None
        if self.supabase_jwt_issuer is not None and self.supabase_jwt_issuer.strip() == "":
            self.supabase_jwt_issuer = None
        if self.allowed_origins is not None and self.allowed_origins.strip() == "":
            self.allowed_origins = None

        if self.gemini_api_key is not None and self.gemini_api_key.get_secret_value().strip() == "":
            self.gemini_api_key = None
        self.gemini_model = self.gemini_model.strip()
        if not self.gemini_model or not re.fullmatch(r"[a-zA-Z0-9._-]+", self.gemini_model):
            raise ValueError("GEMINI_MODEL must be a valid model identifier.")

        jwt_secret_value = (
            self.supabase_jwt_secret.get_secret_value().strip()
            if self.supabase_jwt_secret is not None
            else ""
        )
        has_jwt_secret = len(jwt_secret_value) > 0
        if self.supabase_jwt_secret is not None and not has_jwt_secret:
            self.supabase_jwt_secret = None

        service_key_value = (
            self.supabase_service_role_key.get_secret_value().strip()
            if self.supabase_service_role_key is not None
            else ""
        )
        has_service_key = len(service_key_value) > 0
        if self.supabase_service_role_key is not None and not has_service_key:
            self.supabase_service_role_key = None

        if self.supabase_url is not None:
            self.supabase_url = _validate_http_url(
                self.supabase_url, "SUPABASE_URL", require_https=require_https
            )
            if self.supabase_jwt_issuer is None:
                self.supabase_jwt_issuer = f"{self.supabase_url}/auth/v1"
            if self.supabase_jwks_url is None:
                self.supabase_jwks_url = f"{self.supabase_url}/auth/v1/.well-known/jwks.json"

        if self.app_env != "test":
            missing: list[str] = []
            if self.supabase_url is None:
                missing.append("SUPABASE_URL")
            if not has_service_key:
                missing.append("SUPABASE_SERVICE_ROLE_KEY")
            if self.allowed_origins is None:
                missing.append("ALLOWED_ORIGINS")
            if not has_jwt_secret and self.supabase_jwks_url is None:
                missing.append("SUPABASE_JWT_SECRET or SUPABASE_JWKS_URL")
            if missing:
                raise ValueError(
                    f"Missing required environment variable(s) for APP_ENV={self.app_env}: "
                    + ", ".join(missing)
                )

        if self.supabase_jwks_url is not None:
            self.supabase_jwks_url = _validate_http_url(
                self.supabase_jwks_url, "SUPABASE_JWKS_URL", require_https=require_https
            )

        if self.supabase_jwt_issuer is not None:
            self.supabase_jwt_issuer = _validate_http_url(
                self.supabase_jwt_issuer, "SUPABASE_JWT_ISSUER", require_https=require_https
            )

        if not self.supabase_jwt_audience.strip():
            raise ValueError("SUPABASE_JWT_AUDIENCE must not be blank.")

        if self.app_env == "test":
            if self.allowed_origins is None:
                self.allowed_origins = "http://localhost:3000"
            if not has_jwt_secret and self.supabase_jwks_url is None:
                raise ValueError(
                    "APP_ENV=test still requires SUPABASE_JWT_SECRET or SUPABASE_JWKS_URL."
                )

        # Validate CORS origin entries strictly.
        origins = self.allowed_origins_list
        if not origins:
            raise ValueError("ALLOWED_ORIGINS must contain at least one explicit origin.")
        for origin in origins:
            if origin == "*":
                raise ValueError("Wildcard '*' in ALLOWED_ORIGINS is not permitted.")
            parsed = urlparse(origin)
            if parsed.scheme not in ("http", "https") or not parsed.netloc:
                raise ValueError(f"Invalid origin in ALLOWED_ORIGINS: {origin!r}")
            if parsed.path not in ("", "/") or parsed.query or parsed.fragment:
                raise ValueError(
                    f"ALLOWED_ORIGINS entries must be bare origins (scheme://host[:port]): {origin!r}"
                )
            if require_https and parsed.scheme != "https":
                raise ValueError(
                    f"Non-HTTPS origin not allowed in APP_ENV={self.app_env}: {origin!r}"
                )

        return self

    @property
    def allowed_origins_list(self) -> list[str]:
        if self.allowed_origins is None:
            return []
        return [item.strip().rstrip("/") for item in self.allowed_origins.split(",") if item.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
