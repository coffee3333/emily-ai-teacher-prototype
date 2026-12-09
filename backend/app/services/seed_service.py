"""Imports the lessons shipped in data/lessons/ into the database (once, idempotent).

data/lessons/index.json lists each lesson; a lesson that is already in the database is left alone,
so edits are never overwritten by a restart.
"""
from __future__ import annotations

import json
import logging
from collections.abc import Callable
from pathlib import Path
from typing import Any

from app.repositories.lesson_db_repository import LessonDbRepository

log = logging.getLogger("emily.seed")


def seed_lessons(lessons_dir: Path, lessons: LessonDbRepository,
                 validate: Callable[[dict[str, Any]], Any] | None = None) -> list[str]:
    """Creates missing lessons from data/lessons/index.json. Returns the new lesson ids."""
    index = lessons_dir / "index.json"
    if not index.exists():
        return []
    created: list[str] = []
    for row in json.loads(index.read_text(encoding="utf-8")):
        if lessons.get(row["id"]):
            continue
        content = json.loads((lessons_dir / row["file"]).read_text(encoding="utf-8"))
        if validate:
            validate(content)
        lessons.create(lesson_id=row["id"], title=content.get("title", row["id"]),
                       content=content, label=row.get("label", ""), status="published")
        created.append(row["id"])
        log.info("seeded lesson %s", row["id"])
    return created
