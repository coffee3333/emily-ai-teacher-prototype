"""Slide animations ("scenes"): small HTML/CSS pictures that move, made by Claude for one explain slide.

A scene is plain HTML + CSS (usually one inline SVG with CSS keyframes). It never runs code: the
player shows it in an iframe with `sandbox=""` and a CSP that blocks every request. Cleaning here is
the second line of defence and keeps the stored lessons tidy.
"""
from __future__ import annotations

import re

MAX_SCENE_CHARS = 40_000
PLACEHOLDER = "[animation"  # how _deck_json shows a scene to Claude; never stored as a scene

_TAGS = r"(script|iframe|object|embed|frame|frameset|form|link|meta|base|audio|video|foreignobject)"
_PAIRED = re.compile(r"<\s*" + _TAGS + r"\b[^>]*>.*?<\s*/\s*\1\s*>", re.I | re.S)  # tag with its content
_SINGLE = re.compile(r"<\s*/?\s*" + _TAGS + r"\b[^>]*>", re.I)  # lone or unclosed tags
_ON_ATTR = re.compile(r"\s+on[a-z]+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)", re.I)
_JS_URL = re.compile(r"(javascript|vbscript|data:text/html)\s*:", re.I)
_EXTERNAL = re.compile(r"(?:https?:)?//[^\s\"')>]+", re.I)
_IMPORT = re.compile(r"@import[^;]*;?", re.I)


class SceneError(ValueError):
    pass


def clean_scene(html: str | None) -> str | None:
    """Returns the scene without scripts, event handlers or outside links; None when nothing is left."""
    if html is None:
        return None
    text = html.strip()
    if not text or text.startswith(PLACEHOLDER):
        return None
    if len(text) > MAX_SCENE_CHARS:
        raise SceneError("The animation is too large.")
    for _ in range(3):  # nested tricks like <scr<script>ipt>
        cleaned = _SINGLE.sub("", _PAIRED.sub("", text))
        if cleaned == text:
            break
        text = cleaned
    text = _ON_ATTR.sub("", text)
    text = _JS_URL.sub("blocked:", text)
    text = _IMPORT.sub("", text)
    # Keep the SVG/XHTML namespace names; drop every other outside address.
    text = _EXTERNAL.sub(lambda m: m.group(0) if "www.w3.org" in m.group(0) else "", text)
    text = text.strip()
    return text or None
