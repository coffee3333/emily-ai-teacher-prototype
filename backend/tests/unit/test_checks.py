"""Unit tests for lesson draft quality checks (app.services.builder.checks)."""
from __future__ import annotations

import copy
import json
from typing import Any

import pytest

from app.core.config import BACKEND_DIR
from app.services.builder.checks import Finding, check_lesson, has_errors, to_dicts

LESSON_PATH = BACKEND_DIR / "data" / "lessons" / "vibe-m1l1.json"


@pytest.fixture(scope="module")
def real_lesson() -> dict[str, Any]:
    return json.loads(LESSON_PATH.read_text(encoding="utf-8"))


@pytest.fixture
def draft(real_lesson: dict[str, Any]) -> dict[str, Any]:
    return copy.deepcopy(real_lesson)


def _assert_finding(
    findings: list[Finding],
    *,
    item: str,
    code: str,
    severity: str | None = None,
) -> Finding:
    matches = [
        f
        for f in findings
        if f.item == item and f.code == code and (severity is None or f.severity == severity)
    ]
    assert matches, f"Expected finding ({item=}, {code=}, {severity=}), got: {findings}"
    return matches[0]


def test_real_lesson_has_no_errors(real_lesson: dict[str, Any]) -> None:
    findings = check_lesson(real_lesson)
    errors = [f for f in findings if f.severity == "error"]
    assert errors == []
    assert has_errors(findings) is False
    serialized = to_dicts(findings)
    assert len(serialized) == len(findings)
    for row in serialized:
        assert set(row.keys()) == {"item", "severity", "code", "message"}


def test_schema_error_reported_and_stops_early(draft: dict[str, Any]) -> None:
    del draft["key"]
    # Also introduce downstream rule violations that must NOT run when schema validation fails.
    draft["takeaways"] = []
    draft["beats"][0]["cues"][0]["at"] = "phrase not in say"

    findings = check_lesson(draft)
    assert len(findings) == 1
    assert findings[0].item == "lesson"
    assert findings[0].severity == "error"
    assert findings[0].code == "schema"
    assert "key" in findings[0].message
    assert has_errors(findings) is True


# ── Ported practicePrompts.ts localChecks rules ─────────────────────────────


def test_duplicate_checkpoint_id(draft: dict[str, Any]) -> None:
    draft["practice"][1]["id"] = "c1"
    findings = check_lesson(draft)
    _assert_finding(findings, item="practice:c1", code="duplicate", severity="error")


def test_flashcard_keywords_missing(draft: dict[str, Any]) -> None:
    draft["flashcards"][0]["keywords"] = []
    findings = check_lesson(draft)
    _assert_finding(findings, item="flash:0", code="missing", severity="warn")


def test_flashcard_no_keyword_variant_in_back(draft: dict[str, Any]) -> None:
    draft["flashcards"][3]["keywords"] = ["elephant|giraffe", "spaceship"]
    findings = check_lesson(draft)
    _assert_finding(findings, item="flash:3", code="structure", severity="warn")


def test_flashcard_pipe_variant_counts_when_one_matches(draft: dict[str, Any]) -> None:
    draft["flashcards"][3]["keywords"] = ["nonexistent|look"]
    findings = check_lesson(draft)
    assert not any(f.item == "flash:3" for f in findings)


def test_checklist_not_three_points(draft: dict[str, Any]) -> None:
    draft["practice"][0]["checklist"].pop()
    findings = check_lesson(draft)
    _assert_finding(findings, item="practice:c1", code="structure", severity="error")


def test_missing_case_text_for_non_explain(draft: dict[str, Any]) -> None:
    draft["practice"][0]["caseText"] = ""
    findings = check_lesson(draft)
    _assert_finding(findings, item="practice:c1", code="missing", severity="error")


def test_task_without_starter_warns(draft: dict[str, Any]) -> None:
    draft["practice"][0]["starter"] = ""
    findings = check_lesson(draft)
    _assert_finding(findings, item="practice:c1", code="missing", severity="warn")


def test_decide_why_too_few_options(draft: dict[str, Any]) -> None:
    draft["finalPool"][2]["options"] = ["Only one option"]
    draft["finalPool"][2]["correctOption"] = 0
    findings = check_lesson(draft)
    _assert_finding(findings, item="final:x3", code="structure", severity="error")


def test_decide_why_missing_correct_option(draft: dict[str, Any]) -> None:
    draft["finalPool"][2]["options"] = []
    draft["finalPool"][2]["correctOption"] = None
    findings = check_lesson(draft)
    _assert_finding(findings, item="final:x3", code="range", severity="error")


def test_hints_too_few(draft: dict[str, Any]) -> None:
    draft["practice"][0]["checklist"][0]["hints"] = ["Only one hint."]
    findings = check_lesson(draft)
    _assert_finding(findings, item="practice:c1", code="missing", severity="error")


def test_hints_too_many(draft: dict[str, Any]) -> None:
    draft["practice"][0]["checklist"][0]["hints"] = ["Hint 1", "Hint 2", "Hint 3", "Hint 4"]
    findings = check_lesson(draft)
    _assert_finding(findings, item="practice:c1", code="structure", severity="warn")


def test_missing_worked_step(draft: dict[str, Any]) -> None:
    draft["practice"][0]["checklist"][0]["workedStep"] = ""
    findings = check_lesson(draft)
    _assert_finding(findings, item="practice:c1", code="missing", severity="error")


def test_hint_leaks_worked_step(draft: dict[str, Any]) -> None:
    worked = draft["practice"][0]["checklist"][0]["workedStep"]
    draft["practice"][0]["checklist"][0]["hints"][0] = worked
    findings = check_lesson(draft)
    _assert_finding(findings, item="practice:c1", code="leak", severity="warn")


def test_hint_leaks_point_text(draft: dict[str, Any]) -> None:
    point_text = draft["practice"][0]["checklist"][0]["text"]
    draft["practice"][0]["checklist"][0]["hints"][0] = f"Make sure your answer {point_text}"
    findings = check_lesson(draft)
    _assert_finding(findings, item="practice:c1", code="leak", severity="warn")


def test_final_case_equal_to_practice_case_is_copyable(draft: dict[str, Any]) -> None:
    draft["finalPool"][1]["caseText"] = draft["practice"][0]["caseText"]
    findings = check_lesson(draft)
    _assert_finding(findings, item="final:x2", code="copyable", severity="warn")


def test_fewer_than_three_final_cases_warns(draft: dict[str, Any]) -> None:
    draft["finalPool"].pop()
    findings = check_lesson(draft)
    _assert_finding(findings, item="lesson", code="structure", severity="warn")


# ── New lesson-level rules ───────────────────────────────────────────────────


def test_cue_phrase_missing_from_beat_say(draft: dict[str, Any]) -> None:
    draft["beats"][2]["cues"][0]["at"] = "phrase absent from beat speech"
    findings = check_lesson(draft)
    _assert_finding(findings, item="beat:2", code="cue", severity="error")


def test_mood_phrase_missing_from_beat_say(draft: dict[str, Any]) -> None:
    draft["beats"][2]["moods"][0]["at"] = "mood phrase absent from beat speech"
    findings = check_lesson(draft)
    _assert_finding(findings, item="beat:2", code="cue", severity="error")


def test_beat_say_over_600_chars(draft: dict[str, Any]) -> None:
    draft["beats"][2]["say"] = draft["beats"][2]["say"] + " " + ("x" * 600)
    findings = check_lesson(draft)
    _assert_finding(findings, item="beat:2", code="speech", severity="error")


def test_beat_body_under_40_chars(draft: dict[str, Any]) -> None:
    draft["beats"][2]["body"] = "Short beat body."
    findings = check_lesson(draft)
    _assert_finding(findings, item="beat:2", code="structure", severity="warn")


def test_quiz_fewer_than_three_questions_warns(draft: dict[str, Any]) -> None:
    draft["quiz"] = draft["quiz"][:2]
    findings = check_lesson(draft)
    _assert_finding(findings, item="lesson", code="structure", severity="warn")


def test_quiz_more_than_six_questions_warns(draft: dict[str, Any]) -> None:
    for n in range(3):
        draft["quiz"].append(
            {
                "q": f"Extra unique quiz question number {n}?",
                "opts": ["Right", "Wrong 1", "Wrong 2", "Wrong 3"],
                "a": 0,
                "fb": "Explanation.",
            }
        )
    findings = check_lesson(draft)
    _assert_finding(findings, item="lesson", code="structure", severity="warn")


def test_quiz_question_not_four_options(draft: dict[str, Any]) -> None:
    draft["quiz"][1]["opts"].pop()
    findings = check_lesson(draft)
    _assert_finding(findings, item="quiz:1", code="structure", severity="error")


def test_quiz_right_option_not_index_zero_is_guessable(draft: dict[str, Any]) -> None:
    draft["quiz"][1]["a"] = 2
    findings = check_lesson(draft)
    _assert_finding(findings, item="quiz:1", code="guessable", severity="warn")


def test_duplicate_quiz_question(draft: dict[str, Any]) -> None:
    draft["quiz"][1]["q"] = draft["quiz"][0]["q"]
    findings = check_lesson(draft)
    _assert_finding(findings, item="quiz:1", code="duplicate", severity="error")


def test_empty_takeaways_warns(draft: dict[str, Any]) -> None:
    draft["takeaways"] = []
    findings = check_lesson(draft)
    _assert_finding(findings, item="lesson", code="missing", severity="warn")


def test_quiz_intro_over_600_chars(draft: dict[str, Any]) -> None:
    draft["quizIntro"] = "a" * 601
    findings = check_lesson(draft)
    _assert_finding(findings, item="lesson", code="speech", severity="error")


def test_final_intro_over_600_chars(draft: dict[str, Any]) -> None:
    draft["finalIntro"] = "a" * 601
    findings = check_lesson(draft)
    _assert_finding(findings, item="lesson", code="speech", severity="error")


def test_badge_say_over_600_chars(draft: dict[str, Any]) -> None:
    draft["badge"]["say"] = "a" * 601
    findings = check_lesson(draft)
    _assert_finding(findings, item="lesson", code="speech", severity="error")
