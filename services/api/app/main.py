from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from weakref import WeakKeyDictionary

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import Settings, get_settings
from app.core.errors import register_exception_handlers
from app.core.security import (
    BoundedRateLimiter,
    JwtVerifier,
    RateLimitMiddleware,
    SecurityHeadersMiddleware,
)
from app.repositories.task_store import InMemoryTaskStore, SupabaseTaskStore, TaskStore
from app.routers import attempts, health, proofs, tasks
from app.services.ai_evaluator import AiEvaluator


def _build_task_store(settings: Settings) -> TaskStore:
    if settings.supabase_url and settings.supabase_service_role_key:
        return SupabaseTaskStore(
            supabase_url=settings.supabase_url,
            service_role_key=settings.supabase_service_role_key.get_secret_value(),
            timeout_seconds=settings.supabase_http_timeout_seconds,
        )
    if settings.app_env == "test":
        return InMemoryTaskStore()
    raise RuntimeError(
        "Supabase credentials are required outside APP_ENV=test."
    )


def create_app(
    settings: Settings | None = None,
    *,
    task_store: TaskStore | None = None,
    jwt_verifier: JwtVerifier | None = None,
    rate_limiter: BoundedRateLimiter | None = None,
    submit_rate_limiter: BoundedRateLimiter | None = None,
    ai_rate_limiter: BoundedRateLimiter | None = None,
    ai_evaluator: AiEvaluator | None = None,
) -> FastAPI:
    resolved_settings = settings if settings is not None else get_settings()
    resolved_store = task_store if task_store is not None else _build_task_store(resolved_settings)
    resolved_verifier = (
        jwt_verifier if jwt_verifier is not None else JwtVerifier.from_settings(resolved_settings)
    )
    resolved_limiter = (
        rate_limiter
        if rate_limiter is not None
        else BoundedRateLimiter(
            max_requests=resolved_settings.rate_limit_requests,
            window_seconds=resolved_settings.rate_limit_window_seconds,
            max_clients=resolved_settings.rate_limit_max_clients,
        )
    )
    resolved_submit_limiter = (
        submit_rate_limiter
        if submit_rate_limiter is not None
        else BoundedRateLimiter(
            max_requests=resolved_settings.rate_limit_submit_requests,
            window_seconds=resolved_settings.rate_limit_submit_window_seconds,
            max_clients=resolved_settings.rate_limit_max_clients,
        )
    )
    resolved_ai_limiter = (
        ai_rate_limiter
        if ai_rate_limiter is not None
        else BoundedRateLimiter(
            max_requests=resolved_settings.rate_limit_ai_requests,
            window_seconds=resolved_settings.rate_limit_ai_window_seconds,
            max_clients=resolved_settings.rate_limit_max_clients,
        )
    )
    resolved_ai_evaluator = (
        ai_evaluator if ai_evaluator is not None else AiEvaluator.from_settings(resolved_settings)
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        yield
        resolved_ai_evaluator.close()
        if isinstance(resolved_store, SupabaseTaskStore):
            resolved_store.close()

    app = FastAPI(
        title="DryRun API",
        version="0.1.0",
        docs_url="/docs" if resolved_settings.app_env in ("development", "test") else None,
        redoc_url=None,
        openapi_url="/openapi.json" if resolved_settings.app_env in ("development", "test") else None,
        lifespan=lifespan,
    )

    app.state.settings = resolved_settings
    app.state.task_store = resolved_store
    app.state.jwt_verifier = resolved_verifier
    app.state.rate_limiter = resolved_limiter
    app.state.submit_rate_limiter = resolved_submit_limiter
    app.state.ai_rate_limiter = resolved_ai_limiter
    app.state.ai_evaluator = resolved_ai_evaluator
    app.state.runner_semaphores = WeakKeyDictionary()  # type: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]

    register_exception_handlers(app)

    # Middleware runs outer-to-inner; add CORS last so preflight and error responses carry headers.
    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(
        RateLimitMiddleware,
        limiter=resolved_limiter,
        trusted_proxy_count=resolved_settings.trusted_proxy_count,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.allowed_origins_list,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
        expose_headers=["Retry-After"],
        allow_headers=["Authorization", "Content-Type"],
        max_age=600,
    )

    app.include_router(health.router)
    app.include_router(tasks.router)
    app.include_router(attempts.router)
    app.include_router(proofs.router)

    return app


app = create_app()
