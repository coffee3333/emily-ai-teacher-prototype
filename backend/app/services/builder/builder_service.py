"""Chat-first lesson builder: intake -> slide list -> slide by slide -> finish (published + voice)."""
from __future__ import annotations

import logging
import re
import secrets
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from app.core.errors import AppError, InvalidInputError, NotFoundError
from app.db.tables import BuilderSessionRow, JobRow
from app.repositories.builder_repository import BuilderSessionRepository
from app.repositories.lesson_db_repository import LessonDbRepository
from app.services.builder import prompts
from app.services.builder.checks import check_lesson, to_dicts
from app.services.builder.deck import deck_from_plan, deck_to_lesson, plan_text, slide_text
from app.services.builder.generator import LessonGenerator, turn_ops
from app.services.builder.jobs import JobRunner
from app.services.builder.patch import MAX_OPS, PatchError, apply_patch
from app.services.builder.schemas import Brief, BriefDraft, Deck, ExplainSlide
from app.services.narration_service import NarrationService

log = logging.getLogger("emily.builder")

LAST_SLIDE = ("That was the last one. I can also find videos and reading for learners (\"find resources\") "
              "and write a quiz game (\"make the game\"). Press Done when you are happy.")


def slugify(text: str, max_len: int = 60) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:max_len].strip("-") or "item"


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _message(role: str, text: str, **extra: Any) -> dict[str, Any]:
    return {"role": role, "text": text, "at": _now(), **extra}


def _brief_from_raw(raw: dict[str, Any] | None) -> Brief:
    raw = raw or {}
    if isinstance(raw.get("topic"), str) and len(raw["topic"]) >= 3:
        try:
            return Brief.model_validate(raw)
        except Exception:
            pass
    return BriefDraft.model_validate(raw).to_brief()


class BuilderService:
    def __init__(
        self,
        sessions: BuilderSessionRepository,
        lessons: LessonDbRepository,
        generator: LessonGenerator,
        runner: JobRunner,
        narration: NarrationService,
    ) -> None:
        self._sessions = sessions
        self._lessons = lessons
        self._gen = generator
        self._runner = runner
        self._narration = narration

    # Sessions -----------------------------------------------------------------
    def create_session(self) -> BuilderSessionRow:
        session = self._sessions.create(brief={}, phase="intake")
        return self._sessions.append_chat(
            session.id, _message("emily", prompts.INTAKE_GREETING, kind="greeting")
        )

    def get(self, session_id: str) -> BuilderSessionRow:
        session = self._sessions.get(session_id)
        if not session:
            raise NotFoundError("Builder session not found.")
        return session

    # Chat ---------------------------------------------------------------------
    def chat(self, session_id: str, text: str, focus: int | None = None) -> BuilderSessionRow:
        session = self.get(session_id)
        self._require_not_busy(session_id)

        if session.phase == "intake":
            return self._intake_turn(session_id, text)

        if session.phase == "planning" and session.draft is None:
            self._sessions.append_chat(session_id, _message("teacher", text))
            self._start_plan(
                session_id,
                before_start=lambda job: self._sessions.append_chat(
                    session_id, _message("emily", "Let me try again.", job_id=job.id)
                ),
            )
            return self.get(session_id)

        if session.draft is None:
            raise InvalidInputError("The slide plan is not ready yet.", code="not_ready")

        extra = {"focus": focus} if focus is not None else {}
        session = self._sessions.append_chat(session_id, _message("teacher", text, **extra))
        deck = Deck.model_validate(session.draft)
        turn = self._gen.turn(deck, text, session.chat, focus=focus)

        draft = session.draft
        if turn.changes:
            try:
                patched = apply_patch(draft, turn_ops(turn), validate=Deck.model_validate)
                deck = Deck.model_validate(patched)
            except (PatchError, ValueError) as exc:
                return self._sessions.append_chat(
                    session_id,
                    _message(
                        "emily",
                        f"{turn.reply} But I could not apply it safely ({exc}), so nothing was changed.",
                        failed=True,
                    ),
                )
            draft = deck.model_dump(mode="json")
            fields: dict[str, Any] = {"draft": draft}
            if session.phase == "done":
                fields["phase"] = "slides"
            session = self._sessions.update(session_id, **fields)

        if turn.action == "next":
            idx = deck.next_missing()
            if idx is None:
                return self._sessions.append_chat(
                    session_id,
                    _message("emily", f"{turn.reply} All slides are made. Press Done when you are happy."),
                )
            if session.phase == "done":
                self._sessions.update(session_id, phase="slides")
            self._start_slides(
                session_id,
                [idx],
                before_start=lambda job: self._sessions.append_chat(
                    session_id, _message("emily", turn.reply, job_id=job.id)
                ),
            )
            return self.get(session_id)

        if turn.action == "all":
            missing = [i for i, item in enumerate(deck.items) if item.slide is None]
            if not missing:
                return self._sessions.append_chat(
                    session_id,
                    _message("emily", f"{turn.reply} All slides are made. Press Done when you are happy."),
                )
            if session.phase == "done":
                self._sessions.update(session_id, phase="slides")
            self._start_slides(
                session_id,
                missing,
                before_start=lambda job: self._sessions.append_chat(
                    session_id, _message("emily", turn.reply, job_id=job.id)
                ),
            )
            return self.get(session_id)

        if turn.action == "remake":
            if turn.target is None or not (0 <= turn.target < len(deck.items)):
                return self._sessions.append_chat(
                    session_id, _message("emily", "Which slide do you mean?")
                )
            deck.items[turn.target].slide = None
            remake_fields: dict[str, Any] = {"draft": deck.model_dump(mode="json")}
            if session.phase == "done":
                remake_fields["phase"] = "slides"
            self._sessions.update(session_id, **remake_fields)
            self._start_slides(
                session_id,
                [turn.target],
                wish=text,
                before_start=lambda job: self._sessions.append_chat(
                    session_id, _message("emily", turn.reply, job_id=job.id)
                ),
            )
            return self.get(session_id)

        if turn.action == "scene":
            target = turn.target if turn.target is not None else focus
            item = deck.items[target] if target is not None and 0 <= target < len(deck.items) else None
            if item is None or item.kind != "explain" or not isinstance(item.slide, ExplainSlide):
                return self._sessions.append_chat(
                    session_id,
                    _message("emily", f"{turn.reply} Animations go on explain slides that are already made. "
                             "Which slide do you mean?".strip()),
                )
            if session.phase == "done":
                self._sessions.update(session_id, phase="slides")
            self._start_scene(
                session_id,
                target,
                wish=text,
                before_start=lambda job: self._sessions.append_chat(
                    session_id, _message("emily", turn.reply, job_id=job.id)
                ),
            )
            return self.get(session_id)

        if turn.action in ("resources", "game"):
            if session.phase == "done":
                self._sessions.update(session_id, phase="slides")
            start = self._start_resources if turn.action == "resources" else self._start_game
            start(
                session_id,
                wish=text,
                before_start=lambda job: self._sessions.append_chat(
                    session_id, _message("emily", turn.reply, job_id=job.id)
                ),
            )
            return self.get(session_id)

        if turn.action == "finish":
            try:
                self.start_finish(session_id, reply=turn.reply or "Saving the lesson and recording my voice...")
            except AppError as exc:
                return self._sessions.append_chat(
                    session_id, _message("emily", exc.message, failed=True)
                )
            return self.get(session_id)

        # edit | question
        return self._sessions.append_chat(
            session_id, _message("emily", turn.reply, changes=len(turn.changes))
        )

    def _intake_turn(self, session_id: str, text: str) -> BuilderSessionRow:
        session = self._sessions.append_chat(session_id, _message("teacher", text))
        turn = self._gen.intake(session.chat)
        if not turn.ready:
            self._sessions.update(session_id, brief=turn.brief.model_dump(mode="json"))
            return self._sessions.append_chat(
                session_id, _message("emily", turn.reply, kind="intake")
            )

        self._sessions.update(
            session_id,
            brief=turn.brief.to_brief().model_dump(mode="json"),
            phase="planning",
        )
        self._start_plan(
            session_id,
            before_start=lambda job: self._sessions.append_chat(
                session_id, _message("emily", turn.reply, kind="intake", job_id=job.id)
            ),
        )
        return self.get(session_id)

    # Background jobs ----------------------------------------------------------
    def _start_plan(
        self, session_id: str, *, before_start: Callable[[JobRow], None] | None = None
    ) -> JobRow:
        session = self.get(session_id)
        brief = _brief_from_raw(session.brief)

        def work() -> dict[str, Any]:
            deck = deck_from_plan(self._gen.plan(brief))
            self._sessions.update(
                session_id, draft=deck.model_dump(mode="json"), phase="list"
            )
            text = (f'{plan_text(deck)}\n\nTell me what to change, or say "go" and I will make slide 1. '
                    "Later I can also add an animation to any explain slide.")
            self._sessions.append_chat(session_id, _message("emily", text, kind="plan"))
            return {"phase": "list", "slides": len(deck.items)}

        return self._runner.submit("plan", work, session_id=session_id, before_start=before_start)

    def _start_slides(
        self,
        session_id: str,
        indices: list[int],
        *,
        wish: str = "",
        before_start: Callable[[JobRow], None] | None = None,
    ) -> JobRow:
        session = self.get(session_id)
        brief = _brief_from_raw(session.brief)

        def work() -> dict[str, Any]:
            made: list[int] = []
            deck: Deck | None = None
            for index in indices:
                current = self.get(session_id)
                if current.draft is None:
                    break
                deck = Deck.model_validate(current.draft)
                if not (0 <= index < len(deck.items)):
                    continue
                slide = self._gen.slide(brief, deck, index, wish)
                deck.items[index].slide = slide
                self._sessions.update(
                    session_id,
                    draft=deck.model_dump(mode="json"),
                    phase="slides",
                )
                made.append(index)

            if deck is not None and made:
                all_done = deck.next_missing() is None
                if len(made) == 1:
                    idx = made[0]
                    tail = (
                        LAST_SLIDE
                        if all_done
                        else 'What do you think? Say "next", or tell me what to change.'
                    )
                    msg = f"{slide_text(deck.items[idx], idx)} {tail}"
                    self._sessions.append_chat(
                        session_id, _message("emily", msg, kind="slide", slide=idx)
                    )
                else:
                    msg = f"I made slides {made[0] + 1} to {made[-1] + 1}. Click a slide to check it."
                    if all_done:
                        msg += " " + LAST_SLIDE
                    self._sessions.append_chat(
                        session_id, _message("emily", msg, kind="slide")
                    )
            return {"made": made}

        return self._runner.submit("slide", work, session_id=session_id, before_start=before_start)

    def _start_scene(
        self,
        session_id: str,
        index: int,
        *,
        wish: str = "",
        before_start: Callable[[JobRow], None] | None = None,
    ) -> JobRow:
        session = self.get(session_id)
        brief = _brief_from_raw(session.brief)

        def work() -> dict[str, Any]:
            deck = Deck.model_validate(self.get(session_id).draft)
            scene = self._gen.scene(brief, deck, index, wish)
            current = Deck.model_validate(self.get(session_id).draft)  # the teacher may have edited meanwhile
            slide = current.items[index].slide if index < len(current.items) else None
            if not isinstance(slide, ExplainSlide):
                raise InvalidInputError("The slide changed while Emily was drawing. Try again.", code="changed")
            current.items[index].slide = slide.model_copy(update={"scene": scene.html, "scene_note": scene.note})
            current = Deck.model_validate(current.model_dump(mode="json"))  # cleans the scene once more
            self._sessions.update(session_id, draft=current.model_dump(mode="json"), phase="slides")
            self._sessions.append_chat(session_id, _message(
                "emily", f"Slide {index + 1} has an animation now: {scene.note} Tell me what to change.",
                kind="scene", slide=index))
            return {"slide": index}

        return self._runner.submit("scene", work, session_id=session_id, before_start=before_start)

    def _start_resources(
        self, session_id: str, *, wish: str = "", before_start: Callable[[JobRow], None] | None = None
    ) -> JobRow:
        brief = _brief_from_raw(self.get(session_id).brief)

        def work() -> dict[str, Any]:
            found = self._gen.resources(brief, Deck.model_validate(self.get(session_id).draft), wish)
            current = Deck.model_validate(self.get(session_id).draft)
            current.resources = found
            self._sessions.update(session_id, draft=current.model_dump(mode="json"), phase="slides")
            lines = "\n".join(f"- {r.title} ({r.source or r.kind})" for r in found)
            self._sessions.append_chat(session_id, _message(
                "emily", f"I found {len(found)} resources and checked that every link opens:\n{lines}\n"
                "Remove any you don't like, or tell me what to look for instead.", kind="resources"))
            return {"resources": len(found)}

        return self._runner.submit("resources", work, session_id=session_id, before_start=before_start)

    def _start_game(
        self, session_id: str, *, wish: str = "", before_start: Callable[[JobRow], None] | None = None
    ) -> JobRow:
        brief = _brief_from_raw(self.get(session_id).brief)

        def work() -> dict[str, Any]:
            game = self._gen.game(brief, Deck.model_validate(self.get(session_id).draft), wish)
            current = Deck.model_validate(self.get(session_id).draft)
            current.game, current.game_intro = game.questions, game.intro
            self._sessions.update(session_id, draft=current.model_dump(mode="json"), phase="slides")
            self._sessions.append_chat(session_id, _message(
                "emily", f"The quiz game is ready: {len(game.questions)} questions. Learners play it at the end "
                "of the lesson. Tell me what to change.", kind="game"))
            return {"questions": len(game.questions)}

        return self._runner.submit("game", work, session_id=session_id, before_start=before_start)

    # Direct edits & Finish ----------------------------------------------------
    def update_draft(self, session_id: str, ops: list[dict[str, Any]]) -> BuilderSessionRow:
        """Applies direct JSON Patch edits from the slide editor without adding a chat message."""
        session = self.get(session_id)
        if session.draft is None:
            raise InvalidInputError("There is no draft to edit yet.", code="bad_edit")
        if len(ops) > MAX_OPS:
            raise InvalidInputError(f"At most {MAX_OPS} patch operations are allowed.", code="bad_edit")
        try:
            updated = apply_patch(session.draft, ops, validate=Deck.model_validate)
            deck = Deck.model_validate(updated)
        except (PatchError, ValueError) as exc:
            raise InvalidInputError(str(exc), code="bad_edit") from exc
        fields: dict[str, Any] = {"draft": deck.model_dump(mode="json")}
        if session.phase == "done":
            fields["phase"] = "slides"
        return self._sessions.update(session_id, **fields)

    def start_finish(
        self,
        session_id: str,
        *,
        reply: str = "Saving the lesson and recording my voice...",
    ) -> JobRow:
        session = self.get(session_id)
        self._require_not_busy(session_id)
        if session.draft is None:
            raise InvalidInputError("Make all slides first.", code="not_ready")
        deck = Deck.model_validate(session.draft)
        if deck.next_missing() is not None:
            raise InvalidInputError("Make all slides first.", code="not_ready")

        def work() -> dict[str, Any]:
            current = self.get(session_id)
            current_deck = Deck.model_validate(current.draft)
            if not current_deck.game:  # every lesson ends with the quiz game
                try:
                    made = self._gen.game(_brief_from_raw(current.brief), current_deck)
                    current_deck.game, current_deck.game_intro = made.questions, made.intro
                    current = self._sessions.update(session_id, draft=current_deck.model_dump(mode="json"))
                except AppError as exc:
                    log.warning("finish without a quiz game: %s", exc.message)
            wrap = self._gen.wrap(current_deck)
            key = current.lesson_id or self._new_key(current_deck.title)
            raw_minutes = current.brief.get("minutes") if isinstance(current.brief, dict) else None
            minutes = int(raw_minutes) if isinstance(raw_minutes, int) and raw_minutes > 0 else None
            content = deck_to_lesson(current_deck, wrap, key=key, minutes=minutes)

            findings = check_lesson(content)
            self._sessions.update(session_id, findings=to_dicts(findings))
            errors = [f.message for f in findings if f.severity == "error"]
            if errors:
                raise InvalidInputError(f"Fix these first: {'; '.join(errors[:3])}", code="has_errors")

            title = current_deck.title
            if current.lesson_id and self._lessons.get(current.lesson_id):
                lesson = self._lessons.save_content(
                    current.lesson_id,
                    content,
                    note="Updated in the builder",
                    status="published",
                    title=title,
                    label=title,
                )
            else:
                lesson = self._lessons.create(
                    lesson_id=key,
                    title=title,
                    content=content,
                    label=title,
                    status="published",
                )

            audio = self._narration.record(content)
            self._sessions.update(session_id, lesson_id=lesson.id, phase="done")
            self._sessions.append_chat(
                session_id,
                _message(
                    "emily",
                    'Done! The lesson is saved with my voice. Press "Play the lesson" to try it.',
                    kind="done",
                    lesson_id=lesson.id,
                ),
            )
            return {"lesson_id": lesson.id, **audio}

        return self._runner.submit(
            "finish",
            work,
            session_id=session_id,
            before_start=lambda job: self._sessions.append_chat(
                session_id, _message("emily", reply, job_id=job.id)
            ),
        )

    # Helpers ------------------------------------------------------------------
    def _require_not_busy(self, session_id: str) -> None:
        if self._runner.active_for_session(session_id) is not None:
            raise InvalidInputError("Emily is still working on this lesson. Please wait.", code="busy")

    def _new_key(self, title: str) -> str:
        while True:
            key = f"{slugify(title, 40)}-{secrets.token_hex(2)}"
            if not self._lessons.get(key):
                return key
