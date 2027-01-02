from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any, Protocol, TypeVar
from uuid import UUID, uuid4

import httpx
from pydantic import TypeAdapter

from app.core.errors import ConflictError, ExternalServiceError
from app.repositories.seed_data import TaskInternal, build_seed_tasks
from app.schemas.attempts import AttemptResponse, AttemptWithHints
from app.schemas.common import AttemptStatus, Stack, TaskMode
from app.schemas.hints import HintResponse, HintSource
from app.schemas.proofs import ProofEvidence, ProofRecord, StoredProof

logger = logging.getLogger(__name__)


class TaskStore(Protocol):
    def list_active_tasks(
        self,
        *,
        mode: TaskMode | None = None,
        stack: Stack | None = None,
    ) -> list[TaskInternal]: ...

    def get_task_by_slug(self, slug: str) -> TaskInternal | None: ...

    def get_task_by_id(self, task_id: UUID) -> TaskInternal | None: ...

    def create_attempt(self, *, user_id: UUID, task_id: UUID) -> AttemptResponse: ...

    def list_attempts_for_user(
        self, *, user_id: UUID, include_hints: bool = False
    ) -> list[AttemptResponse]: ...

    def get_attempt_for_user(
        self, *, attempt_id: UUID, user_id: UUID
    ) -> AttemptResponse | None: ...

    def get_attempt_with_hints(
        self, *, attempt_id: UUID, user_id: UUID
    ) -> AttemptWithHints | None: ...

    def update_code_submission(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        status: AttemptStatus,
        code_submitted: str,
        test_output_json: dict[str, Any],
        tests_passed: bool,
        completed_at: datetime | None,
    ) -> AttemptResponse | None: ...

    def update_explanation(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        explanation_text: str,
        explanation_feedback_json: dict[str, Any],
    ) -> AttemptResponse | None: ...

    def update_spot_evaluation(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        status: AttemptStatus,
        selected_line: int,
        selected_option_id: str,
        explanation_text: str | None,
        test_output_json: dict[str, Any],
        tests_passed: bool,
        completed_at: datetime,
    ) -> AttemptResponse | None: ...

    def record_hint_log(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        hint_level: int,
        hint_text: str,
        hint_source: HintSource,
    ) -> HintResponse: ...

    def get_proof_by_pair(
        self, *, user_id: UUID, baseline_attempt_id: UUID, variant_attempt_id: UUID
    ) -> StoredProof | None: ...

    def create_proof_record(
        self,
        *,
        user_id: UUID,
        concept_tag: str,
        baseline_attempt_id: UUID,
        variant_attempt_id: UUID,
        share_slug: str,
        evidence_snapshot: ProofEvidence,
    ) -> StoredProof: ...

    def list_proof_records_for_user(self, *, user_id: UUID) -> list[ProofRecord]: ...

    def get_proof_record_for_user(self, *, proof_id: UUID, user_id: UUID) -> ProofRecord | None: ...

    def update_proof_visibility(
        self, *, proof_id: UUID, user_id: UUID, is_public: bool
    ) -> ProofRecord | None: ...

    def get_public_proof_by_slug(self, *, share_slug: str) -> StoredProof | None: ...


class InMemoryTaskStore:
    """Thread-safe in-memory repository seeded for unit tests."""

    def __init__(self, tasks: tuple[TaskInternal, ...] | None = None) -> None:
        seed = tasks if tasks is not None else build_seed_tasks()
        self._lock = threading.RLock()
        self._tasks_by_id: dict[UUID, TaskInternal] = {t.id: t for t in seed}
        self._tasks_by_slug: dict[str, TaskInternal] = {t.slug: t for t in seed}
        self._attempts: dict[UUID, AttemptResponse] = {}
        self._hint_logs: dict[tuple[UUID, int], HintResponse] = {}
        self._proofs: dict[UUID, StoredProof] = {}

    def list_active_tasks(
        self,
        *,
        mode: TaskMode | None = None,
        stack: Stack | None = None,
    ) -> list[TaskInternal]:
        with self._lock:
            result = [
                task
                for task in self._tasks_by_id.values()
                if task.is_active
                and (mode is None or task.mode == mode)
                and (stack is None or task.stack == stack)
            ]
        return sorted(result, key=lambda t: (t.created_at, t.slug))

    def get_task_by_slug(self, slug: str) -> TaskInternal | None:
        with self._lock:
            task = self._tasks_by_slug.get(slug)
            return task if task and task.is_active else None

    def get_task_by_id(self, task_id: UUID) -> TaskInternal | None:
        with self._lock:
            task = self._tasks_by_id.get(task_id)
            return task if task and task.is_active else None

    def create_attempt(self, *, user_id: UUID, task_id: UUID) -> AttemptResponse:
        now = datetime.now(UTC)
        attempt = AttemptResponse(
            id=uuid4(),
            user_id=user_id,
            task_id=task_id,
            status="in_progress",
            code_submitted=None,
            selected_line=None,
            selected_option_id=None,
            test_output_json=None,
            tests_passed=False,
            hints_used_count=0,
            explanation_text=None,
            explanation_feedback_json=None,
            started_at=now,
            completed_at=None,
            created_at=now,
            updated_at=now,
        )
        with self._lock:
            self._attempts[attempt.id] = attempt
        return attempt

    def list_attempts_for_user(
        self, *, user_id: UUID, include_hints: bool = False
    ) -> list[AttemptResponse]:
        with self._lock:
            rows = [a for a in self._attempts.values() if a.user_id == user_id]
            if include_hints:
                rows = [
                    AttemptWithHints(
                        **a.model_dump(),
                        unlocked_hints=self.get_hint_logs_for_attempt(
                            attempt_id=a.id, user_id=user_id
                        ),
                    )
                    for a in rows
                ]
        return sorted(rows, key=lambda a: (a.created_at, str(a.id)), reverse=True)

    def get_attempt_for_user(self, *, attempt_id: UUID, user_id: UUID) -> AttemptResponse | None:
        with self._lock:
            attempt = self._attempts.get(attempt_id)
            if attempt is None or attempt.user_id != user_id:
                return None
            return attempt

    def get_attempt_with_hints(self, *, attempt_id: UUID, user_id: UUID) -> AttemptWithHints | None:
        with self._lock:
            attempt = self.get_attempt_for_user(attempt_id=attempt_id, user_id=user_id)
            if attempt is None:
                return None
            return AttemptWithHints(
                **attempt.model_dump(),
                unlocked_hints=self.get_hint_logs_for_attempt(
                    attempt_id=attempt_id, user_id=user_id
                ),
            )

    def _submission_target(
        self, attempt_id: UUID, user_id: UUID, completed_at: datetime | None
    ) -> AttemptResponse | None:
        # Called inside the write lock, after grading. Recheck the latest state.
        attempt = self.get_attempt_for_user(attempt_id=attempt_id, user_id=user_id)
        if attempt is None:
            return None
        if (
            attempt.completed_at
            or attempt.tests_passed
            or attempt.status == "passed"
            or any(
                attempt_id in (p.baseline_attempt_id, p.variant_attempt_id)
                for p in self._proofs.values()
            )
        ):
            fresh = self.create_attempt(user_id=user_id, task_id=attempt.task_id)
            # A retry retains previously released help, never a previous review.
            for hint in self.get_hint_logs_for_attempt(attempt_id=attempt_id, user_id=user_id):
                self._hint_logs[fresh.id, hint.hint_level] = hint.model_copy(
                    update={"attempt_id": fresh.id}
                )
            return fresh.model_copy(
                update={
                    "hints_used_count": attempt.hints_used_count,
                    "started_at": completed_at or fresh.started_at,
                }
            )
        return attempt

    def update_code_submission(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        status: AttemptStatus,
        code_submitted: str,
        test_output_json: dict[str, Any],
        tests_passed: bool,
        completed_at: datetime | None,
    ) -> AttemptResponse | None:
        now = datetime.now(UTC)
        with self._lock:
            existing = self._submission_target(attempt_id, user_id, completed_at)
            if existing is None or existing.user_id != user_id:
                return None
            updated = existing.model_copy(
                update={
                    "status": status,
                    "explanation_feedback_json": None,
                    "code_submitted": code_submitted,
                    "explanation_text": None,
                    "test_output_json": test_output_json,
                    "tests_passed": tests_passed,
                    "completed_at": completed_at,
                    "updated_at": now,
                }
            )
            self._attempts[existing.id] = updated
            return updated

    def update_explanation(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        explanation_text: str,
        explanation_feedback_json: dict[str, Any],
    ) -> AttemptResponse | None:
        now = datetime.now(UTC)
        with self._lock:
            existing = self._attempts.get(attempt_id)
            if existing is None or existing.user_id != user_id:
                return None
            updated = existing.model_copy(
                update={
                    "explanation_text": explanation_text,
                    "explanation_feedback_json": explanation_feedback_json,
                    "updated_at": now,
                }
            )
            self._attempts[attempt_id] = updated
            return updated

    def update_spot_evaluation(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        status: AttemptStatus,
        selected_line: int,
        selected_option_id: str,
        explanation_text: str | None,
        test_output_json: dict[str, Any],
        tests_passed: bool,
        completed_at: datetime,
    ) -> AttemptResponse | None:
        with self._lock:
            existing = self._submission_target(attempt_id, user_id, completed_at)
            if existing is None or existing.user_id != user_id:
                return None
            updated = existing.model_copy(
                update={
                    "status": status,
                    "explanation_feedback_json": None,
                    "selected_line": selected_line,
                    "selected_option_id": selected_option_id,
                    "explanation_text": explanation_text,
                    "test_output_json": test_output_json,
                    "tests_passed": tests_passed,
                    "completed_at": completed_at,
                    "updated_at": datetime.now(UTC),
                }
            )
            self._attempts[existing.id] = updated
            return updated

    def get_hint_logs_for_attempt(self, *, attempt_id: UUID, user_id: UUID) -> list[HintResponse]:
        with self._lock:
            attempt = self.get_attempt_for_user(attempt_id=attempt_id, user_id=user_id)
            if not attempt:
                return []
            return [
                hint.model_copy(update={"hints_used_count": attempt.hints_used_count})
                for level in (1, 2, 3)
                if (hint := self._hint_logs.get((attempt_id, level))) is not None
            ]

    def record_hint_log(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        hint_level: int,
        hint_text: str,
        hint_source: HintSource,
    ) -> HintResponse:
        now = datetime.now(UTC)
        key = (attempt_id, hint_level)
        with self._lock:
            attempt = self.get_attempt_for_user(attempt_id=attempt_id, user_id=user_id)
            if attempt is None:
                raise ConflictError("Attempt not accessible.", code="ATTEMPT_NOT_FOUND")
            if key in self._hint_logs:
                return self._hint_logs[key].model_copy(
                    update={"hints_used_count": attempt.hints_used_count}
                )
            if hint_level != attempt.hints_used_count + 1:
                raise ConflictError("Request hints in order.", code="HINT_SEQUENCE_VIOLATION")
            record = HintResponse(
                attempt_id=attempt_id,
                hint_level=hint_level,
                requested_at=now,
                hint_text=hint_text,
                hint_source=hint_source,
                hints_used_count=hint_level,
            )
            self._hint_logs[key] = record
            self._attempts[attempt_id] = attempt.model_copy(
                update={"hints_used_count": hint_level, "updated_at": now}
            )
            return record

    def get_proof_by_pair(
        self, *, user_id: UUID, baseline_attempt_id: UUID, variant_attempt_id: UUID
    ) -> StoredProof | None:
        with self._lock:
            return next(
                (
                    p
                    for p in self._proofs.values()
                    if p.user_id == user_id
                    and p.baseline_attempt_id == baseline_attempt_id
                    and p.variant_attempt_id == variant_attempt_id
                ),
                None,
            )

    def create_proof_record(
        self,
        *,
        user_id: UUID,
        concept_tag: str,
        baseline_attempt_id: UUID,
        variant_attempt_id: UUID,
        share_slug: str,
        evidence_snapshot: ProofEvidence,
    ) -> StoredProof:
        now = datetime.now(UTC)
        with self._lock:
            existing = self.get_proof_by_pair(
                user_id=user_id,
                baseline_attempt_id=baseline_attempt_id,
                variant_attempt_id=variant_attempt_id,
            )
            if existing:
                return existing
            if any(p.share_slug == share_slug for p in self._proofs.values()):
                raise ConflictError("Share slug collision; please retry.", code="SLUG_CONFLICT")
            proof = StoredProof(
                id=uuid4(),
                user_id=user_id,
                concept_tag=concept_tag,
                baseline_attempt_id=baseline_attempt_id,
                variant_attempt_id=variant_attempt_id,
                share_slug=share_slug,
                is_public=False,
                evidence_snapshot=evidence_snapshot.model_copy(deep=True),
                created_at=now,
            )
            self._proofs[proof.id] = proof
            return proof

    def list_proof_records_for_user(self, *, user_id: UUID) -> list[ProofRecord]:
        with self._lock:
            rows = [p for p in self._proofs.values() if p.user_id == user_id]
        return sorted(rows, key=lambda p: (p.created_at, str(p.id)), reverse=True)

    def get_proof_record_for_user(self, *, proof_id: UUID, user_id: UUID) -> ProofRecord | None:
        with self._lock:
            proof = self._proofs.get(proof_id)
            if proof is None or proof.user_id != user_id:
                return None
            return proof

    def update_proof_visibility(
        self, *, proof_id: UUID, user_id: UUID, is_public: bool
    ) -> ProofRecord | None:
        with self._lock:
            existing = self._proofs.get(proof_id)
            if existing is None or existing.user_id != user_id:
                return None
            updated = existing.model_copy(update={"is_public": is_public})
            self._proofs[proof_id] = updated
            return updated

    def get_public_proof_by_slug(self, *, share_slug: str) -> StoredProof | None:
        with self._lock:
            for proof in self._proofs.values():
                if proof.share_slug == share_slug and proof.is_public:
                    return proof
            return None


_TASK_INTERNAL_SELECT = (
    "id,slug,title,stack,mode,concept_tag,difficulty,scenario_md,starter_code,"
    "test_code,spot_bug_line,spot_options_json,spot_correct_option_id,"
    "hints_json,variant_of_task_id,is_active,created_at"
)


_TASK_ADAPTER = TypeAdapter(TaskInternal)
_PROOF_FIELDS = (
    "id,user_id,concept_tag,baseline_attempt_id,variant_attempt_id,share_slug,is_public,created_at"
)
_HINT_FIELDS = "attempt_id,hint_level,hint_text,hint_source,requested_at"
T = TypeVar("T")


def _parse_task_row(row: dict[str, Any]) -> TaskInternal:
    task = _TASK_ADAPTER.validate_python(row)
    task.to_public()  # Check public field constraints inside the upstream error boundary.
    if not all(h.strip() for h in task.hints_json):
        raise ValueError("Empty stored hint")
    return task


def _parse_attempt_with_hints(row: dict[str, Any]) -> AttemptWithHints:
    if not isinstance(row["unlocked_hints"], list):
        raise TypeError("Expected a hint array")
    for hint in row["unlocked_hints"]:
        hint["hints_used_count"] = row["hints_used_count"]
    attempt = AttemptWithHints.model_validate(row)
    attempt.unlocked_hints.sort(key=lambda h: h.hint_level)
    if any(
        h.attempt_id != attempt.id or h.hint_level != level
        for level, h in enumerate(attempt.unlocked_hints, 1)
    ):
        raise ValueError("Invalid hint history")
    return attempt


class SupabaseTaskStore:
    """Production PostgREST repository authenticated with service_role credentials."""

    def __init__(
        self,
        *,
        supabase_url: str,
        service_role_key: str,
        timeout_seconds: float = 10.0,
    ) -> None:
        self._rest_base = f"{supabase_url.rstrip('/')}/rest/v1"
        self._client = httpx.Client(
            timeout=httpx.Timeout(timeout_seconds),
            headers={
                "apikey": service_role_key,
                "Authorization": f"Bearer {service_role_key}",
                "Accept": "application/json",
            },
        )

    def close(self) -> None:
        self._client.close()

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, str] | None = None,
        json_body: dict[str, Any] | None = None,
        extra_headers: dict[str, str] | None = None,
    ) -> httpx.Response:
        try:
            response = self._client.request(
                method,
                f"{self._rest_base}{path}",
                params=params,
                json=json_body,
                headers=extra_headers,
            )
        except httpx.HTTPError as exc:
            logger.error("Supabase HTTP transport failure on %s %s: %s", method, path, exc)
            raise ExternalServiceError() from None

        if response.status_code == 409:
            raise ConflictError("Database conflict occurred.", code="CONFLICT")
        if response.status_code >= 400:
            # Never expose raw PostgREST error payloads to API clients.
            logger.error("Supabase PostgREST error %s on %s %s", response.status_code, method, path)
            raise ExternalServiceError()
        return response

    def _rows(
        self, parse: Callable[[dict[str, Any]], T], method: str, path: str, **kwargs: Any
    ) -> list[T]:
        response = self._request(method, path, **kwargs)
        try:
            rows = response.json()
            if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
                raise ValueError("Expected a row array")
            return [parse(row) for row in rows]
        except (ValueError, TypeError, KeyError, OverflowError, RecursionError):
            # Never log response bodies, Pydantic input values or student code.
            logger.error("Invalid Supabase response on %s %s", method, path)
            raise ExternalServiceError() from None

    def _one(
        self, parse: Callable[[dict[str, Any]], T], method: str, path: str, **kwargs: Any
    ) -> T | None:
        rows = self._rows(parse, method, path, **kwargs)
        if len(rows) > 1:
            raise ExternalServiceError()
        return rows[0] if rows else None

    def list_active_tasks(
        self,
        *,
        mode: TaskMode | None = None,
        stack: Stack | None = None,
    ) -> list[TaskInternal]:
        params = {
            "select": _TASK_INTERNAL_SELECT,
            "is_active": "eq.true",
            "order": "created_at.asc,slug.asc",
        }
        if mode is not None:
            params["mode"] = f"eq.{mode}"
        if stack is not None:
            params["stack"] = f"eq.{stack}"
        return self._rows(_parse_task_row, "GET", "/tasks", params=params)

    def _task(self, **filters: str) -> TaskInternal | None:
        return self._one(
            _parse_task_row,
            "GET",
            "/tasks",
            params={"select": _TASK_INTERNAL_SELECT, "is_active": "eq.true", **filters},
        )

    def get_task_by_slug(self, slug: str) -> TaskInternal | None:
        return self._task(slug=f"eq.{slug}")

    def get_task_by_id(self, task_id: UUID) -> TaskInternal | None:
        return self._task(id=f"eq.{task_id}")

    def create_attempt(self, *, user_id: UUID, task_id: UUID) -> AttemptResponse:
        attempt = self._one(
            AttemptResponse.model_validate,
            "POST",
            "/attempts",
            json_body={"user_id": str(user_id), "task_id": str(task_id), "status": "in_progress"},
            extra_headers={"Prefer": "return=representation"},
        )
        if attempt is None:
            raise ExternalServiceError()
        return attempt

    def list_attempts_for_user(
        self, *, user_id: UUID, include_hints: bool = False
    ) -> list[AttemptResponse]:
        params = {"user_id": f"eq.{user_id}", "order": "created_at.desc,id.desc"}
        if include_hints:
            params["select"] = f"*,unlocked_hints:hint_logs({_HINT_FIELDS})"
            params["unlocked_hints.user_id"] = f"eq.{user_id}"
            return self._rows(_parse_attempt_with_hints, "GET", "/attempts", params=params)
        return self._rows(AttemptResponse.model_validate, "GET", "/attempts", params=params)

    def get_attempt_for_user(self, *, attempt_id: UUID, user_id: UUID) -> AttemptResponse | None:
        return self._one(
            AttemptResponse.model_validate,
            "GET",
            "/attempts",
            params={"id": f"eq.{attempt_id}", "user_id": f"eq.{user_id}"},
        )

    def get_attempt_with_hints(self, *, attempt_id: UUID, user_id: UUID) -> AttemptWithHints | None:
        return self._one(
            _parse_attempt_with_hints,
            "GET",
            "/attempts",
            params={
                "select": f"*,unlocked_hints:hint_logs({_HINT_FIELDS})",
                "id": f"eq.{attempt_id}",
                "user_id": f"eq.{user_id}",
                "unlocked_hints.user_id": f"eq.{user_id}",
            },
        )

    def update_code_submission(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        status: AttemptStatus,
        code_submitted: str,
        test_output_json: dict[str, Any],
        tests_passed: bool,
        completed_at: datetime | None,
    ) -> AttemptResponse | None:
        return self._one(
            AttemptResponse.model_validate,
            "POST",
            "/rpc/save_submission",
            json_body={
                "p_attempt_id": str(attempt_id),
                "p_user_id": str(user_id),
                "p_status": status,
                "p_code": code_submitted,
                "p_output": test_output_json,
                "p_passed": tests_passed,
                "p_completed_at": completed_at.isoformat() if completed_at else None,
            },
        )

    def update_explanation(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        explanation_text: str,
        explanation_feedback_json: dict[str, Any],
    ) -> AttemptResponse | None:
        return self._one(
            AttemptResponse.model_validate,
            "PATCH",
            "/attempts",
            params={"id": f"eq.{attempt_id}", "user_id": f"eq.{user_id}"},
            json_body={
                "explanation_text": explanation_text,
                "explanation_feedback_json": explanation_feedback_json,
            },
            extra_headers={"Prefer": "return=representation"},
        )

    def update_spot_evaluation(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        status: AttemptStatus,
        selected_line: int,
        selected_option_id: str,
        explanation_text: str | None,
        test_output_json: dict[str, Any],
        tests_passed: bool,
        completed_at: datetime,
    ) -> AttemptResponse | None:
        return self._one(
            AttemptResponse.model_validate,
            "POST",
            "/rpc/save_submission",
            json_body={
                "p_attempt_id": str(attempt_id),
                "p_user_id": str(user_id),
                "p_status": status,
                "p_code": None,
                "p_line": selected_line,
                "p_option": selected_option_id,
                "p_explanation": explanation_text,
                "p_output": test_output_json,
                "p_passed": tests_passed,
                "p_completed_at": completed_at.isoformat(),
            },
        )

    def record_hint_log(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        hint_level: int,
        hint_text: str,
        hint_source: HintSource,
    ) -> HintResponse:
        hint = self._one(
            HintResponse.model_validate,
            "POST",
            "/rpc/release_hint",
            json_body={
                "p_attempt_id": str(attempt_id),
                "p_user_id": str(user_id),
                "p_level": hint_level,
                "p_text": hint_text,
                "p_source": hint_source,
            },
        )
        if hint is None:
            raise ExternalServiceError()
        return hint

    def get_proof_by_pair(
        self, *, user_id: UUID, baseline_attempt_id: UUID, variant_attempt_id: UUID
    ) -> StoredProof | None:
        return self._one(
            StoredProof.model_validate,
            "GET",
            "/proof_records",
            params={
                "select": f"{_PROOF_FIELDS},evidence_snapshot",
                "user_id": f"eq.{user_id}",
                "baseline_attempt_id": f"eq.{baseline_attempt_id}",
                "variant_attempt_id": f"eq.{variant_attempt_id}",
                "legacy_duplicate": "eq.false",
            },
        )

    def create_proof_record(
        self,
        *,
        user_id: UUID,
        concept_tag: str,
        baseline_attempt_id: UUID,
        variant_attempt_id: UUID,
        share_slug: str,
        evidence_snapshot: ProofEvidence,
    ) -> StoredProof:
        try:
            proof = self._one(
                StoredProof.model_validate,
                "POST",
                "/proof_records",
                params={"select": f"{_PROOF_FIELDS},evidence_snapshot"},
                json_body={
                    "user_id": str(user_id),
                    "concept_tag": concept_tag,
                    "baseline_attempt_id": str(baseline_attempt_id),
                    "variant_attempt_id": str(variant_attempt_id),
                    "share_slug": share_slug,
                    "is_public": False,
                    "evidence_snapshot": evidence_snapshot.model_dump(mode="json"),
                },
                extra_headers={"Prefer": "return=representation"},
            )
        except ConflictError:
            # Concurrent creates race on the unique index. Return the winner unchanged.
            proof = self.get_proof_by_pair(
                user_id=user_id,
                baseline_attempt_id=baseline_attempt_id,
                variant_attempt_id=variant_attempt_id,
            )
            if proof is None:
                raise
        if proof is None:
            raise ExternalServiceError()
        return proof

    def list_proof_records_for_user(self, *, user_id: UUID) -> list[ProofRecord]:
        return self._rows(
            ProofRecord.model_validate,
            "GET",
            "/proof_records",
            params={
                "select": _PROOF_FIELDS,
                "user_id": f"eq.{user_id}",
                "order": "created_at.desc,id.desc",
            },
        )

    def get_proof_record_for_user(self, *, proof_id: UUID, user_id: UUID) -> ProofRecord | None:
        return self._one(
            ProofRecord.model_validate,
            "GET",
            "/proof_records",
            params={"select": _PROOF_FIELDS, "id": f"eq.{proof_id}", "user_id": f"eq.{user_id}"},
        )

    def update_proof_visibility(
        self, *, proof_id: UUID, user_id: UUID, is_public: bool
    ) -> ProofRecord | None:
        return self._one(
            ProofRecord.model_validate,
            "PATCH",
            "/proof_records",
            params={"select": _PROOF_FIELDS, "id": f"eq.{proof_id}", "user_id": f"eq.{user_id}"},
            json_body={"is_public": is_public},
            extra_headers={"Prefer": "return=representation"},
        )

    def get_public_proof_by_slug(self, *, share_slug: str) -> StoredProof | None:
        return self._one(
            StoredProof.model_validate,
            "GET",
            "/proof_records",
            params={
                "select": f"{_PROOF_FIELDS},evidence_snapshot",
                "share_slug": f"eq.{share_slug}",
                "is_public": "eq.true",
            },
        )
