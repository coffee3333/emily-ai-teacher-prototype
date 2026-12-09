"""End-to-end API tests for the chat-first, slide-by-slide lesson builder."""
from __future__ import annotations

from app.services.builder import prompts
from app.services.builder.schemas import ChatTurn, EditOp


def test_chat_builder_flow_from_create_to_published_lesson(
    client, container, fake_generator, fake_narration
):
    # 1. Create session (no body and {} both work, no teacher code header) -> greeting
    r_empty = client.post("/api/v1/builder/sessions")
    assert r_empty.status_code == 201

    r = client.post("/api/v1/builder/sessions", json={})
    assert r.status_code == 201
    s = r.json()
    sid = s["id"]
    assert s["phase"] == "intake"
    assert s["brief"] == {}
    assert s["draft"] is None
    assert s["lesson_id"] is None
    assert s["created_at"] and s["updated_at"]
    assert len(s["chat"]) == 1
    assert s["chat"][0]["role"] == "emily"
    assert s["chat"][0]["kind"] == "greeting"
    assert s["chat"][0]["text"] == prompts.INTAKE_GREETING

    # 2. Two intake turns -> plan job -> phase "list" with 4 items
    r = client.post(
        f"/api/v1/builder/sessions/{sid}/chat",
        json={"text": "Price lists for market stalls"},
    )
    assert r.status_code == 200
    s = r.json()
    assert s["phase"] == "intake"
    assert s["chat"][-1]["role"] == "emily"
    assert s["chat"][-1]["kind"] == "intake"

    r = client.post(
        f"/api/v1/builder/sessions/{sid}/chat",
        json={"text": "Stall owners in Kenya, 20 minutes"},
    )
    assert r.status_code == 200
    s = r.json()
    assert s["phase"] == "list"
    assert s["brief"]["topic"] == "Price lists for market stalls"
    assert len(s["draft"]["items"]) == 4
    assert [it["kind"] for it in s["draft"]["items"]] == ["explain", "explain", "choice", "open"]
    assert all(it["slide"] is None for it in s["draft"]["items"])
    plan_job_id = s["chat"][-2]["job_id"]
    assert client.get(f"/api/v1/jobs/{plan_job_id}").json()["status"] == "done"
    assert s["chat"][-1]["kind"] == "plan"
    assert 'say "go" and I will make slide 1.' in s["chat"][-1]["text"]

    # 3. "go" -> slide 1 made, phase "slides"
    r = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "go"})
    assert r.status_code == 200
    s = r.json()
    assert s["phase"] == "slides"
    assert s["draft"]["items"][0]["slide"]["type"] == "explain"
    assert s["draft"]["items"][0]["slide"]["say"].startswith("Hello, I am Emily.")
    assert all(s["draft"]["items"][i]["slide"] is None for i in (1, 2, 3))
    assert s["chat"][-1]["kind"] == "slide" and s["chat"][-1]["slide"] == 0
    assert 'Say "next"' in s["chat"][-1]["text"]

    # 4. Finish before all slides are made -> 400 not_ready
    early = client.post(f"/api/v1/builder/sessions/{sid}/finish")
    assert early.status_code == 400
    assert early.json()["code"] == "not_ready"

    # 5. "all" -> remaining slides 2..4 made
    r = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "all"})
    assert r.status_code == 200
    s = r.json()
    assert s["phase"] == "slides"
    assert [it["slide"]["type"] for it in s["draft"]["items"]] == [
        "explain",
        "explain",
        "choice",
        "open",
    ]
    assert s["chat"][-1]["kind"] == "slide"
    assert "I made slides 2 to 4. Click a slide to check it." in s["chat"][-1]["text"]
    assert "That was the last one." in s["chat"][-1]["text"]
    assert "find resources" in s["chat"][-1]["text"]

    # Question with focus passes focus to generator
    r = client.post(
        f"/api/v1/builder/sessions/{sid}/chat",
        json={"text": "What does this slide teach?", "focus": 1},
    )
    assert r.status_code == 200
    assert fake_generator.last_focus == 1
    assert r.json()["chat"][-2]["focus"] == 1

    # 6. Direct PATCH edit and bad PATCH (400, draft unchanged)
    chat_count = len(r.json()["chat"])
    r = client.patch(
        f"/api/v1/builder/sessions/{sid}/draft",
        json={"ops": [{"op": "replace", "path": "/items/0/slide/title", "value": "Grace's Fruit Stall"}]},
    )
    assert r.status_code == 200
    s = r.json()
    assert s["draft"]["items"][0]["slide"]["title"] == "Grace's Fruit Stall"
    assert len(s["chat"]) == chat_count

    bad = client.patch(
        f"/api/v1/builder/sessions/{sid}/draft",
        json={"ops": [{"op": "replace", "path": "/items/99/title", "value": "Nope"}]},
    )
    assert bad.status_code == 400
    assert bad.json()["code"] == "bad_edit"
    assert (
        client.get(f"/api/v1/builder/sessions/{sid}").json()["draft"]["items"][0]["slide"]["title"]
        == "Grace's Fruit Stall"
    )

    # 7. Finish -> job done, lesson published, GET /lessons/{id} returns beats + choice & open cards
    fin = client.post(f"/api/v1/builder/sessions/{sid}/finish")
    assert fin.status_code == 202
    job = fin.json()
    assert job["status"] == "done" and job["kind"] == "finish"
    lesson_id = job["result"]["lesson_id"]
    assert fake_narration.recorded == [lesson_id]

    s = client.get(f"/api/v1/builder/sessions/{sid}").json()
    assert s["phase"] == "done"
    assert s["lesson_id"] == lesson_id
    assert s["chat"][-2]["text"] == "Saving the lesson and recording my voice..."
    assert s["chat"][-2]["job_id"] == job["id"]
    assert s["chat"][-1]["kind"] == "done" and s["chat"][-1]["lesson_id"] == lesson_id

    listed_ids = [item["id"] for item in client.get("/api/v1/lessons").json()]
    assert lesson_id in listed_ids

    lesson = client.get(f"/api/v1/lessons/{lesson_id}").json()
    assert lesson["title"] == "Price lists for market stalls"
    assert lesson["course_id"] == "" and lesson["course_title"] == "" and lesson["module_title"] == ""
    assert len(lesson["content"]["beats"]) == 2
    assert lesson["content"]["beats"][0]["title"] == "Grace's Fruit Stall"
    cards = lesson["content"]["flashcards"]
    assert len(cards) == 2
    assert cards[0]["options"] and cards[0]["correct"] == 0 and cards[0]["afterBeat"] == 1
    assert cards[1]["keywords"] == ["bananas", "KES", "bunch"] and cards[1]["afterBeat"] == 1

    # 8. After finish, an edit sets phase back to "slides"
    r = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "rename"})
    assert r.status_code == 200
    s = r.json()
    assert s["phase"] == "slides"
    assert s["draft"]["title"] == "Clear prices for Grace"
    assert s["chat"][-1]["changes"] == 1

    # 9. Remake slide 3 as open, then finish again via chat ("done") -> updates published lesson
    r = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "remake 3 open"})
    assert r.status_code == 200
    s = r.json()
    assert s["phase"] == "slides"
    assert s["draft"]["items"][2]["kind"] == "open"
    assert s["draft"]["items"][2]["slide"]["type"] == "open"
    assert fake_generator.last_wish == "remake 3 open"

    r = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "done"})
    assert r.status_code == 200
    s = r.json()
    assert s["phase"] == "done"
    assert s["lesson_id"] == lesson_id

    updated_lesson = client.get(f"/api/v1/lessons/{lesson_id}").json()
    assert updated_lesson["title"] == "Clear prices for Grace"
    assert len(updated_lesson["content"]["flashcards"]) == 2
    assert all(not c.get("options") and c["keywords"] for c in updated_lesson["content"]["flashcards"])

    # Direct PATCH after finish also resets phase from "done" to "slides"
    r = client.patch(
        f"/api/v1/builder/sessions/{sid}/draft",
        json={"ops": [{"op": "replace", "path": "/title", "value": "Updated Stall Prices"}]},
    )
    assert r.status_code == 200
    assert r.json()["phase"] == "slides"


def test_busy_session_rejects_chat_and_finish(client, container):
    s = client.post("/api/v1/builder/sessions").json()
    job = container.jobs.create("plan", session_id=s["id"])
    container.jobs.start(job.id)

    r_chat = client.post(f"/api/v1/builder/sessions/{s['id']}/chat", json={"text": "hello"})
    assert r_chat.status_code == 400
    assert r_chat.json()["code"] == "busy"

    r_fin = client.post(f"/api/v1/builder/sessions/{s['id']}/finish")
    assert r_fin.status_code == 400
    assert r_fin.json()["code"] == "busy"


def test_bad_chat_patch_leaves_draft_unchanged(client, fake_generator):
    sid = client.post("/api/v1/builder/sessions").json()["id"]
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "Price lists"})
    s = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "Kenya"}).json()
    before = s["draft"]

    fake_generator.next_turn = ChatTurn(
        action="edit",
        reply="I changed it.",
        changes=[EditOp(op="replace", path="/items/0/kind", value_json='"choice"')],
    )
    r = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "make slide 1 a choice"})
    assert r.status_code == 200
    after = r.json()
    assert after["draft"] == before
    assert after["chat"][-1]["failed"] is True


def test_finish_via_chat_before_slides_ready_records_failed_message(client):
    sid = client.post("/api/v1/builder/sessions").json()["id"]
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "Price lists"})
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "Kenya"})

    r = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "done"})
    assert r.status_code == 200
    s = r.json()
    assert s["phase"] == "list"
    assert s["chat"][-1]["failed"] is True
    assert "Make all slides first." in s["chat"][-1]["text"]


def test_plan_retry_when_plan_job_failed(client, fake_generator):
    sid = client.post("/api/v1/builder/sessions").json()["id"]
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "Price lists"})

    fake_generator.fail_plan = True
    s = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "Kenya"}).json()
    assert s["phase"] == "planning" and s["draft"] is None

    fake_generator.fail_plan = False
    s = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "try again"}).json()
    assert s["phase"] == "list" and len(s["draft"]["items"]) == 4


def test_finish_job_fails_on_lesson_check_errors(client):
    sid = client.post("/api/v1/builder/sessions").json()["id"]
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "Price lists"})
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "Kenya"})
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "all"})

    # Make slide 1 speech exceed MAX_SPEECH_CHARS (600)
    r = client.patch(
        f"/api/v1/builder/sessions/{sid}/draft",
        json={"ops": [{"op": "replace", "path": "/items/0/slide/say", "value": "word " * 150}]},
    )
    assert r.status_code == 200

    job = client.post(f"/api/v1/builder/sessions/{sid}/finish")
    assert job.status_code == 202
    data = job.json()
    assert data["status"] == "error"
    assert data["error"].startswith("Fix these first:")


def test_scene_action_adds_a_clean_animation_that_reaches_the_lesson(client, fake_generator):
    sid = client.post("/api/v1/builder/sessions").json()["id"]
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "Price lists"})
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "Kenya"})
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "all"})

    # A question slide cannot get an animation.
    fake_generator.next_turn = ChatTurn(action="scene", target=2, reply="I will draw it.")
    s = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "animate slide 3"}).json()
    assert "explain slides" in s["chat"][-1]["text"]
    assert "scene:2" not in fake_generator.calls

    # No target: the focused slide gets it.
    fake_generator.next_turn = ChatTurn(action="scene", reply="I will draw it.")
    s = client.post(f"/api/v1/builder/sessions/{sid}/chat",
                    json={"text": "add a price tag animation", "focus": 0}).json()
    assert "scene:0" in fake_generator.calls
    assert fake_generator.last_wish == "add a price tag animation"
    slide = s["draft"]["items"][0]["slide"]
    assert slide["scene_note"].startswith("A price tag")
    for bad in ("<script", "onload", "alert", "evil.example"):
        assert bad not in slide["scene"]
    assert "<rect" in slide["scene"] and "http://www.w3.org/2000/svg" in slide["scene"]
    assert s["chat"][-1]["kind"] == "scene" and s["chat"][-1]["slide"] == 0

    # Claude sees a placeholder, not the HTML.
    from app.services.builder.schemas import Deck
    shown = prompts._deck_json(Deck.model_validate(s["draft"]))
    assert "[animation: A price tag" in shown and "<svg" not in shown

    # A direct edit cannot smuggle a script in.
    s = client.patch(f"/api/v1/builder/sessions/{sid}/draft", json={"ops": [
        {"op": "replace", "path": "/items/1/slide/scene", "value": "<b onclick='x()'>Hi</b><script>x()</script>"},
    ]}).json()
    assert s["draft"]["items"][1]["slide"]["scene"] == "<b>Hi</b>"

    # Done -> the beat carries the animation.
    job = client.post(f"/api/v1/builder/sessions/{sid}/finish").json()
    assert client.get(f"/api/v1/jobs/{job['id']}").json()["status"] == "done"
    lesson_id = client.get(f"/api/v1/builder/sessions/{sid}").json()["lesson_id"]
    beat = client.get(f"/api/v1/lessons/{lesson_id}").json()["content"]["beats"][0]
    assert "<rect" in beat["scene"] and beat["sceneNote"].startswith("A price tag")


def _ready_session(client) -> str:
    sid = client.post("/api/v1/builder/sessions").json()["id"]
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "Price lists"})
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "Kenya"})
    client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "all"})
    return sid


def test_resources_and_game_reach_the_lesson(client, fake_generator):
    sid = _ready_session(client)

    s = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "find resources"}).json()
    assert "resources" in fake_generator.calls
    assert [r["kind"] for r in s["draft"]["resources"]] == ["video", "article"]
    assert s["chat"][-1]["kind"] == "resources" and "How to price your products" in s["chat"][-1]["text"]

    s = client.post(f"/api/v1/builder/sessions/{sid}/chat", json={"text": "make the game"}).json()
    assert len(s["draft"]["game"]) == 6 and s["draft"]["game_intro"]
    assert s["chat"][-1]["kind"] == "game"

    # The teacher removes a resource and edits a game answer directly.
    s = client.patch(f"/api/v1/builder/sessions/{sid}/draft", json={"ops": [
        {"op": "remove", "path": "/resources/1"},
        {"op": "replace", "path": "/game/0/options/0", "value": "The unit (kg, piece)"},
    ]}).json()
    assert len(s["draft"]["resources"]) == 1
    # A broken edit is refused (game answers must differ).
    r = client.patch(f"/api/v1/builder/sessions/{sid}/draft", json={"ops": [
        {"op": "replace", "path": "/game/0/options/1", "value": "The unit (kg, piece)"},
    ]})
    assert r.status_code == 400

    job = client.post(f"/api/v1/builder/sessions/{sid}/finish").json()
    assert client.get(f"/api/v1/jobs/{job['id']}").json()["status"] == "done"
    assert fake_generator.calls.count("game") == 1  # Done does not rewrite an existing game
    lesson_id = client.get(f"/api/v1/builder/sessions/{sid}").json()["lesson_id"]
    content = client.get(f"/api/v1/lessons/{lesson_id}").json()["content"]
    assert content["quizMode"] == "game" and content["quizIntro"].startswith("Time for the quiz game")
    assert content["quiz"][0] == {"q": "Question 1: what goes next to every price?",
                                  "opts": ["The unit (kg, piece)", "A smile", "The date", "Your name"],
                                  "a": 0, "fb": "The unit tells the buyer what the price is for.", "seconds": 20}
    assert content["resources"] == [{"kind": "video", "title": "How to price your products",
                                     "url": "https://www.youtube.com/watch?v=abc", "source": "Teacher Joy",
                                     "why": "A short video on setting fair prices.", "minutes": 6}]


def test_done_writes_the_game_when_there_is_none(client, fake_generator):
    sid = _ready_session(client)
    job = client.post(f"/api/v1/builder/sessions/{sid}/finish").json()
    assert client.get(f"/api/v1/jobs/{job['id']}").json()["status"] == "done"
    assert "game" in fake_generator.calls
    s = client.get(f"/api/v1/builder/sessions/{sid}").json()
    assert len(s["draft"]["game"]) == 6
    content = client.get(f"/api/v1/lessons/{s['lesson_id']}").json()["content"]
    assert len(content["quiz"]) == 6 and content["quizMode"] == "game"
