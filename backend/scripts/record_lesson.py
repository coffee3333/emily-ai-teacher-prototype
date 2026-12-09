"""Pre-record every fixed narration of a lesson with Emily's voice (Kokoro).

Usage (from backend/):
    .venv/bin/python scripts/record_lesson.py <lesson-id> [voice]

Loads the lesson from the database (seeding data/lessons/ first if needed), writes <sha1[:12]>.mp3
and .json (alignment) into data/audio/<lesson key>/<voice>/ and updates manifest.json there.
Existing recordings are skipped, so re-runs are fast.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import Settings, get_settings  # noqa: E402
from app.db import tables  # noqa: F401, E402
from app.db.engine import Base, make_engine, make_session_factory  # noqa: E402
from app.db.migrate import upgrade  # noqa: E402
from app.models.lesson import Lesson  # noqa: E402
from app.repositories.lesson_db_repository import LessonDbRepository  # noqa: E402
from app.repositories.lesson_repository import LessonRepository  # noqa: E402
from app.schemas.lesson_content import validate_lesson  # noqa: E402
from app.services.narration_service import NarrationService, collect_scripts, script_hash  # noqa: E402
from app.services.seed_service import seed_lessons  # noqa: E402
from app.services.speech.tts_service import TtsService  # noqa: E402


def _load_lesson(settings: Settings, lesson_id: str) -> Lesson | None:
    url = settings.database_url
    engine = make_engine(url)
    if url in ("sqlite://", "sqlite:///:memory:"):
        Base.metadata.create_all(engine)
    else:
        settings.var_dir.mkdir(parents=True, exist_ok=True)
        upgrade(url)
    factory = make_session_factory(engine)
    lesson_rows = LessonDbRepository(factory)
    seed_lessons(settings.lessons_dir, lesson_rows, validate=validate_lesson)
    return LessonRepository(lesson_rows).get(lesson_id)


def main(lesson_id: str, voice: str | None = None) -> None:
    settings = get_settings()
    lesson = _load_lesson(settings, lesson_id)
    if lesson is None:
        sys.exit(f"Unknown lesson: {lesson_id}")
    voice = voice or settings.default_voice
    tts = TtsService(settings.kokoro_model, settings.kokoro_voices, default_voice=voice,
                     default_speed=settings.default_speed, max_chars=10_000)
    tts.load()

    content = {**lesson.content, "key": lesson.key}
    scripts = collect_scripts(content)
    narration = NarrationService(tts, settings.audio_dir)
    to_record = set(narration.missing(content, voice=voice))

    def _on_progress(done: int, _total: int) -> None:
        script = scripts[done - 1]
        if script in to_record:
            print(f"wrote {script_hash(script)}.mp3", flush=True)

    result = narration.record(content, voice=voice, on_progress=_on_progress)
    manifest_path = settings.audio_dir / lesson.key / voice / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    print(f"done: {result['recorded']} new, {len(manifest)} in {manifest_path}")


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    main(*sys.argv[1:])
