"""The access code: check it, unlock this browser with a session cookie, lock it again."""
import logging

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.core.access import COOKIE, Throttle, check_code, make_token, valid_token
from app.core.config import Settings

router = APIRouter(prefix="/auth", tags=["auth"])
log = logging.getLogger("emily.access")


class UnlockIn(BaseModel):
    code: str = Field(max_length=200)


class AccessStatus(BaseModel):
    unlocked: bool
    configured: bool


def _settings(request: Request) -> Settings:
    return request.app.state.settings


def _throttle(request: Request) -> Throttle:
    return request.app.state.access_throttle


def _client(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"code": code, "message": message})


@router.get("/status", response_model=AccessStatus)
def status(request: Request) -> AccessStatus:
    secret = _settings(request).access_secret
    return AccessStatus(unlocked=valid_token(request.cookies.get(COOKIE), secret), configured=secret is not None)


@router.post("/unlock", response_model=AccessStatus)
def unlock(body: UnlockIn, request: Request, response: Response):
    settings = _settings(request)
    secret = settings.access_secret
    if secret is None:
        return _error(503, "access_unconfigured", "The access code is not set up on the server yet.")
    client, throttle = _client(request), _throttle(request)
    if throttle.blocked(client):
        return _error(429, "too_many_tries", "Too many tries. Wait a few minutes.")
    if not check_code(body.code, secret):
        throttle.failed(client)
        log.warning("wrong access code from %s", client)
        return _error(401, "wrong_code", "That code is not right.")
    throttle.reset(client)
    # No max_age: a session cookie, gone when the browser closes. The token itself expires too.
    response.set_cookie(COOKIE, make_token(secret, settings.access_max_hours), httponly=True,
                        samesite="strict", secure=request.url.scheme == "https", path="/")
    return AccessStatus(unlocked=True, configured=True)


@router.post("/lock", response_model=AccessStatus)
def lock(request: Request, response: Response) -> AccessStatus:
    response.delete_cookie(COOKIE, path="/", httponly=True, samesite="strict",
                           secure=request.url.scheme == "https")
    return AccessStatus(unlocked=False, configured=_settings(request).access_secret is not None)
