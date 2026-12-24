from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import Field

from app.schemas.common import (
    MAX_CODE_SUBMITTED_LENGTH,
    MAX_EXPLANATION_LENGTH,
    MAX_LINE_NUMBER,
    MAX_OPTION_ID_LENGTH,
    AttemptStatus,
    StrictModel,
)


class AttemptCreate(StrictModel):
    task_id: UUID


class AttemptSubmit(StrictModel):
    code_submitted: str = Field(min_length=1, max_length=MAX_CODE_SUBMITTED_LENGTH)
    explanation_text: str | None = Field(default=None, max_length=MAX_EXPLANATION_LENGTH)


class SpotAttemptSubmit(StrictModel):
    selected_line: int = Field(ge=1, le=MAX_LINE_NUMBER)
    selected_option_id: str = Field(min_length=1, max_length=MAX_OPTION_ID_LENGTH)
    explanation_text: str | None = Field(default=None, max_length=MAX_EXPLANATION_LENGTH)


class AttemptResponse(StrictModel):
    id: UUID
    user_id: UUID
    task_id: UUID
    status: AttemptStatus
    code_submitted: str | None = Field(default=None, max_length=MAX_CODE_SUBMITTED_LENGTH)
    selected_line: int | None = Field(default=None, ge=1, le=MAX_LINE_NUMBER)
    selected_option_id: str | None = Field(default=None, max_length=MAX_OPTION_ID_LENGTH)
    test_output_json: dict[str, Any] | None = None
    tests_passed: bool
    hints_used_count: int = Field(ge=0, le=3)
    explanation_text: str | None = Field(default=None, max_length=MAX_EXPLANATION_LENGTH)
    explanation_feedback_json: dict[str, Any] | None = None
    started_at: datetime
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class SpotEvaluationResponse(StrictModel):
    attempt: AttemptResponse
    correct: bool
    line_correct: bool
    option_correct: bool
    feedback: str = Field(min_length=1)
