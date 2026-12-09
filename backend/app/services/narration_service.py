"""Lesson narration recording service: extracts fixed scripts, synthesizes missing audio, and updates manifests."""
from __future__ import annotations

import hashlib
import json
import re
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Any, Protocol

LESSON_KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$")


class AudioLike(Protocol):
    mp3: bytes
    alignment: dict[str, Any]


class TtsLike(Protocol):
    default_voice: str

    def synthesize(self, text: str, voice: str | None = None) -> AudioLike: ...


class JobsLike(Protocol):
    def start(self, job_id: str) -> Any: ...
    def finish(self, job_id: str, result: dict[str, Any] | None = None) -> Any: ...
    def fail(self, job_id: str, error: str) -> Any: ...


def collect_scripts(content: dict[str, Any]) -> list[str]:
    """Every fixed narration of a lesson, in order, without duplicates."""
    scripts: list[str] = []
    seen: set[str] = set()

    def add(value: Any) -> None:
        if isinstance(value, str) and value.strip() and value not in seen:
            seen.add(value)
            scripts.append(value)

    for beat in content.get("beats") or []:
        add(beat.get("say"))
    add((content.get("lab") or {}).get("say"))
    add((content.get("badge") or {}).get("say"))
    for card in content.get("flashcards") or []:
        add(card.get("front"))
        add(card.get("back"))
    for cp in content.get("practice") or []:
        add(cp.get("prompt"))
    add(content.get("resourcesIntro"))
    add(content.get("quizIntro"))
    add(content.get("finalIntro"))
    return scripts


def script_hash(text: str) -> str:
    """Short SHA-1 filename stem for a narration script."""
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


def _validate_key(key: Any) -> str:
    if not isinstance(key, str) or not LESSON_KEY_RE.fullmatch(key):
        raise ValueError(f"Invalid lesson key: {key!r}")
    return key


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp:
            tmp_path = Path(tmp.name)
            tmp.write(data)
            tmp.flush()
        tmp_path.replace(path)
    except BaseException:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise


def _atomic_write_text(path: Path, text: str) -> None:
    _atomic_write_bytes(path, text.encode("utf-8"))


class NarrationService:
    """Synthesizes and caches fixed lesson narrations on disk."""

    def __init__(self, tts: TtsLike, audio_dir: Path) -> None:
        self._tts = tts
        self._audio_dir = Path(audio_dir)

    def _resolve_voice(self, voice: str | None) -> str:
        resolved = voice or self._tts.default_voice
        if not isinstance(resolved, str) or not LESSON_KEY_RE.fullmatch(resolved):
            raise ValueError(f"Invalid voice: {resolved!r}")
        return resolved

    @staticmethod
    def _has_pair(outdir: Path, stem: str) -> bool:
        return (outdir / f"{stem}.mp3").is_file() and (outdir / f"{stem}.json").is_file()

    def missing(self, content: dict[str, Any], voice: str | None = None) -> list[str]:
        """Return scripts in lesson order that do not yet have both .mp3 and .json on disk."""
        key = _validate_key(content.get("key"))
        target_voice = self._resolve_voice(voice)
        outdir = self._audio_dir / key / target_voice
        return [
            script
            for script in collect_scripts(content)
            if not self._has_pair(outdir, script_hash(script))
        ]

    def record(
        self,
        content: dict[str, Any],
        voice: str | None = None,
        on_progress: Callable[[int, int], None] | None = None,
    ) -> dict[str, int]:
        """Record missing narrations, atomically write audio/alignment/manifest, and return counts."""
        key = _validate_key(content.get("key"))
        target_voice = self._resolve_voice(voice)
        scripts = collect_scripts(content)
        total = len(scripts)

        outdir = self._audio_dir / key / target_voice
        outdir.mkdir(parents=True, exist_ok=True)
        manifest_path = outdir / "manifest.json"
        manifest: dict[str, dict[str, str]] = (
            json.loads(manifest_path.read_text(encoding="utf-8"))
            if manifest_path.is_file()
            else {}
        )

        recorded = 0
        skipped = 0
        for done, script in enumerate(scripts, start=1):
            stem = script_hash(script)
            if self._has_pair(outdir, stem):
                skipped += 1
            else:
                audio = self._tts.synthesize(script, voice=target_voice)
                _atomic_write_bytes(outdir / f"{stem}.mp3", audio.mp3)
                _atomic_write_text(
                    outdir / f"{stem}.json",
                    json.dumps(audio.alignment, ensure_ascii=False) + "\n",
                )
                recorded += 1
            manifest[script] = {"audio": f"{stem}.mp3", "alignment": f"{stem}.json"}
            if on_progress is not None:
                on_progress(done, total)

        _atomic_write_text(
            manifest_path,
            json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        )
        return {"recorded": recorded, "skipped": skipped, "total": total}

    def run_job(
        self,
        jobs: JobsLike,
        job_id: str,
        content: dict[str, Any],
        voice: str | None = None,
    ) -> None:
        """Execute a recording job and mark it finished or failed without re-raising."""
        try:
            jobs.start(job_id)
            result = self.record(content, voice=voice)
            jobs.finish(job_id, result)
        except Exception as exc:
            jobs.fail(job_id, str(exc))
