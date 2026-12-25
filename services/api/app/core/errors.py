from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger(__name__)

_HTTP_STATUS_CODES: dict[int, str] = {
    400: "BAD_REQUEST",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    409: "CONFLICT",
    413: "PAYLOAD_TOO_LARGE",
    422: "VALIDATION_ERROR",
    429: "RATE_LIMITED",
}


class AppError(Exception):
    """Base structured domain error mapped safely to the API error envelope."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: Any | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details
        self.headers = headers


class BadRequestError(AppError):
    def __init__(self, message: str, code: str = "BAD_REQUEST", details: Any | None = None) -> None:
        super().__init__(400, code, message, details)


class UnauthorizedError(AppError):
    def __init__(self, message: str = "Authentication required.", code: str = "UNAUTHORIZED") -> None:
        super().__init__(401, code, message)


class ForbiddenError(AppError):
    def __init__(self, message: str = "Access denied.", code: str = "FORBIDDEN") -> None:
        super().__init__(403, code, message)


class NotFoundError(AppError):
    def __init__(self, message: str = "Resource not found.", code: str = "NOT_FOUND") -> None:
        super().__init__(404, code, message)


class ConflictError(AppError):
    def __init__(self, message: str, code: str = "CONFLICT", details: Any | None = None) -> None:
        super().__init__(409, code, message, details)


class RateLimitError(AppError):
    def __init__(
        self,
        message: str = "Too many requests. Please slow down and try again shortly.",
        *,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(429, "RATE_LIMITED", message, headers=headers)


class ExternalServiceError(AppError):
    def __init__(
        self,
        message: str = "Upstream data service is temporarily unavailable.",
        code: str = "UPSTREAM_ERROR",
    ) -> None:
        super().__init__(502, code, message)


def build_error_response(
    status_code: int,
    code: str,
    message: str,
    details: Any | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    error_body: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        error_body["details"] = details
    return JSONResponse(
        status_code=status_code,
        content={"error": error_body},
        headers=headers,
    )


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        headers: dict[str, str] = {}
        if exc.headers:
            headers.update(exc.headers)
        if exc.status_code == 401:
            headers.setdefault("WWW-Authenticate", "Bearer")
        return build_error_response(
            exc.status_code,
            exc.code,
            exc.message,
            details=exc.details,
            headers=headers or None,
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = _HTTP_STATUS_CODES.get(exc.status_code, "HTTP_ERROR")
        message = exc.detail if isinstance(exc.detail, str) and exc.detail else "Request failed."
        headers = {"WWW-Authenticate": "Bearer"} if exc.status_code == 401 else None
        return build_error_response(exc.status_code, code, message, headers=headers)

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        # Strip raw "input" values so oversized payloads or sensitive tokens are never echoed back.
        sanitized_errors = [
            {
                "loc": [str(part) for part in err.get("loc", ())],
                "msg": str(err.get("msg", "Invalid value")),
                "type": str(err.get("type", "value_error")),
            }
            for err in exc.errors()
        ]
        return build_error_response(
            422,
            "VALIDATION_ERROR",
            "Request validation failed.",
            details=sanitized_errors,
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error on %s %s", request.method, request.url.path, exc_info=exc)
        return build_error_response(
            500,
            "INTERNAL_ERROR",
            "An unexpected internal error occurred.",
        )
