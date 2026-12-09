"""The access code: one code (EMILY_ACCESS_CODE) opens the whole app.

After the right code the browser gets a signed session cookie. A cookie and not a header, because the
browser loads Emily's voice files and lab pages by URL and cannot add a header to those requests.
The cookie holds only an expiry time and its HMAC; the key comes from the code, so changing the code
locks every browser out. Without a configured code nothing opens (fail closed).
"""
from __future__ import annotations

import hashlib
import hmac
import threading
import time
from collections import deque

COOKIE = "emily_access"
MAX_TRIES = 5
TRY_WINDOW_S = 5 * 60


def _key(code: str) -> bytes:
    return hashlib.sha256(f"emily-access:{code}".encode()).digest()


def _sign(code: str, expiry: int) -> str:
    return hmac.new(_key(code), str(expiry).encode(), hashlib.sha256).hexdigest()


def make_token(code: str, max_hours: int, now: float | None = None) -> str:
    expiry = int((now if now is not None else time.time()) + max_hours * 3600)
    return f"{expiry}.{_sign(code, expiry)}"


def valid_token(token: str | None, code: str | None, now: float | None = None) -> bool:
    if not token or not code:
        return False
    expiry_text, _, signature = token.partition(".")
    if not expiry_text.isdigit() or not signature:
        return False
    expiry = int(expiry_text)
    if expiry < (now if now is not None else time.time()):
        return False
    return hmac.compare_digest(signature, _sign(code, expiry))


def check_code(given: str, code: str | None) -> bool:
    if not code:
        return False
    return hmac.compare_digest(given.strip().encode(), code.strip().encode())


class Throttle:
    """At most MAX_TRIES wrong codes per client in TRY_WINDOW_S seconds (kept in memory)."""

    def __init__(self, max_tries: int = MAX_TRIES, window_s: float = TRY_WINDOW_S) -> None:
        self._max = max_tries
        self._window = window_s
        self._tries: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def _recent(self, client: str, now: float) -> deque[float]:
        tries = self._tries.setdefault(client, deque())
        while tries and tries[0] <= now - self._window:
            tries.popleft()
        return tries

    def blocked(self, client: str, now: float | None = None) -> bool:
        with self._lock:
            return len(self._recent(client, now if now is not None else time.time())) >= self._max

    def failed(self, client: str, now: float | None = None) -> None:
        now = now if now is not None else time.time()
        with self._lock:
            self._recent(client, now).append(now)
            if len(self._tries) > 10_000:  # forget old clients so the table cannot grow without end
                for key in [k for k, v in self._tries.items() if not v]:
                    del self._tries[key]

    def reset(self, client: str) -> None:
        with self._lock:
            self._tries.pop(client, None)
