"""The tutor as a LangGraph: prepare -> guard_in -> tutor -> guard_out -> save.

One Claude call per turn (node `tutor`). The conversation lives in the checkpointer under the
session id, so Emily remembers earlier turns without the browser sending the history.
"""
from __future__ import annotations

import operator
from dataclasses import asdict
from typing import Annotated, Any, TypedDict

from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.graph import END, START, StateGraph

from app.clients.claude_client import ClaudeClient
from app.models.lesson import LessonCard
from app.services.lesson_service import LessonService
from app.services.tutor import guards, prompts


class TutorState(TypedDict, total=False):
    # kept across turns (checkpointed)
    messages: Annotated[list[dict[str, str]], operator.add]
    lesson_id: str
    # input of this turn
    card_ref: str | None
    card_revealed: bool
    spoken: bool
    # filled by the nodes (plain values only, they are checkpointed)
    stable: str
    card: dict[str, Any] | None
    guard_note: str | None
    draft: dict[str, Any] | None
    result: dict[str, Any]


def recent_history(messages: list[dict[str, str]], limit: int) -> list[dict[str, str]]:
    """The last `limit` messages, starting with the learner (the API needs a user turn first)."""
    recent = [m for m in messages if m.get("content", "").strip()][-limit:]
    while recent and recent[0]["role"] != "user":
        recent.pop(0)
    return recent


def _card(state: TutorState) -> LessonCard | None:
    card = state.get("card")
    return LessonCard(**card) if card else None


def build_tutor_graph(lessons: LessonService, claude: ClaudeClient,
                      checkpointer: BaseCheckpointSaver, history: int = 12) -> Any:
    def prepare(state: TutorState) -> dict[str, Any]:
        ctx = lessons.tutor_context(state["lesson_id"], state.get("card_ref"), state.get("card_revealed", False))
        return {"stable": prompts.stable_prompt(ctx), "card": asdict(ctx.card) if ctx.card else None}

    def guard_in(state: TutorState) -> dict[str, Any]:
        return {"guard_note": guards.guard_in(_card(state))}

    def tutor(state: TutorState) -> dict[str, Any]:
        turn = claude.tutor_turn(
            state["stable"],
            prompts.volatile_prompt(_card(state), spoken=state.get("spoken", True), guard_note=state.get("guard_note")),
            [{"role": m["role"], "content": m["content"]} for m in recent_history(state["messages"], history)],
        )
        return {"draft": turn.model_dump() if turn else None}

    def guard_out(state: TutorState) -> dict[str, Any]:
        return {"result": guards.guard_out(state.get("draft"))}

    def save(state: TutorState) -> dict[str, Any]:
        return {"messages": [{"role": "assistant", "content": state["result"]["reply"]}]}

    graph = StateGraph(TutorState)
    for name, fn in (("prepare", prepare), ("guard_in", guard_in), ("tutor", tutor),
                     ("guard_out", guard_out), ("save", save)):
        graph.add_node(name, fn)
    graph.add_edge(START, "prepare")
    graph.add_edge("prepare", "guard_in")
    graph.add_edge("guard_in", "tutor")
    graph.add_edge("tutor", "guard_out")
    graph.add_edge("guard_out", "save")
    graph.add_edge("save", END)
    return graph.compile(checkpointer=checkpointer)
