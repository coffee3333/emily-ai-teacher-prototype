"""Wiring: builds every service once at startup and hands them to the routers."""
from __future__ import annotations

from dataclasses import dataclass

from fastapi import Request

from app.clients.claude_client import ClaudeClient
from app.core.config import Settings
from app.db import tables  # noqa: F401  (registers the tables)
from app.db.engine import Base, make_engine, make_session_factory
from app.db.migrate import upgrade
from app.repositories.builder_repository import BuilderSessionRepository
from app.repositories.conversation_repository import ConversationRepository
from app.repositories.job_repository import JobRepository
from app.repositories.lesson_db_repository import LessonDbRepository
from app.repositories.lesson_repository import LessonRepository, MediaRepository
from app.schemas.lesson_content import validate_lesson
from app.services.builder.builder_service import BuilderService
from app.services.builder.generator import LessonGenerator
from app.services.builder.jobs import JobRunner
from app.services.exam_service import ExamService
from app.services.lesson_service import LessonService
from app.services.narration_service import NarrationService
from app.services.seed_service import seed_lessons
from app.services.speech.stt_service import SttService
from app.services.speech.tts_service import TtsService
from app.services.tutor.graph import build_tutor_graph
from app.services.tutor.tutor_service import TutorService


@dataclass
class Container:
    settings: Settings
    lesson_rows: LessonDbRepository
    builder_sessions: BuilderSessionRepository
    jobs: JobRepository
    lessons: LessonService
    runner: JobRunner
    builder: BuilderService
    tts: TtsService
    stt: SttService
    claude: ClaudeClient
    conversations: ConversationRepository
    tutor: TutorService
    exams: ExamService


def build_container(settings: Settings, *, claude: ClaudeClient | None = None,
                    db_path: str | None = None, database_url: str | None = None,
                    generator: LessonGenerator | None = None,
                    narration: NarrationService | None = None,
                    inline_jobs: bool = False) -> Container:
    """Wires everything. `database_url` "sqlite://" (tests) builds the tables directly;
    any other URL is brought up to date with the Alembic migrations."""
    url = database_url or settings.database_url
    engine = make_engine(url)
    if url == "sqlite://":
        Base.metadata.create_all(engine)
    else:
        settings.var_dir.mkdir(parents=True, exist_ok=True)
        upgrade(url)
    factory = make_session_factory(engine)
    lesson_rows = LessonDbRepository(factory)
    seed_lessons(settings.lessons_dir, lesson_rows, validate=validate_lesson)
    lessons = LessonService(LessonRepository(lesson_rows), MediaRepository(settings.audio_dir))
    key = settings.anthropic_api_key.get_secret_value() if settings.ai_configured else None
    claude = claude or ClaudeClient(key, model=settings.tutor_model, effort=settings.tutor_effort,
                                    max_tokens=settings.tutor_max_tokens)
    conversations = ConversationRepository(db_path or settings.conversations_db)
    graph = build_tutor_graph(lessons, claude, conversations.checkpointer, history=settings.tutor_history)
    tts = TtsService(settings.kokoro_model, settings.kokoro_voices, default_voice=settings.default_voice,
                     default_speed=settings.default_speed, max_chars=settings.max_speak_chars)
    jobs = JobRepository(factory)
    runner = JobRunner(jobs, inline=inline_jobs)
    builder_sessions = BuilderSessionRepository(factory)
    builder = BuilderService(
        builder_sessions,
        lesson_rows,
        generator or LessonGenerator(claude, effort=settings.builder_effort),
        runner,
        narration or NarrationService(tts, settings.audio_dir),
    )
    return Container(
        settings=settings,
        lesson_rows=lesson_rows,
        builder_sessions=builder_sessions,
        jobs=jobs,
        lessons=lessons,
        runner=runner,
        builder=builder,
        tts=tts,
        stt=SttService(settings.whisper_model, settings.whisper_compute_type, settings.max_audio_bytes),
        claude=claude,
        conversations=conversations,
        tutor=TutorService(lessons, conversations, graph, ai_configured=claude.configured),
        exams=ExamService(lessons, claude),
    )


def container(request: Request) -> Container:
    return request.app.state.container


def lesson_service(request: Request) -> LessonService:
    return container(request).lessons


def tts_service(request: Request) -> TtsService:
    return container(request).tts


def stt_service(request: Request) -> SttService:
    return container(request).stt


def tutor_service(request: Request) -> TutorService:
    return container(request).tutor


def exam_service(request: Request) -> ExamService:
    return container(request).exams


def builder_service(request: Request) -> BuilderService:
    return container(request).builder


def job_repository(request: Request) -> JobRepository:
    return container(request).jobs
