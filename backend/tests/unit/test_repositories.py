"""Unit tests for SQLAlchemy repositories (lessons, builder sessions, jobs), seeding, and migrations."""
from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

from alembic import command
from alembic.config import Config
import pytest
import sqlalchemy as sa
from sqlalchemy.orm import Session, sessionmaker

import app.db.tables  # noqa: F401 - register ORM tables on Base.metadata
from app.core.config import BACKEND_DIR
from app.db.engine import Base, make_engine, make_session_factory
from app.repositories.builder_repository import BuilderSessionRepository
from app.repositories.job_repository import JobRepository
from app.repositories.lesson_db_repository import LessonDbRepository
from app.schemas.lesson_content import validate_lesson
from app.services.seed_service import seed_lessons


@pytest.fixture
def session_factory() -> Iterator[sessionmaker[Session]]:
    """In-memory SQLite engine and session factory with schema created."""
    engine = make_engine("sqlite://")
    Base.metadata.create_all(engine)
    factory = make_session_factory(engine)
    yield factory
    engine.dispose()


def test_lesson_creation_and_duplicate_id(
    session_factory: sessionmaker[Session],
) -> None:
    lessons = LessonDbRepository(session_factory)

    payload = {"beats": [{"id": "b1", "script": "Hello"}]}
    lesson = lessons.create(
        lesson_id="alpha-l1",
        title="First Lesson",
        content=payload,
        label="Lesson 1",
    )
    payload["beats"].append({"id": "mutated"})
    assert len(lesson.content["beats"]) == 1
    assert lesson.version == 1
    assert lesson.status == "draft"
    assert lesson.published_content is None

    fetched = lessons.get("alpha-l1")
    assert fetched is not None
    assert fetched.title == "First Lesson"

    with pytest.raises(ValueError):
        lessons.create(lesson_id="alpha-l1", title="Dup", content={"v": 2})


def test_save_content_versions_newest_first_and_updates_published(
    session_factory: sessionmaker[Session],
) -> None:
    lessons = LessonDbRepository(session_factory)
    lessons.create(lesson_id="sql-l1", title="Select", content={"step": 1}, status="published")

    after_first = lessons.save_content("sql-l1", {"step": 2}, note="first revision")
    assert after_first.version == 2
    assert after_first.content == {"step": 2}
    # Published copy stays untouched when status is not re-published
    assert after_first.published_content == {"step": 1}

    after_second = lessons.save_content(
        "sql-l1",
        {"step": 3},
        note="second revision",
        status="published",
        title="Select Updated",
        label="Select Updated",
    )
    assert after_second.version == 3
    assert after_second.content == {"step": 3}
    assert after_second.published_content == {"step": 3}
    assert after_second.title == "Select Updated"
    assert after_second.status == "published"

    history = lessons.versions("sql-l1")
    assert [v.version for v in history] == [2, 1]
    assert history[0].content == {"step": 2}
    assert history[0].note == "second revision"
    assert history[1].content == {"step": 1}
    assert history[1].note == "first revision"

    v1 = lessons.get_version("sql-l1", 1)
    assert v1 is not None and v1.content == {"step": 1}
    assert lessons.get_version("sql-l1", 99) is None

    with pytest.raises(LookupError):
        lessons.save_content("missing-lesson", {"step": 0})


def test_set_status_published_bad_status_and_list_published(
    session_factory: sessionmaker[Session],
) -> None:
    lessons = LessonDbRepository(session_factory)

    l1 = lessons.create(lesson_id="py-l1", title="Types", content={"a": 1})
    lessons.create(lesson_id="py-l2", title="Loops", content={"a": 2})
    assert l1.published_at is None
    assert lessons.list_published() == []

    pub = lessons.set_status("py-l1", "published")
    assert pub.status == "published"
    assert pub.published_at is not None
    assert pub.published_content == {"a": 1}
    assert [l.id for l in lessons.list_published()] == ["py-l1"]

    lessons.set_status("py-l1", "archived")
    assert lessons.list_published() == []

    with pytest.raises(ValueError):
        lessons.set_status("py-l1", "invalid-status")
    with pytest.raises(LookupError):
        lessons.set_status("no-such-lesson", "published")


def test_builder_update_and_append_chat(
    session_factory: sessionmaker[Session],
) -> None:
    builder = BuilderSessionRepository(session_factory)

    sess = builder.create(brief={"topic": "Prompting"}, phase="intake")
    assert sess.phase == "intake"
    assert sess.chat == []

    sess = builder.update(
        sess.id,
        phase="list",
        draft={"title": "Prompting", "goal": "g", "items": []},
        findings=[{"kind": "tip"}],
    )
    assert sess.phase == "list"
    assert sess.draft == {"title": "Prompting", "goal": "g", "items": []}
    assert sess.findings == [{"kind": "tip"}]

    with pytest.raises(ValueError):
        builder.update(sess.id, not_a_column="x")
    with pytest.raises(ValueError):
        builder.update(sess.id, phase="unknown-phase")
    with pytest.raises(LookupError):
        builder.update("missing-session", phase="done")

    sess = builder.append_chat(sess.id, {"role": "teacher", "text": "Make it concise"})
    sess = builder.append_chat(sess.id, {"role": "emily", "text": "Updated list"})
    assert [m["role"] for m in sess.chat] == ["teacher", "emily"]

    reloaded = builder.get(sess.id)
    assert reloaded is not None and len(reloaded.chat) == 2


def test_job_lifecycle_fail_and_active_for_session(
    session_factory: sessionmaker[Session],
) -> None:
    builder = BuilderSessionRepository(session_factory)
    jobs = JobRepository(session_factory)

    sess = builder.create()
    other = builder.create()

    with pytest.raises(ValueError):
        jobs.create("unknown-kind")

    job = jobs.create("plan", session_id=sess.id)
    assert job.status == "queued"
    assert jobs.active_for_session(sess.id) is not None
    assert jobs.active_for_session(other.id) is None

    job = jobs.start(job.id)
    assert job.status == "running"
    assert jobs.active_for_session(sess.id) is not None

    job = jobs.finish(job.id, result={"slides": 4})
    assert job.status == "done" and job.result == {"slides": 4}
    assert job.finished_at is not None
    assert jobs.active_for_session(sess.id) is None

    bad_job = jobs.create("slide", session_id=sess.id)
    jobs.start(bad_job.id)
    bad_job = jobs.fail(bad_job.id, "E" * 2500)
    assert bad_job.status == "error" and bad_job.error == "E" * 2000
    assert jobs.active_for_session(sess.id) is None

    assert jobs.latest_for_session(sess.id).id == bad_job.id  # type: ignore[union-attr]
    assert jobs.latest_for_session(sess.id, kind="plan").id == job.id  # type: ignore[union-attr]


def test_seed_lessons_is_idempotent(session_factory: sessionmaker[Session]) -> None:
    lessons = LessonDbRepository(session_factory)
    first = seed_lessons(BACKEND_DIR / "data" / "lessons", lessons, validate_lesson)
    assert first == ["vibe-m1l1"]
    assert lessons.get("vibe-m1l1").status == "published"  # type: ignore[union-attr]
    second = seed_lessons(BACKEND_DIR / "data" / "lessons", lessons, validate_lesson)
    assert second == []


def test_alembic_migration_preserves_lessons_and_downgrades(tmp_path: Path) -> None:
    db_file = tmp_path / "migrate.sqlite"
    url = f"sqlite:///{db_file}"
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    cfg.set_main_option("sqlalchemy.url", url)

    command.upgrade(cfg, "d3c96bc59ba4")

    engine = sa.create_engine(url)
    now = "2026-12-07T10:00:00+00:00"
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO courses (id, slug, title, description, language, status, created_at, updated_at) "
                "VALUES ('c1', 'pilot', 'Pilot Course', '', 'en', 'available', :now, :now)"
            ),
            {"now": now},
        )
        conn.execute(
            sa.text(
                "INSERT INTO modules (id, course_id, key, title, position, created_at, updated_at) "
                "VALUES ('m1', 'c1', 'mod-1', 'Module 1', 0, :now, :now)"
            ),
            {"now": now},
        )
        conn.execute(
            sa.text(
                "INSERT INTO lessons (id, module_id, title, label, position, status, version, content, "
                "published_content, published_at, created_at, updated_at) "
                "VALUES ('l1', 'm1', 'Kept Lesson', 'Pilot', 0, 'published', 2, :c2, :c2, :now, :now, :now)"
            ),
            {"now": now, "c2": '{"k": 2}'},
        )
        conn.execute(
            sa.text(
                "INSERT INTO lesson_versions (lesson_id, version, content, note, created_at) "
                "VALUES ('l1', 1, :c1, 'v1', :now)"
            ),
            {"now": now, "c1": '{"k": 1}'},
        )
        conn.execute(
            sa.text(
                "INSERT INTO builder_sessions (id, course_id, module_id, lesson_id, phase, brief, chat, outline, draft, findings, created_at, updated_at) "
                "VALUES ('s1', 'c1', 'm1', 'l1', 'outline', '{}', '[]', '{}', null, '[]', :now, :now)"
            ),
            {"now": now},
        )
        conn.execute(
            sa.text(
                "INSERT INTO jobs (id, kind, status, session_id, lesson_id, created_at) "
                "VALUES ('j1', 'outline', 'done', 's1', 'l1', :now)"
            ),
            {"now": now},
        )

    command.upgrade(cfg, "head")

    inspector = sa.inspect(engine)
    tables = set(inspector.get_table_names())
    assert "courses" not in tables and "modules" not in tables
    lesson_cols = {c["name"] for c in inspector.get_columns("lessons")}
    assert "module_id" not in lesson_cols and "position" not in lesson_cols
    builder_cols = {c["name"] for c in inspector.get_columns("builder_sessions")}
    assert not ({"course_id", "module_id", "outline"} & builder_cols)

    with engine.connect() as conn:
        assert conn.scalar(sa.text("SELECT COUNT(*) FROM jobs")) == 0
        assert conn.scalar(sa.text("SELECT COUNT(*) FROM builder_sessions")) == 0
        assert conn.scalar(sa.text("SELECT title FROM lessons WHERE id = 'l1'")) == "Kept Lesson"
        assert conn.scalar(sa.text("SELECT COUNT(*) FROM lesson_versions WHERE lesson_id = 'l1'")) == 1

    command.downgrade(cfg, "d3c96bc59ba4")
    inspector2 = sa.inspect(engine)
    assert {"courses", "modules"} <= set(inspector2.get_table_names())
    assert "module_id" in {c["name"] for c in inspector2.get_columns("lessons")}
    assert "outline" in {c["name"] for c in inspector2.get_columns("builder_sessions")}
    with engine.connect() as conn:
        assert conn.scalar(sa.text("SELECT title FROM lessons WHERE id = 'l1'")) == "Kept Lesson"
    engine.dispose()
