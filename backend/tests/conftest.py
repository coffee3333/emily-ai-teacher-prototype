"""Shared test setup: real lesson data, a fake Claude (no API calls, no cost), in-memory SQLite."""
from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.clients.claude_client import ExamGradeOutput, TutorTurnOutput
from app.core.config import Settings
from app.core.dependencies import build_container
from app.main import create_app
from app.schemas.lesson_content import Badge
from app.services.builder.schemas import (
    Brief,
    BriefDraft,
    ChatTurn,
    ChoiceSlide,
    Deck,
    DeckPlan,
    EditOp,
    ExplainSlide,
    GameQuestion,
    GameSet,
    IntakeTurn,
    LessonWrap,
    OpenSlide,
    PlanItem,
    Resource,
    SceneOut,
)

TEST_CODE = "test-code"  # the access code in tests (not a real one)
PILOT = json.loads((Path(__file__).resolve().parents[1] / "data" / "lessons" / "vibe-m1l1.json").read_text())


class FakeClaude:
    """Stands in for ClaudeClient. Records every call; answers with a scripted turn."""

    def __init__(self, configured: bool = True) -> None:
        self.configured = configured
        self.model = "fake"
        self.calls: list[dict] = []
        self.next: TutorTurnOutput | None = TutorTurnOutput(
            reply="A prompt is the message you give the AI. What would you ask it to build?",
            intent="explain",
            mood="Curious",
            asks_back=True,
        )

        self.grade: ExamGradeOutput | None = None  # None = refuse; set per test
        self.grade_calls: list[dict] = []

    def grade_exam(self, rules_and_lesson: str, exam: str) -> ExamGradeOutput | None:
        self.grade_calls.append({"system": rules_and_lesson, "exam": exam})
        return self.grade

    def tutor_turn(self, stable: str, volatile: str, messages: list[dict]) -> TutorTurnOutput | None:
        self.calls.append({"stable": stable, "volatile": volatile, "messages": messages})
        return self.next


class FakeNarration:
    """Stands in for NarrationService so builder tests never load Kokoro or write to data/audio."""

    def __init__(self) -> None:
        self.recorded: list[str] = []

    def record(self, content, voice=None, on_progress=None) -> dict[str, int]:
        self.recorded.append(content["key"])
        return {"recorded": 3, "skipped": 0, "total": 3}


class FakeGenerator:
    """Stands in for LessonGenerator: deterministic slide-by-slide lesson builder without Claude."""

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.last_focus: int | None = None
        self.last_wish: str = ""
        self.next_turn: ChatTurn | None = None
        self.fail_plan: bool = False

    def intake(self, chat: list[dict]) -> IntakeTurn:
        self.calls.append("intake")
        teacher_msgs = [m for m in chat if m.get("role") == "teacher"]
        if len(teacher_msgs) < 2:
            topic = teacher_msgs[0]["text"] if teacher_msgs else ""
            return IntakeTurn(
                reply="Who are your learners, and where are they from?",
                brief=BriefDraft(topic=topic),
                ready=False,
            )
        raw_topic = teacher_msgs[0]["text"].strip() if teacher_msgs else ""
        topic = raw_topic if len(raw_topic) >= 3 else "Price lists for market stalls"
        return IntakeTurn(
            reply="Great, I will propose the slides now.",
            brief=BriefDraft(
                topic=topic,
                learners="Market stall owners",
                country="Kenya",
                minutes=20,
            ),
            ready=True,
        )

    def plan(self, brief: Brief) -> DeckPlan:
        self.calls.append("plan")
        if self.fail_plan:
            from app.services.builder.generator import GenerationError

            raise GenerationError("Emily could not plan this lesson. Try a clearer topic.")
        return DeckPlan(
            title="Price lists for market stalls",
            goal="By the end of this lesson, you can write a clear price list for your stall.",
            items=[
                PlanItem(
                    kind="explain",
                    title="Meet Grace at the market",
                    about="Grace sells fruit in Kisumu and needs clear prices.",
                ),
                PlanItem(
                    kind="explain",
                    title="One item, one clear price",
                    about="Write the unit next to every price.",
                ),
                PlanItem(
                    kind="choice",
                    title="Spot the clearest price line",
                    about="Pick the price line a buyer understands at once.",
                ),
                PlanItem(
                    kind="open",
                    title="Write a line for Grace",
                    about="Write one clear price line in your own words.",
                ),
            ],
        )

    def slide(
        self, brief: Brief, deck: Deck, index: int, wish: str = ""
    ) -> ExplainSlide | ChoiceSlide | OpenSlide:
        item = deck.items[index]
        self.calls.append(f"slide:{index}:{item.kind}")
        self.last_wish = wish
        if item.kind == "explain":
            return ExplainSlide(
                title=item.title,
                body=(
                    f"Grace runs a busy fruit stall in Kisumu. In **{item.title}**, she writes "
                    "every item with its unit and price in Kenyan shillings so customers never have to guess."
                ),
                say=(
                    f"Hello, I am Emily. Today we look at {item.title}. Grace writes clear prices "
                    "with units at her stall in Kisumu so every buyer understands at once."
                ),
                cues=[],
                moods=[],
            )
        if item.kind == "choice":
            return ChoiceSlide(
                question="Which price line tells the buyer everything they need?",
                options=[
                    "Mangoes - 30 KES per piece",
                    "Mangoes - cheap today",
                    "Fruit - ask Grace",
                ],
                correct=0,
                explain="Thirty shillings per piece names the fruit, the price, and the unit.",
            )
        return OpenSlide(
            question="How should Grace write the price for a bunch of bananas?",
            answer="Grace should write bananas with the price in KES and per bunch, like Bananas - 50 KES per bunch.",
            keywords=["bananas", "KES", "bunch"],
        )

    def turn(
        self, deck: Deck, request: str, history: list[dict], focus: int | None = None
    ) -> ChatTurn:
        self.calls.append("turn")
        self.last_focus = focus
        if self.next_turn is not None:
            out, self.next_turn = self.next_turn, None
            return out
        cmd = request.strip().lower()
        if cmd in ("go", "next"):
            return ChatTurn(action="next", reply="Let me make the next slide.")
        if cmd == "all":
            return ChatTurn(action="all", reply="I will make all remaining slides now.")
        if cmd == "remake 3 open":
            return ChatTurn(
                action="remake",
                target=2,
                reply="I will turn slide 3 into an open question.",
                changes=[
                    EditOp(op="replace", path="/items/2/kind", value_json='"open"'),
                    EditOp(op="replace", path="/items/2/slide", value_json="null"),
                ],
            )
        if cmd.startswith("rename"):
            return ChatTurn(
                action="edit",
                reply="I renamed the lesson.",
                changes=[
                    EditOp(op="replace", path="/title", value_json='"Clear prices for Grace"'),
                ],
            )
        if cmd == "done":
            return ChatTurn(action="finish", reply="Saving the lesson and recording my voice...")
        if cmd == "find resources":
            return ChatTurn(action="resources", reply="I will look for videos and reading.")
        if cmd == "make the game":
            return ChatTurn(action="game", reply="I will write the quiz game.")
        return ChatTurn(action="question", reply="This slide explains how clear prices build trust.")

    def scene(self, brief: Brief, deck: Deck, index: int, wish: str = "") -> SceneOut:
        self.calls.append(f"scene:{index}")
        self.last_wish = wish
        return SceneOut(
            note="A price tag appears next to a bunch of bananas.",
            html=('<svg viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg" onload="alert(1)">'
                  '<style>.t{animation:in 2s both}@keyframes in{from{opacity:0}}</style>'
                  '<script>alert(2)</script><rect class="t" width="200" height="80" fill="#FFD700"/>'
                  '<image href="https://evil.example/x.png"/></svg>'),
        )

    def resources(self, brief: Brief, deck: Deck, wish: str = "") -> list[Resource]:
        self.calls.append("resources")
        self.last_wish = wish
        return [
            Resource(kind="video", title="How to price your products", url="https://www.youtube.com/watch?v=abc",
                     source="Teacher Joy", why="A short video on setting fair prices.", minutes=6),
            Resource(kind="article", title="Price lists for small shops", url="https://example.org/prices",
                     source="example.org", why="Easy reading with examples."),
        ]

    def game(self, brief: Brief, deck: Deck, wish: str = "") -> GameSet:
        self.calls.append("game")
        self.last_wish = wish
        return GameSet(
            intro="Time for the quiz game! Answer fast to win points.",
            questions=[
                GameQuestion(q=f"Question {n}: what goes next to every price?",
                             options=["The unit", "A smile", "The date", "Your name"],
                             fb="The unit tells the buyer what the price is for.", seconds=20)
                for n in range(1, 7)
            ],
        )

    def wrap(self, deck: Deck) -> LessonWrap:
        self.calls.append("wrap")
        return LessonWrap(
            summary="You can now write clear price lines with units so every buyer understands your stall prices.",
            badge=Badge(
                title="Mission complete: Clear stall price list",
                say="Well done! You helped Grace write a clear price list with units for her stall in Kisumu.",
            ),
            takeaways=[
                "Name each item clearly on its own line.",
                "Always write the unit next to the price, such as per piece or per bunch.",
                "Keep prices easy to read at a glance.",
            ],
        )


@pytest.fixture
def settings() -> Settings:
    return Settings(load_speech_on_startup=False, _env_file=None, ANTHROPIC_API_KEY=None, access_code=TEST_CODE)


@pytest.fixture
def fake_claude() -> FakeClaude:
    return FakeClaude()


@pytest.fixture
def fake_generator() -> FakeGenerator:
    return FakeGenerator()


@pytest.fixture
def fake_narration() -> FakeNarration:
    return FakeNarration()


@pytest.fixture
def container(
    settings: Settings,
    fake_claude: FakeClaude,
    fake_generator: FakeGenerator,
    fake_narration: FakeNarration,
):
    c = build_container(
        settings,
        claude=fake_claude,
        db_path=":memory:",
        database_url="sqlite://",
        generator=fake_generator,
        narration=fake_narration,
        inline_jobs=True,
    )
    yield c
    c.conversations.close()


@pytest.fixture
def client(settings: Settings, container) -> Iterator[TestClient]:
    """An unlocked browser: the access code was entered once (tests/api/test_access.py covers the lock)."""
    with TestClient(create_app(settings, container)) as tc:
        assert tc.post("/api/v1/auth/unlock", json={"code": TEST_CODE}).status_code == 200
        yield tc
