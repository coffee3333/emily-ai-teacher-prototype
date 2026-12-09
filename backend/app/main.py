"""Emily backend: lessons, Emily's voice (TTS/STT) and the tutor conversation.

Run:  .venv/bin/uvicorn app.main:app --port 8890   (from backend/)
"""
from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.v1 import auth, builder, exams, health, lessons, speech, tutor
from app.core.access import COOKIE, Throttle, valid_token
from app.core.config import Settings, get_settings
from app.core.dependencies import Container, build_container
from app.core.errors import register_error_handlers

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("emily.access")

# Open without the access code: checking/entering the code, and the health check (no secrets in it).
OPEN_PATHS = ("/api/v1/auth/", "/api/v1/health")


def create_app(settings: Settings | None = None, container: Container | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        c = container or build_container(settings)
        app.state.container = c
        if settings.load_speech_on_startup:
            c.tts.load()
            c.stt.load_in_background()
        yield
        c.runner.shutdown()
        c.conversations.close()

    app = FastAPI(title="Emily backend", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.access_throttle = Throttle()
    if settings.access_secret is None:
        log.warning("EMILY_ACCESS_CODE is not set: the app stays locked for everyone.")

    @app.middleware("http")
    async def access_check(request: Request, call_next):
        """Every request needs the access cookie, except OPEN_PATHS (and CORS preflights)."""
        path = request.url.path
        if request.method == "OPTIONS" or path.startswith(OPEN_PATHS):
            return await call_next(request)
        if not valid_token(request.cookies.get(COOKIE), settings.access_secret):
            return JSONResponse(status_code=401, content={"code": "locked", "message": "Enter the access code."})
        return await call_next(request)

    # Added after the access check, so CORS wraps it and even a 401 carries the CORS headers.
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True,
                       allow_methods=["GET", "POST", "PATCH", "DELETE"], allow_headers=["Content-Type"])
    register_error_handlers(app)
    for router in (health.router, auth.router, builder.router, lessons.router, exams.router,
                   speech.router, tutor.router):
        app.include_router(router, prefix="/api/v1")
    return app


app = create_app()
