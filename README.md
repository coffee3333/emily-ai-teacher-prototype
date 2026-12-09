# Emily · AI Teacher

Interactive Rive-animated AI tutor (`Eani`) with Kokoro-82M neural voice synthesis, voice-synced lesson slides, in-lesson flashcards (choice & open-answer), step-by-step practice checkpoints, paginated quiz, and rubric-checked final exercise (works standalone without an Anthropic API key).

## Local Development

```bash
# Terminal 1 — Local Kokoro TTS voice server (http://127.0.0.1:8880)
npm run voice

# Terminal 2 — Vite web + API stand-in (http://localhost:5173)
npm run dev
```

## Checks

```bash
npm run build   # TypeScript + Vite production bundle -> dist/
npm test        # Unit tests in tools/course-quality/
npm run lint    # ESLint
```

## Docker / Docker Compose

```bash
docker compose up --build
```

- `emily-web` (`Dockerfile`): builds `dist/` and runs `server/index.mjs` on port `8080` (serving static assets, `/healthz`, `/functions/v1/anthropic/*` fallback evaluator, and `/functions/v1/prof-voice`).
- `emily-voice` (`Dockerfile.voice`): Python 3.11 + `kokoro-onnx` + bundled ONNX models (`tools/voice/models/`) on port `8880`.

## Kubernetes Deployment (`k3s` + Traefik + `cert-manager`)

Structured after `monitoring-homelab`:

* **Namespace:** `emily`
* **Public URL:** `https://emily.atai.site`
* **Ingress Controller:** Traefik (`letsencrypt-prod`)

Manifests in `k8s/`:
* `00-namespace.yaml` — `emily` namespace
* `01-configmap.yaml` — runtime config (`KOKORO_URL=http://emily-voice:8880`, `KOKORO_VOICE=af_heart`)
* `02-voice-deployment.yaml` — `emily-voice` Kokoro TTS Deployment (`coffee3333/emily-voice:latest`)
* `03-voice-service.yaml` — `emily-voice` ClusterIP service (`:8880`)
* `04-web-deployment.yaml` — `emily-web` Deployment (`coffee3333/emily-web:latest`)
* `05-web-service.yaml` — `emily-web` ClusterIP service (`:80` -> `8080`)
* `06-ingress.yaml` — Traefik Ingress with Let's Encrypt TLS for `emily.atai.site`

### Deploy commands

1. Build & push `linux/amd64` images:
   ```bash
   docker buildx build --platform linux/amd64 -t coffee3333/emily-web:latest --push .
   docker buildx build --platform linux/amd64 -t coffee3333/emily-voice:latest -f Dockerfile.voice --push .
   ```
2. Apply all manifests directly (like `monitoring-homelab`):
   ```bash
   kubectl apply -f k8s/
   kubectl get pods,svc,ingress -n emily
   ```
