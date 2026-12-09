"""Turn the recording manifests under public/demo/audio/<lesson>/<voice>/manifest.json into
src/demo/audio/<lesson>.<voice>.json with public URLs, so src/demo/mission.ts can attach the
recordings to the cards at build time (Vite cannot import JSON from public/).
Run after record_lesson.py:  tools/voice/.venv/bin/python tools/voice/link_manifests.py"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "public" / "demo" / "audio"
DST = ROOT / "src" / "demo" / "audio"
DST.mkdir(parents=True, exist_ok=True)
for manifest in sorted(SRC.glob("*/*/manifest.json")):
    voice_dir = manifest.parent
    lesson, voice = voice_dir.parent.name, voice_dir.name
    base = f"/demo/audio/{lesson}/{voice}/"
    data = json.loads(manifest.read_text(encoding="utf-8"))
    linked = {script: {"audio": base + e["audio"], "alignment": base + e["alignment"]} for script, e in data.items()}
    out = DST / f"{lesson}.{voice}.json"
    out.write_text(json.dumps(linked, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{out.relative_to(ROOT)}: {len(linked)} recordings")
