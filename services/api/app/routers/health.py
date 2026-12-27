from __future__ import annotations

from fastapi import APIRouter, Request

from app.schemas.common import HealthResponse

router = APIRouter(tags=["health"])


@router.api_route("/health", methods=["GET", "HEAD"], response_model=HealthResponse)
def get_health(request: Request) -> HealthResponse:
    return HealthResponse(status="ok", env=request.app.state.settings.app_env)
