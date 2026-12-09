"""Deck (the builder's draft) -> LessonContent (what the player plays). No database, no Claude."""
from __future__ import annotations

from typing import Any

from app.services.builder.schemas import ChoiceSlide, Deck, DeckPlan, DeckItem, ExplainSlide, LessonWrap, OpenSlide

RESOURCES_INTRO = ("Do you want to learn more? Here are some videos and things to read after the lesson. "
                   "You need the internet to open them.")

KIND_LABEL = {"explain": "Explain", "choice": "Choice question", "open": "Open question"}


def tidy_explain(slide: ExplainSlide) -> ExplainSlide:
    """Drops cues and moods whose phrase is not in `say` and numbers the board cards 1, 2, 3 in order."""
    cues = [c for c in slide.cues if c.at.strip() and c.at in slide.say]
    cues.sort(key=lambda c: slide.say.index(c.at))
    shown = 0
    for cue in cues:
        if cue.show is not None:
            shown += 1
            cue.show.n = shown
    moods = [m for m in slide.moods if m.at.strip() and m.at in slide.say]
    return slide.model_copy(update={"cues": cues, "moods": moods})


def deck_from_plan(plan: DeckPlan) -> Deck:
    items = [DeckItem(kind=p.kind, title=p.title, about=p.about) for p in plan.items]
    if items and items[0].kind != "explain":  # the player needs a slide before the first question
        items.insert(0, DeckItem(kind="explain", title="Welcome", about="Emily introduces the lesson."))
    return Deck(title=plan.title, goal=plan.goal, items=items[:20])


def plan_text(deck: Deck) -> str:
    """The slide list as Emily shows it in the chat."""
    lines = "\n".join(f"{i}. [{KIND_LABEL[item.kind]}] {item.title}: {item.about}"
                      for i, item in enumerate(deck.items, 1))
    return f"\"{deck.title}\"\nGoal: {deck.goal}\n\n{lines}"


def slide_text(item: DeckItem, index: int) -> str:
    """A made slide in a few words, for Emily's chat message."""
    s = item.slide
    head = f"Slide {index + 1} ({KIND_LABEL[item.kind]})"
    if isinstance(s, ExplainSlide):
        text = f"{head}: {s.title}"
    elif isinstance(s, ChoiceSlide | OpenSlide):
        text = f"{head}: {s.question}"
    else:
        text = f"{head}: {item.title}"
    return text if text.rstrip().endswith((".", "?", "!")) else f"{text}."


def deck_to_lesson(deck: Deck, wrap: LessonWrap, *, key: str, minutes: int | None = None) -> dict[str, Any]:
    """Explain slides become beats; questions become question cards after the slide before them."""
    if deck.next_missing() is not None:
        raise ValueError("Some slides are not made yet.")
    beats: list[dict[str, Any]] = []
    cards: list[dict[str, Any]] = []
    for item in deck.items:
        s = item.slide
        if isinstance(s, ExplainSlide):
            s = tidy_explain(s)
            beat: dict[str, Any] = {"title": s.title, "body": s.body, "say": s.say}
            if s.cues:
                beat["cues"] = [c.model_dump(mode="json", exclude_none=True) for c in s.cues]
            if s.moods:
                beat["moods"] = [m.model_dump(mode="json", exclude_none=True) for m in s.moods]
            if s.scene:
                beat["scene"] = s.scene
                beat["sceneNote"] = s.scene_note
            beats.append(beat)
        elif isinstance(s, ChoiceSlide):
            cards.append({"front": s.question, "options": s.options, "correct": s.correct, "back": s.explain,
                          "keywords": [], "afterBeat": len(beats) - 1})
        elif isinstance(s, OpenSlide):
            cards.append({"front": s.question, "back": s.answer, "keywords": s.keywords,
                          "afterBeat": len(beats) - 1})
    content: dict[str, Any] = {
        "key": key, "title": deck.title, "goal": deck.goal, "summary": wrap.summary,
        "beats": beats, "flashcards": cards, "practice": [],
        "quiz": [{"q": g.q, "opts": g.options, "a": 0, "fb": g.fb, "seconds": g.seconds} for g in deck.game],
        "badge": wrap.badge.model_dump(mode="json"), "takeaways": wrap.takeaways,
    }
    if deck.game:
        content["quizMode"] = "game"
        content["quizIntro"] = deck.game_intro or "Time for the quiz game! Answer fast to win more points."
    if deck.resources:
        content["resources"] = [r.model_dump(mode="json", exclude_none=True) for r in deck.resources]
        content["resourcesIntro"] = RESOURCES_INTRO
    if minutes:
        content["minutes"] = minutes
    return content
