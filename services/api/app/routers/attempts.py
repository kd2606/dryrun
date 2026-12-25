from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, Request, status

from app.core.errors import (
    BadRequestError,
    ConflictError,
    NotFoundError,
)
from app.core.security import AuthenticatedUser, enforce_endpoint_rate_limit, get_current_user
from app.repositories.task_store import TaskStore
from app.schemas.attempts import (
    AttemptCreate,
    AttemptListResponse,
    AttemptResponse,
    AttemptSubmit,
    AttemptSubmitResponse,
    ExplainRequest,
    ExplainResponse,
    SpotAttemptSubmit,
    SpotEvaluationResponse,
)
from app.schemas.hints import HintRequest, HintResponse
from app.services.ai_evaluator import AiEvaluator
from app.services.runner import compute_unified_diff, run_node_tests

router = APIRouter(prefix="/v1/attempts", tags=["attempts"])

_limit_submit = enforce_endpoint_rate_limit("submit_rate_limiter", "submit")
_limit_ai = enforce_endpoint_rate_limit("ai_rate_limiter", "ai")


def _get_runner_semaphore(request: Request) -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    semaphores = request.app.state.runner_semaphores
    sem = semaphores.get(loop)
    if sem is None:
        sem = asyncio.Semaphore(request.app.state.settings.runner_max_concurrency)
        semaphores[loop] = sem
    return sem


@router.get("", response_model=AttemptListResponse)
def list_attempts(
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> AttemptListResponse:
    store: TaskStore = request.app.state.task_store
    return AttemptListResponse(attempts=store.list_attempts_for_user(user_id=current_user.id))


@router.get("/{attempt_id}", response_model=AttemptResponse)
def get_attempt(
    attempt_id: UUID,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> AttemptResponse:
    store: TaskStore = request.app.state.task_store
    attempt = store.get_attempt_for_user(attempt_id=attempt_id, user_id=current_user.id)
    if attempt is None:
        raise NotFoundError("Attempt not found.", code="ATTEMPT_NOT_FOUND")
    return attempt


@router.post("", response_model=AttemptResponse, status_code=status.HTTP_201_CREATED)
def create_attempt(
    payload: AttemptCreate,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> AttemptResponse:
    store: TaskStore = request.app.state.task_store
    task = store.get_task_by_id(payload.task_id)
    if task is None:
        raise NotFoundError("Active task not found.", code="TASK_NOT_FOUND")
    return store.create_attempt(user_id=current_user.id, task_id=task.id)


@router.post("/{attempt_id}/submit", response_model=AttemptSubmitResponse)
async def submit_workbench_attempt(
    attempt_id: UUID,
    payload: AttemptSubmit,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
    _rate_limit: None = Depends(_limit_submit),
) -> AttemptSubmitResponse:
    store: TaskStore = request.app.state.task_store
    attempt = store.get_attempt_for_user(attempt_id=attempt_id, user_id=current_user.id)
    if attempt is None:
        raise NotFoundError("Attempt not found.", code="ATTEMPT_NOT_FOUND")

    task = store.get_task_by_id(attempt.task_id)
    if task is None:
        raise NotFoundError("Associated task not found.", code="TASK_NOT_FOUND")

    if task.mode != "workbench":
        raise BadRequestError(
            "This task does not support workbench code submission.",
            code="INVALID_TASK_MODE",
        )

    semaphore = _get_runner_semaphore(request)
    async with semaphore:
        test_result = await asyncio.to_thread(
            run_node_tests,
            code_submitted=payload.code_submitted,
            test_code=task.test_code,
        )
    code_diff = compute_unified_diff(task.starter_code, payload.code_submitted)

    persisted_output = test_result.model_dump(mode="json")
    persisted_output["code_diff"] = code_diff

    now = datetime.now(timezone.utc)
    updated_attempt = store.update_code_submission(
        attempt_id=attempt.id,
        user_id=current_user.id,
        status="passed" if test_result.tests_passed else "in_progress",
        code_submitted=payload.code_submitted,
        test_output_json=persisted_output,
        tests_passed=test_result.tests_passed,
        completed_at=now if test_result.tests_passed else None,
    )
    if updated_attempt is None:
        raise NotFoundError("Attempt not found.", code="ATTEMPT_NOT_FOUND")

    return AttemptSubmitResponse(
        attempt=updated_attempt,
        test_result=test_result,
        code_diff=code_diff,
    )


@router.post("/{attempt_id}/explain", response_model=ExplainResponse)
def explain_attempt(
    attempt_id: UUID,
    payload: ExplainRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
    _rate_limit: None = Depends(_limit_ai),
) -> ExplainResponse:
    store: TaskStore = request.app.state.task_store
    ai_evaluator: AiEvaluator = request.app.state.ai_evaluator

    attempt = store.get_attempt_for_user(attempt_id=attempt_id, user_id=current_user.id)
    if attempt is None:
        raise NotFoundError("Attempt not found.", code="ATTEMPT_NOT_FOUND")

    if not attempt.tests_passed:
        raise ConflictError(
            "Deterministic tests must pass before submitting a debugging explanation.",
            code="TESTS_NOT_PASSED",
        )

    task = store.get_task_by_id(attempt.task_id)
    if task is None:
        raise NotFoundError("Associated task not found.", code="TASK_NOT_FOUND")

    code_diff = ""
    if isinstance(attempt.test_output_json, dict) and isinstance(
        attempt.test_output_json.get("code_diff"), str
    ):
        code_diff = attempt.test_output_json["code_diff"]
    elif attempt.code_submitted:
        code_diff = compute_unified_diff(task.starter_code, attempt.code_submitted)

    feedback = ai_evaluator.evaluate_explanation(
        task_title=task.title,
        scenario_md=task.scenario_md,
        code_diff=code_diff,
        explanation_text=payload.explanation_text,
    )

    updated_attempt = store.update_explanation(
        attempt_id=attempt.id,
        user_id=current_user.id,
        explanation_text=payload.explanation_text,
        explanation_feedback_json=feedback.model_dump(mode="json"),
    )
    if updated_attempt is None:
        raise NotFoundError("Attempt not found.", code="ATTEMPT_NOT_FOUND")

    return ExplainResponse(
        attempt=updated_attempt,
        explanation_feedback=feedback,
    )


@router.post("/{attempt_id}/spot", response_model=SpotEvaluationResponse)
def submit_spot_attempt(
    attempt_id: UUID,
    payload: SpotAttemptSubmit,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
    _rate_limit: None = Depends(_limit_submit),
) -> SpotEvaluationResponse:
    store: TaskStore = request.app.state.task_store
    attempt = store.get_attempt_for_user(attempt_id=attempt_id, user_id=current_user.id)
    if attempt is None:
        raise NotFoundError("Attempt not found.", code="ATTEMPT_NOT_FOUND")

    task = store.get_task_by_id(attempt.task_id)
    if task is None:
        raise NotFoundError("Associated task not found.", code="TASK_NOT_FOUND")

    if task.mode != "spot-the-bug" or task.spot_bug_line is None or not task.spot_options_json:
        raise BadRequestError(
            "This task does not support spot-the-bug evaluation.",
            code="INVALID_TASK_MODE",
        )

    line_count = len(task.starter_code.splitlines())
    if payload.selected_line > line_count:
        raise BadRequestError(
            f"selected_line must be between 1 and {line_count}.",
            code="INVALID_LINE_NUMBER",
        )

    valid_option_ids = {opt.id for opt in task.spot_options_json}
    if payload.selected_option_id not in valid_option_ids:
        raise BadRequestError(
            "Selected root-cause option is not valid for this task.",
            code="INVALID_SPOT_OPTION",
        )

    line_correct = payload.selected_line == task.spot_bug_line
    option_correct = payload.selected_option_id == task.spot_correct_option_id
    correct = line_correct and option_correct

    if correct:
        feedback = "Spot on — you identified both the exact buggy line and the true root cause."
    elif line_correct:
        feedback = "You picked the right line, but re-evaluate the root-cause explanation."
    elif option_correct:
        feedback = "Your root-cause analysis is right, but double-check which line introduces the bug."
    else:
        feedback = "Neither the selected line nor the root cause matches yet. Trace the query execution order."

    now = datetime.now(timezone.utc)
    updated_attempt = store.update_spot_evaluation(
        attempt_id=attempt.id,
        user_id=current_user.id,
        status="passed" if correct else "failed",
        selected_line=payload.selected_line,
        selected_option_id=payload.selected_option_id,
        explanation_text=payload.explanation_text,
        test_output_json={
            "mode": "spot-the-bug",
            "line_correct": line_correct,
            "option_correct": option_correct,
            "passed": correct,
        },
        tests_passed=correct,
        completed_at=now,
    )
    if updated_attempt is None:
        raise NotFoundError("Attempt not found.", code="ATTEMPT_NOT_FOUND")

    return SpotEvaluationResponse(
        attempt=updated_attempt,
        correct=correct,
        line_correct=line_correct,
        option_correct=option_correct,
        feedback=feedback,
    )


@router.post("/{attempt_id}/hints", response_model=HintResponse)
def request_hint(
    attempt_id: UUID,
    payload: HintRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
    _rate_limit: None = Depends(_limit_ai),
) -> HintResponse:
    store: TaskStore = request.app.state.task_store
    ai_evaluator: AiEvaluator = request.app.state.ai_evaluator

    attempt = store.get_attempt_for_user(attempt_id=attempt_id, user_id=current_user.id)
    if attempt is None:
        raise NotFoundError("Attempt not found.", code="ATTEMPT_NOT_FOUND")

    task = store.get_task_by_id(attempt.task_id)
    if task is None:
        raise NotFoundError("Associated task not found.", code="TASK_NOT_FOUND")

    existing_logs = store.get_hint_logs_for_attempt(
        attempt_id=attempt.id, user_id=current_user.id
    )
    by_level = {log.hint_level: log for log in existing_logs}
    requested_level = payload.hint_level
    base_hint = task.hints_json[requested_level - 1]

    # Idempotent replay if the hint level was already unlocked for this attempt.
    if requested_level in by_level:
        unlocked = by_level[requested_level]
        hint_text, hint_source = ai_evaluator.adapt_hint_with_source(
            task_title=task.title,
            scenario_md=task.scenario_md,
            hint_level=requested_level,
            base_hint=base_hint,
            current_code=payload.current_code,
        )
        return HintResponse(
            attempt_id=attempt.id,
            hint_level=requested_level,
            hint_text=hint_text,
            hint_source=hint_source,
            hints_used_count=max(by_level.keys()),
            requested_at=unlocked.requested_at,
        )

    expected_next = max(by_level.keys(), default=0) + 1
    if requested_level != expected_next:
        raise ConflictError(
            f"Hints must be requested sequentially. Request hint level {expected_next} next.",
            code="HINT_SEQUENCE_VIOLATION",
        )

    try:
        logged = store.record_hint_log(
            attempt_id=attempt.id,
            user_id=current_user.id,
            hint_level=requested_level,
            new_hints_used_count=requested_level,
        )
    except ConflictError:
        refreshed = {
            log.hint_level: log
            for log in store.get_hint_logs_for_attempt(
                attempt_id=attempt.id, user_id=current_user.id
            )
        }
        if requested_level in refreshed:
            logged = refreshed[requested_level]
        else:
            raise

    hint_text, hint_source = ai_evaluator.adapt_hint_with_source(
        task_title=task.title,
        scenario_md=task.scenario_md,
        hint_level=requested_level,
        base_hint=base_hint,
        current_code=payload.current_code,
    )
    return HintResponse(
        attempt_id=attempt.id,
        hint_level=requested_level,
        hint_text=hint_text,
        hint_source=hint_source,
        hints_used_count=requested_level,
        requested_at=logged.requested_at,
    )
