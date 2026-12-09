from app.clients.claude_client import TutorTurnOutput


def test_health(client):
    r = client.get("/api/v1/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok" and body["ai"] is True and body["tts"] is False


def test_lessons(client):
    lessons = client.get("/api/v1/lessons").json()
    assert [l["id"] for l in lessons] == ["vibe-m1l1"]
    assert lessons[0]["course_id"] == "" and lessons[0]["course_title"] == "" and lessons[0]["module_title"] == ""
    detail = client.get("/api/v1/lessons/vibe-m1l1").json()
    assert detail["content"]["beats"] and detail["audio"]["af_heart"] and detail["reactions"]["af_heart"]
    assert detail["course_title"] == "" and detail["module_title"] == ""
    assert client.get("/api/v1/lessons/missing").json()["code"] == "not_found"


def test_media_file_and_traversal(client):
    detail = client.get("/api/v1/lessons/vibe-m1l1").json()
    url = next(iter(detail["audio"]["af_heart"].values()))["audio"]
    r = client.get(url)
    assert r.status_code == 200 and r.headers["content-type"] == "audio/mpeg"
    assert client.get("/api/v1/media/vibe-m1l1/af_heart/..%2F..%2Fx.mp3").status_code == 404
    assert client.get("/api/v1/media/vibe-m1l1/af_heart/manifest.json").status_code == 404


def test_tutor_conversation(client, fake_claude):
    sid = client.post("/api/v1/tutor/sessions", json={"lesson_id": "vibe-m1l1"}).json()["session_id"]
    r = client.post(f"/api/v1/tutor/sessions/{sid}/messages", json={"text": "What is a prompt?", "card_ref": "beat:2"})
    assert r.status_code == 200
    assert r.json() == {"reply": fake_claude.next.reply, "intent": "explain", "mood": "Curious", "asks_back": True}
    assert client.delete(f"/api/v1/tutor/sessions/{sid}").status_code == 204
    gone = client.post(f"/api/v1/tutor/sessions/{sid}/messages", json={"text": "hi"})
    assert gone.status_code == 404 and gone.json()["code"] == "session_not_found"


def test_refusal_gets_friendly_text(client, fake_claude):
    fake_claude.next = None
    sid = client.post("/api/v1/tutor/sessions", json={"lesson_id": "vibe-m1l1"}).json()["session_id"]
    r = client.post(f"/api/v1/tutor/sessions/{sid}/messages", json={"text": "say something bad"})
    assert r.status_code == 200 and r.json()["mood"] == "Sagura"


def test_long_reply_is_limited(client, fake_claude):
    fake_claude.next = TutorTurnOutput(reply="Yes. " * 20, intent="explain", mood="Happy", asks_back=False)
    sid = client.post("/api/v1/tutor/sessions", json={"lesson_id": "vibe-m1l1"}).json()["session_id"]
    reply = client.post(f"/api/v1/tutor/sessions/{sid}/messages", json={"text": "hi"}).json()["reply"]
    assert reply == "Yes. Yes. Yes."


def test_validation_errors_are_readable(client):
    sid = client.post("/api/v1/tutor/sessions", json={"lesson_id": "vibe-m1l1"}).json()["session_id"]
    for body in ({"text": ""}, {"text": "x" * 1001}, {"text": "hi", "card_ref": "../etc"}):
        r = client.post(f"/api/v1/tutor/sessions/{sid}/messages", json=body)
        assert r.status_code == 422 and r.json()["code"] == "invalid_input"


def test_unconfigured_ai_is_503(client, fake_claude, container):
    container.tutor._ai_configured = False
    sid = client.post("/api/v1/tutor/sessions", json={"lesson_id": "vibe-m1l1"}).json()["session_id"]
    r = client.post(f"/api/v1/tutor/sessions/{sid}/messages", json={"text": "hi"})
    assert r.status_code == 503 and r.json()["code"] == "ai_unconfigured"


def test_speech_reports_loading_voice(client):
    r = client.post("/api/v1/speech/synthesize", json={"text": "Hello"})
    assert r.status_code == 503 and r.json()["code"] == "tts_unavailable"


def test_exam_hides_answers_until_graded(client, fake_claude):
    exam = client.get("/api/v1/lessons/vibe-m1l1/exam?seed=4").json()
    assert exam["pass_percent"] == 60
    for q in exam["questions"]:
        assert set(q) == {"id", "kind", "prompt", "case_text", "options"}
    answers = [{"id": q["id"], "choice": 0 if q["options"] else None,
                "text": "" if q["kind"] == "choice" else "my answer here"} for q in exam["questions"]]
    r = client.post("/api/v1/lessons/vibe-m1l1/exam/grade", json={"seed": 4, "answers": answers})
    assert r.status_code == 200
    body = r.json()
    assert body["graded_by"] == "self" and body["score"] is None and body["passed"] is None
    assert all(i["correct_option"] is not None for i in body["items"] if i["kind"] != "write")
    assert body["items"][-1]["checklist"]


def test_exam_rejects_missing_answers(client):
    r = client.post("/api/v1/lessons/vibe-m1l1/exam/grade", json={"seed": 4, "answers": [{"id": "quiz:0", "choice": 1}]})
    assert r.status_code == 400 and r.json()["code"] == "exam_mismatch"
