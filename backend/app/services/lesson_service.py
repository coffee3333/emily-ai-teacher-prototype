"""Lesson logic: find a lesson, attach audio links, and build what the tutor may know."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from app.core.errors import NotFoundError
from app.models.lesson import Lesson, LessonCard, LessonMeta, TutorContext
from app.repositories.lesson_repository import LessonRepository, MediaRepository

MEDIA_PREFIX = "/api/v1/media"
REACTIONS_KEY = "reactions"
MAX_MATERIAL_CHARS = 6000
MAX_CARD_CHARS = 2500


class LessonService:
    def __init__(self, lessons: LessonRepository, media: MediaRepository) -> None:
        self._lessons = lessons
        self._media = media

    # Lessons ---------------------------------------------------------------
    def list_lessons(self) -> list[LessonMeta]:
        return self._lessons.list_meta()

    def get_lesson(self, lesson_id: str, *, working: bool = False) -> Lesson:
        """The version learners get; `working=True` is the working copy."""
        lesson = self._lessons.get(lesson_id, working=working)
        if lesson is None:
            raise NotFoundError(f"Lesson {lesson_id!r} not found.")
        return lesson

    # Audio -----------------------------------------------------------------
    def audio_links(self, key: str) -> dict[str, dict[str, dict[str, str]]]:
        """voice -> script -> {audio, alignment} URLs of the pre-recorded narration."""
        out: dict[str, dict[str, dict[str, str]]] = {}
        for voice in self._media.voices(key):
            base = f"{MEDIA_PREFIX}/{key}/{voice}/"
            out[voice] = {
                script: {"audio": base + e["audio"], "alignment": base + e["alignment"]}
                for script, e in self._media.manifest(key, voice).items()
            }
        return out

    def reaction_links(self) -> dict[str, dict[str, dict[str, str]]]:
        return self.audio_links(REACTIONS_KEY)

    def media_path(self, key: str, voice: str, file: str) -> Path:
        path = self._media.resolve(key, voice, file)
        if path is None:
            raise NotFoundError("Recording not found.")
        return path

    # Tutor context ---------------------------------------------------------
    def tutor_context(self, lesson_id: str, card_ref: str | None, revealed: bool = False) -> TutorContext:
        lesson = self.get_lesson(lesson_id)
        return TutorContext(
            lesson_id=lesson.meta.id,
            material=self.material(lesson),
            card=self.card(lesson, card_ref, revealed) if card_ref else None,
            misconceptions=[str(m) for m in lesson.content.get("misconceptions", [])],
        )

    @staticmethod
    def material(lesson: Lesson) -> str:
        """Lesson text the AI may use: beats and takeaways (no quiz answers)."""
        c = lesson.content
        body = "\n\n".join(f"## {b['title']}\n{b['body']}" for b in c.get("beats", []))
        takeaways = "\n".join(f"- {t}" for t in c.get("takeaways", []))
        text = (
            f'Current lesson: "{lesson.title}"\n\n'
            f"Lesson content the learner is looking at:\n{body[:MAX_MATERIAL_CHARS]}"
        )
        return f"{text}\n\nKey takeaways:\n{takeaways}" if takeaways else text

    @staticmethod
    def card(lesson: Lesson, ref: str, revealed: bool = False) -> LessonCard | None:
        """The card behind a reference from the player (same refs as src/demo/mission.ts).

        The text is taken from the lesson on the server, never from the browser. Quiz cards carry
        no text, so the tutor cannot be asked for the answer key.
        """
        c = lesson.content
        kind, _, arg = ref.partition(":")
        text: str | None
        if kind == "beat":
            beat = _item(c.get("beats"), arg)
            if beat is None:
                return None
            title, text = beat["title"], beat["body"]
        elif kind == "flash":
            flash = _item(c.get("flashcards"), arg)
            if flash is None:
                return None
            title = "Question"
            text = f"Question: {flash['front']}\nAnswer: {flash['back']}" if revealed else flash["front"]
        elif kind == "practice":
            cp = next((p for p in c.get("practice", []) if str(p.get("id")) == arg), None)
            if cp is None:
                return None
            title = cp["title"]
            case = f"\nCase: {cp['caseText']}" if cp.get("caseText") else ""
            text = f"Practice task: {cp['prompt']}{case}\nGive only a small hint, never the answer."
        elif kind == "lab" and c.get("lab"):
            title, text = c["lab"]["title"], c["lab"]["caption"]
        elif kind == "quiz":
            title, text = "Check your understanding", None
        elif kind == "final":
            title = "Final check"
            text = "This is the final check. The learner must work alone: do not help with the answer, only encourage."
        elif kind == "badge":
            title = c.get("badge", {}).get("title", "Badge")
            text = "Lesson finished. Takeaways:\n" + "\n".join(f"- {t}" for t in c.get("takeaways", []))
        else:
            return None
        return LessonCard(ref=ref, kind=kind, title=title, text=text[:MAX_CARD_CHARS] if text else None)


def _item(items: Any, arg: str) -> dict[str, Any] | None:
    if not isinstance(items, list) or not arg.isdigit():
        return None
    i = int(arg)
    return items[i] if 0 <= i < len(items) else None
