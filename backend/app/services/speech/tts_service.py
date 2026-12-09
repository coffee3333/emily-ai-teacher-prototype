"""Emily's voice: Kokoro-82M text-to-speech with character alignment for the lip sync.

The synthesis code is taken unchanged from tools/voice/kokoro_server.py (split into sentences,
short pause between them, alignment weighted by character, mono MP3 at 48 kbit/s). The alignment
has the ElevenLabs shape the avatar already reads: characters plus start and end times.
"""
from __future__ import annotations

import logging
import math
import re
import threading
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import lameenc
import numpy as np

from app.core.errors import InvalidInputError, UnavailableError

log = logging.getLogger("emily.tts")

PAUSE_SECONDS = 0.18
SAMPLE_RATE = 24000
MP3_BITRATE_KBPS = 48
MP3_QUALITY = 2
CACHE_SIZE = 64
MAX_PARALLEL = 4

# Split after sentence-ending punctuation (and optional closing quotes/brackets)
# followed by whitespace and at least one non-whitespace character.
SENTENCE_GAP_RE = re.compile(r'([.!?…]+["\'”’)\]]*)(\s+)(?=\S)')


@dataclass(frozen=True)
class SpeechAudio:
    mp3: bytes
    alignment: dict[str, list[Any]]
    duration: float


def lang_for_voice(voice: str) -> str:
    """British voices start with 'b' and use en-gb; others default to en-us."""
    return "en-gb" if voice.startswith("b") else "en-us"


def split_sentences(text: str) -> list[tuple[str, str]]:
    """Split text into (sentence, gap_after) pairs preserving every character."""
    parts: list[tuple[str, str]] = []
    pos = 0
    for match in SENTENCE_GAP_RE.finditer(text):
        parts.append((text[pos : match.end(1)], match.group(2)))
        pos = match.end(2)
    if pos < len(text) or not parts:
        parts.append((text[pos:], ""))
    return parts


def append_weighted_alignment(
    characters: list[str], starts: list[float], ends: list[float],
    segment: str, start_time: float, duration: float,
) -> None:
    """Distribute duration across segment chars (alnum weight 1.0, others 0.5)."""
    if not segment:
        return
    weights = [1.0 if ch.isalnum() else 0.5 for ch in segment]
    total_weight = sum(weights)
    cursor = start_time
    for ch, weight in zip(segment, weights):
        next_time = cursor + duration * (weight / total_weight)
        characters.append(ch)
        starts.append(round(cursor, 4))
        ends.append(round(next_time, 4))
        cursor = next_time


def encode_mp3(samples: np.ndarray, sample_rate: int = SAMPLE_RATE) -> bytes:
    """Encode mono float32 PCM samples to MP3 (24000 Hz, 48 kbit/s, quality 2)."""
    pcm16 = (np.clip(samples, -1.0, 1.0) * 32767.0).astype("<i2")
    encoder = lameenc.Encoder()
    encoder.set_bit_rate(MP3_BITRATE_KBPS)
    encoder.set_in_sample_rate(sample_rate)
    encoder.set_channels(1)
    encoder.set_quality(MP3_QUALITY)
    return bytes(encoder.encode(pcm16.tobytes()) + encoder.flush())


class TtsService:
    def __init__(self, model_path: Path, voices_path: Path, *, default_voice: str,
                 default_speed: float, max_chars: int) -> None:
        self._model_path = model_path
        self._voices_path = voices_path
        self.default_voice = default_voice
        self.default_speed = default_speed
        self.max_chars = max_chars
        self._kokoro: Any = None
        self._lock = threading.Lock()
        self._cache: OrderedDict[tuple[str, str, float], SpeechAudio] = OrderedDict()

    @property
    def ready(self) -> bool:
        return self._kokoro is not None

    def load(self) -> None:
        from kokoro_onnx import Kokoro  # heavy import, only when the voice is used

        with self._lock:
            if self._kokoro is None:
                kokoro = Kokoro(str(self._model_path), str(self._voices_path))
                # The voices file is a lazy zip; reading it from several threads at once breaks it.
                # Load every voice into memory once so sentences can be rendered in parallel.
                voices = kokoro.voices
                kokoro.voices = {name: voices[name] for name in voices.keys()}
                self._kokoro = kokoro
                log.info("Kokoro loaded (%d voices)", len(self._kokoro.get_voices()))

    def voices(self) -> list[str]:
        return sorted(self._engine().get_voices())

    def synthesize(self, text: str, voice: str | None = None, speed: float | None = None) -> SpeechAudio:
        voice = voice or self.default_voice
        speed = self.default_speed if speed is None else float(speed)
        text = text.strip()
        if not text:
            raise InvalidInputError("Text is empty.")
        if len(text) > self.max_chars:
            raise InvalidInputError(f"Text too long (max {self.max_chars} characters).")
        if not math.isfinite(speed) or not 0.5 <= speed <= 2.0:
            raise InvalidInputError("Speed must be between 0.5 and 2.0.")
        if voice not in self.voices():
            raise InvalidInputError(f"Unknown voice: {voice!r}")

        key = (text, voice, round(speed, 3))
        with self._lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return self._cache[key]
        audio = self._render(text, voice, speed)
        with self._lock:
            self._cache[key] = audio
            while len(self._cache) > CACHE_SIZE:
                self._cache.popitem(last=False)
        return audio

    @staticmethod
    def _sentence(kokoro: Any, sentence: str, voice: str, speed: float, count: int) -> tuple[np.ndarray, int]:
        try:
            raw, sr = kokoro.create(sentence, voice=voice, speed=speed, lang=lang_for_voice(voice))
            return np.asarray(raw, dtype=np.float32).ravel(), int(sr)
        except ValueError as exc:
            # Allow punctuation-only chunks when other sentences exist.
            if count > 1 and "phoneme" in str(exc).lower():
                return np.zeros(0, dtype=np.float32), 0
            raise InvalidInputError("This text cannot be spoken.") from exc

    def _engine(self) -> Any:
        if self._kokoro is None:
            raise UnavailableError("Emily's voice is still loading.", code="tts_unavailable")
        return self._kokoro

    def _render(self, text: str, voice: str, speed: float) -> SpeechAudio:
        kokoro = self._engine()
        parts = split_sentences(text)
        # Sentences are rendered in parallel (about 30 % faster for a 3-sentence reply) and joined
        # in order afterwards, so the audio is exactly the same as rendering them one by one.
        with ThreadPoolExecutor(max_workers=min(len(parts), MAX_PARALLEL)) as pool:
            rendered = list(pool.map(lambda part: self._sentence(kokoro, part[0], voice, speed, len(parts)), parts))

        chunks: list[np.ndarray] = []
        characters: list[str] = []
        starts: list[float] = []
        ends: list[float] = []
        offset = 0
        sample_rate = next((sr for _, sr in rendered if sr), SAMPLE_RATE)
        for idx, ((sentence, gap), (samples, _)) in enumerate(zip(parts, rendered)):
            append_weighted_alignment(characters, starts, ends, sentence,
                                      offset / sample_rate, len(samples) / sample_rate)
            if len(samples):
                chunks.append(samples)
                offset += len(samples)
            if idx < len(parts) - 1:
                pause = int(round(PAUSE_SECONDS * sample_rate))
                append_weighted_alignment(characters, starts, ends, gap,
                                          offset / sample_rate, pause / sample_rate)
                chunks.append(np.zeros(pause, dtype=np.float32))
                offset += pause

        if not chunks:
            raise InvalidInputError("Nothing to speak.")
        full = np.concatenate(chunks)
        return SpeechAudio(
            mp3=encode_mp3(full, sample_rate),
            alignment={
                "characters": characters,
                "character_start_times_seconds": starts,
                "character_end_times_seconds": ends,
            },
            duration=round(len(full) / sample_rate, 4),
        )
