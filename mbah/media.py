"""Images (Gemini, batch or direct), Mbah's voice (Gemini TTS) and the video render (ffmpeg)."""
import json
import random
import time
import re
import subprocess
import wave
from pathlib import Path

from . import cloudflare, gemini
from .common import ROOT, WORK, save_item, spend, spent_today, spent_month

REF = ROOT / "assets" / "mbah_ref.jpg"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
W, H, FPS = 1080, 1920, 30

# USD per image: (standard, batch)
IMAGE_PRICE = {
    "gemini-3.1-flash-lite-image": (0.0336, 0.0168),
    "gemini-3.1-flash-image": (0.067, 0.034),
    "gemini-3-pro-image": (0.134, 0.067),
}


def price(cfg, batch: bool) -> float:
    std, bat = IMAGE_PRICE.get(cfg["image_model"], (0.07, 0.035))
    return (bat if batch else std) * cfg.get("price_factor", 1.0)


# ---------------------------------------------------------------- reference image

def ensure_reference(cfg) -> bytes:
    if REF.exists():
        return REF.read_bytes()
    from .story import STYLE, MBAH
    prompt = (f"{STYLE}. Character reference portrait of {MBAH}, sitting on a wooden bench on a Javanese "
              "village house porch (pendopo), telling a story with an open hand gesture, warm late-afternoon light, "
              "full upper body visible, centered")
    if cfg.get("image_provider") == "cloudflare":
        img = cloudflare.generate_image(cfg["image_model"], prompt)
    else:
        img = gemini.generate_image(cfg["image_model"], gemini.image_request(prompt))
    spend(price(cfg, False), "gambar referensi Mbah")
    REF.parent.mkdir(parents=True, exist_ok=True)
    _to_jpeg(img, REF)
    return REF.read_bytes()


def _to_jpeg(data: bytes, dest: Path) -> None:
    from PIL import Image
    import io
    im = Image.open(io.BytesIO(data)).convert("RGB")
    im.save(dest, "JPEG", quality=90)


def _png_to_jpeg_bytes(data: bytes) -> bytes:
    from PIL import Image
    import io
    out = io.BytesIO()
    Image.open(io.BytesIO(data)).convert("RGB").save(out, "JPEG", quality=88)
    return out.getvalue()


def _requests_for(item, ref: bytes) -> dict:
    reqs = {}
    for i, s in enumerate(item["scenes"]):
        refs = [ref] if s.get("mbah_tampil") else []
        text = s["prompt"]
        if refs:
            text = "Use the attached image as the exact look of Mbah Dongeng (same face, mustache, blangkon, shirt). " + text
        reqs[f"{item['id']}|{i}"] = gemini.image_request(text, refs)
    return reqs


# ---------------------------------------------------------------- images

def submit_images(cfg, item) -> bool:
    """Start image generation. Returns False if today's budget is used up."""
    n = len(item["scenes"])
    batch = cfg.get("use_batch_for_images", True)
    cost = n * price(cfg, batch)
    cost_all = cost + 0.03   # + suara & naskah
    if spent_month() + cost_all > cfg["max_usd_per_month"]:
        print(f"Batas biaya bulanan tercapai ({spent_month():.2f} USD); {item['id']} menunggu bulan depan.")
        return False
    if spent_today() + cost_all > cfg["max_usd_per_day"]:
        print(f"Batas biaya harian tercapai ({spent_today():.2f} USD); {item['id']} menunggu besok.")
        return False
    ref = ensure_reference(cfg)
    if batch:
        name = gemini.batch_create(cfg["image_model"], _requests_for(item, ref), item["id"])
        item["image_batch"] = name
        item["state"] = "images_pending"
    else:
        _direct_images(cfg, item, ref)
        item["state"] = "images_done"
    spend(cost, f"gambar {item['id']}")
    save_item(item)
    return True


def _direct_images(cfg, item, ref):
    d = WORK / item["id"]
    d.mkdir(parents=True, exist_ok=True)
    if cfg.get("image_provider") == "cloudflare":
        story_ref = None    # first story picture keeps the other characters consistent
        for i, s in enumerate(item["scenes"]):
            p = d / f"img_{i:02d}.png"
            if s.get("mbah_tampil"):
                refs = [ref]
                text = ("Mbah Dongeng must look exactly like the old man in image 0 (same face, white hair, mustache, "
                        "goatee, batik blangkon, green lurik shirt). Do not copy the plain orange background or any "
                        "circle frame: draw a full-bleed scene. " + s["prompt"])
            elif story_ref:
                refs = [story_ref]
                text = ("Keep every character looking exactly the same as in image 0 (same faces, clothes, colors, "
                        "art style), but draw a new scene. " + s["prompt"])
            else:
                refs, text = [], s["prompt"]
            if not p.exists():
                p.write_bytes(cloudflare.generate_image(cfg["image_model"], text, refs))
            if not s.get("mbah_tampil") and story_ref is None:
                story_ref = _png_to_jpeg_bytes(p.read_bytes())
        return
    for key, req in _requests_for(item, ref).items():
        i = int(key.split("|")[1])
        (d / f"img_{i:02d}.png").write_bytes(gemini.generate_image(cfg["image_model"], req))
        time.sleep(cfg.get("image_delay_seconds", 0))   # free tier: few requests per minute


def fetch_images(cfg, item) -> bool:
    """Download finished batch images into work/. True when all images are present."""
    d = WORK / item["id"]
    d.mkdir(parents=True, exist_ok=True)
    if all((d / f"img_{i:02d}.png").exists() for i in range(len(item["scenes"]))):
        return True
    if not item.get("image_batch"):
        # images were made directly in an earlier run whose files are gone: redo directly
        _direct_images(cfg, item, ensure_reference(cfg))
        return True
    state, results = gemini.batch_get(item["image_batch"])
    if results is None:
        print(f"{item['id']}: batch gambar masih {state}")
        if state in ("JOB_STATE_FAILED", "JOB_STATE_CANCELLED", "JOB_STATE_EXPIRED"):
            item["state"] = "scripted"      # will be resubmitted
            item.pop("image_batch", None)
            save_item(item)
        return False
    missing = []
    for key, resp in results.items():
        i = int(key.split("|")[1])
        try:
            (d / f"img_{i:02d}.png").write_bytes(gemini.extract_image(resp))
        except Exception as e:  # noqa: BLE001
            print(f"gambar {key} gagal: {e}")
            missing.append(i)
    if missing and cfg.get("image_provider") != "cloudflare":   # regenerate the few failures directly
        ref = ensure_reference(cfg)
        reqs = _requests_for(item, ref)
        for i in missing:
            (d / f"img_{i:02d}.png").write_bytes(
                gemini.generate_image(cfg["image_model"], reqs[f"{item['id']}|{i}"]))
            spend(price(cfg, False), f"ulang gambar {item['id']}|{i}")
    return True


# ---------------------------------------------------------------- voice

def make_voice(cfg, item) -> list[float]:
    """One TTS call for the whole video (free tier: 10 calls/day), then split time per scene by text length."""
    d = WORK / item["id"]
    voice = cfg.get("voice_id") or cfg["prebuilt_voice"]
    full = d / "voice_full.wav"
    if not full.exists():
        text = " ".join(s["narasi"].strip() for s in item["scenes"])
        raw = d / "voice_full.raw"
        data = gemini.tts(cfg["tts_model"], text, voice, cfg["voice_style"])
        raw.write_bytes(data)
        src = ["-i", str(raw)] if data[:4] == b"RIFF" else ["-f", "s16le", "-ar", "24000", "-ac", "1", "-i", str(raw)]
        _ff([*src, "-af", f"atempo={cfg.get('voice_speed', 1.0)}", "-ar", "24000", "-ac", "1",
             "-c:a", "pcm_s16le", str(full)])
    total = wav_seconds(full)
    if not 10 < total < 180:
        full.unlink()
        raise RuntimeError(f"Durasi suara tidak wajar: {total:.1f} detik")
    lens = [len(s["narasi"]) for s in item["scenes"]]
    durs = [total * n / sum(lens) for n in lens]
    # cut the full narration into per-scene files so the render stays the same
    t = 0.0
    for i, du in enumerate(durs):
        _ff(["-i", str(full), "-ss", f"{t:.3f}", "-t", f"{du:.3f}", "-c:a", "pcm_s16le", str(d / f"voice_{i:02d}.wav")])
        t += du
    spend(0.002 * cfg.get("price_factor", 1.0), f"suara {item['id']}")
    return durs


def wav_seconds(p: Path) -> float:
    try:
        with wave.open(str(p)) as w:
            return w.getnframes() / float(w.getframerate())
    except wave.Error:
        out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)],
                             capture_output=True, text=True, check=True).stdout
        return float(out.strip())


# ---------------------------------------------------------------- render

def _ass_time(t: float) -> str:
    h, rem = divmod(t, 3600)
    m, s = divmod(rem, 60)
    return f"{int(h)}:{int(m):02d}:{s:05.2f}"


def _chunks(text: str, max_words=5) -> list[str]:
    words = text.split()
    out, cur = [], []
    for w in words:
        cur.append(w)
        if len(cur) >= max_words or re.search(r"[.!?,;:]$", w) and len(cur) >= 2:
            out.append(" ".join(cur))
            cur = []
    if cur:
        out.append(" ".join(cur))
    return out


def _subtitles(item, starts, durs, path: Path):
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,DejaVu Sans,64,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,1,0,0,0,100,100,0,0,1,6,2,2,80,80,520,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines = []
    for s, st, du in zip(item["scenes"], starts, durs):
        parts = _chunks(s["narasi"])
        total = sum(len(p) for p in parts) or 1
        t = st
        for p in parts:
            dt_ = du * len(p) / total
            txt = p.replace("{", "(").replace("}", ")")
            lines.append(f"Dialogue: 0,{_ass_time(t)},{_ass_time(t + dt_)},Sub,,0,0,0,,{txt}")
            t += dt_
    path.write_text(head + "\n".join(lines) + "\n")


MOVES = [
    ("min(zoom+0.0007,1.18)", "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"),            # zoom in center
    ("if(eq(on,0),1.18,max(zoom-0.0007,1.0))", "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"),  # zoom out
    ("1.15", "(iw-iw/zoom)*on/{n}", "ih/2-(ih/zoom/2)"),                           # pan left->right
    ("1.15", "(iw-iw/zoom)*(1-on/{n})", "ih/2-(ih/zoom/2)"),                       # pan right->left
    ("min(zoom+0.0006,1.15)", "iw/2-(iw/zoom/2)", "ih*0.35-(ih/zoom/2)"),          # zoom upper area
]


def _ff(args):
    r = subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError("ffmpeg gagal: " + r.stderr[-1500:])


def render(cfg, item, durs: list[float]) -> Path:
    d = WORK / item["id"]
    rnd = random.Random(item["id"])
    clips, starts, t = [], [], 0.0
    clip_durs = []
    single = (d / "voice_full.wav").exists()
    for i, du in enumerate(durs):
        pad = 0.9 if i == len(durs) - 1 else (0.0 if single else 0.35)
        cd = du + pad
        frames = int(cd * FPS)
        z, x, y = rnd.choice(MOVES)
        x = x.replace("{n}", str(frames))
        clip = d / f"clip_{i:02d}.mp4"
        vf = (f"scale={W*2}:{H*2}:force_original_aspect_ratio=increase,crop={W*2}:{H*2},"
              f"zoompan=z='{z}':x='{x}':y='{y}':d={frames}:s={W}x{H}:fps={FPS},"
              f"fade=t=in:st=0:d=0.25,format=yuv420p")
        _ff(["-loop", "1", "-i", str(d / f"img_{i:02d}.png"), "-vf", vf, "-frames:v", str(frames),
             "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", str(clip)])
        clips.append(clip)
        starts.append(t + 0.1)
        clip_durs.append(cd)
        t += cd

    # narration track with the same padding
    if single:
        _ff(["-i", str(d / "voice_full.wav"), "-af", f"adelay=100|100,apad=whole_dur={sum(clip_durs)}",
             "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(d / "narration.wav")])
    alist = d / "audio.txt"
    lines = []
    for i, cd in enumerate(clip_durs):
        padded = d / f"voice_pad_{i:02d}.wav"
        _ff(["-i", str(d / f"voice_{i:02d}.wav"), "-af", f"adelay=100|100,apad=whole_dur={cd}",
             "-ar", "44100", "-ac", "2", str(padded)])
        lines.append(f"file '{padded.name}'")
    alist.write_text("\n".join(lines) + "\n")
    if not single:
        _ff(["-f", "concat", "-safe", "0", "-i", str(alist), "-c", "pcm_s16le", str(d / "narration.wav")])

    vlist = d / "video.txt"
    vlist.write_text("\n".join(f"file '{c.name}'" for c in clips) + "\n")
    _ff(["-f", "concat", "-safe", "0", "-i", str(vlist), "-c", "copy", str(d / "video_raw.mp4")])

    ass = d / "subs.ass"
    _subtitles(item, starts, durs, ass)

    draw = [f"drawtext=fontfile={FONT}:text='{cfg['watermark']}':fontcolor=white@0.75:fontsize=38:"
            f"x=(w-text_w)/2:y=110:shadowcolor=black@0.6:shadowx=2:shadowy=2"]
    if item["parts"] > 1:
        draw.append(f"drawtext=fontfile={FONT}:text='PART {item['part']}/{item['parts']}':fontcolor=white:fontsize=58:"
                    f"box=1:boxcolor=0xC0392B@0.9:boxborderw=18:x=60:y=200")
    total_v = sum(clip_durs)
    draw.append(f"drawtext=fontfile={FONT}:text='LIKE  •  SUBSCRIBE  •  FOLLOW':fontcolor=white:fontsize=48:"
                f"box=1:boxcolor=0xC0392B@0.92:boxborderw=24:x=(w-text_w)/2:y=h*0.30:"
                f"enable='gte(t,{max(total_v-3.2, 0):.2f})'")
    vf = ",".join(draw + [f"subtitles={ass.name}"])

    music = sorted((ROOT / "assets" / "music").glob("*.mp3"))
    out = d / "final.mp4"
    total = sum(clip_durs)
    args = ["-i", "video_raw.mp4", "-i", "narration.wav"]
    if music:
        args += ["-stream_loop", "-1", "-i", str(rnd.choice(music))]
        af = (f"[2:a]volume=0.10,afade=t=out:st={max(total-1.5,0):.2f}:d=1.5[m];"
              f"[1:a][m]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5[a]")
    else:
        af = "[1:a]loudnorm=I=-14:TP=-1.5[a]"
    args += ["-filter_complex", f"[0:v]{vf}[v];{af}", "-map", "[v]", "-map", "[a]",
             "-t", f"{total:.2f}", "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
             "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-movflags", "+faststart", "final.mp4"]
    r = subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args], cwd=d,
                       capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError("ffmpeg gagal: " + r.stderr[-1500:])
    item["duration"] = round(total, 1)
    return out
