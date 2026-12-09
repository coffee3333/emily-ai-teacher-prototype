"""Domain objects for the final exam: choice questions, choose-and-explain, written tasks."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

QuestionKind = Literal["choice", "choose_explain", "write"]

# Weight of the option in a choose-and-explain question; the explanation is the rest.
OPTION_WEIGHT = 0.4
PASS_PERCENT = 60


@dataclass(frozen=True)
class CheckPoint:
    id: str
    text: str
    skill: int


@dataclass(frozen=True)
class ExamQuestion:
    id: str
    kind: QuestionKind
    prompt: str
    case_text: str = ""
    options: list[str] = field(default_factory=list)
    correct: int | None = None          # never sent before grading
    explanation: str = ""               # quiz feedback, shown after grading
    checklist: list[CheckPoint] = field(default_factory=list)  # shown after grading

    @property
    def open_weight(self) -> float:
        """Share of the points that depends on the written answer."""
        return {"choice": 0.0, "choose_explain": 1 - OPTION_WEIGHT, "write": 1.0}[self.kind]


@dataclass(frozen=True)
class ExamAnswer:
    id: str
    choice: int | None = None
    text: str = ""


@dataclass
class ItemResult:
    question: ExamQuestion
    chosen: int | None
    chosen_correct: bool | None
    points: float                       # earned so far, 0..1
    met: list[str] | None = None        # None = not graded by AI, learner checks it
    feedback: str = ""


@dataclass
class ExamResult:
    items: list[ItemResult]
    summary: str
    mood: str
    graded_by: Literal["ai", "self"]

    @property
    def score(self) -> int | None:
        """Percent, or None while some written answers still wait for the learner's own check."""
        if any(i.met is None and i.question.open_weight for i in self.items):
            return None
        return round(100 * sum(i.points for i in self.items) / len(self.items))
