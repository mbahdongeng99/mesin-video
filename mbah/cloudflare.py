"""Cloudflare Workers AI image generation (free daily allocation)."""
import base64
import io
import time

import requests

from .common import env


def _small_ref(jpeg: bytes) -> bytes:
    from PIL import Image
    im = Image.open(io.BytesIO(jpeg)).convert("RGB")
    im.thumbnail((500, 500))
    out = io.BytesIO()
    im.save(out, "JPEG", quality=88)
    return out.getvalue()


def generate_image(model: str, prompt: str, ref_jpegs=None, width=768, height=1344, tries=4) -> bytes:
    url = f"https://api.cloudflare.com/client/v4/accounts/{env('CF_ACCOUNT_ID')}/ai/run/{model}"
    files = {"prompt": (None, prompt[:2000]), "width": (None, str(width)), "height": (None, str(height))}
    for i, ref in enumerate((ref_jpegs or [])[:4]):
        files[f"input_image_{i}"] = (f"ref{i}.jpg", _small_ref(ref), "image/jpeg")
    for attempt in range(tries):
        r = requests.post(url, headers={"Authorization": f"Bearer {env('CF_API_TOKEN')}"}, files=files, timeout=180)
        if r.status_code in (429, 500, 502, 503, 504) and attempt < tries - 1:
            time.sleep(10 * (attempt + 1))
            continue
        if r.status_code >= 400:
            raise RuntimeError(f"Cloudflare {r.status_code}: {r.text[:600]}")
        if r.headers.get("content-type", "").startswith("image/"):
            return r.content
        data = r.json()
        img = (data.get("result") or {}).get("image") or data.get("image")
        if not img:
            raise RuntimeError(f"Cloudflare tanpa gambar: {str(data)[:400]}")
        return base64.b64decode(img)
