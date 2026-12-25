from __future__ import annotations

import re
import secrets
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Path, Request, status
from pydantic import ValidationError

from app.core.errors import BadRequestError, ConflictError, NotFoundError
from app.core.security import AuthenticatedUser, get_current_user
from app.repositories.seed_data import TaskInternal
from app.repositories.task_store import TaskStore
from app.schemas.attempts import AttemptResponse, ExplanationFeedback, TestRunResult
from app.schemas.common import SLUG_PATTERN
from app.schemas.proofs import (
    PROOF_VERIFICATION_NOTE,
    ProofAttemptSummary,
    ProofCardResponse,
    ProofCreateRequest,
    ProofListResponse,
    ProofRecord,
    ProofVariantSummary,
    ProofVisibilityUpdate,
    PublicProofCard,
)
from app.services.runner import compute_unified_diff

router = APIRouter(prefix="/v1/proofs", tags=["proofs"])


def _generate_share_slug(concept_tag: str) -> str:
    prefix = re.sub(r"[^a-z0-9]+", "-", concept_tag.lower()).strip("-") or "proof"
    prefix = prefix[:80].rstrip("-")
    return f"{prefix}-{secrets.token_hex(8)}"


def _extract_test_summary(attempt: AttemptResponse) -> TestRunResult | None:
    raw = attempt.test_output_json
    if not isinstance(raw, dict):
        return None
    if "tests_passed" not in raw or "test_cases" not in raw:
        return None
    filtered = {k: v for k, v in raw.items() if k != "code_diff"}
    try:
        return TestRunResult.model_validate(filtered)
    except ValidationError:
        return None


def _extract_explanation_feedback(attempt: AttemptResponse) -> ExplanationFeedback | None:
    raw = attempt.explanation_feedback_json
    if not isinstance(raw, dict):
        return None
    try:
        return ExplanationFeedback.model_validate(raw)
    except ValidationError:
        return None


def _extract_code_diff(task: TaskInternal, attempt: AttemptResponse) -> str:
    if isinstance(attempt.test_output_json, dict) and isinstance(
        attempt.test_output_json.get("code_diff"), str
    ):
        return attempt.test_output_json["code_diff"]
    if attempt.code_submitted:
        return compute_unified_diff(task.starter_code, attempt.code_submitted)
    return ""


def _build_summaries(
    *,
    baseline_task: TaskInternal,
    baseline_attempt: AttemptResponse,
    variant_task: TaskInternal,
    variant_attempt: AttemptResponse,
) -> tuple[ProofAttemptSummary, ProofVariantSummary]:
    baseline_summary = ProofAttemptSummary(
        task_slug=baseline_task.slug,
        task_title=baseline_task.title,
        tests_passed=baseline_attempt.tests_passed,
        hints_used_count=baseline_attempt.hints_used_count,
        completed_at=baseline_attempt.completed_at,
    )
    variant_summary = ProofVariantSummary(
        task_slug=variant_task.slug,
        task_title=variant_task.title,
        tests_passed=variant_attempt.tests_passed,
        hints_used_count=variant_attempt.hints_used_count,
        completed_at=variant_attempt.completed_at,
        code_diff=_extract_code_diff(variant_task, variant_attempt),
        test_summary=_extract_test_summary(variant_attempt),
        explanation_text=variant_attempt.explanation_text,
        explanation_feedback=_extract_explanation_feedback(variant_attempt),
    )
    return baseline_summary, variant_summary


@router.get("/public/{share_slug}", response_model=PublicProofCard)
def get_public_proof(
    request: Request,
    share_slug: Annotated[str, Path(min_length=1, max_length=120, pattern=SLUG_PATTERN)],
) -> PublicProofCard:
    store: TaskStore = request.app.state.task_store
    proof = store.get_public_proof_by_slug(share_slug=share_slug)
    if proof is None:
        raise NotFoundError("Proof record not found.", code="PROOF_NOT_FOUND")

    baseline_attempt = store.get_attempt_by_id(attempt_id=proof.baseline_attempt_id)
    variant_attempt = store.get_attempt_by_id(attempt_id=proof.variant_attempt_id)
    if baseline_attempt is None or variant_attempt is None:
        raise NotFoundError("Proof record not found.", code="PROOF_NOT_FOUND")

    baseline_task = store.get_task_by_id(baseline_attempt.task_id)
    variant_task = store.get_task_by_id(variant_attempt.task_id)
    if baseline_task is None or variant_task is None:
        raise NotFoundError("Proof record not found.", code="PROOF_NOT_FOUND")

    baseline_summary, variant_summary = _build_summaries(
        baseline_task=baseline_task,
        baseline_attempt=baseline_attempt,
        variant_task=variant_task,
        variant_attempt=variant_attempt,
    )
    return PublicProofCard(
        share_slug=proof.share_slug,
        concept_tag=proof.concept_tag,
        created_at=proof.created_at,
        baseline=baseline_summary,
        variant=variant_summary,
        verification_note=PROOF_VERIFICATION_NOTE,
    )


@router.get("", response_model=ProofListResponse)
def list_proofs(
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> ProofListResponse:
    store: TaskStore = request.app.state.task_store
    return ProofListResponse(proofs=store.list_proof_records_for_user(user_id=current_user.id))


@router.post("", response_model=ProofCardResponse, status_code=status.HTTP_201_CREATED)
def create_proof(
    payload: ProofCreateRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> ProofCardResponse:
    if payload.baseline_attempt_id == payload.variant_attempt_id:
        raise BadRequestError(
            "Baseline and variant attempts must be distinct.",
            code="INVALID_PROOF_ATTEMPTS",
        )

    store: TaskStore = request.app.state.task_store
    baseline_attempt = store.get_attempt_for_user(
        attempt_id=payload.baseline_attempt_id, user_id=current_user.id
    )
    variant_attempt = store.get_attempt_for_user(
        attempt_id=payload.variant_attempt_id, user_id=current_user.id
    )
    if baseline_attempt is None or variant_attempt is None:
        raise NotFoundError("Attempt not found.", code="ATTEMPT_NOT_FOUND")

    if not baseline_attempt.tests_passed or not variant_attempt.tests_passed:
        raise ConflictError(
            "Both baseline and variant attempts must pass deterministic tests before creating a proof record.",
            code="ATTEMPT_NOT_PASSED",
        )

    baseline_task = store.get_task_by_id(baseline_attempt.task_id)
    variant_task = store.get_task_by_id(variant_attempt.task_id)
    if baseline_task is None or variant_task is None:
        raise NotFoundError("Associated task not found.", code="TASK_NOT_FOUND")

    if variant_task.variant_of_task_id != baseline_task.id:
        raise BadRequestError(
            "Variant attempt task must be a linked unseen variant of the baseline attempt task.",
            code="INVALID_VARIANT_LINK",
        )

    share_slug = _generate_share_slug(baseline_task.concept_tag)
    proof = store.create_proof_record(
        user_id=current_user.id,
        concept_tag=baseline_task.concept_tag,
        baseline_attempt_id=baseline_attempt.id,
        variant_attempt_id=variant_attempt.id,
        share_slug=share_slug,
        is_public=False,
    )

    baseline_summary, variant_summary = _build_summaries(
        baseline_task=baseline_task,
        baseline_attempt=baseline_attempt,
        variant_task=variant_task,
        variant_attempt=variant_attempt,
    )
    return ProofCardResponse(
        proof=proof,
        baseline=baseline_summary,
        variant=variant_summary,
        verification_note=PROOF_VERIFICATION_NOTE,
    )


@router.patch("/{proof_id}/visibility", response_model=ProofRecord)
def update_proof_visibility(
    proof_id: UUID,
    payload: ProofVisibilityUpdate,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> ProofRecord:
    store: TaskStore = request.app.state.task_store
    updated = store.update_proof_visibility(
        proof_id=proof_id,
        user_id=current_user.id,
        is_public=payload.is_public,
    )
    if updated is None:
        raise NotFoundError("Proof record not found.", code="PROOF_NOT_FOUND")
    return updated
