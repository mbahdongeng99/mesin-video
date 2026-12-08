"""Check word alignment on a published video's audio (no Gemini calls): python tools/uji_align.py ITEM_ID"""
import json
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from mbah import align  # noqa: E402

item = sys.argv[1]
d = json.load(open(f"queue/items/{item}.json"))
subprocess.run(["curl", "-sSL", "-o", "/tmp/f.mp4", f"https://github.com/mbahdongeng99/mesin-video/releases/download/{item}/final.mp4"], check=True)
subprocess.run(["ffmpeg", "-v", "error", "-y", "-t", "45", "-i", "/tmp/f.mp4", "-ac", "1", "-ar", "16000", "/tmp/a.wav"], check=True)
texts = []
for b in d["beats"][:5]:
    texts.append(b["narasi"])
    if b.get("dialog"):
        texts.append(b["dialog"]["text"])
t0 = time.time()
al = align.align(Path("/tmp/a.wav"), texts)
print("detik:", round(time.time() - t0, 1))
if al:
    for t, ws in zip(texts, al):
        print(ws[0]["s"], ws[-1]["e"], t[:70])
    print(align.segments(al, 45.0))
print(align.transcribe(Path("/tmp/a.wav"))[:40])
