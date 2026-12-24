from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, Request, status

from app.core.errors import (
    BadRequestError,
    ConflictError,
    NotFoundError,
)
from app.core.security import AuthenticatedUser, get_current_user
from app.repositories.task_store import TaskStore
from app.schemas.attempts import (
    AttemptCreate,
    AttemptResponse,
    SpotAttemptSubmit,
    SpotEvaluationResponse,
)
from app.schemas.hints import HintRequest, HintResponse

router = APIRouter(prefix="/v1/attempts", tags=["attempts"])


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


@router.post("/{attempt_id}/spot", response_model=SpotEvaluationResponse)
def submit_spot_attempt(
    attempt_id: UUID,
    payload: SpotAttemptSubmit,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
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
) -> HintResponse:
    store: TaskStore = request.app.state.task_store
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

    # Idempotent replay if the hint level was already unlocked for this attempt.
    if requested_level in by_level:
        unlocked = by_level[requested_level]
        return HintResponse(
            attempt_id=attempt.id,
            hint_level=requested_level,
            hint_text=task.hints_json[requested_level - 1],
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

    return HintResponse(
        attempt_id=attempt.id,
        hint_level=requested_level,
        hint_text=task.hints_json[requested_level - 1],
        hints_used_count=requested_level,
        requested_at=logged.requested_at,
    )
