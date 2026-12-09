"""Animated 3D video: narration timing, word-by-word subtitles, render with the code-drawn studio."""
import json
import os
import re
import subprocess
from pathlib import Path

from . import align, gemini
from .common import ROOT

STUDIO = ROOT / "studio"


def _ff(args):
    r = subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError("ffmpeg gagal: " + r.stderr[-1500:])


def duration(p: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)],
                         capture_output=True, text=True, check=True).stdout
    return float(out.strip())


def fit_shorts(p: Path, limit: float = 175.0) -> Path:
    """Hard rule for YouTube Shorts: 9:16 and at most `limit` seconds (2:55). Never post >3:00."""
    wh = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                         "-of", "csv=p=0", str(p)], capture_output=True, text=True, check=True).stdout.strip()
    w, h = (int(x) for x in wh.split(",")[:2])
    if w * 16 != h * 9:
        raise RuntimeError(f"Rasio bukan 9:16: {w}x{h}")
    d = duration(p)
    if d > limit:   # Jo: never speed a video up to fit; a too-long video is not posted (shorter script instead)
        raise RuntimeError(f"Video {d:.1f} detik lewat batas Shorts {limit:.0f} detik")
    return p


def narrator_cfg(cfg, it) -> dict:
    """Jo: the narrator voice changes from video to video (female and male in turn). The choice is kept on
    the item, so a re-render keeps the same voice."""
    pool = cfg.get("narrator_voices") or []
    if not pool:
        return cfg
    if not it.get("narator"):
        from .common import items
        done = sorted((i for i in items() if i.get("narator") and i["id"] != it["id"] and i["state"] in ("approved", "published")),
                      key=lambda i: i.get("created", ""))   # discarded scripts do not count: voices really alternate on screen
        names = [v["nama"] for v in pool]
        last = done[-1]["narator"].get("nama") if done else names[0]       # older videos were all Iapetus
        k = (names.index(last) + 1) % len(pool) if last in names else 1
        it["narator"] = {"nama": pool[k]["nama"], "jenis": pool[k]["jenis"]}
    v = next((v for v in pool if v["nama"] == it["narator"]["nama"]), pool[0])
    print("Narator:", v["nama"], v["jenis"])
    return {**cfg, "narrator_voice": v["nama"], "narrator_style": v["gaya"]}


def narrate(cfg, text: str, out: Path, moods: list[tuple[str, str]] | None = None) -> Path:
    model = cfg.get("narrator_tts_model", cfg["tts_model"])
    voice = cfg.get("narrator_voice") or cfg["prebuilt_voice"]
    base = cfg.get("narrator_style") or cfg["voice_style"]
    data = None
    if moods:
        try:
            data = gemini.tts_multi(model, [(t, f"{base}. Nada kalimat ini: {m} (tempo tetap normal)") for t, m in moods], voice)
        except Exception as e:  # noqa: BLE001
            print("Suara per-suasana gagal, pakai satu gaya:", str(e)[:200])
    if data is None:
        try:
            data = gemini.tts(model, text, voice, base)
        except Exception as e:  # noqa: BLE001  daily free quota used up: the lighter TTS model has its own quota
            if "429" not in str(e) or model == cfg["tts_model"]:
                raise
            print("Kuota TTS habis, pakai model cadangan:", cfg["tts_model"])
            data = gemini.tts(cfg["tts_model"], text, voice, base)
            cfg["_narrator_fell_back"] = True
    raw = out.with_suffix(".raw")
    raw.write_bytes(data)
    src = ["-i", str(raw)] if data[:4] == b"RIFF" else ["-f", "s16le", "-ar", "24000", "-ac", "1", "-i", str(raw)]
    _ff([*src, "-af", f"atempo={cfg.get('narrator_speed', 1.0)}", "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", str(out)])
    return out


def speech_segments(wav: Path, texts: list[str]) -> list[tuple[float, float]]:
    """Split narration into one segment per beat: expected boundaries from text length, snapped to real pauses."""
    total = duration(wav)
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(wav), "-af", "silencedetect=noise=-38dB:d=0.18", "-f", "null", "-"],
                       capture_output=True, text=True)
    starts = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", r.stderr)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", r.stderr)]
    pauses = [((a + b) / 2, b - a) for a, b in zip(starts, ends) if 0.2 < a < total - 0.2]
    lens = [len(t) + 8 for t in texts]
    cuts, acc, used = [0.0], 0.0, set()
    for n in lens[:-1]:
        acc += total * n / sum(lens)
        best = None
        for i, (mid, dur) in enumerate(pauses):
            if i in used or mid <= cuts[-1] + 0.4:
                continue
            score = abs(mid - acc) - dur * 1.5      # prefer near + long pauses
            if abs(mid - acc) < 2.0 and (best is None or score < best[0]):
                best = (score, i, mid)
        if best:
            used.add(best[1]); cuts.append(best[2])
        else:
            cuts.append(max(acc, cuts[-1] + 0.5))
    cuts.append(total)
    return [(cuts[i], cuts[i + 1]) for i in range(len(texts))]


def word_times(texts: list[str], segs: list[tuple[float, float]], wav: Path) -> list[dict]:
    """Word timings inside each segment, proportional to word length (speech part only)."""
    words = []
    for text, (a, b) in zip(texts, segs):
        ws = text.split()
        lead, tail = 0.12, 0.18
        span = max(0.3, (b - a) - lead - tail)
        weights = [len(w) + 2 for w in ws]
        t = a + lead
        for w, k in zip(ws, weights):
            d = span * k / sum(weights)
            words.append({"w": w, "s": round(t, 3), "e": round(t + d, 3)})
            t += d
    return words


def render(shots: list[dict], cast: dict, words: list[dict], audio: Path, out: Path, fps=30, music: Path | None = None):
    import random
    tracks = sorted((ROOT / 'assets' / 'music').glob('*.mp3'))
    music = music or (random.choice(tracks) if tracks else None)
    work = out.parent
    (work / "shots.json").write_text(json.dumps(shots))
    (work / "cast.json").write_text(json.dumps(cast))
    (work / "subs.json").write_text(json.dumps(words))
    silent = work / "video_silent.mp4"
    if os.environ.get("PREP_ONLY"):           # split rendering: stop here, parts are rendered elsewhere
        (work / "prep.json").write_text(json.dumps({"audio": str(audio), "fps": fps, "music": str(music) if music else None}))
        return None
    subprocess.run(["node", str(STUDIO / "render.mjs"), str(work / "shots.json"), str(work / "cast.json"), str(silent),
                    str(fps), "1080", "1920", str(work / "subs.json")], check=True)
    return mux(shots, silent, audio, out, music)


def mux(shots, silent: Path, audio: Path, out: Path, music: Path | None = None):
    total = sum(s["duration"] for s in shots)
    args = ["-i", str(silent), "-i", str(audio)]
    if music:
        args += ["-stream_loop", "-1", "-i", str(music)]
        af = (f"[2:a]volume=0.08,afade=t=out:st={max(total - 1.5, 0):.2f}:d=1.5[m];"
              f"[1:a][m]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5[a]")
    else:
        af = "[1:a]loudnorm=I=-14:TP=-1.5[a]"
    _ff([*args, "-filter_complex", f"[0:v]scale=1080:1920:out_range=tv,format=yuv420p[v];{af}", "-map", "[v]", "-map", "[a]",
         "-t", f"{total:.2f}", "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p",
         "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", str(out)])
    return out


VOICES = {  # Gemini prebuilt voices by (gender, age)
    ("male", "adult"): ["Orus", "Algieba", "Puck"], ("male", "old"): ["Algenib", "Schedar"],
    ("male", "child"): ["Puck", "Fenrir"], ("female", "adult"): ["Kore", "Aoede", "Despina"],
    ("female", "old"): ["Gacrux", "Sulafat"], ("female", "child"): ["Leda", "Zephyr"],
}
AGE_HINT = {"balita": "suara balita yang lucu dan cadel", "child": "suara anak kecil", "teen": "suara remaja",
            "old": "suara orang tua yang sudah sepuh", "adult": "suara orang dewasa"}
VOICE_AGE = {"balita": "child", "teen": "child"}   # voice pools exist for child/adult/old


def _hint(c: dict) -> str:
    h = AGE_HINT.get(c.get("age", "adult"), "suara orang dewasa")
    sp = c.get("species")
    if sp and sp != "manusia":
        h += f", tokoh kartun {sp.replace('_', ' ')} yang ramah"
    return h


def _pcm(wav: Path) -> bytes:
    """44.1 kHz mono s16 raw samples."""
    raw = wav.with_suffix(".pcm")
    _ff(["-i", str(wav), "-f", "s16le", "-ar", "44100", "-ac", "1", str(raw)])
    return raw.read_bytes()


def _decode(data: bytes, out: Path, speed=1.0):
    raw = out.with_suffix(".raw")
    raw.write_bytes(data)
    src = ["-i", str(raw)] if data[:4] == b"RIFF" else ["-f", "s16le", "-ar", "24000", "-ac", "1", "-i", str(raw)]
    _ff([*src, "-af", f"atempo={speed}", "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", str(out)])
    if duration(out) > 600:
        raise RuntimeError("Audio TTS rusak (durasi tidak wajar)")
    return out


def speak_dialog(cfg, lines: list[dict], cast: dict, work: Path) -> list[tuple]:
    """lines = [{speaker, text, gaya}] -> per line (pcm, start, end): each character has its own voice."""
    speakers = list(dict.fromkeys(l["speaker"] for l in lines))
    voices, used = {}, set()
    for sp in speakers:
        c = cast.get(sp, {})
        age = c.get("age", "adult")
        opts = VOICES.get((c.get("gender", "male"), VOICE_AGE.get(age, age)), ["Puck"])
        v = next((o for o in opts if o not in used and o != cfg.get("narrator_voice")), opts[0])
        used.add(v); voices[sp] = v
    hint = lambda sp: _hint(cast.get(sp, {}))
    models = [m for m in dict.fromkeys([cfg.get("dialog_tts_model"), cfg.get("narrator_tts_model"), cfg.get("tts_model")]) if m]
    speed = cfg.get("dialog_speed", 1.0)
    # one call per character (no "Name:" labels in the text, so a label can never be read aloud)
    out = [None] * len(lines)
    for sp in speakers:
        idx = [i for i, l in enumerate(lines) if l["speaker"] == sp]
        parts = [(lines[i]["text"], f"{hint(sp)}, bicara natural. {lines[i].get('gaya', '')}") for i in idx]
        err = None
        for m in models:
            try:
                wav = _decode(gemini.tts_multi(m, parts, voices[sp]), work / f"dialog_{sp}.wav", speed)
                break
            except Exception as e:  # noqa: BLE001
                err = e; print("Suara tokoh gagal di", m, str(e)[:200])
        else:
            raise RuntimeError(f"Suara dialog gagal: {err}")
        tx = [lines[i]["text"] for i in idx]
        al = align.align(wav, tx)
        segs = align.segments(al, duration(wav)) if al else speech_segments(wav, tx)
        pcm = _pcm(wav)
        for k, (i, (a, e)) in enumerate(zip(idx, segs)):
            out[i] = (pcm, a, e, [{**x, "s": x["s"] - a, "e": x["e"] - a} for x in al[k]] if al else None)
    return out


def build(cfg, beats: list[dict], cast: dict, work: Path, tail=0.8, min_seconds=None, max_seconds=None) -> Path:
    """beats: [{narasi, suasana, shot, dialog?:{speaker,text,gaya}}] -> final mp4 (narrator + character voices)."""
    work.mkdir(parents=True, exist_ok=True)
    texts = [b["narasi"].strip() for b in beats]
    moods = [(t, b.get("suasana", "")) for t, b in zip(texts, beats)]
    nsegs, npcms, nwords = [], [], []
    c_starts = list(range(0, len(texts), 12))
    for c0 in c_starts:
        if cfg.pop("_narrator_fell_back", False) and c0 > 0 and cfg.get("narrator_tts_model") != cfg["tts_model"]:
            # one narrator voice per video: if the main model ran out mid-way, redo everything on the backup model
            print("Narasi diulang seluruhnya dengan model cadangan agar suara narator konsisten")
            return build({**cfg, "narrator_tts_model": cfg["tts_model"]}, beats, cast, work, tail, min_seconds, max_seconds)
        ct, cm = texts[c0:c0 + 12], moods[c0:c0 + 12]
        w = narrate(cfg, "\n".join(ct), work / f"voice{c0}.wav", cm if any(m for _, m in cm) else None)
        pc = _pcm(w)
        al = align.align(w, ct)          # real word times from the audio (subtitles follow the voice)
        segs = align.segments(al, duration(w)) if al else speech_segments(w, ct)
        for k, seg in enumerate(segs):
            nsegs.append(seg); npcms.append(pc)
            nwords.append([{**x, "s": x["s"] - seg[0], "e": x["e"] - seg[0]} for x in al[k]] if al else None)
    wav = w
    if cfg.pop("_narrator_fell_back", False) and len(c_starts) > 1 and cfg.get("narrator_tts_model") != cfg["tts_model"]:
        print("Narasi diulang seluruhnya dengan model cadangan agar suara narator konsisten")
        return build({**cfg, "narrator_tts_model": cfg["tts_model"]}, beats, cast, work, tail, min_seconds, max_seconds)

    dl = [(i, b["dialog"]) for i, b in enumerate(beats) if (b.get("dialog") or {}).get("text")]
    dsegs = {}
    if dl:
        pieces = speak_dialog(cfg, [d for _, d in dl], cast, work)
        dsegs = {i: p for (i, _), p in zip(dl, pieces)}

    SR = 44100
    cut = lambda pcm, a, b: pcm[int(a * SR) * 2:int(b * SR) * 2]
    gap = b"\0\0" * int(0.25 * SR)
    timeline, words, shots = bytearray(), [], []
    for i, b in enumerate(beats):
        t0 = len(timeline) / 2 / SR
        a, e = nsegs[i]
        timeline += cut(npcms[i], a, e)
        for w in nwords[i] or word_times([texts[i]], [(0, e - a)], wav):
            words.append({**w, "s": round(w["s"] + t0, 3), "e": round(w["e"] + t0, 3)})
        s = dict(b["shot"]); s["talk"] = []
        if i in dsegs:
            d = b["dialog"]; dpcm, da, de, dw = dsegs[i]
            timeline += gap
            ds = len(timeline) / 2 / SR
            timeline += cut(dpcm, da, de)
            for w in dw or word_times([d["text"]], [(0, de - da)], wav):
                words.append({**w, "s": round(w["s"] + ds, 3), "e": round(w["e"] + ds, 3), "d": 1})
            s["talk"].append({"id": d["speaker"], "s": round(ds - t0 + 0.1, 3), "e": round(ds - t0 + de - da - 0.1, 3)})
            if d["speaker"] in cast and not any(c["id"] == d["speaker"] for c in s.get("characters", [])):
                s.setdefault("characters", []).append({"id": d["speaker"], "expression": "neutral", "action": "talk"})
            timeline += gap
        s["duration"] = round(len(timeline) / 2 / SR - t0 + (tail if i == len(beats) - 1 else 0), 3)
        shots.append(s)
    timeline += b"\0\0" * int(tail * SR)
    raw = work / "timeline.pcm"; raw.write_bytes(bytes(timeline))
    total = len(timeline) / 2 / SR
    stretch = 1.0
    min_seconds = min_seconds or cfg.get("min_seconds", 61.0)
    max_seconds = max_seconds or cfg.get("max_seconds", 178.0)
    # Jo: tempo must feel natural, not too fast or too slow -> only a barely audible nudge (+-3%)
    if total < min_seconds:
        stretch = max(0.97, total / min_seconds)
    elif total > max_seconds:
        stretch = min(1.03, total / max_seconds)
    audio = work / "voice_pad.wav"
    _ff(["-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", str(raw), "-af", f"atempo={stretch}", "-c:a", "pcm_s16le", str(audio)])
    if stretch != 1.0:
        k = 1 / stretch
        words = [{**w, "s": round(w["s"] * k, 3), "e": round(w["e"] * k, 3)} for w in words]
        for s in shots:
            s["duration"] = round(s["duration"] * k, 3)
            s["talk"] = [{**x, "s": x["s"] * k, "e": x["e"] * k} for x in s["talk"]]
    return render(shots, cast, words, audio, work / "final.mp4")
