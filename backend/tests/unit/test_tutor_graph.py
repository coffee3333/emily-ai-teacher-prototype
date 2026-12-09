from app.services.tutor.graph import recent_history


def test_history_starts_with_the_learner_and_is_limited():
    msgs = [{"role": r, "content": str(i)} for i, r in enumerate(["user", "assistant"] * 10)]
    out = recent_history(msgs, 5)
    assert out[0]["role"] == "user" and len(out) <= 5


def test_emily_remembers_earlier_turns(container, fake_claude):
    tutor = container.tutor
    s = tutor.start("vibe-m1l1")
    tutor.reply(s.id, "My name is Amina and I sell chapati.")
    tutor.reply(s.id, "What is a prompt?", card_ref="beat:2")
    second = fake_claude.calls[-1]
    contents = [m["content"] for m in second["messages"]]
    assert contents[0] == "My name is Amina and I sell chapati."
    assert contents[-1] == "What is a prompt?"
    assert [m["role"] for m in second["messages"]] == ["user", "assistant", "user"]
    assert "card of type \"beat\"" in second["volatile"]


def test_sessions_are_separate(container, fake_claude):
    a = container.tutor.start("vibe-m1l1")
    b = container.tutor.start("vibe-m1l1")
    container.tutor.reply(a.id, "secret from A")
    container.tutor.reply(b.id, "hello from B")
    assert [m["content"] for m in fake_claude.calls[-1]["messages"]] == ["hello from B"]


def test_lesson_material_is_in_the_cached_prompt(container, fake_claude):
    s = container.tutor.start("vibe-m1l1")
    container.tutor.reply(s.id, "hi", card_ref="quiz")
    call = fake_claude.calls[-1]
    assert "Lesson content the learner is looking at" in call["stable"]
    assert "Do NOT give the answer" in call["volatile"]
