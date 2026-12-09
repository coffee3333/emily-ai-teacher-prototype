from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class SynthesizeRequest(BaseModel):
    text: str = Field(min_length=1, max_length=600)
    voice: str | None = Field(default=None, pattern=r"^[a-z]{2}_[a-z]+$")
    speed: float | None = Field(default=None, ge=0.5, le=2.0)


class SynthesizeResponse(BaseModel):
    audio_base64: str
    audio_mime: str = "audio/mpeg"
    alignment: dict[str, list[Any]]
    duration: float


class TranscribeResponse(BaseModel):
    text: str
