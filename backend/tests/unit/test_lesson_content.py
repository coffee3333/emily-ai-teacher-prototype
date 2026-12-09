"""Unit tests for the LessonContent Pydantic schema and validation helpers."""
from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from app.schemas.lesson_content import dump_lesson, validate_lesson

LESSON_PATH = Path(__file__).resolve().parents[2] / "data" / "lessons" / "vibe-m1l1.json"


def _load_raw() -> dict[str, Any]:
    return json.loads(LESSON_PATH.read_text(encoding="utf-8"))


def test_real_lesson_validates_and_round_trips() -> None:
    raw = _load_raw()
    lesson = validate_lesson(raw)

    assert lesson.key == "vibe-m1l1"
    assert len(lesson.beats) == 6
    assert dump_lesson(lesson) == raw


def test_unknown_top_level_key_rejected() -> None:
    broken = copy.deepcopy(_load_raw())
    broken["unknownField"] = "extra"

    with pytest.raises(ValidationError):
        validate_lesson(broken)


def test_unknown_beat_key_rejected() -> None:
    broken = copy.deepcopy(_load_raw())
    broken["beats"][0]["unknownBeatField"] = "extra"

    with pytest.raises(ValidationError):
        validate_lesson(broken)


def test_empty_beats_rejected() -> None:
    broken = copy.deepcopy(_load_raw())
    broken["beats"] = []

    with pytest.raises(ValidationError, match="at least one beat"):
        validate_lesson(broken)


@pytest.mark.parametrize("bad_beat", [-1, 6, 99])
def test_flashcard_after_beat_out_of_range_rejected(bad_beat: int) -> None:
    broken = copy.deepcopy(_load_raw())
    broken["flashcards"][0]["afterBeat"] = bad_beat

    with pytest.raises(ValidationError, match="afterBeat"):
        validate_lesson(broken)


@pytest.mark.parametrize("bad_answer", [-1, 4, 10])
def test_quiz_answer_out_of_range_rejected(bad_answer: int) -> None:
    broken = copy.deepcopy(_load_raw())
    broken["quiz"][0]["a"] = bad_answer

    with pytest.raises(ValidationError, match="Quiz question"):
        validate_lesson(broken)


def test_flashcard_with_options_missing_correct_rejected() -> None:
    broken = copy.deepcopy(_load_raw())
    del broken["flashcards"][1]["correct"]

    with pytest.raises(ValidationError, match="correct"):
        validate_lesson(broken)


@pytest.mark.parametrize("bad_correct", [-1, 4])
def test_flashcard_with_options_out_of_range_correct_rejected(bad_correct: int) -> None:
    broken = copy.deepcopy(_load_raw())
    broken["flashcards"][1]["correct"] = bad_correct

    with pytest.raises(ValidationError, match="correct"):
        validate_lesson(broken)


@pytest.mark.parametrize("bad_option", [None, -1, 3])
def test_practice_checkpoint_with_options_invalid_correct_option_rejected(
    bad_option: int | None,
) -> None:
    broken = copy.deepcopy(_load_raw())
    broken["finalPool"][2]["correctOption"] = bad_option

    with pytest.raises(ValidationError, match="correctOption"):
        validate_lesson(broken)


def test_practice_item_with_options_out_of_range_rejected() -> None:
    broken = copy.deepcopy(_load_raw())
    broken["practice"][0]["options"] = ["Option A", "Option B"]
    broken["practice"][0]["correctOption"] = 2

    with pytest.raises(ValidationError, match="correctOption"):
        validate_lesson(broken)
