from __future__ import annotations

from pydantic import BaseModel, Field


class StartSessionRequest(BaseModel):
    lesson_id: str = Field(min_length=1, max_length=80)


class SessionResponse(BaseModel):
    session_id: str
    lesson_id: str


class MessageRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    card_ref: str | None = Field(default=None, pattern=r"^[a-z]+(:[A-Za-z0-9_-]{1,40})?$")
    card_revealed: bool = False
    spoken: bool = True


class MessageResponse(BaseModel):
    reply: str
    intent: str
    mood: str
    asks_back: bool
