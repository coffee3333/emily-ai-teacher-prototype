"""Repository for background generation and narration jobs."""
from __future__ import annotations

import copy
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.db.engine import unit_of_work
from app.db.tables import JobRow


class JobRepository:
    """Data access for background builder and recording jobs."""

    KINDS = ("plan", "slide", "scene", "resources", "game", "finish", "record")
    ACTIVE_STATUSES = ("queued", "running")
    _MAX_ERROR_LEN = 2000

    def __init__(self, factory: sessionmaker[Session]) -> None:
        self._factory = factory

    @staticmethod
    def _require(session: Session, job_id: str) -> JobRow:
        job = session.scalars(select(JobRow).where(JobRow.id == job_id)).one_or_none()
        if job is None:
            raise LookupError(f"Job {job_id!r} not found")
        return job

    def create(
        self,
        kind: str,
        *,
        session_id: str | None = None,
        lesson_id: str | None = None,
    ) -> JobRow:
        """Create a queued job for a known kind."""
        if kind not in self.KINDS:
            raise ValueError(f"Unknown job kind: {kind!r}")
        with unit_of_work(self._factory) as session:
            job = JobRow(
                kind=kind,
                status="queued",
                session_id=session_id,
                lesson_id=lesson_id,
            )
            session.add(job)
            session.flush()
            return job

    def get(self, job_id: str) -> JobRow | None:
        """Return one job by id, or None."""
        stmt = select(JobRow).where(JobRow.id == job_id)
        with unit_of_work(self._factory) as session:
            return session.scalars(stmt).one_or_none()

    def start(self, job_id: str) -> JobRow:
        """Mark a job as running."""
        with unit_of_work(self._factory) as session:
            job = self._require(session, job_id)
            job.status = "running"
            session.flush()
            return job

    def finish(self, job_id: str, result: dict[str, Any] | None = None) -> JobRow:
        """Mark a job as done with an optional JSON result and completion timestamp."""
        with unit_of_work(self._factory) as session:
            job = self._require(session, job_id)
            job.status = "done"
            job.result = copy.deepcopy(result) if result is not None else None
            job.finished_at = datetime.now(UTC)
            session.flush()
            return job

    def fail(self, job_id: str, error: str) -> JobRow:
        """Mark a job as failed with truncated error text and completion timestamp."""
        with unit_of_work(self._factory) as session:
            job = self._require(session, job_id)
            job.status = "error"
            job.error = error[: self._MAX_ERROR_LEN]
            job.finished_at = datetime.now(UTC)
            session.flush()
            return job

    def active_for_session(self, session_id: str) -> JobRow | None:
        """Return a queued or running job for a builder session, or None."""
        stmt = (
            select(JobRow)
            .where(JobRow.session_id == session_id, JobRow.status.in_(self.ACTIVE_STATUSES))
            .order_by(JobRow.created_at.desc())
            .limit(1)
        )
        with unit_of_work(self._factory) as session:
            return session.scalars(stmt).one_or_none()

    def latest_for_session(
        self,
        session_id: str,
        kind: str | None = None,
    ) -> JobRow | None:
        """Return the most recently created job for a builder session, optionally by kind."""
        stmt = select(JobRow).where(JobRow.session_id == session_id)
        if kind is not None:
            stmt = stmt.where(JobRow.kind == kind)
        stmt = stmt.order_by(JobRow.created_at.desc()).limit(1)
        with unit_of_work(self._factory) as session:
            return session.scalars(stmt).one_or_none()
