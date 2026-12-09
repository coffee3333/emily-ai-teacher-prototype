"""Repository for lesson-builder authoring sessions."""
from __future__ import annotations

import copy
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.db.engine import unit_of_work
from app.db.tables import BuilderSessionRow


class BuilderSessionRepository:
    """Data access for lesson builder chat sessions."""

    PHASES = ("intake", "planning", "list", "slides", "done")
    _ALLOWED_FIELDS = frozenset({"phase", "brief", "draft", "findings", "lesson_id"})
    _JSON_FIELDS = frozenset({"brief", "draft", "findings"})

    def __init__(self, factory: sessionmaker[Session]) -> None:
        self._factory = factory

    def create(
        self,
        *,
        brief: dict[str, Any] | None = None,
        phase: str = "intake",
    ) -> BuilderSessionRow:
        """Create a new builder session in the given phase (default: intake)."""
        if phase not in self.PHASES:
            raise ValueError(f"Invalid builder phase: {phase!r}")
        with unit_of_work(self._factory) as session:
            row = BuilderSessionRow(
                phase=phase,
                brief=copy.deepcopy(brief) if brief is not None else {},
                chat=[],
                findings=[],
            )
            session.add(row)
            session.flush()
            return row

    def get(self, session_id: str) -> BuilderSessionRow | None:
        """Return one builder session by id, or None."""
        stmt = select(BuilderSessionRow).where(BuilderSessionRow.id == session_id)
        with unit_of_work(self._factory) as session:
            return session.scalars(stmt).one_or_none()

    def update(self, session_id: str, **fields: Any) -> BuilderSessionRow:
        """Update allowed fields on a builder session, replacing JSON values with copies."""
        unknown = set(fields) - self._ALLOWED_FIELDS
        if unknown:
            raise ValueError(f"Unknown builder session fields: {', '.join(sorted(unknown))}")
        if "phase" in fields and fields["phase"] not in self.PHASES:
            raise ValueError(f"Invalid builder phase: {fields['phase']!r}")
        with unit_of_work(self._factory) as session:
            row = session.scalars(
                select(BuilderSessionRow).where(BuilderSessionRow.id == session_id)
            ).one_or_none()
            if row is None:
                raise LookupError(f"Builder session {session_id!r} not found")
            for key, value in fields.items():
                if key in self._JSON_FIELDS and value is not None:
                    value = copy.deepcopy(value)
                setattr(row, key, value)
            session.flush()
            return row

    def append_chat(self, session_id: str, message: dict[str, Any]) -> BuilderSessionRow:
        """Append a chat message by assigning a new list to the JSON column."""
        with unit_of_work(self._factory) as session:
            row = session.scalars(
                select(BuilderSessionRow).where(BuilderSessionRow.id == session_id)
            ).one_or_none()
            if row is None:
                raise LookupError(f"Builder session {session_id!r} not found")
            old_chat = list(row.chat) if row.chat is not None else []
            row.chat = old_chat + [copy.deepcopy(message)]
            session.flush()
            return row
