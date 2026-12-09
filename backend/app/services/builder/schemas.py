"""The builder's draft (Deck) and what Claude returns in each chat step."""
from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.lesson_content import Badge, Cue, PhraseMood
from app.services.builder.scene import clean_scene

SlideKind = Literal["explain", "choice", "open"]


class Brief(BaseModel):
    """What the lesson is about (learned in the first chat turns)."""

    model_config = ConfigDict(extra="forbid")

    topic: str = Field(min_length=3, max_length=500)
    learners: str = Field(default="Young adults at a Liberating Education center, with little digital experience",
                          max_length=300)
    country: str = Field(default="Kenya", max_length=60)
    minutes: int = Field(default=20, ge=5, le=90)
    notes: str = Field(default="", max_length=2000)


class BriefDraft(BaseModel):
    """What Emily has learned so far in the intake chat; empty fields are still unknown."""

    model_config = ConfigDict(extra="forbid")

    topic: str = Field(default="", description="What the lesson teaches, in the teacher's words, made precise.")
    learners: str = Field(default="", description="Who the learners are and what they already know.")
    country: str = Field(default="", description="Country or place the examples should come from.")
    minutes: int = Field(default=0, description="Lesson length in minutes, 0 if not discussed.")
    notes: str = Field(default="", description="Anything else the teacher asked for (tools, tone, language, must-haves).")

    def to_brief(self) -> Brief:
        defaults = Brief(topic=self.topic or "A short digital-skills lesson")
        return Brief(topic=defaults.topic, learners=self.learners or defaults.learners,
                     country=self.country or defaults.country,
                     minutes=min(90, max(5, self.minutes)) if self.minutes else defaults.minutes,
                     notes=self.notes[:2000])


class IntakeTurn(BaseModel):
    """One turn of the intake chat: Emily's next words and what she knows about the lesson."""

    model_config = ConfigDict(extra="forbid")

    reply: str = Field(description="What Emily says next: one short question, or a confirmation that she will plan.")
    brief: BriefDraft
    ready: bool = Field(description="True when Emily knows enough to plan the lesson (see the rules).")


# Slides ---------------------------------------------------------------------

class ExplainContent(BaseModel):
    """Emily explains one idea; the learner reads the board and listens."""

    model_config = ConfigDict(extra="forbid")

    type: Literal["explain"] = "explain"
    title: str
    body: str = Field(description="What the learner reads, 40 to 120 words, **bold** for key words.")
    say: str = Field(description="What Emily says aloud, at most 550 characters, spoken style, no markdown.")
    cues: list[Cue] = Field(default_factory=list)
    moods: list[PhraseMood] = Field(default_factory=list)


class ExplainSlide(ExplainContent):
    """An explain slide in the deck: Claude's content plus an optional animation made in its own step."""

    scene: str | None = Field(default=None, description="HTML/CSS animation on the board; made by the app only.")
    scene_note: str = Field(default="", description="What the animation shows, one sentence.")

    @field_validator("scene")
    @classmethod
    def _clean_scene(cls, value: str | None) -> str | None:
        return clean_scene(value)


class SceneOut(BaseModel):
    """Claude's animation for one explain slide."""

    model_config = ConfigDict(extra="forbid")

    note: str = Field(description="One short sentence: what the animation shows (also the alt text).")
    html: str = Field(description="The animation: HTML + CSS only, usually one inline <svg> with a <style>.")


class ChoiceSlide(BaseModel):
    """A question with 2 to 4 options and one right answer."""

    model_config = ConfigDict(extra="forbid")

    type: Literal["choice"] = "choice"
    question: str
    options: list[str] = Field(description="2 to 4 options; the right one FIRST (the player shuffles them).")
    correct: int = Field(default=0, description="Index of the right option, normally 0.")
    explain: str = Field(description="One or two sentences Emily says after the answer: why the right one is right.")

    @model_validator(mode="after")
    def _check(self) -> ChoiceSlide:
        if not 2 <= len(self.options) <= 4:
            raise ValueError("A choice question needs 2 to 4 options.")
        if not 0 <= self.correct < len(self.options):
            raise ValueError("correct must point to one of the options.")
        return self


class OpenSlide(BaseModel):
    """A question the learner answers in their own words."""

    model_config = ConfigDict(extra="forbid")

    type: Literal["open"] = "open"
    question: str
    answer: str = Field(description="A good model answer in 1 to 3 sentences, shown after the learner answers.")
    keywords: list[str] = Field(description="2 to 4 short words or phrases a good answer contains; each also "
                                            "appears in `answer`.")


Slide = Annotated[ExplainSlide | ChoiceSlide | OpenSlide, Field(discriminator="type")]


class DeckItem(BaseModel):
    """One planned slide; `slide` is filled when Emily has made it."""

    model_config = ConfigDict(extra="forbid")

    kind: SlideKind
    title: str = Field(description="Short title of the slide, max 8 words.")
    about: str = Field(description="What this slide does, one sentence.")
    slide: Slide | None = None

    @model_validator(mode="after")
    def _same_kind(self) -> DeckItem:
        if self.slide is not None and self.slide.type != self.kind:
            raise ValueError(f"The slide is a {self.slide.type} slide but the plan says {self.kind}.")
        return self


ResourceKind = Literal["video", "article", "book", "course"]
GAME_SECONDS = (10, 20, 30)


class Resource(BaseModel):
    """A video, text or course for learners who want more; found by web search and checked by the app."""

    model_config = ConfigDict(extra="forbid")

    kind: ResourceKind
    title: str = Field(max_length=200)
    url: str = Field(max_length=1000)
    source: str = Field(default="", max_length=100, description="The site, e.g. youtube.com.")
    why: str = Field(default="", max_length=300, description="One sentence: why this helps the learner.")
    minutes: int | None = Field(default=None, ge=1, le=600)

    @field_validator("url")
    @classmethod
    def _https(cls, value: str) -> str:
        if not value.startswith("https://"):
            raise ValueError("Resource links must start with https://")
        return value


class GameQuestion(BaseModel):
    """One question of the quiz game (short enough for big answer tiles on a phone)."""

    model_config = ConfigDict(extra="forbid")

    q: str = Field(max_length=120, description="The question, at most 120 characters.")
    options: list[str] = Field(description="2 to 4 answers, each at most 75 characters; the right one FIRST.")
    fb: str = Field(default="", max_length=300, description="One sentence Emily says after: why the right one is right.")
    seconds: int = Field(default=20, description="Time limit: 10, 20 or 30 seconds.")

    @model_validator(mode="after")
    def _check(self) -> GameQuestion:
        if not 2 <= len(self.options) <= 4:
            raise ValueError("A game question needs 2 to 4 answers.")
        if any(not o.strip() or len(o) > 75 for o in self.options):
            raise ValueError("Game answers must be 1 to 75 characters.")
        if len({o.strip().lower() for o in self.options}) != len(self.options):
            raise ValueError("Game answers must be different.")
        if self.seconds not in GAME_SECONDS:
            self.seconds = min(GAME_SECONDS, key=lambda s: abs(s - self.seconds))
        return self


class Deck(BaseModel):
    """The builder's draft: the plan of the lesson and the slides made so far."""

    model_config = ConfigDict(extra="forbid")

    title: str
    goal: str = Field(description="'By the end of this lesson, you can ...'")
    items: list[DeckItem]
    resources: list[Resource] = Field(default_factory=list, description="Made by the app (web search).")
    game: list[GameQuestion] = Field(default_factory=list, description="The quiz game at the end, 0 to 10 questions.")
    game_intro: str = Field(default="", max_length=400, description="What Emily says before the game.")

    @model_validator(mode="after")
    def _check(self) -> Deck:
        if not 1 <= len(self.items) <= 20:
            raise ValueError("A lesson has 1 to 20 slides.")
        if self.items[0].kind != "explain":
            raise ValueError("The first slide must be an explain slide.")
        if len(self.resources) > 6:
            raise ValueError("A lesson has at most 6 resources.")
        if len(self.game) > 10:
            raise ValueError("The quiz game has at most 10 questions.")
        return self

    def next_missing(self) -> int | None:
        return next((i for i, item in enumerate(self.items) if item.slide is None), None)


# What Claude returns ----------------------------------------------------------

class PlanItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: SlideKind
    title: str
    about: str


class DeckPlan(BaseModel):
    """The list of slides Emily proposes before she makes them."""

    model_config = ConfigDict(extra="forbid")

    title: str
    goal: str
    items: list[PlanItem]


class LessonWrap(BaseModel):
    """The end of the lesson, written when the teacher presses Done."""

    model_config = ConfigDict(extra="forbid")

    summary: str = Field(description="Two sentences: what the learner can do after the lesson.")
    badge: Badge
    takeaways: list[str] = Field(description="3 to 5 short sentences the learner must remember.")


class ResourceChoice(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: str = Field(description="Copied exactly from the candidate list.")
    kind: ResourceKind
    title: str = Field(description="Short, clear title for learners (max 12 words).")
    why: str = Field(description="One sentence in plain English: what the learner gets from it.")
    minutes: int = Field(default=0, description="About how long it takes to watch or read; 0 if unknown.")


class ResourcePick(BaseModel):
    """Claude's choice among the search results."""

    model_config = ConfigDict(extra="forbid")

    items: list[ResourceChoice] = Field(description="3 to 6 of the best candidates, best first.")


class GameSet(BaseModel):
    """Claude's quiz game for the lesson."""

    model_config = ConfigDict(extra="forbid")

    intro: str = Field(description="One or two spoken sentences inviting the learner to play (no markdown).")
    questions: list[GameQuestion] = Field(description="6 to 8 questions in lesson order.")


class EditOp(BaseModel):
    model_config = ConfigDict(extra="forbid")

    op: Literal["replace", "add", "remove"]
    path: str = Field(description="JSON Pointer into the deck, e.g. /items/2/slide/say or /items/3")
    value_json: str = Field(default="", description="The new value as JSON text (empty for remove).")


class ChatTurn(BaseModel):
    """Emily's answer to one teacher message while the slides are planned and made."""

    model_config = ConfigDict(extra="forbid")

    action: Literal["edit", "next", "all", "remake", "scene", "resources", "game", "finish", "question"] = Field(
        description=(
        "edit: only apply `changes`. next: apply `changes`, then make the next slide that is not made yet. "
        "all: apply `changes`, then make every slide that is not made yet. remake: apply `changes`, then make "
        "slide `target` again from scratch. scene: make (or make again) the animation of explain slide `target`. "
        "resources: search the web for videos and reading for learners. game: write (or write again) the quiz "
        "game. finish: the teacher is done and wants the lesson saved. question: only answer, no changes."))
    target: int | None = Field(default=None, description="0-based slide index for remake and scene.")
    reply: str = Field(description="One to three short sentences to the teacher, in the teacher's language.")
    changes: list[EditOp] = Field(default_factory=list)
