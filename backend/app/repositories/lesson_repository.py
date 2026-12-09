"""Lessons for the player, tutor and exam (from the database) and their recordings on disk.

Lesson content lives in the `lessons` table (see lesson_db_repository.py).
Recordings: data/audio/<key>/<voice>/ with manifest.json (script -> file names).
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from app.db.tables import LessonRow
from app.models.lesson import Lesson, LessonMeta
from app.repositories.lesson_db_repository import LessonDbRepository

SAFE_SEGMENT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$")


def _lesson(row: LessonRow, *, working: bool = False) -> Lesson:
    meta = LessonMeta(
        id=row.id,
        label=row.label,
        course_id="",
        course_title="",
        module_title="",
        status=row.status,
        version=row.version,
    )
    content = row.content if working or row.published_content is None else row.published_content
    return Lesson(meta=meta, content=content)


class LessonRepository:
    """Read side for the player, tutor and exam."""

    def __init__(self, db: LessonDbRepository) -> None:
        self._db = db

    def list_meta(self) -> list[LessonMeta]:
        return [_lesson(row).meta for row in self._db.list_published()]

    def get(self, lesson_id: str, *, working: bool = False) -> Lesson | None:
        row = self._db.get(lesson_id)
        return _lesson(row, working=working) if row else None


class MediaRepository:
    def __init__(self, audio_dir: Path) -> None:
        self._dir = audio_dir.resolve()

    def voices(self, key: str) -> list[str]:
        base = self._dir / key
        if not SAFE_SEGMENT.match(key) or not base.is_dir():
            return []
        return sorted(p.name for p in base.iterdir() if (p / "manifest.json").exists())

    def manifest(self, key: str, voice: str) -> dict[str, dict[str, Any]]:
        if not (SAFE_SEGMENT.match(key) and SAFE_SEGMENT.match(voice)):
            return {}
        path = self._dir / key / voice / "manifest.json"
        if not path.exists():
            return {}
        return json.loads(path.read_text(encoding="utf-8"))

    def resolve(self, key: str, voice: str, file: str) -> Path | None:
        """Path of a recording, or None. Rejects anything that could leave the audio folder."""
        if not all(SAFE_SEGMENT.match(s) for s in (key, voice, file)):
            return None
        if file == "manifest.json" or not file.endswith((".mp3", ".json")):
            return None
        path = (self._dir / key / voice / file).resolve()
        if self._dir not in path.parents or not path.is_file():
            return None
        return path
