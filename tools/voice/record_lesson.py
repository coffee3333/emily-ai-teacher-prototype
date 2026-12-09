"""Pre-record all fixed narrations of a lesson JSON with Kokoro-82M.

Usage:
    python tools/voice/record_lesson.py <lesson.json> <voice> <outdir>

Reads every `beats[].say`, `lab.say` (if present), `badge.say`, and
`flashcards[].front` and `.back` (if present), writes `<sha1[:12]>.mp3` and `<sha1[:12]>.json`
(alignment) into `<outdir>`, and updates `<outdir>/manifest.json`. Existing
audio/alignment pairs are skipped so re-runs are fast.
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path
from typing import Any

# Ensure sibling kokoro_server module is importable from any working directory.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from kokoro_server import synthesize  # noqa: E402


def collect_scripts(lesson: dict[str, Any]) -> list[str]:
    """Extract all fixed narration scripts from a lesson JSON in order."""
    scripts: list[str] = []
    seen: set[str] = set()

    def add(value: Any) -> None:
        if isinstance(value, str) and value.strip() and value not in seen:
            seen.add(value)
            scripts.append(value)

    beats = lesson.get("beats")
    if isinstance(beats, list):
        for beat in beats:
            if isinstance(beat, dict):
                add(beat.get("say"))

    lab = lesson.get("lab")
    if isinstance(lab, dict):
        add(lab.get("say"))

    badge = lesson.get("badge")
    if isinstance(badge, dict):
        add(badge.get("say"))

    flashcards = lesson.get("flashcards")
    if isinstance(flashcards, list):
        for card in flashcards:
            if isinstance(card, dict):
                add(card.get("front"))  # PROTOTYPE (Team 2): the question is read aloud too
                add(card.get("back"))

    # PROTOTYPE (Team 2): practice task prompts, quiz intro, and the final-check intro are read aloud too.
    for cp in lesson.get("practice") or []:
        if isinstance(cp, dict):
            add(cp.get("prompt"))
    add(lesson.get("quizIntro"))
    add(lesson.get("finalIntro"))
    return scripts


def script_hash(text: str) -> str:
    """Return the first 12 hex characters of the UTF-8 SHA-1 hash of text."""
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


def record_lesson(lesson_path: Path, voice: str, outdir: Path) -> None:
    """Synthesize missing scripts for lesson_path into outdir and write manifest.json."""
    lesson = json.loads(lesson_path.read_text(encoding="utf-8"))
    if not isinstance(lesson, dict):
        raise ValueError(f"Expected JSON object in {lesson_path}")

    scripts = collect_scripts(lesson)
    outdir.mkdir(parents=True, exist_ok=True)

    manifest_path = outdir / "manifest.json"
    manifest: dict[str, dict[str, str]] = {}
    if manifest_path.exists():
        try:
            existing = json.loads(manifest_path.read_text(encoding="utf-8"))
            if isinstance(existing, dict):
                manifest = existing
        except json.JSONDecodeError:
            manifest = {}

    generated = 0
    skipped = 0
    for script in scripts:
        stem = script_hash(script)
        audio_file = f"{stem}.mp3"
        alignment_file = f"{stem}.json"
        audio_path = outdir / audio_file
        alignment_path = outdir / alignment_file

        manifest[script] = {"audio": audio_file, "alignment": alignment_file}

        if audio_path.exists() and alignment_path.exists():
            skipped += 1
            print(f"[record_lesson] skip {stem} (exists)", flush=True)
            continue

        mp3_bytes, alignment, duration = synthesize(script, voice=voice)
        audio_path.write_bytes(mp3_bytes)
        alignment_path.write_text(
            json.dumps(alignment, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        generated += 1
        print(
            f"[record_lesson] wrote {audio_file} ({duration:.2f}s, {len(mp3_bytes)} bytes)",
            flush=True,
        )

    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(
        f"[record_lesson] done: {generated} generated, {skipped} skipped, "
        f"manifest updated at {manifest_path}",
        flush=True,
    )


def main(argv: list[str]) -> None:
    if len(argv) != 4:
        print(
            "Usage: python tools/voice/record_lesson.py <lesson.json> <voice> <outdir>",
            file=sys.stderr,
        )
        sys.exit(2)

    lesson_path = Path(argv[1])
    voice = argv[2]
    outdir = Path(argv[3])
    record_lesson(lesson_path, voice, outdir)


if __name__ == "__main__":
    main(sys.argv)
