"""Runs slow work (Claude generation, voice recording) in the background and records it as a job."""
from __future__ import annotations

import logging
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from app.core.errors import AppError
from app.db.tables import JobRow
from app.repositories.job_repository import JobRepository

log = logging.getLogger("emily.jobs")


class JobRunner:
    """`inline=True` runs each job at once in the caller's thread (tests)."""

    def __init__(self, jobs: JobRepository, *, workers: int = 2, inline: bool = False) -> None:
        self._jobs = jobs
        self._inline = inline
        self._pool = None if inline else ThreadPoolExecutor(max_workers=workers, thread_name_prefix="job")

    def active_for_session(self, session_id: str) -> JobRow | None:
        return self._jobs.active_for_session(session_id)

    def submit(self, kind: str, work: Callable[[], dict[str, Any] | None], *,
               session_id: str | None = None, lesson_id: str | None = None,
               before_start: Callable[[JobRow], None] | None = None) -> JobRow:
        job = self._jobs.create(kind, session_id=session_id, lesson_id=lesson_id)
        if before_start is not None:
            before_start(job)
        if self._pool is None:
            self._run(job.id, work)
            return self._jobs.get(job.id) or job
        self._pool.submit(self._run, job.id, work)
        return job

    def _run(self, job_id: str, work: Callable[[], dict[str, Any] | None]) -> None:
        self._jobs.start(job_id)
        try:
            self._jobs.finish(job_id, work() or {})
        except AppError as exc:
            self._jobs.fail(job_id, exc.message)
        except Exception as exc:  # a job must never take the server down
            log.exception("job %s failed: %s", job_id, exc)
            self._jobs.fail(job_id, "Something went wrong. Please try again.")

    def shutdown(self) -> None:
        if self._pool is not None:
            self._pool.shutdown(wait=False, cancel_futures=True)
