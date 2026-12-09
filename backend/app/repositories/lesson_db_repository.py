"""Repository for database-backed lessons and version history."""
from __future__ import annotations

import copy
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import Select, select
from sqlalchemy.orm import Session, selectinload, sessionmaker

from app.db.engine import unit_of_work
from app.db.tables import LessonRow, LessonVersionRow


class LessonDbRepository:
    """Data access for lessons and their content snapshots."""

    STATUSES = ("draft", "review", "published", "archived")

    def __init__(self, factory: sessionmaker[Session]) -> None:
        self._factory = factory

    @staticmethod
    def _lesson_select() -> Select[tuple[LessonRow]]:
        return select(LessonRow)

    def get(self, lesson_id: str) -> LessonRow | None:
        """Return one lesson by id, or None."""
        stmt = self._lesson_select().where(LessonRow.id == lesson_id)
        with unit_of_work(self._factory) as session:
            return session.scalars(stmt).one_or_none()

    def list_published(self) -> list[LessonRow]:
        """Lessons learners can open (published once, not archived)."""
        stmt = (
            self._lesson_select()
            .where(LessonRow.published_content.is_not(None), LessonRow.status != "archived")
            .order_by(LessonRow.created_at, LessonRow.id)
        )
        with unit_of_work(self._factory) as session:
            return list(session.scalars(stmt).all())

    def create(
        self,
        *,
        lesson_id: str,
        title: str,
        content: dict[str, Any],
        label: str = "",
        status: str = "draft",
    ) -> LessonRow:
        """Insert a new lesson; raise ValueError on duplicate id or invalid status."""
        if status not in self.STATUSES:
            raise ValueError(f"Invalid lesson status: {status!r}")
        with unit_of_work(self._factory) as session:
            existing = session.scalar(select(LessonRow.id).where(LessonRow.id == lesson_id))
            if existing is not None:
                raise ValueError(f"Lesson {lesson_id!r} already exists")
            lesson = LessonRow(
                id=lesson_id,
                title=title,
                label=label,
                status=status,
                version=1,
                content=copy.deepcopy(content),
                published_content=copy.deepcopy(content) if status == "published" else None,
                published_at=datetime.now(UTC) if status == "published" else None,
            )
            session.add(lesson)
            session.flush()
            return lesson

    def save_content(
        self,
        lesson_id: str,
        content: dict[str, Any],
        *,
        note: str = "",
        status: str | None = None,
        title: str | None = None,
        label: str | None = None,
    ) -> LessonRow:
        """Archive current content as a version row, increment version, and replace content."""
        if status is not None and status not in self.STATUSES:
            raise ValueError(f"Invalid lesson status: {status!r}")
        with unit_of_work(self._factory) as session:
            lesson = session.scalars(
                self._lesson_select().where(LessonRow.id == lesson_id)
            ).one_or_none()
            if lesson is None:
                raise LookupError(f"Lesson {lesson_id!r} not found")
            snapshot = LessonVersionRow(
                lesson_id=lesson.id,
                version=lesson.version,
                content=copy.deepcopy(lesson.content),
                note=note,
            )
            session.add(snapshot)
            lesson.version = lesson.version + 1
            lesson.content = copy.deepcopy(content)
            if title is not None:
                lesson.title = title
            if label is not None:
                lesson.label = label
            if status is not None:
                if status == "published":
                    lesson.published_at = datetime.now(UTC)
                    lesson.published_content = copy.deepcopy(content)
                lesson.status = status
            session.flush()
            return lesson

    def set_status(self, lesson_id: str, status: str) -> LessonRow:
        """Update lesson status, recording published_at (UTC) when published."""
        if status not in self.STATUSES:
            raise ValueError(f"Invalid lesson status: {status!r}")
        with unit_of_work(self._factory) as session:
            lesson = session.scalars(
                self._lesson_select().where(LessonRow.id == lesson_id)
            ).one_or_none()
            if lesson is None:
                raise LookupError(f"Lesson {lesson_id!r} not found")
            lesson.status = status
            if status == "published":
                lesson.published_at = datetime.now(UTC)
                lesson.published_content = copy.deepcopy(lesson.content)
            session.flush()
            return lesson

    def versions(self, lesson_id: str) -> list[LessonVersionRow]:
        """Return archived versions of a lesson ordered newest first."""
        stmt = (
            select(LessonVersionRow)
            .where(LessonVersionRow.lesson_id == lesson_id)
            .options(selectinload(LessonVersionRow.lesson))
            .order_by(LessonVersionRow.version.desc())
        )
        with unit_of_work(self._factory) as session:
            return list(session.scalars(stmt).all())

    def get_version(self, lesson_id: str, version: int) -> LessonVersionRow | None:
        """Return a specific archived version of a lesson, or None."""
        stmt = (
            select(LessonVersionRow)
            .where(
                LessonVersionRow.lesson_id == lesson_id,
                LessonVersionRow.version == version,
            )
            .options(selectinload(LessonVersionRow.lesson))
        )
        with unit_of_work(self._factory) as session:
            return session.scalars(stmt).one_or_none()
