"""Split rendering across parallel GitHub jobs: prep (voices + scene plan), part i/n, finish (join, release)."""
import json
import os
import subprocess
import sys
from pathlib import Path

from . import anim, audit, cek_naskah
from .common import WORK, get_item, load_config, now_wib, save_item
from .main import _release


def pick_new(cfg):
    """Scheduled run: keep the stock full. Write a story if needed and return the next script to render ('' = none)."""
    from . import story2
    from .common import items
    need = cfg["posts_per_day"] * cfg["buffer_days"]
    ready = [i for i in items() if i["state"] == "approved"]
    if len(ready) >= need:
        return ""
    for attempt in range(4):
        todo = sorted((i for i in items() if i["state"] == "scripted" and i.get("format") == "animasi"),
                      key=lambda x: (x["created"], x["part"]))
        for it in todo:
            if it.get("percobaan_render", 0) >= 3:    # failed to render 3 times: set aside, never block the queue again
                it["state"] = "gagal_render"
                save_item(it)
                continue
            cek_naskah.fix(it["beats"], it.get("judul", ""), it.get("cast", {}).get("__objects"))
            cek_naskah.fix_names(it["beats"], it.get("judul", ""), it.get("cast", {}).keys())
            cek_naskah.inserts(it["beats"], it.get("judul", ""), objs=it.get("cast", {}).get("__objects"))
            audit.ensure(it, cfg)
            if it.get("benda_wajib") is None:     # audit not done (API busy): no render without it
                continue
            masalah = cek_naskah.problems(it["beats"], it.get("judul", ""), it.get("cast", {}).keys(),
                                          it.get("cast", {}).get("__objects"), it.get("benda_wajib"))
            if masalah:                      # Jo's rule: no video when animation misses the script
                it["state"], it["cek_naskah"] = "perlu_perbaikan", masalah
                save_item(it)
                continue
            if story2.spoken_words(it["beats"]) < story2.min_words(cfg) * 0.9:   # would end far under 2:00: write a new one
                it["state"], it["cek_naskah"] = "terlalu_pendek", [f"{story2.spoken_words(it['beats'])} kata"]
                save_item(it)
                continue
            save_item(it)            # keep the audit (new story objects, placements) for prep
            return it["id"]
        if attempt < 3:
            story2.write_story(cfg)
    return ""


def prep(item_id):
    cfg = load_config()
    if item_id in ("", "baru"):
        item_id = pick_new(cfg)
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a") as f:
            f.write(f"id={item_id}\n")
    print("Item:", item_id or "(stok penuh)")
    if not item_id:
        return
    it = get_item(item_id)
    cek_naskah.fix(it["beats"], it.get("judul", ""), it.get("cast", {}).get("__objects"))
    cek_naskah.fix_names(it["beats"], it.get("judul", ""), it.get("cast", {}).keys())
    cek_naskah.inserts(it["beats"], it.get("judul", ""), objs=it.get("cast", {}).get("__objects"))
    audit.ensure(it, cfg)
    if it.get("benda_wajib") is None:
        raise SystemExit("Audit benda belum bisa jalan (API sibuk); dicoba lagi di jadwal berikutnya")
    masalah = cek_naskah.problems(it["beats"], it.get("judul", ""), it.get("cast", {}).keys(),
                                  it.get("cast", {}).get("__objects"), it.get("benda_wajib"))
    if masalah:
        raise SystemExit(f"Naskah vs animasi tidak cocok: {masalah}")
    it["percobaan_render"] = it.get("percobaan_render", 0) + 1     # reset on success (finish); 3 failures -> set aside
    save_item(it)
    os.environ["PREP_ONLY"] = "1"
    anim.build(anim.narrator_cfg(cfg, it), it["beats"], it["cast"], WORK / item_id)
    it["cek_naskah"] = ["cocok"]
    save_item(it)


def restage(item_id):
    """Visual-only re-render: keep the voice, subtitles and timing of an earlier prep (no new TTS, no quota),
    and take the scenes (setting, characters, objects, camera) from the item as it is now."""
    w = WORK / item_id
    shots = json.loads((w / "shots.json").read_text())
    it = get_item(item_id)
    beats = it["beats"]
    if len(beats) != len(shots):
        raise SystemExit(f"Jumlah adegan berubah ({len(beats)} vs {len(shots)}): perlu render penuh dengan suara baru")
    for s, b in zip(shots, beats):
        keep = {k: s[k] for k in ("duration", "talk") if k in s}
        talkers = {t["id"] for t in s.get("talk") or []}
        s.clear(); s.update(json.loads(json.dumps(b["shot"]))); s.update(keep)
        for sp in talkers:
            if sp in it["cast"] and not any(c["id"] == sp for c in s.get("characters", [])):
                s.setdefault("characters", []).append({"id": sp, "expression": "neutral", "action": "talk"})
    (w / "shots.json").write_text(json.dumps(shots))
    (w / "cast.json").write_text(json.dumps(it["cast"]))
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a") as f:
            f.write(f"id={item_id}\n")
    print("Adegan diperbarui tanpa suara baru:", item_id, len(shots), "adegan")


def part(item_id, i, n):
    w = WORK / item_id
    meta = json.loads((w / "prep.json").read_text())
    env = {**os.environ, "PART_I": str(i), "PART_N": str(n)}
    subprocess.run(["node", str(anim.STUDIO / "render.mjs"), str(w / "shots.json"), str(w / "cast.json"),
                    str(w / f"part{i}.mp4"), str(meta["fps"]), "1080", "1920", str(w / "subs.json")], check=True, env=env)


STRONG = {"surprised": 3, "crying": 3, "laugh": 3, "angry": 2, "nervous": 2, "worried": 2, "sad": 2, "happy": 1, "determined": 1}


def _thumb_time(shots) -> float:
    """Thumbnail frame: a medium/close shot in the first 85% with a strong facial expression, and above all
    one that shows the story's own object (the volcano erupting, the robot), which is what makes people tap."""
    t, best, when = 0.0, -1, 1.2
    total = sum(s.get("duration", 0) for s in shots) or 1
    for s in shots:
        d = s.get("duration", 0)
        kind = (s.get("camera") or {}).get("shot", "wide")
        if t < total * 0.85 and kind in ("medium", "close", "extreme_close") and s.get("characters"):
            obj = bool(s.get("objects")) or any(str(c.get("prop", "")).startswith("obj:") for c in s["characters"])
            score = max(STRONG.get(c.get("expression"), 0) for c in s["characters"]) * 2 + (kind != "medium") + 5 * obj
            if score > best:
                best, when = score, t + d * 0.45
        t += d
    return round(when, 2)


def finish(item_id, n):
    cfg = load_config()
    w = WORK / item_id
    meta = json.loads((w / "prep.json").read_text())
    (w / "parts.txt").write_text("".join(f"file 'part{i}.mp4'\n" for i in range(n)))
    silent = w / "video_silent.mp4"
    anim._ff(["-f", "concat", "-safe", "0", "-i", str(w / "parts.txt"), "-c", "copy", str(silent)])
    shots = json.loads((w / "shots.json").read_text())
    out = anim.mux(shots, silent, Path(meta["audio"]), w / "final.mp4", Path(meta["music"]) if meta["music"] else None)
    anim.fit_shorts(out, cfg.get("shorts_limit", 175.0))
    it = get_item(item_id)
    it["duration"] = round(anim.duration(out), 1)
    it.setdefault("thumb_t", _thumb_time(shots))
    if it["duration"] < cfg.get("min_seconds", 61) * 0.85:
        it["state"] = "terlalu_pendek"           # never retry the same short script (it burned the voice quota 4x)
        save_item(it)
        raise SystemExit(f"Video terlalu pendek: {it['duration']}")
    _release(it, out)
    it["state"] = "approved"
    it["ready_at"] = now_wib().isoformat(timespec="seconds")
    save_item(it)
    print("Video siap:", item_id, it["duration"])


if __name__ == "__main__":
    cmd, item = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "")
    if cmd == "prep":
        prep(item)
    elif cmd == "restage":
        restage(item)
    elif cmd == "part":
        part(item, int(sys.argv[3]), int(sys.argv[4]))
    else:
        finish(item, int(sys.argv[3]))
