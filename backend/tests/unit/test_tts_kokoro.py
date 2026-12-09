"""Runs the real Kokoro model (skipped when the model files are not on this machine)."""
from concurrent.futures import ThreadPoolExecutor

import pytest

from app.core.config import Settings
from app.services.speech.tts_service import TtsService

settings = Settings(_env_file=None)
pytestmark = pytest.mark.skipif(not settings.kokoro_model.exists(), reason="Kokoro model not installed")


@pytest.fixture(scope="module")
def tts() -> TtsService:
    s = TtsService(settings.kokoro_model, settings.kokoro_voices, default_voice="af_heart",
                   default_speed=0.95, max_chars=600)
    s.load()
    return s


def test_same_text_same_audio_and_alignment(tts):
    text = "Hello. I am Emily! Let us build a page."
    a = tts._render(text, "af_heart", 0.95)
    b = tts._render(text, "af_heart", 0.95)
    assert a.mp3 == b.mp3 and a.alignment == b.alignment
    assert "".join(a.alignment["characters"]) == text


def test_parallel_requests_do_not_break(tts):
    texts = [f"Request {i}. One more sentence. And a last one." for i in range(4)]
    with ThreadPoolExecutor(4) as pool:
        results = list(pool.map(lambda t: tts.synthesize(t), texts))
    assert all(r.duration > 1 for r in results)
