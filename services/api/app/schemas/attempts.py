from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import Field, field_validator

from app.schemas.common import (
    MAX_CODE_SUBMITTED_BYTES,
    MAX_CODE_SUBMITTED_LENGTH,
    MAX_EXPLANATION_LENGTH,
    MAX_LINE_NUMBER,
    MAX_OPTION_ID_LENGTH,
    AttemptStatus,
    StrictModel,
)
from app.schemas.hints import HintResponse

ExplanationVerdict = Literal["solid", "needs_clarity"]
EvaluationMethod = Literal["automated_ai", "deterministic_fallback"]


class TestCaseResult(StrictModel):
    name: str = Field(min_length=1, max_length=300)
    passed: bool
    message: str | None = Field(default=None, max_length=2_000)


class TestRunResult(StrictModel):
    tests_passed: bool
    passed_count: int = Field(ge=0)
    failed_count: int = Field(ge=0)
    timed_out: bool
    duration_ms: int = Field(ge=0)
    test_cases: list[TestCaseResult]
    stderr_excerpt: str | None = Field(default=None, max_length=16_384)


class ExplanationFeedback(StrictModel):
    verdict: ExplanationVerdict
    root_cause_identified: bool
    fix_mechanism_clear: bool
    feedback: str = Field(min_length=1, max_length=1_500)
    follow_up_question: str | None = Field(default=None, max_length=400)
    evaluation_method: EvaluationMethod


class AttemptCreate(StrictModel):
    task_id: UUID


class AttemptSubmit(StrictModel):
    code_submitted: str = Field(min_length=1, max_length=MAX_CODE_SUBMITTED_LENGTH)
    explanation_text: str | None = Field(default=None, max_length=MAX_EXPLANATION_LENGTH)

    @field_validator("code_submitted")
    @classmethod
    def validate_code_utf8_bytes(cls, value: str) -> str:
        if len(value.encode("utf-8")) > MAX_CODE_SUBMITTED_BYTES:
            raise ValueError(
                f"code_submitted must not exceed {MAX_CODE_SUBMITTED_BYTES} UTF-8 bytes."
            )
        return value


class ExplainRequest(StrictModel):
    explanation_text: str = Field(min_length=1, max_length=MAX_EXPLANATION_LENGTH)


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


class AttemptWithHints(AttemptResponse):
    unlocked_hints: list[HintResponse]


class AttemptListResponse(StrictModel):
    attempts: list[AttemptWithHints | AttemptResponse]


class AttemptSubmitResponse(StrictModel):
    attempt: AttemptResponse
    test_result: TestRunResult
    code_diff: str


class ExplainResponse(StrictModel):
    attempt: AttemptResponse
    explanation_feedback: ExplanationFeedback


class SpotEvaluationResponse(StrictModel):
    attempt: AttemptResponse
    correct: bool
    line_correct: bool
    option_correct: bool
    feedback: str = Field(min_length=1)
