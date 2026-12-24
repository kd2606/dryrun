from __future__ import annotations

import logging
import threading
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Protocol
from uuid import UUID, uuid4

import httpx

from app.core.errors import ConflictError, ExternalServiceError
from app.repositories.seed_data import TaskInternal, build_seed_tasks
from app.schemas.attempts import AttemptResponse
from app.schemas.common import AttemptStatus, Stack, TaskMode
from app.schemas.tasks import SpotOption

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class HintLogRecord:
    id: UUID
    attempt_id: UUID
    user_id: UUID
    hint_level: int
    requested_at: datetime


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

    def get_attempt_for_user(
        self, *, attempt_id: UUID, user_id: UUID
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

    def get_hint_logs_for_attempt(
        self, *, attempt_id: UUID, user_id: UUID
    ) -> list[HintLogRecord]: ...

    def record_hint_log(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        hint_level: int,
        new_hints_used_count: int,
    ) -> HintLogRecord: ...


class InMemoryTaskStore:
    """Thread-safe in-memory repository seeded for unit tests."""

    def __init__(self, tasks: tuple[TaskInternal, ...] | None = None) -> None:
        seed = tasks if tasks is not None else build_seed_tasks()
        self._lock = threading.Lock()
        self._tasks_by_id: dict[UUID, TaskInternal] = {t.id: t for t in seed}
        self._tasks_by_slug: dict[str, TaskInternal] = {t.slug: t for t in seed}
        self._attempts: dict[UUID, AttemptResponse] = {}
        self._hint_logs: dict[tuple[UUID, int], HintLogRecord] = {}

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
        now = datetime.now(timezone.utc)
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

    def get_attempt_for_user(
        self, *, attempt_id: UUID, user_id: UUID
    ) -> AttemptResponse | None:
        with self._lock:
            attempt = self._attempts.get(attempt_id)
            if attempt is None or attempt.user_id != user_id:
                return None
            return attempt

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
            existing = self._attempts.get(attempt_id)
            if existing is None or existing.user_id != user_id:
                return None
            updated = existing.model_copy(
                update={
                    "status": status,
                    "selected_line": selected_line,
                    "selected_option_id": selected_option_id,
                    "explanation_text": explanation_text,
                    "test_output_json": test_output_json,
                    "tests_passed": tests_passed,
                    "completed_at": completed_at,
                    "updated_at": completed_at,
                }
            )
            self._attempts[attempt_id] = updated
            return updated

    def get_hint_logs_for_attempt(
        self, *, attempt_id: UUID, user_id: UUID
    ) -> list[HintLogRecord]:
        with self._lock:
            logs = [
                record
                for (att_id, _level), record in self._hint_logs.items()
                if att_id == attempt_id and record.user_id == user_id
            ]
        return sorted(logs, key=lambda r: r.hint_level)

    def record_hint_log(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        hint_level: int,
        new_hints_used_count: int,
    ) -> HintLogRecord:
        now = datetime.now(timezone.utc)
        key = (attempt_id, hint_level)
        with self._lock:
            if key in self._hint_logs:
                raise ConflictError(
                    "Hint level has already been logged for this attempt.",
                    code="HINT_ALREADY_LOGGED",
                )
            existing_attempt = self._attempts.get(attempt_id)
            if existing_attempt is None or existing_attempt.user_id != user_id:
                raise ConflictError("Attempt not accessible.", code="ATTEMPT_NOT_FOUND")
            record = HintLogRecord(
                id=uuid4(),
                attempt_id=attempt_id,
                user_id=user_id,
                hint_level=hint_level,
                requested_at=now,
            )
            self._hint_logs[key] = record
            self._attempts[attempt_id] = existing_attempt.model_copy(
                update={
                    "hints_used_count": max(existing_attempt.hints_used_count, new_hints_used_count),
                    "updated_at": now,
                }
            )
            return record


_TASK_INTERNAL_SELECT = (
    "id,slug,title,stack,mode,concept_tag,difficulty,scenario_md,starter_code,"
    "test_code,spot_bug_line,spot_options_json,spot_correct_option_id,"
    "hints_json,variant_of_task_id,is_active,created_at"
)


def _parse_task_row(row: dict[str, Any]) -> TaskInternal:
    raw_options = row.get("spot_options_json")
    spot_options = (
        tuple(SpotOption.model_validate(opt) for opt in raw_options)
        if isinstance(raw_options, list)
        else None
    )
    raw_hints = row.get("hints_json")
    if not isinstance(raw_hints, list) or len(raw_hints) != 3 or not all(isinstance(h, str) for h in raw_hints):
        raise ExternalServiceError("Stored task hints metadata is invalid.")
    raw_variant = row.get("variant_of_task_id")
    return TaskInternal(
        id=UUID(str(row["id"])),
        slug=str(row["slug"]),
        title=str(row["title"]),
        stack=row["stack"],
        mode=row["mode"],
        concept_tag=str(row["concept_tag"]),
        difficulty=row["difficulty"],
        scenario_md=str(row["scenario_md"]),
        starter_code=str(row["starter_code"]),
        test_code=str(row["test_code"]),
        spot_bug_line=int(row["spot_bug_line"]) if row.get("spot_bug_line") is not None else None,
        spot_options_json=spot_options,
        spot_correct_option_id=(
            str(row["spot_correct_option_id"])
            if row.get("spot_correct_option_id") is not None
            else None
        ),
        hints_json=(raw_hints[0], raw_hints[1], raw_hints[2]),
        variant_of_task_id=UUID(str(raw_variant)) if raw_variant is not None else None,
        is_active=bool(row["is_active"]),
        created_at=datetime.fromisoformat(str(row["created_at"]).replace("Z", "+00:00")),
    )


def _parse_hint_log_row(row: dict[str, Any]) -> HintLogRecord:
    return HintLogRecord(
        id=UUID(str(row["id"])),
        attempt_id=UUID(str(row["attempt_id"])),
        user_id=UUID(str(row["user_id"])),
        hint_level=int(row["hint_level"]),
        requested_at=datetime.fromisoformat(str(row["requested_at"]).replace("Z", "+00:00")),
    )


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
            logger.error(
                "Supabase PostgREST error %s on %s %s", response.status_code, method, path
            )
            raise ExternalServiceError()
        return response

    def list_active_tasks(
        self,
        *,
        mode: TaskMode | None = None,
        stack: Stack | None = None,
    ) -> list[TaskInternal]:
        params: dict[str, str] = {
            "select": _TASK_INTERNAL_SELECT,
            "is_active": "eq.true",
            "order": "created_at.asc,slug.asc",
        }
        if mode is not None:
            params["mode"] = f"eq.{mode}"
        if stack is not None:
            params["stack"] = f"eq.{stack}"
        rows = self._request("GET", "/tasks", params=params).json()
        if not isinstance(rows, list):
            raise ExternalServiceError()
        return [_parse_task_row(row) for row in rows]

    def get_task_by_slug(self, slug: str) -> TaskInternal | None:
        rows = self._request(
            "GET",
            "/tasks",
            params={
                "select": _TASK_INTERNAL_SELECT,
                "slug": f"eq.{slug}",
                "is_active": "eq.true",
                "limit": "1",
            },
        ).json()
        if not isinstance(rows, list) or not rows:
            return None
        return _parse_task_row(rows[0])

    def get_task_by_id(self, task_id: UUID) -> TaskInternal | None:
        rows = self._request(
            "GET",
            "/tasks",
            params={
                "select": _TASK_INTERNAL_SELECT,
                "id": f"eq.{task_id}",
                "is_active": "eq.true",
                "limit": "1",
            },
        ).json()
        if not isinstance(rows, list) or not rows:
            return None
        return _parse_task_row(rows[0])

    def create_attempt(self, *, user_id: UUID, task_id: UUID) -> AttemptResponse:
        rows = self._request(
            "POST",
            "/attempts",
            json_body={
                "user_id": str(user_id),
                "task_id": str(task_id),
                "status": "in_progress",
            },
            extra_headers={"Prefer": "return=representation"},
        ).json()
        if not isinstance(rows, list) or not rows:
            raise ExternalServiceError()
        return AttemptResponse.model_validate(rows[0])

    def get_attempt_for_user(
        self, *, attempt_id: UUID, user_id: UUID
    ) -> AttemptResponse | None:
        rows = self._request(
            "GET",
            "/attempts",
            params={
                "select": "*",
                "id": f"eq.{attempt_id}",
                "user_id": f"eq.{user_id}",
                "limit": "1",
            },
        ).json()
        if not isinstance(rows, list) or not rows:
            return None
        return AttemptResponse.model_validate(rows[0])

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
        rows = self._request(
            "PATCH",
            "/attempts",
            params={
                "id": f"eq.{attempt_id}",
                "user_id": f"eq.{user_id}",
            },
            json_body={
                "status": status,
                "selected_line": selected_line,
                "selected_option_id": selected_option_id,
                "explanation_text": explanation_text,
                "test_output_json": test_output_json,
                "tests_passed": tests_passed,
                "completed_at": completed_at.isoformat(),
            },
            extra_headers={"Prefer": "return=representation"},
        ).json()
        if not isinstance(rows, list) or not rows:
            return None
        return AttemptResponse.model_validate(rows[0])

    def get_hint_logs_for_attempt(
        self, *, attempt_id: UUID, user_id: UUID
    ) -> list[HintLogRecord]:
        rows = self._request(
            "GET",
            "/hint_logs",
            params={
                "select": "id,attempt_id,user_id,hint_level,requested_at",
                "attempt_id": f"eq.{attempt_id}",
                "user_id": f"eq.{user_id}",
                "order": "hint_level.asc",
            },
        ).json()
        if not isinstance(rows, list):
            raise ExternalServiceError()
        return [_parse_hint_log_row(row) for row in rows]

    def record_hint_log(
        self,
        *,
        attempt_id: UUID,
        user_id: UUID,
        hint_level: int,
        new_hints_used_count: int,
    ) -> HintLogRecord:
        rows = self._request(
            "POST",
            "/hint_logs",
            json_body={
                "attempt_id": str(attempt_id),
                "user_id": str(user_id),
                "hint_level": hint_level,
            },
            extra_headers={"Prefer": "return=representation"},
        ).json()
        if not isinstance(rows, list) or not rows:
            raise ExternalServiceError()
        self._request(
            "PATCH",
            "/attempts",
            params={
                "id": f"eq.{attempt_id}",
                "user_id": f"eq.{user_id}",
                "hints_used_count": f"lt.{new_hints_used_count}",
            },
            json_body={"hints_used_count": new_hints_used_count},
        )
        return _parse_hint_log_row(rows[0])
