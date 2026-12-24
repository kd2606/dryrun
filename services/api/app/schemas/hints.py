from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import Field

from app.schemas.common import HintLevel, StrictModel


class HintRequest(StrictModel):
    hint_level: HintLevel


class HintResponse(StrictModel):
    attempt_id: UUID
    hint_level: HintLevel
    hint_text: str = Field(min_length=1)
    hints_used_count: int = Field(ge=1, le=3)
    requested_at: datetime
