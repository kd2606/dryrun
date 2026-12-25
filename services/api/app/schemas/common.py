from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

MAX_CODE_SUBMITTED_LENGTH = 20_000
MAX_CODE_SUBMITTED_BYTES = 32_768
MAX_EXPLANATION_LENGTH = 2_000
MAX_OPTION_ID_LENGTH = 80
MAX_LINE_NUMBER = 10_000

SLUG_PATTERN = r"^[a-z0-9]+(?:-[a-z0-9]+)*$"

Stack = Literal["node-sql", "java-sql"]
TaskMode = Literal["workbench", "spot-the-bug"]
Difficulty = Literal["easy", "medium", "hard"]
AttemptStatus = Literal["in_progress", "passed", "failed"]
HintLevel = Literal[1, 2, 3]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)


class HealthResponse(StrictModel):
    status: Literal["ok"] = "ok"
    env: str = Field(min_length=1)


class ApiErrorBody(StrictModel):
    code: str = Field(min_length=1)
    message: str = Field(min_length=1)
    details: Any | None = None


class ApiErrorEnvelope(StrictModel):
    error: ApiErrorBody
