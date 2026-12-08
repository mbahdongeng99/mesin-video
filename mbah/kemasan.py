"""Packaging that makes people click (Jo, 8 Dec 2026): a bold thumbnail (big yellow/white text, red label, the
expressive character) and the same hook text over the first seconds of the Short, since Shorts show a frame from the video."""
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from .common import ROOT

FONT = ROOT / "assets" / "fonts" / "InterDisplay-Black.otf"
YELLOW, WHITE, RED = (255, 214, 64), (255, 255, 255), (214, 40, 40)


def texts(item) -> tuple[list[str], str]:
    """Thumbnail lines (2-3, upper case) and the red label, from the script or made from the title."""
    lines = [l.strip().upper() for l in item.get("thumb_teks") or [] if l.strip()][:3]
    if not lines:
        words = (item.get("judul_youtube") or item["judul"]).upper().replace("#SHORTS", "").split()[:7]
        lines = [" ".join(words[i:i + 3]) for i in range(0, len(words), 3)][:3]
    label = (item.get("thumb_label") or "KOK BISA?").strip().upper()[:18]
    return lines, label


def _font(size):
    return ImageFont.truetype(str(FONT), size)


def _fit(draw, text, width, size):
    while size > 40 and draw.textlength(text, font=_font(size)) > width:
        size -= 4
    return _font(size)


def overlay(item, W=1080, H=1920, label=True, label_y=None) -> Image.Image:
    """Transparent layer: hook lines at the top, red label under them. Kept above the subtitle band (y = 0.7 H)."""
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    lines, lab = texts(item)
    y = int(H * 0.09)
    for i, line in enumerate(lines):
        f = _fit(d, line, W * 0.9, 150 if i == 0 else 128)
        w = d.textlength(line, font=f)
        d.text(((W - w) / 2, y), line, font=f, fill=WHITE if i == 0 else YELLOW, stroke_width=14, stroke_fill=(20, 20, 28))
        y += int(f.size * 1.12)
    if label and lab:
        big = label_y is not None                      # on the thumbnail the label also hides the subtitle band
        f = _font(104 if big else 78)
        w = max(d.textlength(lab, font=f), W * 0.62 if big else 0)
        h = 160 if big else 124
        x0, y0 = (W - w) / 2 - 44, (label_y if big else y + 26)
        d.rounded_rectangle([x0, y0, x0 + w + 88, y0 + h], radius=30, fill=RED, outline=WHITE, width=9)
        tw = d.textlength(lab, font=f)
        d.text(((W - tw) / 2, y0 + (h - f.size) / 2 - 8), lab, font=f, fill=WHITE)
    return img


def _shade(W, H):
    """Dark gradient behind the text so it reads on any background."""
    g = Image.new("L", (1, H))
    for y in range(H):
        g.putpixel((0, y), int(170 * max(0.0, 1 - y / (H * 0.55))))
    sh = Image.new("RGBA", (W, H), (0, 0, 0, 255))
    sh.putalpha(g.resize((W, H)))
    return sh


def frame_at(video: Path, t: float, out: Path) -> Path:
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{t:.2f}", "-i", str(video), "-frames:v", "1", str(out)], check=True)
    return out


def thumbnail(item, video: Path, out: Path, frame: Path | None = None) -> Path:
    """9:16 thumbnail (YouTube shows Shorts thumbnails vertical): a frame + shade + big text + red label."""
    if frame is None or not frame.exists():
        frame = frame_at(video, item.get("thumb_t", 1.2), out.with_suffix(".frame.png"))
    base = Image.open(frame).convert("RGBA").resize((1080, 1920))
    base = Image.alpha_composite(base, _shade(1080, 1920))
    base = Image.alpha_composite(base, overlay(item, label_y=int(1920 * 0.655)))   # label covers the subtitle band
    base.convert("RGB").save(out, quality=90)
    while out.stat().st_size > 1_900_000:          # YouTube limit 2 MB
        Image.open(out).save(out, quality=75)
    return out


def hook_video(item, video: Path, out: Path, seconds: float = 2.6) -> Path:
    """Same text over the first seconds of the Short (fades out), so the first frame works as the cover."""
    ov = out.with_suffix(".overlay.png")
    layer = overlay(item)
    sh = _shade(1080, 1920)
    sh.putalpha(sh.getchannel("A").point(lambda a: int(a * 0.7)))
    Image.alpha_composite(sh, layer).save(ov)
    fade = max(0.1, seconds - 0.5)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(video), "-loop", "1", "-t", f"{seconds:.2f}", "-i", str(ov),
                    "-filter_complex", f"[1]format=rgba,fade=out:st={fade:.2f}:d=0.5:alpha=1[o];[0][o]overlay=0:0:eof_action=pass[v]",
                    "-map", "[v]", "-map", "0:a?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p",
                    "-c:a", "copy", "-movflags", "+faststart", str(out)], check=True)
    return out


def prepare(item, video: Path) -> tuple[Path, Path]:
    """-> (video with hook cover, thumbnail). Cached next to the video, so a second call is instant."""
    d = video.parent
    v2, th = d / "final_kemasan.mp4", d / "thumb.jpg"
    if not item.get("kemasan_di_video"):          # new renders already carry it
        if not v2.exists():
            hook_video(item, video, v2)
    else:
        v2 = video
    if not th.exists():
        thumbnail(item, video, th, d / "thumb_frame.png")
    return v2, th
