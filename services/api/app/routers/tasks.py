from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Path, Query, Request

from app.core.errors import NotFoundError
from app.repositories.task_store import TaskStore
from app.schemas.common import SLUG_PATTERN, Stack, TaskMode
from app.schemas.tasks import TaskListResponse, TaskPublic

router = APIRouter(prefix="/v1/tasks", tags=["tasks"])


@router.get("", response_model=TaskListResponse)
def list_tasks(
    request: Request,
    mode: Annotated[TaskMode | None, Query()] = None,
    stack: Annotated[Stack | None, Query()] = None,
) -> TaskListResponse:
    store: TaskStore = request.app.state.task_store
    tasks = store.list_active_tasks(mode=mode, stack=stack)
    return TaskListResponse(tasks=[task.to_public() for task in tasks])


@router.get("/{slug}", response_model=TaskPublic)
def get_task(
    request: Request,
    slug: Annotated[str, Path(min_length=1, max_length=120, pattern=SLUG_PATTERN)],
) -> TaskPublic:
    store: TaskStore = request.app.state.task_store
    task = store.get_task_by_slug(slug)
    if task is None:
        raise NotFoundError("Task not found.", code="TASK_NOT_FOUND")
    return task.to_public()
