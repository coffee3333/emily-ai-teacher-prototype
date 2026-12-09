"""Chat-first lesson builder endpoints and background job status."""
from fastapi import APIRouter, Depends

from app.core.dependencies import builder_service, job_repository
from app.core.errors import NotFoundError
from app.db.tables import BuilderSessionRow, JobRow
from app.repositories.job_repository import JobRepository
from app.schemas.builder import ChatIn, DraftPatchIn, JobOut, SessionOut
from app.services.builder.builder_service import BuilderService

router = APIRouter(tags=["builder"])


def _session(s: BuilderSessionRow) -> SessionOut:
    return SessionOut(
        id=s.id,
        phase=s.phase,
        brief=s.brief,
        chat=s.chat,
        draft=s.draft,
        findings=s.findings,
        lesson_id=s.lesson_id,
        created_at=s.created_at,
        updated_at=s.updated_at,
    )


def _job(j: JobRow) -> JobOut:
    return JobOut(
        id=j.id,
        kind=j.kind,
        status=j.status,
        error=j.error,
        result=j.result,
        session_id=j.session_id,
        lesson_id=j.lesson_id,
        created_at=j.created_at,
        finished_at=j.finished_at,
    )


@router.post("/builder/sessions", response_model=SessionOut, status_code=201)
def create_session(svc: BuilderService = Depends(builder_service)) -> SessionOut:
    return _session(svc.create_session())


@router.get("/builder/sessions/{session_id}", response_model=SessionOut)
def get_session(session_id: str, svc: BuilderService = Depends(builder_service)) -> SessionOut:
    return _session(svc.get(session_id))


@router.post("/builder/sessions/{session_id}/chat", response_model=SessionOut)
def chat_turn(session_id: str, body: ChatIn, svc: BuilderService = Depends(builder_service)) -> SessionOut:
    return _session(svc.chat(session_id, body.text, focus=body.focus))


@router.patch("/builder/sessions/{session_id}/draft", response_model=SessionOut)
def patch_draft(session_id: str, body: DraftPatchIn, svc: BuilderService = Depends(builder_service)) -> SessionOut:
    return _session(svc.update_draft(session_id, body.ops))


@router.post("/builder/sessions/{session_id}/finish", response_model=JobOut, status_code=202)
def finish_session(session_id: str, svc: BuilderService = Depends(builder_service)) -> JobOut:
    return _job(svc.start_finish(session_id))


@router.get("/jobs/{job_id}", response_model=JobOut)
def get_job(job_id: str, jobs: JobRepository = Depends(job_repository)) -> JobOut:
    job = jobs.get(job_id)
    if not job:
        raise NotFoundError("Job not found.")
    return _job(job)
