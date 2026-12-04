"""Animated 3D video: narration timing, word-by-word subtitles, render with the code-drawn studio."""
import json
import re
import subprocess
from pathlib import Path

from . import gemini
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
        data = gemini.tts(model, text, voice, base)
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


def render(shots: list[dict], cast: dict, words: list[dict], audio: Path, out: Path, fps=24, music: Path | None = None):
    import random
    tracks = sorted((ROOT / 'assets' / 'music').glob('*.mp3'))
    music = music or (random.choice(tracks) if tracks else None)
    work = out.parent
    (work / "shots.json").write_text(json.dumps(shots))
    (work / "cast.json").write_text(json.dumps(cast))
    (work / "subs.json").write_text(json.dumps(words))
    silent = work / "video_silent.mp4"
    subprocess.run(["node", str(STUDIO / "render.mjs"), str(work / "shots.json"), str(work / "cast.json"), str(silent),
                    str(fps), "1080", "1920", str(work / "subs.json")], check=True)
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
AGE_HINT = {"child": "suara anak kecil", "old": "suara orang tua yang sudah sepuh", "adult": "suara orang dewasa"}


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


def speak_dialog(cfg, lines: list[dict], cast: dict, out: Path) -> Path:
    """lines = [{speaker, text, gaya}] -> one wav with every line, voices per character (max 2 speakers)."""
    speakers = list(dict.fromkeys(l["speaker"] for l in lines))
    voices, used = {}, set()
    for sp in speakers:
        c = cast.get(sp, {})
        opts = VOICES.get((c.get("gender", "male"), c.get("age", "adult")), ["Puck"])
        v = next((o for o in opts if o not in used and o != cfg.get("narrator_voice")), opts[0])
        used.add(v); voices[sp.capitalize()] = v
    hints = "; ".join(f"{sp.capitalize()} {AGE_HINT.get(cast.get(sp, {}).get('age', 'adult'))}" for sp in speakers)
    tl = [(l["speaker"].capitalize(), l["text"], l.get("gaya", "")) for l in lines]
    err = None
    for model in [cfg.get("dialog_tts_model", "gemini-3.8-flash-tts"), cfg.get("narrator_tts_model"), cfg.get("tts_model")]:
        if not model:
            continue
        try:
            return _decode(gemini.tts_dialog(model, tl, voices, hints), out, cfg.get("dialog_speed", 1.0))
        except Exception as e:  # noqa: BLE001
            err = e; print("Suara dialog gagal di", model, str(e)[:200])
    raise RuntimeError(f"Suara dialog gagal: {err}")


def build(cfg, beats: list[dict], cast: dict, work: Path, tail=0.8, min_seconds=61.0) -> Path:
    """beats: [{narasi, suasana, shot, dialog?:{speaker,text,gaya}}] -> final mp4 (narrator + character voices)."""
    work.mkdir(parents=True, exist_ok=True)
    texts = [b["narasi"].strip() for b in beats]
    moods = [(t, b.get("suasana", "")) for t, b in zip(texts, beats)]
    wav = narrate(cfg, "\n".join(texts), work / "voice.wav", moods if any(m for _, m in moods) else None)
    nsegs = speech_segments(wav, texts)
    npcm = _pcm(wav)

    dl = [(i, b["dialog"]) for i, b in enumerate(beats) if (b.get("dialog") or {}).get("text")]
    dsegs, dpcm = {}, b""
    if dl:
        dwav = speak_dialog(cfg, [d for _, d in dl], cast, work / "dialog.wav")
        segs = speech_segments(dwav, [d["text"] for _, d in dl])
        dsegs = {i: seg for (i, _), seg in zip(dl, segs)}
        dpcm = _pcm(dwav)

    SR = 44100
    cut = lambda pcm, a, b: pcm[int(a * SR) * 2:int(b * SR) * 2]
    gap = b"\0\0" * int(0.25 * SR)
    timeline, words, shots = bytearray(), [], []
    for i, b in enumerate(beats):
        t0 = len(timeline) / 2 / SR
        a, e = nsegs[i]
        timeline += cut(npcm, a, e)
        for w in word_times([texts[i]], [(0, e - a)], wav):
            words.append({**w, "s": round(w["s"] + t0, 3), "e": round(w["e"] + t0, 3)})
        s = dict(b["shot"]); s["talk"] = []
        if i in dsegs:
            d = b["dialog"]; da, de = dsegs[i]
            timeline += gap
            ds = len(timeline) / 2 / SR
            timeline += cut(dpcm, da, de)
            for w in word_times([d["text"]], [(0, de - da)], wav):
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
    if total < min_seconds:            # too short: slow everything a little (never below 0.9x)
        stretch = max(0.9, total / min_seconds)
    audio = work / "voice_pad.wav"
    _ff(["-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", str(raw), "-af", f"atempo={stretch}", "-c:a", "pcm_s16le", str(audio)])
    if stretch != 1.0:
        k = 1 / stretch
        words = [{**w, "s": round(w["s"] * k, 3), "e": round(w["e"] * k, 3)} for w in words]
        for s in shots:
            s["duration"] = round(s["duration"] * k, 3)
            s["talk"] = [{**x, "s": x["s"] * k, "e": x["e"] * k} for x in s["talk"]]
    return render(shots, cast, words, audio, work / "final.mp4")
