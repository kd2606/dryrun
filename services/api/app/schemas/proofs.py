from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import Field

from app.schemas.common import SLUG_PATTERN, StrictModel


class ProofRecord(StrictModel):
    id: UUID
    user_id: UUID
    concept_tag: str = Field(min_length=1, max_length=80)
    baseline_attempt_id: UUID
    variant_attempt_id: UUID
    share_slug: str = Field(min_length=1, max_length=120, pattern=SLUG_PATTERN)
    is_public: bool
    created_at: datetime
