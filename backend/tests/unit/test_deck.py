"""Unit tests for Deck schemas, deck_from_plan, and deck_to_lesson."""
from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.schemas.lesson_content import Badge, validate_lesson
from app.services.builder.deck import deck_from_plan, deck_to_lesson, plan_text, slide_text
from app.services.builder.schemas import (
    ChoiceSlide,
    Deck,
    DeckItem,
    DeckPlan,
    ExplainSlide,
    LessonWrap,
    OpenSlide,
    PlanItem,
)


def _explain(title: str = "Meet Grace") -> ExplainSlide:
    return ExplainSlide(
        title=title,
        body="Grace sells mangoes and bananas at her market stall in Kisumu and writes clear prices.",
        say="Hello, I am Emily. Grace sells fruit in Kisumu and writes clear prices for buyers.",
    )


def _choice() -> ChoiceSlide:
    return ChoiceSlide(
        question="Which price line is clearest?",
        options=["Mangoes - 30 KES per piece", "Mangoes - cheap"],
        correct=0,
        explain="Naming the price and unit removes guesswork.",
    )


def _open() -> OpenSlide:
    return OpenSlide(
        question="How should Grace write the banana price?",
        answer="Write Bananas - 50 KES per bunch.",
        keywords=["Bananas", "KES", "bunch"],
    )


def _wrap() -> LessonWrap:
    return LessonWrap(
        summary="You can write clear stall prices with units.",
        badge=Badge(title="Mission complete: Clear prices", say="Great work helping Grace!"),
        takeaways=["Name each item.", "Add the unit.", "Keep prices readable."],
    )


def test_deck_requires_first_item_to_be_explain() -> None:
    with pytest.raises(ValidationError, match="first slide must be an explain slide"):
        Deck(
            title="Bad deck",
            goal="By the end of this lesson, you can test.",
            items=[DeckItem(kind="choice", title="Q1", about="Starts with a question.")],
        )


def test_deck_from_plan_inserts_welcome_when_starting_with_question() -> None:
    plan = DeckPlan(
        title="Quick check first",
        goal="By the end of this lesson, you can price items.",
        items=[
            PlanItem(kind="choice", title="Warm-up question", about="Pick a price line."),
            PlanItem(kind="open", title="Your turn", about="Write a line."),
        ],
    )
    deck = deck_from_plan(plan)
    assert len(deck.items) == 3
    assert deck.items[0].kind == "explain"
    assert deck.items[0].title == "Welcome"
    assert [it.kind for it in deck.items] == ["explain", "choice", "open"]
    assert deck.next_missing() == 0
    assert "1. [Explain] Welcome" in plan_text(deck)


def test_deck_from_plan_keeps_leading_explain_slide() -> None:
    plan = DeckPlan(
        title="Normal plan",
        goal="By the end of this lesson, you can price items.",
        items=[
            PlanItem(kind="explain", title="Intro", about="Meet Grace."),
            PlanItem(kind="open", title="Practice", about="Write a price."),
        ],
    )
    deck = deck_from_plan(plan)
    assert [it.title for it in deck.items] == ["Intro", "Practice"]


def test_deck_to_lesson_maps_beats_after_beat_choice_and_open_cards() -> None:
    deck = Deck(
        title="Clear prices",
        goal="By the end of this lesson, you can write a price list.",
        items=[
            DeckItem(kind="explain", title="Meet Grace", about="Intro", slide=_explain("Meet Grace")),
            DeckItem(kind="choice", title="Check 1", about="Choice", slide=_choice()),
            DeckItem(kind="explain", title="Units matter", about="Units", slide=_explain("Units matter")),
            DeckItem(kind="open", title="Check 2", about="Open", slide=_open()),
        ],
    )
    assert deck.next_missing() is None
    assert "Slide 1 (Explain): Meet Grace." == slide_text(deck.items[0], 0)
    assert "Slide 2 (Choice question): Which price line is clearest?" == slide_text(deck.items[1], 1)

    content = deck_to_lesson(deck, _wrap(), key="clear-prices-a1b2", minutes=25)
    validated = validate_lesson(content)
    assert validated.key == "clear-prices-a1b2"
    assert content["minutes"] == 25
    assert [b["title"] for b in content["beats"]] == ["Meet Grace", "Units matter"]

    cards = content["flashcards"]
    assert len(cards) == 2
    assert cards[0] == {
        "front": "Which price line is clearest?",
        "options": ["Mangoes - 30 KES per piece", "Mangoes - cheap"],
        "correct": 0,
        "back": "Naming the price and unit removes guesswork.",
        "keywords": [],
        "afterBeat": 0,
    }
    assert cards[1] == {
        "front": "How should Grace write the banana price?",
        "back": "Write Bananas - 50 KES per bunch.",
        "keywords": ["Bananas", "KES", "bunch"],
        "afterBeat": 1,
    }


def test_deck_to_lesson_raises_when_slide_missing() -> None:
    deck = Deck(
        title="Incomplete",
        goal="By the end of this lesson, you can price items.",
        items=[
            DeckItem(kind="explain", title="Intro", about="Intro", slide=_explain()),
            DeckItem(kind="open", title="Missing", about="Not made yet", slide=None),
        ],
    )
    assert deck.next_missing() == 1
    with pytest.raises(ValueError, match="not made yet"):
        deck_to_lesson(deck, _wrap(), key="incomplete-1234")


def test_tidy_explain_drops_stale_cues_and_numbers_cards_in_order() -> None:
    from app.schemas.lesson_content import Cue, PhraseMood, SlideShow
    from app.services.builder.deck import tidy_explain

    slide = ExplainSlide(
        title="T", body="b", say="First we look. Then we check. At the end we save.",
        cues=[
            Cue(at="At the end", show=SlideShow(type="point", n=3, title="Save")),
            Cue(at="Then we check", show=SlideShow(type="highlight", title="Check")),
            Cue(at="not in the text", show=SlideShow(type="point", n=1, title="Gone")),
            Cue(at="First we look", show=SlideShow(type="point", n=1, title="Look")),
        ],
        moods=[PhraseMood(at="First we look", mood="Happy"), PhraseMood(at="missing", mood="Sad")],
    )
    tidy = tidy_explain(slide)
    assert [c.show.title for c in tidy.cues if c.show] == ["Look", "Check", "Save"]
    assert [c.show.n for c in tidy.cues if c.show] == [1, 2, 3]
    assert [m.at for m in tidy.moods] == ["First we look"]
