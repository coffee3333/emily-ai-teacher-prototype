"""Local Kokoro-82M text-to-speech HTTP server for the Prof. Emmanuel prototype.

Free, open-source replacement for ElevenLabs in local prototype development.
Synthesizes English speech locally with kokoro-onnx, encodes mono MP3 with
lameenc, and returns ElevenLabs-compatible character-level alignment timestamps
that drive the avatar lip sync and live caption highlight.

Start with:
    npm run voice

Environment variables:
    KOKORO_PORT  TCP port on 127.0.0.1 (default: 8880)
"""

from __future__ import annotations

import base64
import json
import math
import os
import re
import sys
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import lameenc
import numpy as np
from kokoro_onnx import Kokoro

HOST = os.environ.get("KOKORO_HOST", "127.0.0.1")
DEFAULT_PORT = 8880
DEFAULT_VOICE = "af_heart"
DEFAULT_SPEED = 0.95
MAX_CHARS = 600
MAX_BODY_BYTES = 64 * 1024
PAUSE_SECONDS = 0.18
SAMPLE_RATE = 24000
MP3_BITRATE_KBPS = 48
MP3_QUALITY = 2

BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "models" / "kokoro-v1.0.int8.onnx"
VOICES_PATH = BASE_DIR / "models" / "voices-v1.0.bin"

# Split after sentence-ending punctuation (and optional closing quotes/brackets)
# followed by whitespace and at least one non-whitespace character.
SENTENCE_GAP_RE = re.compile(r'([.!?…]+["\'”’)\]]*)(\s+)(?=\S)')

_kokoro: Kokoro | None = None
_synth_lock = threading.Lock()


def load_model() -> Kokoro:
    """Load the Kokoro ONNX model and voices bundle once and cache the instance."""
    global _kokoro
    with _synth_lock:
        if _kokoro is None:
            _kokoro = Kokoro(str(MODEL_PATH), str(VOICES_PATH))
        return _kokoro


def get_voices() -> list[str]:
    """Return sorted list of available voice IDs."""
    return load_model().get_voices()


def lang_for_voice(voice: str) -> str:
    """British voices start with 'b' and use en-gb; others default to en-us."""
    return "en-gb" if voice.startswith("b") else "en-us"


def split_sentences(text: str) -> list[tuple[str, str]]:
    """Split text into (sentence, gap_after) pairs preserving every character."""
    parts: list[tuple[str, str]] = []
    pos = 0
    for match in SENTENCE_GAP_RE.finditer(text):
        sentence = text[pos : match.end(1)]
        gap = match.group(2)
        parts.append((sentence, gap))
        pos = match.end(2)
    if pos < len(text) or not parts:
        parts.append((text[pos:], ""))
    return parts


def _append_weighted_alignment(
    characters: list[str],
    starts: list[float],
    ends: list[float],
    segment: str,
    start_time: float,
    duration: float,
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
    clipped = np.clip(samples, -1.0, 1.0)
    pcm16 = (clipped * 32767.0).astype("<i2")
    encoder = lameenc.Encoder()
    encoder.set_bit_rate(MP3_BITRATE_KBPS)
    encoder.set_in_sample_rate(sample_rate)
    encoder.set_channels(1)
    encoder.set_quality(MP3_QUALITY)
    return bytes(encoder.encode(pcm16.tobytes()) + encoder.flush())


def synthesize(
    text: str,
    voice: str = DEFAULT_VOICE,
    speed: float = DEFAULT_SPEED,
) -> tuple[bytes, dict[str, list[Any]], float]:
    """Synthesize speech and ElevenLabs-format character alignment for text.

    Returns:
        (mp3_bytes, alignment, duration_seconds)
    """
    if not isinstance(text, str) or not text.strip():
        raise ValueError("text must be a non-empty string")
    if (
        isinstance(speed, bool)
        or not isinstance(speed, (int, float))
        or not math.isfinite(speed)
        or not (0.5 <= float(speed) <= 2.0)
    ):
        raise ValueError("speed must be a number between 0.5 and 2.0")

    kokoro = load_model()
    available_voices = kokoro.get_voices()
    if not isinstance(voice, str) or voice not in available_voices:
        raise ValueError(f"Unknown voice: {voice!r}")

    lang = lang_for_voice(voice)
    parts = split_sentences(text)

    audio_chunks: list[np.ndarray] = []
    characters: list[str] = []
    starts: list[float] = []
    ends: list[float] = []
    sample_offset = 0
    sample_rate = SAMPLE_RATE
    speed_f = float(speed)

    with _synth_lock:
        for idx, (sentence, gap) in enumerate(parts):
            try:
                raw_samples, sr = kokoro.create(
                    sentence, voice=voice, speed=speed_f, lang=lang
                )
                sample_rate = int(sr)
                sent_samples = np.asarray(raw_samples, dtype=np.float32).ravel()
            except ValueError as exc:
                # Allow punctuation-only chunks when other sentences exist.
                if len(parts) > 1 and "phoneme" in str(exc).lower():
                    sent_samples = np.zeros(0, dtype=np.float32)
                else:
                    raise

            sent_start = sample_offset / sample_rate
            sent_duration = len(sent_samples) / sample_rate
            _append_weighted_alignment(
                characters, starts, ends, sentence, sent_start, sent_duration
            )
            if len(sent_samples):
                audio_chunks.append(sent_samples)
                sample_offset += len(sent_samples)

            if idx < len(parts) - 1:
                pause_len = int(round(PAUSE_SECONDS * sample_rate))
                pause_samples = np.zeros(pause_len, dtype=np.float32)
                pause_start = sample_offset / sample_rate
                pause_duration = pause_len / sample_rate
                _append_weighted_alignment(
                    characters, starts, ends, gap, pause_start, pause_duration
                )
                audio_chunks.append(pause_samples)
                sample_offset += pause_len

    if not audio_chunks:
        raise ValueError("Nothing to synthesize")

    full_audio = np.concatenate(audio_chunks)
    mp3_bytes = encode_mp3(full_audio, sample_rate)
    duration = round(len(full_audio) / sample_rate, 4)
    alignment: dict[str, list[Any]] = {
        "characters": characters,
        "character_start_times_seconds": starts,
        "character_end_times_seconds": ends,
    }
    return mp3_bytes, alignment, duration


class KokoroHandler(BaseHTTPRequestHandler):
    """HTTP request handler exposing GET /health and POST /speak."""

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_error(
        self,
        code: int,
        message: str | None = None,
        explain: str | None = None,
    ) -> None:
        """Return JSON instead of default HTML for protocol/method errors."""
        self._send_json(code, {"error": message or HTTPStatus(code).phrase})

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if path != "/health":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return
        try:
            self._send_json(HTTPStatus.OK, {"ok": True, "voices": get_voices()})
        except Exception as exc:
            print(f"[kokoro] /health error: {exc}", file=sys.stderr, flush=True)
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Health check failed"}
            )

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        if path != "/speak":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return

        raw_length = self.headers.get("Content-Length")
        if raw_length is None:
            self._send_json(
                HTTPStatus.LENGTH_REQUIRED, {"error": "Content-Length header required"}
            )
            return
        try:
            content_length = int(raw_length)
        except ValueError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length"})
            return
        if content_length < 0:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length"})
            return
        if content_length > MAX_BODY_BYTES:
            self._send_json(
                HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "Request body too large"}
            )
            return

        try:
            raw_body = self.rfile.read(content_length)
            payload = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON"})
            return
        except Exception:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Could not read body"})
            return

        if not isinstance(payload, dict):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Expected JSON object"})
            return

        text = payload.get("text")
        if not isinstance(text, str) or not text.strip():
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "text is required"})
            return
        if len(text) > MAX_CHARS:
            self._send_json(
                HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                {"error": f"Text too long (max {MAX_CHARS} characters)"},
            )
            return

        voice = payload.get("voice")
        if voice is None:
            voice = DEFAULT_VOICE
        if not isinstance(voice, str) or voice not in get_voices():
            self._send_json(
                HTTPStatus.BAD_REQUEST, {"error": f"Unknown voice: {voice!r}"}
            )
            return

        speed = payload.get("speed")
        if speed is None:
            speed = DEFAULT_SPEED
        if (
            isinstance(speed, bool)
            or not isinstance(speed, (int, float))
            or not math.isfinite(speed)
            or not (0.5 <= float(speed) <= 2.0)
        ):
            self._send_json(
                HTTPStatus.BAD_REQUEST,
                {"error": "speed must be a number between 0.5 and 2.0"},
            )
            return

        try:
            mp3_bytes, alignment, duration = synthesize(
                text, voice=voice, speed=float(speed)
            )
        except ValueError as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return
        except Exception as exc:
            print(f"[kokoro] synthesis error: {exc}", file=sys.stderr, flush=True)
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Synthesis failed"}
            )
            return

        self._send_json(
            HTTPStatus.OK,
            {
                "audio_base64": base64.b64encode(mp3_bytes).decode("ascii"),
                "audio_mime": "audio/mpeg",
                "alignment": alignment,
                "duration": duration,
            },
        )


def main() -> None:
    """Load the model once and start the local-only HTTP server."""
    raw_port = os.environ.get("KOKORO_PORT", str(DEFAULT_PORT))
    try:
        port = int(raw_port)
    except ValueError:
        print(f"[kokoro] invalid KOKORO_PORT: {raw_port!r}", file=sys.stderr)
        sys.exit(1)

    kokoro = load_model()
    server = ThreadingHTTPServer((HOST, port), KokoroHandler)
    print(
        f"[kokoro] listening on http://{HOST}:{port} "
        f"({len(kokoro.get_voices())} voices loaded)",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[kokoro] shutting down", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
