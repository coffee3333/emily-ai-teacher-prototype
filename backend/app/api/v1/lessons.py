from fastapi import APIRouter, Depends, Query
from fastapi.responses import FileResponse

from app.core.dependencies import lesson_service
from app.models.lesson import Lesson, LessonMeta
from app.schemas.lesson import LessonDetail, LessonSummary
from app.services.lesson_service import LessonService

router = APIRouter(tags=["lessons"])


def _summary(meta: LessonMeta, title: str) -> dict:
    return {"id": meta.id, "label": meta.label, "title": title, "course_id": meta.course_id,
            "course_title": meta.course_title, "module_title": meta.module_title}


@router.get("/lessons", response_model=list[LessonSummary])
def list_lessons(svc: LessonService = Depends(lesson_service)) -> list[LessonSummary]:
    out = []
    for meta in svc.list_lessons():
        lesson = svc.get_lesson(meta.id)
        summary = lesson.content.get("summary", "") if isinstance(lesson.content, dict) else ""
        out.append(LessonSummary(**_summary(meta, lesson.title), summary=str(summary or "")))
    return out


@router.get("/lessons/{lesson_id}", response_model=LessonDetail)
def get_lesson(lesson_id: str, preview: bool = Query(False),
               svc: LessonService = Depends(lesson_service)) -> LessonDetail:
    """The published lesson (or working copy when `?preview=1`)."""
    lesson: Lesson = svc.get_lesson(lesson_id, working=preview)
    return LessonDetail(**_summary(lesson.meta, lesson.title), content=lesson.content,
                        audio=svc.audio_links(lesson.key), reactions=svc.reaction_links())


@router.get("/media/{key}/{voice}/{file}", response_class=FileResponse)
def media(key: str, voice: str, file: str, svc: LessonService = Depends(lesson_service)) -> FileResponse:
    path = svc.media_path(key, voice, file)
    mime = "audio/mpeg" if path.suffix == ".mp3" else "application/json"
    return FileResponse(path, media_type=mime, headers={"Cache-Control": "public, max-age=86400"})
