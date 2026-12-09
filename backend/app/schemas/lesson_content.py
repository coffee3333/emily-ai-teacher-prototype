"""Pydantic schema and helpers for validating and serializing a lesson content document."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class SlideShow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["point", "example", "compare", "image", "highlight"]
    n: int | None = None
    title: str | None = None
    text: str | None = None
    tone: Literal["good", "bad"] | None = None
    icon: str | None = None


class Cue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    at: str
    mood: str | None = None
    ms: int | None = None
    show: SlideShow | None = None


class PhraseMood(BaseModel):
    model_config = ConfigDict(extra="forbid")

    at: str
    mood: str | None = None
    ms: int | None = None


class Beat(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str
    body: str
    say: str
    cues: list[Cue] | None = None
    moods: list[PhraseMood] | None = None
    scene: str | None = None  # HTML/CSS animation on the board (builder/scene.py)
    sceneNote: str | None = None  # noqa: N815  (player field name)


class Flashcard(BaseModel):
    model_config = ConfigDict(extra="forbid")

    front: str
    options: list[str] | None = None
    correct: int | None = None
    back: str
    keywords: list[str] = Field(default_factory=list)
    afterBeat: int
    keywordsAll: bool | None = None


class CheckPoint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    text: str
    skill: int
    hints: list[str]
    workedStep: str


class PracticeCheckpoint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    kind: Literal["explain", "decide_why", "task", "spot_mistake"]
    title: str
    prompt: str
    caseText: str
    starter: str
    options: list[str]
    correctOption: int | None = None
    checklist: list[CheckPoint]


class QuizQuestion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    q: str
    opts: list[str]
    a: int
    fb: str
    seconds: int | None = None  # time limit in the quiz game (quizMode "game")


class LessonResource(BaseModel):
    """A checked link for learners who want more (video, article, book, course)."""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["video", "article", "book", "course"]
    title: str
    url: str
    source: str = ""
    why: str = ""
    minutes: int | None = None


class Badge(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str
    say: str


class Lab(BaseModel):
    model_config = ConfigDict(extra="forbid")

    file: str
    title: str
    caption: str
    say: str


class LessonContent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    module: str | None = None
    key: str
    title: str
    unit: str | None = None
    minutes: int | None = None
    summary: str | None = None
    level: str | None = None
    goal: str | None = None
    beats: list[Beat]
    flashcards: list[Flashcard] = Field(default_factory=list)
    practice: list[PracticeCheckpoint] = Field(default_factory=list)
    finalPool: list[PracticeCheckpoint] | None = None
    lab: Lab | None = None
    quiz: list[QuizQuestion] = Field(default_factory=list)
    badge: Badge  # the player always ends with the badge card
    takeaways: list[str] = Field(default_factory=list)
    misconceptions: list[str] | None = None
    quizIntro: str | None = None
    quizMode: Literal["game"] | None = None  # "game": the quiz plays as a timed round with points
    resources: list[LessonResource] = Field(default_factory=list)
    resourcesIntro: str | None = None
    finalIntro: str | None = None

    @model_validator(mode="after")
    def _validate_cross_fields(self) -> LessonContent:
        if not self.beats:
            raise ValueError("Lesson must have at least one beat.")

        max_beat = len(self.beats) - 1
        for idx, card in enumerate(self.flashcards):
            if not (0 <= card.afterBeat <= max_beat):
                raise ValueError(
                    f"Flashcard {idx} afterBeat ({card.afterBeat}) must be between 0 and {max_beat}."
                )
            if card.options:
                if card.correct is None or not (0 <= card.correct < len(card.options)):
                    raise ValueError(
                        f"Flashcard {idx} with options must have correct between 0 and {len(card.options) - 1}."
                    )
            elif card.correct is not None:
                raise ValueError(
                    f"Flashcard {idx} defines correct ({card.correct}) without options."
                )

        for idx, item in enumerate(self.quiz):
            if not (0 <= item.a < len(item.opts)):
                raise ValueError(
                    f"Quiz question {idx} answer index ({item.a}) is outside opts range."
                )

        for cp in [*(self.practice or []), *(self.finalPool or [])]:
            if cp.options:
                if cp.correctOption is None or not (0 <= cp.correctOption < len(cp.options)):
                    raise ValueError(
                        f"PracticeCheckpoint {cp.id!r} with options must have correctOption "
                        f"between 0 and {len(cp.options) - 1}."
                    )
            elif cp.correctOption is not None:
                raise ValueError(
                    f"PracticeCheckpoint {cp.id!r} defines correctOption ({cp.correctOption}) without options."
                )

        return self


def validate_lesson(raw: dict[str, Any]) -> LessonContent:
    return LessonContent.model_validate(raw)


def dump_lesson(lesson: LessonContent) -> dict[str, Any]:
    return lesson.model_dump(mode="json", exclude_unset=True)
