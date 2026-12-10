# Emily · AI Teacher

Prototype of an AI teacher for Liberating Education (DHBW Capstone Project 03, team Atai and Niki).

- **Lesson builder:** the teacher describes a lesson in a chat, by typing or by voice. Emily proposes the slides and makes them one by one; the teacher changes them by chat or inline. Emily can also add animations to slides, find resources (web search; every link is opened by the server first) and write a quiz game. "Done" publishes the lesson with Emily's recorded voice.
- **Lesson player:** Emily reads each slide aloud (Rive avatar, lip-sync) and answers questions about the lesson by voice or text. Open written answers are checked against a checklist. The lesson ends with a "Learn more" card and a timed quiz game; learners need 60 % right answers to go on.
- **Access code:** the app opens only with an access code, and every backend endpoint checks it (see below).

Live: https://emily.atai.site (access code needed).

## Parts

| Part | Where | What |
|---|---|---|
| Frontend | `src/` (React + Vite) | lesson list `/`, builder chat `/lessons/new` and `/chat/:id`, player `/learn/:id`, access page |
| Backend | `backend/` (FastAPI, SQLite) | lessons, builder, tutor (Claude), voice (Kokoro-82M), speech-to-text (Whisper), access code. See `backend/README.md` |
| Node server | `server/` | serves the built frontend in production, plus the older `/functions/v1/*` routes (also behind the access code) |
| Deploy | `Dockerfile`, `Dockerfile.backend`, `k8s/` | images and Kubernetes manifests for emily.atai.site |

## Run locally

Needs Node 22 (`.nvmrc`) and Python 3.12.

1. Voice models (not in git, ~120 MB): download both files from the
   [kokoro-onnx release `model-files-v1.0`](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0)
   into `tools/voice/models/`: `kokoro-v1.0.int8.onnx` and `voices-v1.0.bin`.
2. Backend secrets in `backend/.env` (git-ignored, never commit it):
   ```
   ANTHROPIC_API_KEY=...
   EMILY_ACCESS_CODE=...
   ```
   Without `EMILY_ACCESS_CODE` the app stays locked for everyone (fail closed).
3. Backend (port 8890):
   ```bash
   cd backend
   python3.12 -m venv .venv && .venv/bin/pip install -e ".[dev]"
   .venv/bin/uvicorn app.main:app --port 8890
   ```
4. Frontend (port 5173; Vite forwards `/api` to the backend):
   ```bash
   npm install
   npm run dev
   ```
5. Open http://localhost:5173 and enter the access code.

## Checks

```bash
cd backend && .venv/bin/python -m pytest -q   # backend tests (no AI calls, no cost)
npx tsc -b && npx eslint src                   # types and lint
npm test                                       # frontend unit tests
npm run build                                  # production bundle -> dist/
```

## Access code

- One code (`EMILY_ACCESS_CODE`) opens the app. The backend checks it and sets a signed, `HttpOnly`, `SameSite=Strict` session cookie. A cookie and not a header, because the browser loads voice files by URL.
- The cookie ends when the browser closes; the server also caps it at 24 hours. Changing the code locks everyone out.
- Every request needs the cookie except `/api/v1/auth/*` and `/api/v1/health`. At most 5 wrong codes per 5 minutes per address.
- Code: `backend/app/core/access.py`, `backend/app/api/v1/auth.py`, the middleware in `backend/app/main.py`, `server/accessGuard.mjs`, `src/AccessGate.tsx`, `src/pages/AccessPage.tsx`.

## Deploy (k3s + Traefik + cert-manager, emily.atai.site)

Namespace `emily`. The ingress sends `/api` to `emily-backend` and everything else to `emily-web`.

1. The secret with the key and the code. Run it from `backend/`, so the values are read the same way the backend reads them:
   ```bash
   kubectl -n emily create secret generic emily-backend-env --dry-run=client -o yaml \
     --from-literal=ANTHROPIC_API_KEY="$(.venv/bin/python -c 'from app.core.config import Settings; print(Settings().anthropic_api_key.get_secret_value(), end="")')" \
     --from-literal=EMILY_ACCESS_CODE="$(.venv/bin/python -c 'from app.core.config import Settings; print(Settings().access_secret, end="")')" \
     | kubectl apply -f -
   ```
   Do not use `--from-env-file`: it keeps quotes and comments from `.env`, and the key then fails.
2. Build and push the images with a dated tag:
   ```bash
   docker buildx build --platform linux/amd64 -f Dockerfile.backend -t coffee3333/emily-backend:<date> --push .
   docker buildx build --platform linux/amd64 -t coffee3333/emily-web:<date> --push .
   ```
3. Put the tag into `k8s/04-web-deployment.yaml` and `k8s/08-backend-deployment.yaml`, then:
   ```bash
   kubectl apply -f k8s/01-configmap.yaml -f k8s/04-web-deployment.yaml -f k8s/06-ingress.yaml \
     -f k8s/07-backend-pvc.yaml -f k8s/08-backend-deployment.yaml -f k8s/09-backend-service.yaml
   ```
The backend volume `emily-backend-data` holds the SQLite database, the recordings of lessons made on the site and the Whisper model. The image ships only the pilot lesson.

`emily-voice` (`Dockerfile.voice`, `k8s/02-03`) is the older standalone Kokoro server; the current app does not need it.
