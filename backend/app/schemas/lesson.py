from __future__ import annotations

from typing import Any

from pydantic import BaseModel

AudioLinks = dict[str, dict[str, dict[str, str]]]  # voice -> script -> {audio, alignment}


class LessonSummary(BaseModel):
    id: str
    label: str
    title: str
    course_id: str
    course_title: str
    module_title: str
    summary: str = ""


class LessonDetail(LessonSummary):
    content: dict[str, Any]
    audio: AudioLinks
    reactions: AudioLinks
