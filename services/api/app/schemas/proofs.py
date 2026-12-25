from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import Field

from app.schemas.attempts import ExplanationFeedback, TestRunResult
from app.schemas.common import SLUG_PATTERN, StrictModel

PROOF_VERIFICATION_NOTE = (
    "Automated test execution and AI explanation check; external assistance was not monitored."
)


class ProofRecord(StrictModel):
    id: UUID
    user_id: UUID
    concept_tag: str = Field(min_length=1, max_length=80)
    baseline_attempt_id: UUID
    variant_attempt_id: UUID
    share_slug: str = Field(min_length=1, max_length=120, pattern=SLUG_PATTERN)
    is_public: bool
    created_at: datetime


class ProofCreateRequest(StrictModel):
    baseline_attempt_id: UUID
    variant_attempt_id: UUID


class ProofVisibilityUpdate(StrictModel):
    is_public: bool


class ProofListResponse(StrictModel):
    proofs: list[ProofRecord]


class ProofAttemptSummary(StrictModel):
    task_slug: str = Field(min_length=1, max_length=120, pattern=SLUG_PATTERN)
    task_title: str = Field(min_length=1, max_length=200)
    tests_passed: bool
    hints_used_count: int = Field(ge=0, le=3)
    completed_at: datetime | None = None


class ProofVariantSummary(ProofAttemptSummary):
    code_diff: str
    test_summary: TestRunResult | None = None
    explanation_text: str | None = None
    explanation_feedback: ExplanationFeedback | None = None


class ProofCardResponse(StrictModel):
    proof: ProofRecord
    baseline: ProofAttemptSummary
    variant: ProofVariantSummary
    verification_note: str = PROOF_VERIFICATION_NOTE


class PublicProofCard(StrictModel):
    share_slug: str = Field(min_length=1, max_length=120, pattern=SLUG_PATTERN)
    concept_tag: str = Field(min_length=1, max_length=80)
    created_at: datetime
    baseline: ProofAttemptSummary
    variant: ProofVariantSummary
    verification_note: str = PROOF_VERIFICATION_NOTE
