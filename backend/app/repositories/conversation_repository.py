"""Tutor sessions in SQLite. The messages themselves are LangGraph checkpoints in the same file."""
from __future__ import annotations

import secrets
import sqlite3
import threading
from datetime import UTC, datetime
from pathlib import Path

from langgraph.checkpoint.sqlite import SqliteSaver

from app.models.conversation import TutorSession


class ConversationRepository:
    def __init__(self, db_path: Path | str) -> None:
        if db_path != ":memory:":
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(db_path), check_same_thread=False)
        self._lock = threading.Lock()
        self.checkpointer = SqliteSaver(self._conn)
        self.checkpointer.setup()
        with self._lock:
            self._conn.execute(
                "CREATE TABLE IF NOT EXISTS tutor_sessions ("
                " id TEXT PRIMARY KEY, lesson_id TEXT NOT NULL, created_at TEXT NOT NULL)"
            )
            self._conn.commit()

    def create(self, lesson_id: str) -> TutorSession:
        session = TutorSession(id=secrets.token_urlsafe(18), lesson_id=lesson_id)
        with self._lock:
            self._conn.execute(
                "INSERT INTO tutor_sessions (id, lesson_id, created_at) VALUES (?, ?, ?)",
                (session.id, lesson_id, datetime.now(UTC).isoformat()),
            )
            self._conn.commit()
        return session

    def get(self, session_id: str) -> TutorSession | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT id, lesson_id FROM tutor_sessions WHERE id = ?", (session_id,)
            ).fetchone()
        return TutorSession(id=row[0], lesson_id=row[1]) if row else None

    def delete(self, session_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM tutor_sessions WHERE id = ?", (session_id,))
            self._conn.commit()
        self.checkpointer.delete_thread(session_id)
        return cur.rowcount > 0

    def close(self) -> None:
        self._conn.close()
