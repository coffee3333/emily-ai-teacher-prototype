"""Record Emily's short spoken reactions (src/lib/emilyMoods.ts REACTIONS) with Kokoro and write
src/demo/audio/reactions.<voice>.json for src/lib/reactionVoice.ts.
Usage: tools/voice/.venv/bin/python tools/voice/record_reactions.py af_heart am_michael"""
import hashlib, json, re, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from kokoro_server import synthesize  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
src = (ROOT / "src/lib/emilyMoods.ts").read_text(encoding="utf-8")
block = src.split("export const REACTIONS", 1)[1].split("\n}\n", 1)[0]
lines = re.findall(r"'([^']+)'", block)
lines = [l for l in lines if " " in l]  # keep sentences, drop key names
for voice in sys.argv[1:] or ["af_heart"]:
    out_dir = ROOT / "public/demo/audio/reactions" / voice
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for line in lines:
        h = hashlib.sha1(line.encode("utf-8")).hexdigest()[:12]
        mp3, json_path = out_dir / f"{h}.mp3", out_dir / f"{h}.json"
        if not mp3.exists():
            audio, alignment, _ = synthesize(line, voice=voice)
            mp3.write_bytes(audio)
            json_path.write_text(json.dumps(alignment), encoding="utf-8")
        base = f"/demo/audio/reactions/{voice}/"
        manifest[line] = {"audio": base + mp3.name, "alignment": base + json_path.name}
    (ROOT / f"src/demo/audio/reactions.{voice}.json").write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")
    print(voice, len(manifest), "reactions")
