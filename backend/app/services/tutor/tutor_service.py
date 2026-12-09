"""Tutor use cases: start a conversation, answer a message, forget a conversation."""
from __future__ import annotations

from typing import Any

from app.core.errors import NotFoundError, UnavailableError
from app.models.conversation import TutorReply, TutorSession
from app.repositories.conversation_repository import ConversationRepository
from app.services.lesson_service import LessonService


class TutorService:
    def __init__(self, lessons: LessonService, sessions: ConversationRepository, graph: Any,
                 *, ai_configured: bool) -> None:
        self._lessons = lessons
        self._sessions = sessions
        self._graph = graph
        self._ai_configured = ai_configured

    def start(self, lesson_id: str) -> TutorSession:
        self._lessons.get_lesson(lesson_id)  # 404 for unknown lessons
        return self._sessions.create(lesson_id)

    def forget(self, session_id: str) -> None:
        if not self._sessions.delete(session_id):
            raise NotFoundError("Conversation not found.")

    def reply(self, session_id: str, text: str, *, card_ref: str | None = None,
              card_revealed: bool = False, spoken: bool = True) -> TutorReply:
        session = self._sessions.get(session_id)
        if session is None:
            raise NotFoundError("Conversation not found. Start a new one.", code="session_not_found")
        if not self._ai_configured:
            raise UnavailableError("The AI is not configured on this server.", code="ai_unconfigured")
        state = self._graph.invoke(
            {
                "messages": [{"role": "user", "content": text.strip()}],
                "lesson_id": session.lesson_id,
                "card_ref": card_ref,
                "card_revealed": card_revealed,
                "spoken": spoken,
            },
            config={"configurable": {"thread_id": session.id}},
        )
        r = state["result"]
        return TutorReply(reply=r["reply"], intent=r["intent"], mood=r["mood"], asks_back=r["asks_back"])
