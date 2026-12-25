from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import Field

from app.schemas.common import MAX_CODE_SUBMITTED_LENGTH, HintLevel, StrictModel

HintSource = Literal["ai_adapted", "curated_static"]


class HintRequest(StrictModel):
    hint_level: HintLevel
    current_code: str | None = Field(default=None, max_length=MAX_CODE_SUBMITTED_LENGTH)


class HintResponse(StrictModel):
    attempt_id: UUID
    hint_level: HintLevel
    hint_text: str = Field(min_length=1)
    hint_source: HintSource
    hints_used_count: int = Field(ge=1, le=3)
    requested_at: datetime
