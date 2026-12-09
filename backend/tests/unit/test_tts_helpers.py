from app.services.speech.tts_service import append_weighted_alignment, split_sentences


def test_split_keeps_every_character():
    text = "Hello there! How are you? Fine."
    parts = split_sentences(text)
    assert "".join(s + g for s, g in parts) == text
    assert [s for s, _ in parts] == ["Hello there!", "How are you?", "Fine."]


def test_alignment_covers_duration():
    chars, starts, ends = [], [], []
    append_weighted_alignment(chars, starts, ends, "ab c", 1.0, 2.0)
    assert "".join(chars) == "ab c"
    assert starts[0] == 1.0 and abs(ends[-1] - 3.0) < 1e-3
