# Emily backend

FastAPI service for the Emily prototype: lessons, Emily's voice (Kokoro TTS, Whisper STT),
the chat-first lesson builder, and the tutor conversation (LangGraph + Claude). The frontend
reaches it through the Vite proxy at `/api` (see `../vite.config.ts`).

## Run

```bash
cd backend
python3.12 -m venv .venv && .venv/bin/pip install -e ".[dev]"   # once
.venv/bin/uvicorn app.main:app --port 8890
```

The tutor and the lesson builder need `ANTHROPIC_API_KEY` in `backend/.env` (git-ignored). On start the
database (`var/emily.sqlite`) is migrated with Alembic and the lessons in `data/lessons/index.json` are
imported once. Without the API key, lessons and voice still work and `/tutor` answers `503 ai_unconfigured`;
the frontend then falls back to its old assistant path. On first start Whisper downloads its `small` model
(~460 MB).

Tests (fake Claude, no API calls): `.venv/bin/python -m pytest`

## Layers

Routers are the controllers, schemas the view, models and repositories the model, services
the logic. Calls go one way only: router -> service -> repository / client.

| Folder | Holds |
|---|---|
| `app/api/v1/` | HTTP routes only: parse, call one service, return a schema |
| `app/schemas/` | request and response shapes (Pydantic) |
| `app/models/` | domain objects (dataclasses) |
| `app/db/`, `migrations/` | SQLAlchemy tables (`lessons`, `lesson_versions`, `builder_sessions`, `jobs`), Alembic |
| `app/repositories/` | database access, recordings on disk, tutor sessions in SQLite |
| `app/services/` | lessons, seeding, speech (`tts_service`, `stt_service`, `narration_service`), tutor (`graph`, `prompts`, `guards`), exam, builder |
| `app/services/builder/` | chat lesson builder: `schemas`, `prompts`, `generator` (intake, plan, slide, turn, wrap), `deck`, `checks`, `patch`, `jobs`, `builder_service` |
| `app/schemas/lesson_content.py` | `LessonContent`: the one shape of a saved lesson |
| `app/clients/` | `claude_client.py`, the only place that calls Anthropic |
| `app/core/` | settings, errors (`{code, message}`), dependency wiring |
| `data/` | lessons (`lessons/index.json` + content) and recordings (`audio/<lesson>/<voice>/`) |
| `scripts/record_lesson.py` | pre-records a lesson's narration with Emily's voice |

## API (`/api/v1`)

| Endpoint | Does |
|---|---|
| `GET /health` | state of voice, speech recognition and AI key (yes/no only) |
| `GET /lessons`, `GET /lessons/{id}` | list published lessons; full lesson with recording links |
| `GET /lessons/{id}/exam`, `POST /lessons/{id}/exam/grade` | deterministic final exam and server-side grading |
| `GET /media/{lesson}/{voice}/{file}` | recordings (path checked) |
| `POST /speech/synthesize` | text -> mp3 + character alignment for the lip sync |
| `POST /speech/transcribe` | recording (max 2 MB) -> text; audio is not stored |
| `POST /tutor/sessions`, `DELETE /tutor/sessions/{id}` | start, forget a conversation |
| `POST /tutor/sessions/{id}/messages` | message + card ref -> reply, mood, intent, asks_back |
| `POST /builder/sessions`, `GET /builder/sessions/{id}` | start or load a chat lesson-builder session |
| `POST /builder/sessions/{id}/chat` | talk with Emily (`text`, optional slide `focus` 0..19) |
| `PATCH /builder/sessions/{id}/draft` | direct JSON Patch edits on the `Deck` from the slide editor |
| `POST /builder/sessions/{id}/finish` | wrap up, run checks, save as published, record Emily's voice (202 job) |
| `GET /jobs/{id}` | state of a background job (`plan`, `slide`, `finish`, `record`) |

## Lesson builder

Chat-first, slide by slide, with no courses, modules or teacher code. Pressing the button creates a session
(`POST /builder/sessions`) where Emily greets the teacher (`phase = intake`). She asks at most two short
questions (`generator.intake`) until she knows the topic and learners, then runs a `plan` job to propose the
slide list (`Deck` of `explain`, `choice` and `open` items, `phase = list`). The teacher edits the plan in chat
or says `"go"`, and Emily generates slides one by one (`next`), all at once (`all`), or rewrites one from
scratch (`remake`) via `slide` jobs (`phase = slides`). Any slide or plan item can also be edited in chat (the
currently selected slide is sent as `focus`) or directly in the editor (`PATCH /builder/sessions/{id}/draft`,
validated against `Deck`). Pressing **Done** (`POST /builder/sessions/{id}/finish` or saying `"done"` in chat)
generates the lesson wrap-up (summary, badge, takeaways), converts the `Deck` into `LessonContent`
(`deck_to_lesson`), runs `check_lesson`, saves the lesson as `published`, and records Emily's voice so it can
be played right away (`phase = done`).

## Tutor graph

`prepare` (lesson material, card text looked up on the server) -> `guard_in` (quiz and final
check: only encourage) -> `tutor` (one Claude call, structured output) -> `guard_out` (max 3
sentences / 500 chars, valid mood, fixed text on refusal) -> `save` (SQLite checkpoint per
session). Emily remembers the last 12 messages of a session.

## Access code

`EMILY_ACCESS_CODE` in `.env` opens the app; without it everything stays locked. A middleware in
`app/main.py` answers `401 locked` for every request without a valid session cookie, except
`/api/v1/auth/*` and `/api/v1/health`. The old `/functions/v1/*` routes of the Node/Vite server ask
`/api/v1/auth/status` before they run (`../server/accessGuard.mjs`). Wrong codes: at most 5 per 5 minutes
per address. Tests unlock with the code `test-code` (`tests/conftest.py`).

Still open: no per-user limit on AI calls; everyone with the code shares one budget.
