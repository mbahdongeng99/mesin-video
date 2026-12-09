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
        w = max(d.textlength(lab, font=f), W * 0.84 if big else 0)   # thumbnail: wide enough to hide the whole subtitle line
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


MBAH = ROOT / "assets" / "mbah_profil.png"


def _round(img: Image.Image, size: int, ring=8) -> Image.Image:
    im = img.convert("RGBA").resize((size, size))
    m = Image.new("L", (size, size), 0); ImageDraw.Draw(m).ellipse([0, 0, size - 1, size - 1], fill=255)
    im.putalpha(m)
    out = Image.new("RGBA", (size + ring * 2, size + ring * 2), (0, 0, 0, 0))
    ImageDraw.Draw(out).ellipse([0, 0, size + ring * 2 - 1, size + ring * 2 - 1], fill=WHITE)
    out.alpha_composite(im, (ring, ring))
    return out


def badge(W=1080, H=1920) -> Image.Image:
    """Mbah Dongeng is in every video: a small round portrait + name, top left (clear of the Shorts buttons)."""
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    av = _round(Image.open(MBAH), 128, 6)
    x, y = 36, 150
    f = _font(40); tw = d.textlength("MBAH DONGENG", font=f)
    d.rounded_rectangle([x + 90, y + 38, x + 140 + tw + 30, y + 104], radius=33, fill=(20, 20, 28, 190))
    d.text((x + 150, y + 47), "MBAH DONGENG", font=f, fill=YELLOW)
    img.alpha_composite(av, (x, y))
    return img


def endcard(item, W=1080, H=1920) -> Image.Image:
    """Last seconds: Mbah asks to subscribe (and says the next part comes tomorrow). Kept above the subtitle band."""
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sh = _shade(W, H); sh.putalpha(sh.getchannel("A").point(lambda a: int(a * 0.8)))
    img.alpha_composite(sh)
    d = ImageDraw.Draw(img)
    av = _round(Image.open(MBAH), 430, 12)
    img.alpha_composite(av, ((W - av.width) // 2, int(H * 0.07)))
    nxt = item.get("parts", 1) > 1 and item.get("part", 1) < item.get("parts", 1)
    line = f"PART {item['part'] + 1} BESOK!" if nxt else "CERITA BARU TIAP HARI!"
    f = _fit(d, line, W * 0.9, 84); tw = d.textlength(line, font=f)
    y = int(H * 0.07) + av.height + 24
    d.text(((W - tw) / 2, y), line, font=f, fill=YELLOW, stroke_width=10, stroke_fill=(20, 20, 28))
    f2 = _font(78); lab = "SUBSCRIBE"; lw = d.textlength(lab, font=f2)
    x0, y0 = (W - lw) / 2 - 60, y + f.size + 34
    d.rounded_rectangle([x0, y0, x0 + lw + 120, y0 + 130], radius=30, fill=RED, outline=WHITE, width=8)
    d.text((x0 + 60, y0 + 20), lab, font=f2, fill=WHITE)
    return img


def hook_video(item, video: Path, out: Path, seconds: float = 2.6) -> Path:
    """Same text over the first seconds of the Short (fades out), so the first frame works as the cover."""
    ov = out.with_suffix(".overlay.png")
    layer = overlay(item)
    sh = _shade(1080, 1920)
    sh.putalpha(sh.getchannel("A").point(lambda a: int(a * 0.7)))
    Image.alpha_composite(sh, layer).save(ov)
    bd, ec = out.with_suffix(".badge.png"), out.with_suffix(".end.png")
    badge().save(bd); endcard(item).save(ec)
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(video)],
                               capture_output=True, text=True).stdout.strip() or 0)
    end0 = max(seconds + 1, dur - 3.2)
    fade = max(0.1, seconds - 0.5)
    fc = (f"[1]format=rgba,fade=out:st={fade:.2f}:d=0.5:alpha=1[o];"
          f"[2]format=rgba[b];[3]format=rgba,fade=in:st={end0:.2f}:d=0.4:alpha=1[e];"
          f"[0][o]overlay=0:0:eof_action=pass[v1];"
          f"[v1][b]overlay=0:0:enable='between(t,{seconds:.2f},{end0:.2f})'[v2];"
          f"[v2][e]overlay=0:0:enable='gte(t,{end0:.2f})'[v]")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(video), "-loop", "1", "-t", f"{seconds:.2f}", "-i", str(ov),
                    "-loop", "1", "-t", f"{dur:.2f}", "-i", str(bd), "-loop", "1", "-t", f"{dur:.2f}", "-i", str(ec),
                    "-filter_complex", fc, "-map", "[v]", "-map", "0:a?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19",
                    "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", "-t", f"{dur:.2f}", str(out)], check=True)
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
