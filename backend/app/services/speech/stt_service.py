"""Speech to text with faster-whisper on the laptop. Audio is decoded in memory, never stored."""
from __future__ import annotations

import io
import logging
import threading
from typing import Any

from app.core.errors import InvalidInputError, PayloadTooLargeError, UnavailableError

log = logging.getLogger("emily.stt")

MIN_AUDIO_BYTES = 700
# Kirundi is not in Whisper, and "auto" (the lesson builder chat) may be any language: let Whisper detect.
LANGS = {"en": "en", "sw": "sw", "ru": "ru", "de": "de", "fr": "fr", "rn": None, "auto": None}


class SttService:
    def __init__(self, model_name: str, compute_type: str, max_bytes: int) -> None:
        self._model_name = model_name
        self._compute_type = compute_type
        self.max_bytes = max_bytes
        self._model: Any = None
        self._loading = False
        self._error: str | None = None
        self._lock = threading.Lock()

    @property
    def state(self) -> str:
        if self._model is not None:
            return "ready"
        if self._error:
            return "error"
        return "loading" if self._loading else "off"

    def load(self) -> None:
        with self._lock:
            if self._model is not None or self._loading:
                return
            self._loading = True
        try:
            from faster_whisper import WhisperModel

            model = WhisperModel(self._model_name, device="cpu", compute_type=self._compute_type)
            self._model = model
            log.info("Whisper %s loaded", self._model_name)
        except Exception as exc:  # model download or load failed: mic falls back to the browser
            self._error = str(exc)
            log.error("Whisper could not load: %s", exc)
        finally:
            self._loading = False

    def load_in_background(self) -> None:
        threading.Thread(target=self.load, name="whisper-load", daemon=True).start()

    def transcribe(self, audio: bytes, lang: str = "en", hint: str | None = None) -> str:
        if len(audio) < MIN_AUDIO_BYTES:
            raise InvalidInputError("The recording is too short.", code="too_small")
        if len(audio) > self.max_bytes:
            raise PayloadTooLargeError("The recording is too long.")
        if self._model is None:
            raise UnavailableError("Speech recognition is still loading.", code="stt_unavailable")
        try:
            segments, _info = self._model.transcribe(
                io.BytesIO(audio),
                language=LANGS.get(lang.split("-")[0].lower(), "en"),
                initial_prompt=hint[:400] if hint else None,
                beam_size=1,
                vad_filter=True,
            )
            return " ".join(s.text.strip() for s in segments).strip()
        except Exception as exc:
            log.warning("transcribe failed: %s", exc)
            raise InvalidInputError("Could not understand the recording.", code="bad_audio") from exc
