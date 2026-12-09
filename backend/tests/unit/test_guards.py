from app.models.lesson import LessonCard
from app.services.tutor import guards


def test_reply_is_cut_to_three_sentences():
    text = "One. Two. Three. Four is too much."
    assert guards.clean_reply(text) == "One. Two. Three."


def test_reply_is_cut_to_500_chars_at_sentence_end():
    text = ("a" * 300 + ". ") + ("b" * 300 + ".")
    assert guards.clean_reply(text) == "a" * 300 + "."


def test_markdown_is_removed():
    assert guards.clean_reply("**Hello** there, `code`!") == "Hello there, code!"


def test_empty_or_refused_turn_gets_fixed_text():
    for raw in (None, {}, {"reply": "   "}):
        out = guards.guard_out(raw)
        assert out["reply"] == guards.FALLBACK_REPLY
        assert out["mood"] == "Sagura"


def test_unknown_mood_and_intent_fall_back():
    out = guards.guard_out({"reply": "Fine.", "mood": "Angry", "intent": "rant"})
    assert out["mood"] == "Happy"
    assert out["intent"] == "explain"
    assert out["asks_back"] is False


def test_asks_back_follows_the_text():
    assert guards.guard_out({"reply": "Can you try?", "mood": "Curious", "intent": "check"})["asks_back"]


def test_quiz_and_final_only_encourage():
    for kind in ("quiz", "final"):
        note = guards.guard_in(LessonCard(ref=kind, kind=kind, title="x", text=None))
        assert note and "Do NOT give the answer" in note
    assert guards.guard_in(LessonCard(ref="beat:0", kind="beat", title="x", text="y")) is None
    assert guards.guard_in(None) is None
