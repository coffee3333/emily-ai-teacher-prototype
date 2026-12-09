from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class ExamQuestionOut(BaseModel):
    """A question as the learner sees it: no right option, no checklist."""

    id: str
    kind: Literal["choice", "choose_explain", "write"]
    prompt: str
    case_text: str
    options: list[str]


class ExamOut(BaseModel):
    seed: int
    pass_percent: int
    questions: list[ExamQuestionOut]


class ExamAnswerIn(BaseModel):
    id: str = Field(max_length=40)
    choice: int | None = Field(default=None, ge=0, le=9)
    text: str = Field(default="", max_length=1500)


class GradeRequest(BaseModel):
    seed: int = Field(ge=0, le=1_000_000)
    answers: list[ExamAnswerIn] = Field(min_length=1, max_length=10)


class CheckPointOut(BaseModel):
    id: str
    text: str
    skill: int


class ItemResultOut(BaseModel):
    id: str
    kind: str
    chosen: int | None
    correct_option: int | None
    chosen_correct: bool | None
    checklist: list[CheckPointOut]
    met: list[str] | None = Field(description="None: not graded by AI, the learner checks it.")
    open_weight: float
    points: float
    feedback: str


class GradeResponse(BaseModel):
    graded_by: Literal["ai", "self"]
    summary: str
    mood: str
    score: int | None
    passed: bool | None
    pass_percent: int
    items: list[ItemResultOut]
