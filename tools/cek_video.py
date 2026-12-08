"""After a render: does the final audio say exactly the script, in order? Lists extra heard words (e.g. a name label
read aloud) and script words never heard. python tools/cek_video.py ITEM_ID"""
import difflib
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from mbah import align  # noqa: E402

item = sys.argv[1]
d = json.load(open(f"queue/items/{item}.json"))
subprocess.run(["curl", "-sSL", "-o", "/tmp/f.mp4", f"https://github.com/mbahdongeng99/mesin-video/releases/download/{item}/final.mp4"], check=True)
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", "/tmp/f.mp4", "-ac", "1", "-ar", "16000", "/tmp/a.wav"], check=True)
script = []
for b in d["beats"]:
    script += b["narasi"].split()
    if b.get("dialog"):
        script += b["dialog"]["text"].split()
heard = align.transcribe(Path("/tmp/a.wav"))
sn, hn = [align._norm(w) for w in script], [align._norm(w) for w, _, _ in heard]
sm = difflib.SequenceMatcher(None, sn, hn, autojunk=False)
print(f"cocok {sum(n for *_, n in sm.get_matching_blocks())}/{len(sn)} kata")
for tag, i1, i2, j1, j2 in sm.get_opcodes():
    if tag != "equal":
        print(f"{tag:8s} naskah={' '.join(script[i1:i2])!r:50s} terdengar={' '.join(w for w, _, _ in heard[j1:j2])!r} @ {heard[j1][1] if j1 < len(heard) else '-'}")
