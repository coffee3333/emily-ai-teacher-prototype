"""Resource search: only links Claude actually found, and only links that open, reach the learner."""
from __future__ import annotations

import httpx

from app.clients.claude_client import SearchResult
from app.services.builder.generator import LessonGenerator
from app.services.builder.links import LinkChecker, LinkInfo, public_https
from app.services.builder.schemas import Brief, Deck, DeckItem, ResourceChoice, ResourcePick

PUBLIC = {"example.org": ["93.184.215.14"], "www.youtube.com": ["142.250.1.1"], "youtu.be": ["142.250.1.2"],
          "intranet.example": ["10.0.0.5"], "meta.example": ["169.254.169.254"], "local.example": ["127.0.0.1"]}


def resolve(host: str) -> list[str]:
    if host not in PUBLIC:
        raise OSError("unknown host")
    return PUBLIC[host]


def checker(handler) -> LinkChecker:
    return LinkChecker(transport=httpx.MockTransport(handler), resolve=resolve)


def test_public_https_blocks_http_private_hosts_and_odd_ports():
    assert public_https("https://example.org/a", resolve)
    assert not public_https("http://example.org/a", resolve)
    assert not public_https("https://intranet.example/", resolve)
    assert not public_https("https://meta.example/latest", resolve)
    assert not public_https("https://local.example/", resolve)
    assert not public_https("https://example.org:8443/", resolve)
    assert not public_https("https://user:pw@example.org/", resolve)
    assert not public_https("https://nowhere.example/", resolve)


def test_page_link_follows_safe_redirects_and_drops_broken_ones():
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/old":
            return httpx.Response(301, headers={"location": "/new"})
        if path == "/new":
            return httpx.Response(200, text="<html>ok</html>")
        if path == "/to-lan":
            return httpx.Response(302, headers={"location": "https://intranet.example/admin"})
        if path == "/loop":
            return httpx.Response(302, headers={"location": "/loop"})
        return httpx.Response(404)

    c = checker(handler)
    assert c.check("https://example.org/old") == LinkInfo(url="https://example.org/new")
    assert c.check("https://example.org/gone") is None
    assert c.check("https://example.org/to-lan") is None
    assert c.check("https://example.org/loop") is None


def test_youtube_is_checked_through_oembed():
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        assert request.url.path == "/oembed"
        if "deleted" in request.url.params["url"]:
            return httpx.Response(404)
        return httpx.Response(200, json={"title": "Pricing for beginners", "author_name": "Teacher Joy"})

    c = checker(handler)
    info = c.check("https://www.youtube.com/watch?v=ok")
    assert info and info.title == "Pricing for beginners" and info.author == "Teacher Joy"
    assert c.check("https://youtu.be/deleted") is None
    assert all(u.startswith("https://www.youtube.com/oembed") for u in seen)


def test_network_errors_drop_the_link():
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("slow")

    assert checker(handler).check("https://example.org/") is None


class StubClaude:
    def __init__(self, pick: ResourcePick) -> None:
        self.pick = pick

    def search(self, system, messages, label, *, max_uses, **_):
        return SearchResult(text="notes", searches=2, candidates=[
            {"url": "https://www.youtube.com/watch?v=ok", "title": "Pricing", "page_age": ""},
            {"url": "https://example.org/guide", "title": "Guide", "page_age": ""},
            {"url": "https://example.org/gone", "title": "Gone", "page_age": ""},
        ])

    def structured(self, *args, **kwargs):
        return self.pick


def test_generator_keeps_only_found_and_working_links():
    pick = ResourcePick(items=[
        ResourceChoice(url="https://example.org/invented", kind="article", title="Made up", why="x"),
        ResourceChoice(url="https://www.youtube.com/watch?v=ok", kind="video", title="Set fair prices",
                       why="A short video.", minutes=6),
        ResourceChoice(url="https://example.org/gone", kind="article", title="Broken", why="x"),
        ResourceChoice(url="https://example.org/guide", kind="article", title="Price list guide", why="Read it."),
    ])
    claude = StubClaude(pick)
    links = LinkChecker(resolve=resolve, transport=httpx.MockTransport(
        lambda r: httpx.Response(404) if r.url.path == "/gone" else
        httpx.Response(200, json={"title": "T", "author_name": "Teacher Joy"})))
    gen = LessonGenerator(claude, links=links)  # type: ignore[arg-type]
    deck = Deck(title="Prices", goal="Write prices.", items=[DeckItem(kind="explain", title="Hi", about="Intro")])
    out = gen.resources(Brief(topic="Price lists", country="Nairobi, Kenya"), deck)
    assert [(r.kind, r.title, r.source) for r in out] == [
        ("video", "Set fair prices", "Teacher Joy"), ("article", "Price list guide", "example.org")]
    assert out[0].minutes == 6 and out[1].minutes is None
