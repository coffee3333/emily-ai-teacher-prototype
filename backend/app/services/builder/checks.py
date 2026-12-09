"""Quality checks for a whole lesson draft before teacher submission.

Ports deterministic rules from `localChecks` in `src/lib/practicePrompts.ts` (Team 2)
and adds lesson-level speech, cue, beat, quiz, and takeaway checks.
"""
from __future__ import annotations

import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import ValidationError

from app.schemas.lesson_content import LessonContent, PracticeCheckpoint

MAX_SPEECH_CHARS = 600
MIN_BEAT_BODY_CHARS = 40
_NORM_RE = re.compile(r"[^a-z0-9°]+")


@dataclass(frozen=True)
class Finding:
    item: str
    severity: Literal["error", "warn"]
    code: str
    message: str


def norm(text: str) -> str:
    """Lowercase alphanumeric normalization matching practicePrompts.ts."""
    return _NORM_RE.sub(" ", text.lower()).strip()


def _any_keyword_in_back(keywords: list[str], back: str) -> bool:
    back_norm = norm(back)
    if not back_norm:
        return False
    for keyword in keywords:
        for variant in keyword.split("|"):
            variant_norm = norm(variant)
            if variant_norm and variant_norm in back_norm:
                return True
    return False


def _check_checkpoint(
    cp: PracticeCheckpoint,
    item: str,
    *,
    require_scaffolding: bool,
    add: Callable[[str, Literal["error", "warn"], str, str], None],
) -> None:
    if len(cp.checklist) != 3:
        add(item, "error", "structure", f"Checklist has {len(cp.checklist)} points, not 3.")
    if cp.kind != "explain" and not cp.caseText.strip():
        add(item, "error", "missing", "No case text.")
    if cp.kind == "task" and not cp.starter.strip():
        add(item, "warn", "missing", "Task without a half-finished starter (completion task).")
    if cp.kind == "decide_why":
        if len(cp.options) < 2:
            add(item, "error", "structure", "Needs at least 2 options.")
        if cp.correctOption is None or not (0 <= cp.correctOption < len(cp.options)):
            add(item, "error", "range", "No valid correct option.")

    seen_points: set[str] = set()
    for point in cp.checklist:
        if point.id in seen_points:
            add(item, "error", "duplicate", f'Checklist point id "{point.id}" is used twice.')
        seen_points.add(point.id)

        hints = [h for h in point.hints if h.strip()]
        if require_scaffolding and len(hints) < 2:
            add(item, "error", "missing", f"Point {point.id}: only {len(hints)} hint(s); 2-3 needed.")
        if len(point.hints) > 3:
            add(item, "warn", "structure", f"Point {point.id}: {len(point.hints)} hints; 3 is the maximum.")
        if require_scaffolding and not point.workedStep.strip():
            add(item, "error", "missing", f"Point {point.id}: no worked step.")

        worked_norm = norm(point.workedStep)
        text_norm = norm(point.text)
        for idx, hint in enumerate(point.hints):
            hint_norm = norm(hint)
            if not hint_norm:
                continue
            if worked_norm and hint_norm == worked_norm:
                add(item, "warn", "leak", f"Point {point.id}: hint {idx + 1} is the worked step itself.")
            elif len(text_norm) > 12 and text_norm in hint_norm:
                add(item, "warn", "leak", f"Point {point.id}: hint {idx + 1} repeats the expected answer.")


def check_lesson(raw: dict[str, Any]) -> list[Finding]:
    """Validate a raw lesson draft and return all quality findings."""
    try:
        lesson = LessonContent.model_validate(raw)
    except ValidationError as exc:
        return [
            Finding(
                item="lesson",
                severity="error",
                code="schema",
                message=(
                    f"{'.'.join(str(part) for part in err['loc'])}: {err['msg']}"
                    if err.get("loc")
                    else str(err.get("msg", "Invalid lesson schema."))
                ),
            )
            for err in exc.errors()
        ]

    findings: list[Finding] = []

    def add(item: str, severity: Literal["error", "warn"], code: str, message: str) -> None:
        findings.append(Finding(item=item, severity=severity, code=code, message=message))

    final_pool = lesson.finalPool or []

    # Ported practicePrompts.ts localChecks rules
    seen_ids: set[str] = set()
    for cp in lesson.practice:
        if cp.id in seen_ids:
            add(f"practice:{cp.id}", "error", "duplicate", f'Id "{cp.id}" is used twice.')
        seen_ids.add(cp.id)
    for cp in final_pool:
        if cp.id in seen_ids:
            add(f"final:{cp.id}", "error", "duplicate", f'Id "{cp.id}" is used twice.')
        seen_ids.add(cp.id)

    for idx, card in enumerate(lesson.flashcards):
        flash_item = f"flash:{idx}"
        keywords = [k for k in card.keywords if k.strip()]
        if card.options:
            pass  # a choice card is checked by its right option, it needs no keywords
        elif not keywords:
            add(flash_item, "warn", "missing", 'No keywords: the "you said you knew it" check cannot run.')
        elif not _any_keyword_in_back(keywords, card.back):
            add(flash_item, "warn", "structure", "None of the keywords appears in the answer on the back.")

    # Lessons from the chat builder have no practice tasks and no final exam; that is fine.
    if (lesson.practice or final_pool) and len(final_pool) < 3:
        add(
            "lesson",
            "warn",
            "structure",
            f"Final pool has {len(final_pool)} cases; 3 or more are needed so neighbours get different cases.",
        )

    for cp in lesson.practice:
        _check_checkpoint(cp, f"practice:{cp.id}", require_scaffolding=True, add=add)
    for cp in final_pool:
        _check_checkpoint(cp, f"final:{cp.id}", require_scaffolding=False, add=add)

    practice_cases = {norm(cp.caseText) for cp in lesson.practice if norm(cp.caseText)}
    for cp in final_pool:
        if cp.caseText and norm(cp.caseText) in practice_cases:
            add(f"final:{cp.id}", "warn", "copyable", "Same case as a practice checkpoint.")

    # Lesson-level rules: beats, cues/moods, speech, quiz, takeaways
    for idx, beat in enumerate(lesson.beats):
        beat_item = f"beat:{idx}"
        if len(beat.body.strip()) < MIN_BEAT_BODY_CHARS:
            add(beat_item, "warn", "structure", f"Beat body is shorter than {MIN_BEAT_BODY_CHARS} characters.")
        if len(beat.say) > MAX_SPEECH_CHARS:
            add(beat_item, "error", "speech", f"Beat say is {len(beat.say)} characters (max {MAX_SPEECH_CHARS}).")
        for cue in beat.cues or []:
            if not cue.at.strip() or cue.at not in beat.say:
                add(beat_item, "error", "cue", f'Cue phrase "{cue.at}" does not appear in beat say.')
        for mood in beat.moods or []:
            if not mood.at.strip() or mood.at not in beat.say:
                add(beat_item, "error", "cue", f'Mood phrase "{mood.at}" does not appear in beat say.')

    game = lesson.quizMode == "game"
    low, high = (3, 10) if game else (3, 6)
    if lesson.quiz and not (low <= len(lesson.quiz) <= high):
        add("lesson", "warn", "structure", f"Quiz has {len(lesson.quiz)} question(s); {low}-{high} expected.")

    seen_questions: set[str] = set()
    for idx, q in enumerate(lesson.quiz):
        quiz_item = f"quiz:{idx}"
        if game and not 2 <= len(q.opts) <= 4:
            add(quiz_item, "error", "structure", f"Game question has {len(q.opts)} answer(s), not 2 to 4.")
        elif not game and len(q.opts) != 4:
            add(quiz_item, "error", "structure", f"Quiz question has {len(q.opts)} option(s), not 4.")
        if q.a != 0:
            add(
                quiz_item,
                "warn",
                "guessable",
                f"Right quiz option is at index {q.a}, not 0 (the player rotates options itself).",
            )
        q_norm = norm(q.q)
        if q_norm in seen_questions:
            add(quiz_item, "error", "duplicate", f'Duplicate quiz question "{q.q}".')
        seen_questions.add(q_norm)

    if not any(t.strip() for t in lesson.takeaways):
        add("lesson", "warn", "missing", "Lesson has no takeaways.")

    if lesson.quizIntro is not None and len(lesson.quizIntro) > MAX_SPEECH_CHARS:
        add("lesson", "error", "speech", f"quizIntro is {len(lesson.quizIntro)} characters (max {MAX_SPEECH_CHARS}).")
    if lesson.finalIntro is not None and len(lesson.finalIntro) > MAX_SPEECH_CHARS:
        add("lesson", "error", "speech", f"finalIntro is {len(lesson.finalIntro)} characters (max {MAX_SPEECH_CHARS}).")
    if len(lesson.badge.say) > MAX_SPEECH_CHARS:
        add("lesson", "error", "speech", f"badge.say is {len(lesson.badge.say)} characters (max {MAX_SPEECH_CHARS}).")

    return findings


def has_errors(findings: Iterable[Finding]) -> bool:
    """Return True if any finding has severity 'error'."""
    return any(f.severity == "error" for f in findings)


def to_dicts(findings: Iterable[Finding]) -> list[dict[str, str]]:
    """Convert findings to JSON-serializable dicts for storage."""
    return [
        {
            "item": f.item,
            "severity": f.severity,
            "code": f.code,
            "message": f.message,
        }
        for f in findings
    ]
