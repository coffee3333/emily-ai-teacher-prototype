"""Domain objects for a tutor conversation."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

# The 11 emotions of the Rive avatar (src/lib/emilyMoods.ts).
EMOTIONS: tuple[str, ...] = (
    "Talking", "Idle", "Celebration", "Confident", "Wink", "Vsign",
    "Sagura", "Idea", "Happy", "Funny", "Curious",
)
DEFAULT_MOOD = "Happy"

Intent = Literal["explain", "hint", "check", "encourage", "redirect", "smalltalk"]


@dataclass(frozen=True)
class TutorReply:
    reply: str
    intent: str
    mood: str
    asks_back: bool


@dataclass(frozen=True)
class TutorSession:
    id: str
    lesson_id: str
