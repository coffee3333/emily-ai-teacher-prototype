import pytest

from app.core.errors import NotFoundError


def test_lesson_is_found_with_audio(container):
    svc = container.lessons
    lesson = svc.get_lesson("vibe-m1l1")
    assert lesson.title
    audio = svc.audio_links(lesson.key)
    assert "af_heart" in audio
    first = next(iter(audio["af_heart"].values()))
    assert first["audio"].startswith("/api/v1/media/vibe-m1l1/af_heart/")


def test_material_drops_course_and_module_line(container):
    svc = container.lessons
    lesson = svc.get_lesson("vibe-m1l1")
    mat = svc.material(lesson)
    assert mat.startswith(f'Current lesson: "{lesson.title}"\n\n')
    assert "Course:" not in mat and "Module:" not in mat


def test_unknown_lesson_is_404(container):
    with pytest.raises(NotFoundError):
        container.lessons.get_lesson("nope")


def test_card_text_comes_from_the_server(container):
    svc = container.lessons
    lesson = svc.get_lesson("vibe-m1l1")
    beat = svc.card(lesson, "beat:0")
    assert beat and beat.text == lesson.content["beats"][0]["body"]
    flash = lesson.content["flashcards"][0]
    hidden = svc.card(lesson, "flash:0")
    shown = svc.card(lesson, "flash:0", revealed=True)
    assert hidden.text == flash["front"] and flash["back"] not in hidden.text
    assert flash["back"] in shown.text


def test_quiz_card_has_no_text_and_bad_refs_are_ignored(container):
    svc = container.lessons
    lesson = svc.get_lesson("vibe-m1l1")
    assert svc.card(lesson, "quiz").text is None
    for ref in ("beat:99", "beat:x", "flash:-1", "practice:nope", "evil"):
        assert svc.card(lesson, ref) is None


def test_media_path_cannot_leave_the_audio_folder(container):
    svc = container.lessons
    for key, voice, file in (("..", "af_heart", "x.mp3"), ("vibe-m1l1", "..", "x.mp3"),
                             ("vibe-m1l1", "af_heart", "../../index.json"),
                             ("vibe-m1l1", "af_heart", "manifest.json")):
        with pytest.raises(NotFoundError):
            svc.media_path(key, voice, file)
