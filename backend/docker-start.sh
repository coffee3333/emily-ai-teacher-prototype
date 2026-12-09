#!/bin/sh
# Container start: put the built-in recordings into the volume once, then run the backend.
# --proxy-headers: behind Traefik's HTTPS the access cookie gets the Secure flag.
set -eu
AUDIO="${EMILY_AUDIO_DIR:-/data/audio}"
mkdir -p "$AUDIO" "${EMILY_VAR_DIR:-/data/var}"
for dir in /app/backend/data/audio/*/; do
  name="$(basename "$dir")"
  [ -e "$AUDIO/$name" ] || cp -r "$dir" "$AUDIO/$name"
done
exec uvicorn app.main:app --app-dir /app/backend --host 0.0.0.0 --port 8890 \
  --proxy-headers --forwarded-allow-ips '*'
