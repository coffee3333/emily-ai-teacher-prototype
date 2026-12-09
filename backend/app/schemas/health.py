from __future__ import annotations

from pydantic import BaseModel


class HealthResponse(BaseModel):
    status: str
    tts: bool
    stt: str
    ai: bool
    voices: list[str]
