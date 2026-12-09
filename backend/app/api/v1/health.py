from fastapi import APIRouter, Depends

from app.core.dependencies import Container, container
from app.schemas.health import HealthResponse

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse)
def health(c: Container = Depends(container)) -> HealthResponse:
    return HealthResponse(
        status="ok",
        tts=c.tts.ready,
        stt=c.stt.state,
        ai=c.claude.configured,
        voices=c.tts.voices() if c.tts.ready else [],
    )
