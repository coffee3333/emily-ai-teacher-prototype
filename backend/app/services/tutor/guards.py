"""Rules around the model: what it may do on a card, and what may leave the server."""
from __future__ import annotations

import re

from app.models.conversation import DEFAULT_MOOD, EMOTIONS
from app.models.lesson import LessonCard

MAX_REPLY_CHARS = 500
MAX_SENTENCES = 3
FALLBACK_REPLY = "Sorry, I could not answer that. Can you ask me about the lesson in other words?"
INTENTS = {"explain", "hint", "check", "encourage", "redirect", "smalltalk"}

ASSESSMENT_NOTE = (
    "The learner is in an assessment right now ({what}). Do NOT give the answer, do NOT say which "
    "option is right, and do NOT give a hint that solves it. Only encourage, and suggest which part "
    "of the lesson to think about again in general words."
)

_MARKDOWN = re.compile(r"(\*\*|__|`|^#+\s*|^\s*[-*]\s+)", re.MULTILINE)
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+")


def guard_in(card: LessonCard | None) -> str | None:
    """Extra rule for this turn: during the quiz and the final check Emily only encourages."""
    if card is None:
        return None
    if card.kind == "quiz":
        return ASSESSMENT_NOTE.format(what="the lesson quiz")
    if card.kind == "final":
        return ASSESSMENT_NOTE.format(what="the final check, the learner must work alone")
    return None


def clean_reply(text: str) -> str:
    """Plain text, at most 3 sentences and 500 characters, cut at a sentence end."""
    text = _MARKDOWN.sub("", text or "").strip()
    text = re.sub(r"\s+", " ", text)
    if not text:
        return ""
    sentences = _SENTENCE_END.split(text)
    out = ""
    for s in sentences[:MAX_SENTENCES]:
        candidate = f"{out} {s}".strip()
        if len(candidate) > MAX_REPLY_CHARS:
            break
        out = candidate
    if not out:  # one very long sentence
        out = text[: MAX_REPLY_CHARS - 1].rsplit(" ", 1)[0] + "…"
    return out


def guard_out(raw: dict | None) -> dict:
    """Make the model's turn safe to show and speak; a refusal or empty turn gets a fixed text."""
    raw = raw or {}
    reply = clean_reply(str(raw.get("reply", "")))
    if not reply:
        return {"reply": FALLBACK_REPLY, "intent": "redirect", "mood": "Sagura", "asks_back": True}
    mood = raw.get("mood") if raw.get("mood") in EMOTIONS else DEFAULT_MOOD
    intent = raw.get("intent") if raw.get("intent") in INTENTS else "explain"
    asks_back = reply.rstrip().endswith("?")
    return {"reply": reply, "intent": intent, "mood": mood, "asks_back": asks_back}
