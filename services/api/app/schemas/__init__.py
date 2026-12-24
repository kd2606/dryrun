"""Pydantic v2 request and response schemas mirroring @dryrun/shared."""

from app.schemas.attempts import (
    AttemptCreate,
    AttemptResponse,
    AttemptSubmit,
    SpotAttemptSubmit,
    SpotEvaluationResponse,
)
from app.schemas.common import (
    MAX_CODE_SUBMITTED_LENGTH,
    MAX_EXPLANATION_LENGTH,
    MAX_LINE_NUMBER,
    MAX_OPTION_ID_LENGTH,
    ApiErrorBody,
    ApiErrorEnvelope,
    AttemptStatus,
    Difficulty,
    HealthResponse,
    HintLevel,
    Stack,
    TaskMode,
)
from app.schemas.hints import HintRequest, HintResponse
from app.schemas.proofs import ProofRecord
from app.schemas.tasks import SpotOption, TaskListResponse, TaskPublic

__all__ = [
    "ApiErrorBody",
    "ApiErrorEnvelope",
    "AttemptCreate",
    "AttemptResponse",
    "AttemptStatus",
    "AttemptSubmit",
    "Difficulty",
    "HealthResponse",
    "HintLevel",
    "HintRequest",
    "HintResponse",
    "MAX_CODE_SUBMITTED_LENGTH",
    "MAX_EXPLANATION_LENGTH",
    "MAX_LINE_NUMBER",
    "MAX_OPTION_ID_LENGTH",
    "ProofRecord",
    "SpotAttemptSubmit",
    "SpotEvaluationResponse",
    "SpotOption",
    "Stack",
    "TaskListResponse",
    "TaskMode",
    "TaskPublic",
]
