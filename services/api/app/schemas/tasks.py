from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import Field

from app.schemas.common import Difficulty, SLUG_PATTERN, Stack, StrictModel, TaskMode


class SpotOption(StrictModel):
    id: str = Field(min_length=1, max_length=80)
    label: str = Field(min_length=1, max_length=500)


class TaskPublic(StrictModel):
    """Public task DTO explicitly excluding test_code, spot_bug_line, spot_correct_option_id, and hints_json."""

    id: UUID
    slug: str = Field(min_length=1, max_length=120, pattern=SLUG_PATTERN)
    title: str = Field(min_length=1, max_length=200)
    stack: Stack
    mode: TaskMode
    concept_tag: str = Field(min_length=1, max_length=80)
    difficulty: Difficulty
    scenario_md: str = Field(min_length=1)
    starter_code: str = Field(min_length=1)
    spot_options_json: list[SpotOption] | None = None
    variant_of_task_id: UUID | None = None
    is_active: bool
    created_at: datetime


class TaskListResponse(StrictModel):
    tasks: list[TaskPublic]
