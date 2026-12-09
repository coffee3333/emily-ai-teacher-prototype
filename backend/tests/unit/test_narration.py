"""Unit tests for lesson narration collection, recording, manifest updates, and job execution."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import pytest

from app.services.narration_service import NarrationService, collect_scripts, script_hash
from app.services.speech.tts_service import SpeechAudio


class FakeTts:
    """Fake TTS service recording every call and returning fixed MP3 bytes and alignment."""

    def __init__(self, default_voice: str = "af_heart", *, error: Exception | None = None) -> None:
        self.default_voice = default_voice
        self.error = error
        self.calls: list[tuple[str, str | None]] = []

    def synthesize(self, text: str, voice: str | None = None) -> SpeechAudio:
        self.calls.append((text, voice))
        if self.error is not None:
            raise self.error
        return SpeechAudio(
            mp3=b"ID3-FAKE-MP3",
            alignment={
                "characters": ["H", "i"],
                "character_start_times_seconds": [0.0, 0.05],
                "character_end_times_seconds": [0.05, 0.1],
            },
            duration=0.1,
        )


class FakeJobs:
    """Fake JobRepository recording lifecycle transitions in call order."""

    def __init__(self) -> None:
        self.calls: list[tuple[Any, ...]] = []

    def start(self, job_id: str) -> None:
        self.calls.append(("start", job_id))

    def finish(self, job_id: str, result: dict[str, Any] | None = None) -> None:
        self.calls.append(("finish", job_id, result))

    def fail(self, job_id: str, error: str) -> None:
        self.calls.append(("fail", job_id, error))


def test_collect_scripts_order_and_deduplication() -> None:
    content: dict[str, Any] = {
        "key": "lesson-1",
        "beats": [
            {"say": "Beat one."},
            {"say": "   "},
            {"say": "Beat two."},
            {"say": "Beat one."},
        ],
        "lab": {"say": "Try the lab."},
        "badge": {"say": "You earned the badge!"},
        "flashcards": [
            {"front": "Card front?", "back": "Beat two."},
            {"front": "Card front?", "back": "Card back."},
        ],
        "practice": [
            {"prompt": "Practice prompt."},
            {"prompt": ""},
        ],
        "quizIntro": "Quiz intro.",
        "finalIntro": "Final intro.",
    }

    assert collect_scripts(content) == [
        "Beat one.",
        "Beat two.",
        "Try the lab.",
        "You earned the badge!",
        "Card front?",
        "Card back.",
        "Practice prompt.",
        "Quiz intro.",
        "Final intro.",
    ]
    assert script_hash("Beat one.") == hashlib.sha1(b"Beat one.").hexdigest()[:12]


def test_record_writes_files_and_manifest_and_second_record_skips(tmp_path: Path) -> None:
    content: dict[str, Any] = {
        "key": "vibe-m1l1",
        "beats": [
            {"say": "Hello from Emily!"},
            {"say": "Mandazi · Kakamega."},
        ],
        "badge": {"say": "Well done!"},
    }
    tts = FakeTts(default_voice="af_heart")
    service = NarrationService(tts, tmp_path)

    assert service.missing(content) == [
        "Hello from Emily!",
        "Mandazi · Kakamega.",
        "Well done!",
    ]

    progress: list[tuple[int, int]] = []
    first = service.record(content, on_progress=lambda done, total: progress.append((done, total)))

    assert first == {"recorded": 3, "skipped": 0, "total": 3}
    assert progress == [(1, 3), (2, 3), (3, 3)]
    assert tts.calls == [
        ("Hello from Emily!", "af_heart"),
        ("Mandazi · Kakamega.", "af_heart"),
        ("Well done!", "af_heart"),
    ]
    assert service.missing(content) == []

    outdir = tmp_path / "vibe-m1l1" / "af_heart"
    assert [p.name for p in outdir.iterdir() if p.name.endswith(".tmp")] == []

    for script in collect_scripts(content):
        stem = script_hash(script)
        assert (outdir / f"{stem}.mp3").read_bytes() == b"ID3-FAKE-MP3"
        raw_alignment = (outdir / f"{stem}.json").read_text(encoding="utf-8")
        assert raw_alignment.endswith("\n")
        assert json.loads(raw_alignment)["characters"] == ["H", "i"]

    raw_manifest = (outdir / "manifest.json").read_text(encoding="utf-8")
    assert raw_manifest.endswith("\n")
    assert "Mandazi · Kakamega." in raw_manifest
    manifest = json.loads(raw_manifest)
    assert raw_manifest == json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"
    for script in collect_scripts(content):
        stem = script_hash(script)
        assert manifest[script] == {"audio": f"{stem}.mp3", "alignment": f"{stem}.json"}

    tts.calls.clear()
    second_progress: list[tuple[int, int]] = []
    second = service.record(content, on_progress=lambda done, total: second_progress.append((done, total)))

    assert second == {"recorded": 0, "skipped": 3, "total": 3}
    assert tts.calls == []
    assert second_progress == [(1, 3), (2, 3), (3, 3)]


def test_missing_and_record_handle_incomplete_file_pair(tmp_path: Path) -> None:
    content: dict[str, Any] = {
        "key": "lesson.pair_1",
        "beats": [{"say": "First line."}, {"say": "Second line."}],
    }
    tts = FakeTts()
    service = NarrationService(tts, tmp_path)
    service.record(content)

    first_stem = script_hash("First line.")
    (tmp_path / "lesson.pair_1" / "af_heart" / f"{first_stem}.json").unlink()

    assert service.missing(content) == ["First line."]
    tts.calls.clear()
    result = service.record(content)
    assert result == {"recorded": 1, "skipped": 1, "total": 2}
    assert tts.calls == [("First line.", "af_heart")]


def test_manifest_keeps_older_entries_and_overwrites_current(tmp_path: Path) -> None:
    outdir = tmp_path / "lesson_keep" / "af_heart"
    outdir.mkdir(parents=True)
    (outdir / "manifest.json").write_text(
        json.dumps(
            {
                "Older removed script": {
                    "audio": "000000000000.mp3",
                    "alignment": "000000000000.json",
                },
                "Current script": {
                    "audio": "stale.mp3",
                    "alignment": "stale.json",
                },
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    tts = FakeTts()
    service = NarrationService(tts, tmp_path)
    content: dict[str, Any] = {"key": "lesson_keep", "beats": [{"say": "Current script"}]}

    result = service.record(content)
    assert result == {"recorded": 1, "skipped": 0, "total": 1}

    manifest = json.loads((outdir / "manifest.json").read_text(encoding="utf-8"))
    stem = script_hash("Current script")
    assert manifest["Older removed script"] == {
        "audio": "000000000000.mp3",
        "alignment": "000000000000.json",
    }
    assert manifest["Current script"] == {
        "audio": f"{stem}.mp3",
        "alignment": f"{stem}.json",
    }


@pytest.mark.parametrize(
    "bad_key",
    [
        "",
        "../escape",
        "nested/key",
        ".leading-dot",
        "-leading-dash",
        "_leading-underscore",
        "has space",
        "a" * 82,
        "abc\n",
        None,
    ],
)
def test_bad_key_raises_value_error(tmp_path: Path, bad_key: Any) -> None:
    tts = FakeTts()
    service = NarrationService(tts, tmp_path)
    content: dict[str, Any] = {"beats": [{"say": "Hello!"}]}
    if bad_key is not None:
        content["key"] = bad_key

    with pytest.raises(ValueError):
        service.record(content)
    with pytest.raises(ValueError):
        service.missing(content)
    assert tts.calls == []


def test_run_job_marks_finish_with_result(tmp_path: Path) -> None:
    tts = FakeTts()
    jobs = FakeJobs()
    service = NarrationService(tts, tmp_path)
    content: dict[str, Any] = {
        "key": "job-ok",
        "beats": [{"say": "Line one."}, {"say": "Line two."}],
    }

    service.run_job(jobs, "job-1", content)

    assert jobs.calls == [
        ("start", "job-1"),
        ("finish", "job-1", {"recorded": 2, "skipped": 0, "total": 2}),
    ]


def test_run_job_marks_fail_without_raising_when_tts_raises(tmp_path: Path) -> None:
    tts = FakeTts(error=RuntimeError("kokoro unavailable"))
    jobs = FakeJobs()
    service = NarrationService(tts, tmp_path)
    content: dict[str, Any] = {
        "key": "job-fail",
        "beats": [{"say": "Line one."}],
    }

    service.run_job(jobs, "job-2", content)

    assert jobs.calls == [
        ("start", "job-2"),
        ("fail", "job-2", "kokoro unavailable"),
    ]
