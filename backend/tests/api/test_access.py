"""The access code: nothing but the code check and the health check opens without it."""
from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

from app.core.access import COOKIE, Throttle, check_code, make_token, valid_token
from app.main import create_app
from tests.conftest import TEST_CODE

LOCKED = [
    ("get", "/api/v1/lessons"),
    ("get", "/api/v1/lessons/vibe-m1l1"),
    ("get", "/api/v1/media/vibe-m1l1/af_heart/intro.mp3"),
    ("get", "/api/v1/lessons/vibe-m1l1/exam"),
    ("post", "/api/v1/builder/sessions"),
    ("get", "/api/v1/jobs/abc"),
    ("post", "/api/v1/tutor/sessions"),
    ("post", "/api/v1/speech/synthesize"),
    ("post", "/api/v1/speech/transcribe"),
    ("get", "/docs"),
    ("get", "/openapi.json"),
    ("get", "/api/v1/no-such-route"),
]


@pytest.fixture
def locked(settings, container):
    """A browser that has not entered the code."""
    with TestClient(create_app(settings, container)) as tc:
        yield tc


@pytest.mark.parametrize(("method", "path"), LOCKED)
def test_every_endpoint_is_locked_without_the_code(locked, method, path):
    r = getattr(locked, method)(path)
    assert r.status_code == 401
    assert r.json()["code"] == "locked"


def test_health_and_status_stay_open(locked):
    assert locked.get("/api/v1/health").status_code == 200
    assert locked.get("/api/v1/auth/status").json() == {"unlocked": False, "configured": True}


def test_wrong_code_is_refused(locked):
    r = locked.post("/api/v1/auth/unlock", json={"code": "nope"})
    assert r.status_code == 401
    assert r.json()["code"] == "wrong_code"
    assert COOKIE not in locked.cookies
    assert locked.get("/api/v1/lessons").status_code == 401


def test_right_code_sets_a_session_cookie_and_opens_the_app(locked):
    r = locked.post("/api/v1/auth/unlock", json={"code": f"  {TEST_CODE} "})
    assert r.status_code == 200
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie
    assert "samesite=strict" in cookie
    assert "max-age" not in cookie and "expires" not in cookie  # ends when the browser closes
    assert TEST_CODE not in r.headers["set-cookie"]
    assert locked.get("/api/v1/lessons").status_code == 200
    assert locked.get("/api/v1/auth/status").json() == {"unlocked": True, "configured": True}


def test_lock_ends_the_session(client):
    assert client.get("/api/v1/lessons").status_code == 200
    assert client.post("/api/v1/auth/lock").status_code == 200
    assert client.get("/api/v1/lessons").status_code == 401


def test_forged_and_expired_tokens_do_not_open(locked):
    expiry = int(time.time()) + 3600
    locked.cookies.set(COOKIE, f"{expiry}.{'0' * 64}")
    assert locked.get("/api/v1/lessons").status_code == 401
    locked.cookies.set(COOKIE, make_token(TEST_CODE, max_hours=1, now=time.time() - 7200))
    assert locked.get("/api/v1/lessons").status_code == 401
    locked.cookies.set(COOKIE, "garbage")
    assert locked.get("/api/v1/lessons").status_code == 401


def test_changing_the_code_locks_old_cookies(settings, container):
    old = make_token("old-code", max_hours=1)
    with TestClient(create_app(settings, container)) as tc:
        tc.cookies.set(COOKIE, old)
        assert tc.get("/api/v1/lessons").status_code == 401


def test_too_many_wrong_tries_are_blocked(locked):
    for _ in range(5):
        assert locked.post("/api/v1/auth/unlock", json={"code": "nope"}).status_code == 401
    r = locked.post("/api/v1/auth/unlock", json={"code": TEST_CODE})
    assert r.status_code == 429
    assert r.json()["code"] == "too_many_tries"


def test_without_a_configured_code_everything_stays_locked(settings, container):
    unset = settings.model_copy(update={"access_code": None})
    with TestClient(create_app(unset, container)) as tc:
        assert tc.get("/api/v1/auth/status").json() == {"unlocked": False, "configured": False}
        r = tc.post("/api/v1/auth/unlock", json={"code": ""})
        assert r.status_code == 503
        assert r.json()["code"] == "access_unconfigured"
        tc.cookies.set(COOKIE, make_token("", max_hours=1))
        assert tc.get("/api/v1/lessons").status_code == 401


def test_token_and_code_helpers():
    token = make_token("abc", max_hours=1, now=1000)
    assert valid_token(token, "abc", now=1000)
    assert not valid_token(token, "abd", now=1000)
    assert not valid_token(token, "abc", now=1000 + 3601)
    assert not valid_token(token, None, now=1000)
    assert check_code("abc", "abc") and not check_code("ab", "abc") and not check_code("abc", None)


def test_throttle_forgets_old_tries():
    t = Throttle(max_tries=2, window_s=60)
    t.failed("ip", now=0)
    t.failed("ip", now=1)
    assert t.blocked("ip", now=2)
    assert not t.blocked("ip", now=62)
    assert not t.blocked("other", now=2)
