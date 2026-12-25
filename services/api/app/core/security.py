from __future__ import annotations

import ipaddress
import logging
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from uuid import UUID

import jwt
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient
from jwt.exceptions import InvalidTokenError, PyJWKClientError
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response

from app.core.config import Settings
from app.core.errors import RateLimitError, UnauthorizedError, build_error_response

logger = logging.getLogger(__name__)

_bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True, slots=True)
class AuthenticatedUser:
    id: UUID
    email: str | None = None
    role: str | None = None


class JwtVerifier:
    """Verifies Supabase JWTs using HS256 and/or ES256 with strict alg pinning."""

    def __init__(
        self,
        *,
        jwt_secret: str | None = None,
        jwks_url: str | None = None,
        es256_public_key: Any | None = None,
        audience: str = "authenticated",
        issuer: str | None = None,
        jwks_lifespan_seconds: int = 300,
    ) -> None:
        self._jwt_secret = jwt_secret
        self._es256_public_key = es256_public_key
        self._jwks_client = (
            PyJWKClient(jwks_url, cache_keys=True, lifespan=jwks_lifespan_seconds)
            if jwks_url
            else None
        )
        self._audience = audience
        self._issuer = issuer

        if not self._jwt_secret and not self._jwks_client and self._es256_public_key is None:
            raise ValueError("JwtVerifier requires at least one verification key source.")

    @classmethod
    def from_settings(cls, settings: Settings) -> JwtVerifier:
        secret = (
            settings.supabase_jwt_secret.get_secret_value().strip()
            if settings.supabase_jwt_secret is not None
            else None
        )
        return cls(
            jwt_secret=secret or None,
            jwks_url=settings.supabase_jwks_url,
            audience=settings.supabase_jwt_audience,
            issuer=settings.supabase_jwt_issuer,
        )

    def verify(self, token: str) -> AuthenticatedUser:
        try:
            header = jwt.get_unverified_header(token)
        except InvalidTokenError as exc:
            logger.debug("Rejected JWT with malformed header: %s", exc)
            raise UnauthorizedError("Invalid authentication token.") from None

        alg = header.get("alg")
        if not isinstance(alg, str):
            raise UnauthorizedError("Invalid authentication token.")

        key: Any
        allowed_algs: list[str]
        if alg == "HS256":
            if not self._jwt_secret:
                raise UnauthorizedError("Invalid authentication token.")
            key = self._jwt_secret
            allowed_algs = ["HS256"]
        elif alg == "ES256":
            if self._es256_public_key is not None:
                key = self._es256_public_key
            elif self._jwks_client is not None:
                try:
                    signing_key = self._jwks_client.get_signing_key_from_jwt(token)
                    key = signing_key.key
                except (PyJWKClientError, InvalidTokenError) as exc:
                    logger.warning("Failed to resolve ES256 signing key from JWKS: %s", exc)
                    raise UnauthorizedError("Invalid authentication token.") from None
            else:
                raise UnauthorizedError("Invalid authentication token.")
            allowed_algs = ["ES256"]
        else:
            # Explicit defense against algorithm confusion (e.g., none, RS256, HS384).
            raise UnauthorizedError("Unsupported token signing algorithm.")

        decode_options: dict[str, bool | list[str]] = {
            "require": ["exp", "sub"],
            "verify_signature": True,
            "verify_exp": True,
            "verify_aud": True,
            "verify_iss": self._issuer is not None,
        }

        try:
            payload = jwt.decode(
                token,
                key,
                algorithms=allowed_algs,
                audience=self._audience,
                issuer=self._issuer,
                options=decode_options,
            )
        except InvalidTokenError as exc:
            logger.debug("Rejected JWT during verification: %s", exc)
            raise UnauthorizedError("Invalid or expired authentication token.") from None

        raw_sub = payload.get("sub")
        if not isinstance(raw_sub, str):
            raise UnauthorizedError("Invalid authentication token subject.")
        try:
            user_id = UUID(raw_sub)
        except ValueError:
            raise UnauthorizedError("Invalid authentication token subject.") from None

        email = payload.get("email") if isinstance(payload.get("email"), str) else None
        role = payload.get("role") if isinstance(payload.get("role"), str) else None
        return AuthenticatedUser(id=user_id, email=email, role=role)


def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> AuthenticatedUser:
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise UnauthorizedError("Missing Bearer authentication token.")
    verifier: JwtVerifier = request.app.state.jwt_verifier
    return verifier.verify(credentials.credentials)


def extract_client_ip(request: Request, trusted_proxy_count: int) -> str:
    """Safely extract client IP without blindly trusting spoofed X-Forwarded-For."""
    direct_host = request.client.host if request.client and request.client.host else "unknown"

    if trusted_proxy_count <= 0:
        return direct_host

    xff = request.headers.get("x-forwarded-for")
    if not xff:
        return direct_host

    valid_ips: list[str] = []
    for raw_hop in xff.split(","):
        hop = raw_hop.strip()
        if not hop:
            continue
        try:
            parsed_ip = ipaddress.ip_address(hop)
        except ValueError:
            # Malformed X-Forwarded-For chain: ignore header rather than trusting attacker input.
            return direct_host
        valid_ips.append(str(parsed_ip))

    if len(valid_ips) < trusted_proxy_count:
        return direct_host

    return valid_ips[-trusted_proxy_count]


class BoundedRateLimiter:
    """Thread-safe fixed-window rate limiter with bounded LRU/TTL memory."""

    def __init__(
        self,
        *,
        max_requests: int,
        window_seconds: int,
        max_clients: int,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if max_requests < 1 or window_seconds < 1 or max_clients < 1:
            raise ValueError("Rate limiter parameters must all be >= 1.")
        self._max_requests = max_requests
        self._window_seconds = window_seconds
        self._max_clients = max_clients
        self._clock = clock
        self._lock = threading.Lock()
        # key -> (window_start_monotonic, request_count)
        self._buckets: OrderedDict[str, tuple[float, int]] = OrderedDict()

    @property
    def client_count(self) -> int:
        with self._lock:
            return len(self._buckets)

    @property
    def max_requests(self) -> int:
        return self._max_requests

    def check(self, key: str) -> tuple[bool, int, int]:
        """Return (allowed, remaining, retry_after_seconds)."""
        now = self._clock()
        with self._lock:
            # Opportunistically purge expired entries from the oldest end.
            while self._buckets:
                oldest_key, (oldest_start, _) = next(iter(self._buckets.items()))
                if now - oldest_start >= self._window_seconds:
                    self._buckets.pop(oldest_key)
                else:
                    break

            entry = self._buckets.get(key)
            if entry is None or now - entry[0] >= self._window_seconds:
                if entry is None and len(self._buckets) >= self._max_clients:
                    self._buckets.popitem(last=False)
                self._buckets[key] = (now, 1)
                self._buckets.move_to_end(key, last=True)
                return True, max(0, self._max_requests - 1), 0

            window_start, count = entry
            if count >= self._max_requests:
                retry_after = max(1, int(self._window_seconds - (now - window_start)) + 1)
                self._buckets.move_to_end(key, last=True)
                return False, 0, retry_after

            new_count = count + 1
            self._buckets[key] = (window_start, new_count)
            self._buckets.move_to_end(key, last=True)
            return True, max(0, self._max_requests - new_count), 0


class RateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app: Any, limiter: BoundedRateLimiter, trusted_proxy_count: int) -> None:
        super().__init__(app)
        self._limiter = limiter
        self._trusted_proxy_count = trusted_proxy_count

    async def dispatch(self, request: Request, call_next: Callable[..., Any]) -> Response:
        client_ip = extract_client_ip(request, self._trusted_proxy_count)
        allowed, remaining, retry_after = self._limiter.check(client_ip)

        if not allowed:
            return build_error_response(
                429,
                "RATE_LIMITED",
                "Too many requests. Please slow down and try again shortly.",
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Limit": str(self._limiter.max_requests),
                    "X-RateLimit-Remaining": "0",
                },
            )

        response: Response = await call_next(request)
        response.headers["X-RateLimit-Limit"] = str(self._limiter.max_requests)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        return response


def enforce_endpoint_rate_limit(limiter_attr: str, scope: str) -> Callable[..., None]:
    """Enforce stricter per-user and per-IP limits on expensive endpoints."""

    def _dependency(
        request: Request,
        current_user: AuthenticatedUser = Depends(get_current_user),
    ) -> None:
        limiter: BoundedRateLimiter = getattr(request.app.state, limiter_attr)
        trusted_proxies: int = request.app.state.settings.trusted_proxy_count
        client_ip = extract_client_ip(request, trusted_proxies)

        user_allowed, _, user_retry_after = limiter.check(f"{scope}:user:{current_user.id}")
        ip_allowed, _, ip_retry_after = limiter.check(f"{scope}:ip:{client_ip}")

        if not user_allowed or not ip_allowed:
            retry_after = max(user_retry_after, ip_retry_after, 1)
            raise RateLimitError(
                "Too many requests for this action. Please slow down and try again shortly.",
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Limit": str(limiter.max_requests),
                    "X-RateLimit-Remaining": "0",
                },
            )

    return _dependency


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: Callable[..., Any]) -> Response:
        response: Response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        path = request.url.path
        if path.startswith("/v1/attempts") or path.startswith("/v1/proofs"):
            response.headers["Cache-Control"] = "no-store"
        else:
            response.headers.setdefault("Cache-Control", "no-store")
        return response
