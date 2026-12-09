"""The Claude steps of the chat lesson builder. No database here."""
from __future__ import annotations

import json
import logging
from typing import Any
from urllib.parse import urlsplit

from pydantic import BaseModel

from app.clients.claude_client import ClaudeClient
from app.core.errors import AppError
from app.services.builder import prompts
from app.services.builder.deck import tidy_explain
from app.services.builder.links import LinkChecker
from app.services.builder.scene import SceneError, clean_scene
from app.services.builder.schemas import (
    Brief, BriefDraft, ChatTurn, ChoiceSlide, Deck, DeckPlan, ExplainContent, ExplainSlide, GameQuestion, GameSet,
    IntakeTurn, LessonWrap, OpenSlide, Resource, ResourcePick, SceneOut, SlideKind,
)

log = logging.getLogger("emily.builder")

def _site(url: str) -> str:
    host = (urlsplit(url).hostname or "").lower()
    return host[4:] if host.startswith("www.") else host

SLIDE_MODELS: dict[SlideKind, type[BaseModel]] = {"explain": ExplainContent, "choice": ChoiceSlide, "open": OpenSlide}


class GenerationError(AppError):
    status_code = 502
    code = "generation_failed"


class LessonGenerator:
    def __init__(self, claude: ClaudeClient, *, effort: str = "medium", links: LinkChecker | None = None) -> None:
        self._claude = claude
        self._effort = effort
        self._links = links or LinkChecker()

    def intake(self, chat: list[dict]) -> IntakeTurn:
        """Emily's next turn in the intake chat (asks about the lesson until she can propose slides)."""
        out = self._claude.structured(prompts.INTAKE_SYSTEM, prompts.intake_messages(chat), IntakeTurn,
                                      "builder-intake", max_tokens=1500, effort="low")
        if out is None:
            return IntakeTurn(reply="Sorry, I did not get that. What should the lesson teach?",
                              brief=BriefDraft(), ready=False)
        return out  # type: ignore[return-value]

    def plan(self, brief: Brief) -> DeckPlan:
        out = self._claude.structured(prompts.PLAN_SYSTEM, prompts.plan_messages(brief), DeckPlan,
                                      "builder-plan", max_tokens=3000, effort=self._effort)
        if out is None or not out.items:  # type: ignore[union-attr]
            raise GenerationError("Emily could not plan this lesson. Try a clearer topic.")
        return out  # type: ignore[return-value]

    def slide(self, brief: Brief, deck: Deck, index: int, wish: str = "") -> ExplainSlide | ChoiceSlide | OpenSlide:
        kind = deck.items[index].kind
        out = self._claude.structured(prompts.SLIDE_SYSTEM, prompts.slide_messages(brief, deck, index, wish),
                                      SLIDE_MODELS[kind], f"builder-slide-{kind}", max_tokens=4000,
                                      effort=self._effort)
        if out is None:
            raise GenerationError(f"Emily could not make slide {index + 1}. Try again.")
        if isinstance(out, ExplainContent):  # Claude writes the content; the animation is its own step
            return tidy_explain(ExplainSlide(**out.model_dump()))
        return out  # type: ignore[return-value]

    def scene(self, brief: Brief, deck: Deck, index: int, wish: str = "") -> SceneOut:
        out = self._claude.structured(prompts.SCENE_SYSTEM, prompts.scene_messages(brief, deck, index, wish),
                                      SceneOut, "builder-scene", max_tokens=12000, effort=self._effort)
        if out is None:
            raise GenerationError(f"Emily could not draw the animation for slide {index + 1}. Try again.")
        try:
            html = clean_scene(out.html)  # type: ignore[union-attr]
        except SceneError as exc:
            raise GenerationError(f"{exc} Try a simpler animation.") from exc
        if not html:
            raise GenerationError(f"Emily could not draw the animation for slide {index + 1}. Try again.")
        return SceneOut(note=out.note.strip(), html=html)  # type: ignore[union-attr]

    def resources(self, brief: Brief, deck: Deck, wish: str = "") -> list[Resource]:
        """Web search -> Claude picks from what it found -> every link is opened and checked."""
        found = self._claude.search(prompts.RESOURCES_SEARCH_SYSTEM, prompts.resources_search_messages(brief, deck, wish),
                                    "builder-resources-search", max_uses=6)
        if not found.candidates:
            raise GenerationError("Emily found nothing online for this lesson. Try again or describe what you need.")
        pick = self._claude.structured(
            prompts.RESOURCES_PICK_SYSTEM,
            prompts.resources_pick_messages(brief, deck, found.text, found.candidates[:40], wish),
            ResourcePick, "builder-resources-pick", max_tokens=2000, effort="low")
        if pick is None:
            raise GenerationError("Emily could not choose the resources. Try again.")
        allowed = {c["url"] for c in found.candidates}
        out: list[Resource] = []
        for choice in pick.items:  # type: ignore[union-attr]
            if choice.url not in allowed or any(r.url == choice.url for r in out):
                log.info("resource dropped (not among the search results): %s", choice.url)
                continue
            info = self._links.check(choice.url)
            if info is None:
                continue
            title = choice.title.strip() or info.title
            try:
                out.append(Resource(kind=choice.kind, title=title[:200], url=info.url,
                                    source=(info.author if choice.kind == "video" and info.author else _site(info.url))[:100],
                                    why=choice.why.strip()[:300], minutes=choice.minutes or None))
            except ValueError:
                continue
            if len(out) == 6:
                break
        if not out:
            raise GenerationError("None of the links Emily found opened correctly. Try again later.")
        return out

    def game(self, brief: Brief, deck: Deck, wish: str = "") -> GameSet:
        out = self._claude.structured(prompts.GAME_SYSTEM, prompts.game_messages(brief, deck, wish), GameSet,
                                      "builder-game", max_tokens=4000, effort=self._effort)
        if out is None or not out.questions:  # type: ignore[union-attr]
            raise GenerationError("Emily could not write the quiz game. Try again.")
        questions: list[GameQuestion] = []
        for q in out.questions:  # type: ignore[union-attr]
            if len(q.q) <= 120 and q.q.strip():
                questions.append(q)
        if len(questions) < 3:
            raise GenerationError("Emily could not write the quiz game. Try again.")
        return GameSet(intro=out.intro.strip()[:400], questions=questions[:10])  # type: ignore[union-attr]

    def turn(self, deck: Deck, request: str, history: list[dict], focus: int | None = None) -> ChatTurn:
        out = self._claude.structured(prompts.TURN_SYSTEM, prompts.turn_messages(deck, request, history, focus),
                                      ChatTurn, "builder-turn", max_tokens=6000, effort="low")
        if out is None:
            return ChatTurn(action="question", reply="Sorry, I could not do that. Can you say it in other words?")
        return out  # type: ignore[return-value]

    def wrap(self, deck: Deck) -> LessonWrap:
        out = self._claude.structured(prompts.WRAP_SYSTEM, prompts.wrap_messages(deck), LessonWrap,
                                      "builder-wrap", max_tokens=2000, effort="low")
        if out is None:
            raise GenerationError("Emily could not write the end of the lesson. Try again.")
        return out  # type: ignore[return-value]


def turn_ops(turn: ChatTurn) -> list[dict[str, Any]]:
    """ChatTurn -> patch operations; value_json must be valid JSON for replace/add."""
    ops: list[dict[str, Any]] = []
    for change in turn.changes:
        op: dict[str, Any] = {"op": change.op, "path": change.path}
        if change.op != "remove":
            try:
                op["value"] = json.loads(change.value_json)
            except json.JSONDecodeError as exc:
                raise ValueError(f"The new value for {change.path} is not valid JSON.") from exc
        ops.append(op)
    return ops
