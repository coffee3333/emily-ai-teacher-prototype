"""Database tables.

A lesson's content is one JSON document (validated by app.schemas.lesson_content).
JSON columns are always replaced as a whole, never changed in place, so SQLAlchemy sees every change.
"""
from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.engine import Base


def _uuid() -> str:
    return uuid.uuid4().hex


def _now() -> datetime:
    return datetime.now(UTC)


class Timestamps:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)


class LessonRow(Timestamps, Base):
    __tablename__ = "lessons"

    # Readable, stable id ("vibe-m1l1"): tutor sessions and exams refer to it.
    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    label: Mapped[str] = mapped_column(String(120), default="")
    status: Mapped[str] = mapped_column(String(20), default="draft", index=True)  # draft | review | published | archived
    version: Mapped[int] = mapped_column(Integer, default=1)
    content: Mapped[dict[str, Any]] = mapped_column(JSON)
    published_content: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    @property
    def is_live(self) -> bool:
        """Learners can open it: published once and not archived."""
        return self.published_content is not None and self.status != "archived"

    versions: Mapped[list[LessonVersionRow]] = relationship(
        back_populates="lesson", order_by="LessonVersionRow.version", cascade="all, delete-orphan")


class LessonVersionRow(Base):
    """A copy of a lesson's content before it was changed."""

    __tablename__ = "lesson_versions"
    __table_args__ = (UniqueConstraint("lesson_id", "version"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    lesson_id: Mapped[str] = mapped_column(ForeignKey("lessons.id", ondelete="CASCADE"), index=True)
    version: Mapped[int] = mapped_column(Integer)
    content: Mapped[dict[str, Any]] = mapped_column(JSON)
    note: Mapped[str] = mapped_column(String(300), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    lesson: Mapped[LessonRow] = relationship(back_populates="versions")


class BuilderSessionRow(Timestamps, Base):
    """One lesson being built in the chat."""

    __tablename__ = "builder_sessions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    lesson_id: Mapped[str | None] = mapped_column(ForeignKey("lessons.id", ondelete="SET NULL"), nullable=True)
    phase: Mapped[str] = mapped_column(String(20), default="intake")  # intake | planning | list | slides | done
    brief: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    chat: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    draft: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    findings: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)


class JobRow(Base):
    """Background work: generating a step of a lesson or recording its narration."""

    __tablename__ = "jobs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    kind: Mapped[str] = mapped_column(String(20))  # plan | slide | scene | resources | game | finish | record
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)  # queued | running | done | error
    session_id: Mapped[str | None] = mapped_column(ForeignKey("builder_sessions.id", ondelete="CASCADE"), nullable=True)
    lesson_id: Mapped[str | None] = mapped_column(ForeignKey("lessons.id", ondelete="CASCADE"), nullable=True)
    result: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
