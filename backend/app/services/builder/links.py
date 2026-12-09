"""Checks a resource link before a learner sees it: https only, a public host, and the page really opens.

YouTube pages always answer 200 (even for deleted videos), so videos are checked through YouTube's
oEmbed endpoint instead, which also gives the video's real title.
"""
from __future__ import annotations

import ipaddress
import logging
import socket
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urljoin, urlsplit

import httpx

log = logging.getLogger("emily.links")

TIMEOUT = 6.0
MAX_REDIRECTS = 3
MAX_BYTES = 64 * 1024
USER_AGENT = "Mozilla/5.0 (compatible; EmilyLessonBuilder/1.0; link check)"
YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"}

Resolver = Callable[[str], list[str]]


@dataclass
class LinkInfo:
    url: str  # where the link ends up after redirects
    title: str = ""  # the real title when the site tells us (YouTube)
    author: str = ""


def _resolve(host: str) -> list[str]:
    return [info[4][0] for info in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)]


def public_https(url: str, resolve: Resolver = _resolve) -> bool:
    """True for https URLs whose host resolves only to public addresses (no localhost, LAN or cloud metadata)."""
    parts = urlsplit(url)
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password:
        return False
    if parts.port not in (None, 443):
        return False
    try:
        addresses = resolve(parts.hostname)
    except (OSError, UnicodeError):
        return False
    if not addresses:
        return False
    for raw in addresses:
        try:
            ip = ipaddress.ip_address(raw.split("%")[0])
        except ValueError:
            return False
        if not ip.is_global:
            return False
    return True


class LinkChecker:
    def __init__(self, *, transport: httpx.BaseTransport | None = None, resolve: Resolver = _resolve) -> None:
        self._transport = transport
        self._resolve = resolve

    def check(self, url: str) -> LinkInfo | None:
        """LinkInfo when the link works for a learner, None when it should be dropped."""
        if not public_https(url, self._resolve):
            return None
        try:
            with httpx.Client(transport=self._transport, timeout=TIMEOUT, follow_redirects=False,
                              headers={"User-Agent": USER_AGENT, "Accept-Language": "en"}) as client:
                if (urlsplit(url).hostname or "").lower() in YOUTUBE_HOSTS:
                    return self._youtube(client, url)
                return self._page(client, url)
        except httpx.HTTPError as exc:
            log.info("link %s dropped: %s", url, exc.__class__.__name__)
            return None

    def _youtube(self, client: httpx.Client, url: str) -> LinkInfo | None:
        r = client.get("https://www.youtube.com/oembed", params={"url": url, "format": "json"})
        if r.status_code != 200:
            log.info("video %s dropped: oEmbed %s", url, r.status_code)
            return None
        try:
            data = r.json()
        except ValueError:
            return None
        return LinkInfo(url=url, title=str(data.get("title") or ""), author=str(data.get("author_name") or ""))

    def _page(self, client: httpx.Client, url: str) -> LinkInfo | None:
        current = url
        for _ in range(MAX_REDIRECTS + 1):
            with client.stream("GET", current) as r:
                if r.is_redirect:
                    location = r.headers.get("location", "")
                    nxt = urljoin(current, location)
                    if not location or not public_https(nxt, self._resolve):
                        return None
                    current = nxt
                    continue
                if r.status_code >= 400:
                    log.info("link %s dropped: status %s", url, r.status_code)
                    return None
                read = 0
                for chunk in r.iter_bytes():  # reading a little proves the page really answers
                    read += len(chunk)
                    if read >= MAX_BYTES:
                        break
                return LinkInfo(url=current)
        return None
