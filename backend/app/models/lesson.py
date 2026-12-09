"""Domain objects for lessons. Plain dataclasses: no HTTP, no storage details."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class LessonMeta:
    id: str
    label: str
    course_id: str = ""
    course_title: str = ""
    module_title: str = ""
    status: str = "published"
    version: int = 1


@dataclass(frozen=True)
class Lesson:
    meta: LessonMeta
    content: dict[str, Any]

    @property
    def key(self) -> str:
        return str(self.content.get("key") or self.meta.id)

    @property
    def title(self) -> str:
        return str(self.content.get("title", ""))


@dataclass(frozen=True)
class LessonCard:
    """One card of the player, as far as the tutor needs to know it."""

    ref: str
    kind: str
    title: str
    text: str | None


@dataclass(frozen=True)
class TutorContext:
    """What the tutor may know: the lesson material and the card the learner is on."""

    lesson_id: str
    material: str
    card: LessonCard | None = None
    misconceptions: list[str] = field(default_factory=list)
