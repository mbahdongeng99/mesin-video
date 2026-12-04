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
            data = gemini.tts_multi(model, [(t, f"{base}. Untuk kalimat ini: {m}") for t, m in moods], voice)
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
                    str(fps), "720", "1280", str(work / "subs.json")], check=True)
    total = sum(s["duration"] for s in shots)
    args = ["-i", str(silent), "-i", str(audio)]
    if music:
        args += ["-stream_loop", "-1", "-i", str(music)]
        af = (f"[2:a]volume=0.08,afade=t=out:st={max(total - 1.5, 0):.2f}:d=1.5[m];"
              f"[1:a][m]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5[a]")
    else:
        af = "[1:a]loudnorm=I=-14:TP=-1.5[a]"
    _ff([*args, "-filter_complex", f"[0:v]scale=1080:1920:flags=lanczos:out_range=tv,format=yuv420p[v];{af}", "-map", "[v]", "-map", "[a]",
         "-t", f"{total:.2f}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
         "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", str(out)])
    return out


def build(cfg, beats: list[dict], cast: dict, work: Path, tail=0.8) -> Path:
    """beats: [{narasi, shot}] -> final mp4 with voice, subtitles and animation."""
    work.mkdir(parents=True, exist_ok=True)
    texts = [b["narasi"].strip() for b in beats]
    moods = [(t, b.get("suasana", "")) for t, b in zip(texts, beats)]
    wav = narrate(cfg, "\n".join(texts), work / "voice.wav", moods if any(m for _, m in moods) else None)
    segs = speech_segments(wav, texts)
    words = word_times(texts, segs, wav)
    shots = []
    for i, (b, (a, e)) in enumerate(zip(beats, segs)):
        s = dict(b["shot"])
        s["duration"] = round(e - a + (tail if i == len(beats) - 1 else 0), 3)
        shots.append(s)
    padded = work / "voice_pad.wav"
    _ff(["-i", str(wav), "-af", f"apad=pad_dur={tail}", "-c:a", "pcm_s16le", str(padded)])
    return render(shots, cast, words, padded, work / "final.mp4")
