from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class SessionOut(BaseModel):
    id: str
    phase: str
    brief: dict[str, Any]
    chat: list[dict[str, Any]]
    draft: dict[str, Any] | None
    findings: list[dict[str, Any]]
    lesson_id: str | None
    created_at: datetime
    updated_at: datetime


class ChatIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    focus: int | None = Field(default=None, ge=0, le=19)


class DraftPatchIn(BaseModel):
    ops: list[dict[str, Any]] = Field(min_length=1)


class JobOut(BaseModel):
    id: str
    kind: str
    status: str
    error: str | None
    result: dict[str, Any] | None
    session_id: str | None
    lesson_id: str | None
    created_at: datetime
    finished_at: datetime | None
