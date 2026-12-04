"""Small REST client for the Gemini API (text, image, batch, TTS)."""
import base64
import json
import time

import requests

from .common import env

BASE = "https://generativelanguage.googleapis.com/v1beta"


def _headers():
    return {"x-goog-api-key": env("GEMINI_API_KEY"), "Content-Type": "application/json"}


def _post(url, body, timeout=300, tries=5):
    for i in range(tries):
        r = requests.post(url, headers=_headers(), data=json.dumps(body), timeout=timeout)
        if r.status_code in (429, 500, 502, 503, 504) and i < tries - 1:
            time.sleep(min(60, 5 * 2 ** i))
            continue
        if r.status_code >= 400:
            raise RuntimeError(f"Gemini {r.status_code}: {r.text[:800]}")
        return r.json()


def _get(url, timeout=60):
    r = requests.get(url, headers=_headers(), timeout=timeout)
    if r.status_code >= 400:
        raise RuntimeError(f"Gemini {r.status_code}: {r.text[:800]}")
    return r.json()


def generate_json(model: str, prompt: str, schema: dict, temperature=1.0) -> dict:
    body = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": temperature,
            "responseMimeType": "application/json",
            "responseSchema": schema,
        },
    }
    res = _post(f"{BASE}/models/{model}:generateContent", body)
    text = "".join(p.get("text", "") for p in res["candidates"][0]["content"]["parts"])
    return json.loads(text)


def image_request(prompt: str, ref_jpegs: list[bytes] | None = None, aspect="9:16") -> dict:
    parts = []
    for ref in ref_jpegs or []:
        parts.append({"inlineData": {"mimeType": "image/jpeg", "data": base64.b64encode(ref).decode()}})
    parts.append({"text": prompt})
    return {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": aspect}},
    }


def extract_image(response: dict) -> bytes:
    for c in response.get("candidates", []):
        for p in c.get("content", {}).get("parts", []):
            d = p.get("inlineData") or p.get("inline_data")
            if d and d.get("data"):
                return base64.b64decode(d["data"])
    raise RuntimeError(f"Tidak ada gambar di respons: {json.dumps(response)[:500]}")


def generate_image(model: str, request: dict) -> bytes:
    return extract_image(_post(f"{BASE}/models/{model}:generateContent", request))


def batch_create(model: str, keyed_requests: dict[str, dict], name: str) -> str:
    body = {"batch": {"display_name": name, "input_config": {"requests": {"requests": [
        {"request": req, "metadata": {"key": key}} for key, req in keyed_requests.items()
    ]}}}}
    res = _post(f"{BASE}/models/{model}:batchGenerateContent", body)
    return res["name"]


def batch_get(name: str) -> tuple[str, dict | None]:
    """Returns (state, {key: response_or_error}) — results only when finished."""
    res = _get(f"{BASE}/{name}")
    state = res.get("metadata", {}).get("state") or res.get("state") or ""
    if state not in ("JOB_STATE_SUCCEEDED", "BATCH_STATE_SUCCEEDED"):
        return state, None
    holder = res.get("response") or res.get("dest") or res.get("metadata", {}).get("output") or {}
    inl = holder.get("inlinedResponses", {})
    lst = inl.get("inlinedResponses", inl) if isinstance(inl, dict) else inl
    out = {}
    for i, r in enumerate(lst or []):
        key = (r.get("metadata") or {}).get("key", str(i))
        out[key] = r.get("response") or {"error": r.get("error")}
    return "JOB_STATE_SUCCEEDED", out


def tts(model: str, text: str, voice: str, style: str) -> bytes:
    """Returns WAV bytes (24 kHz mono 16-bit)."""
    body = {
        "model": model,
        "input": [{"type": "user_input", "content": [{
            "type": "text", "text": text,
            "annotations": [{"type": "speech_metadata", "style": style}],
        }]}],
        "response_format": {"type": "audio", "mime_type": "audio/wav", "sample_rate": 24000},
        "generation_config": {"speech_config": [{"voice": voice}]},
    }
    res = _post(f"{BASE}/interactions", body)
    data = _find_audio(res)
    if not data:
        raise RuntimeError(f"Tidak ada audio di respons TTS: {json.dumps(res)[:500]}")
    return base64.b64decode(data)


def tts_multi(model: str, parts: list[tuple[str, str]], voice: str) -> bytes:
    """One call, several text pieces each with its own delivery style (mood per beat)."""
    body = {
        "model": model,
        "input": [{"type": "user_input", "content": [
            {"type": "text", "text": text + "\n", "annotations": [{"type": "speech_metadata", "style": style}]}
            for text, style in parts]}],
        "response_format": {"type": "audio", "mime_type": "audio/wav", "sample_rate": 24000},
        "generation_config": {"speech_config": [{"voice": voice}]},
    }
    res = _post(f"{BASE}/interactions", body)
    data = _find_audio(res)
    if not data:
        raise RuntimeError(f"Tidak ada audio di respons TTS: {json.dumps(res)[:500]}")
    return base64.b64decode(data)


def tts_dialog(model: str, lines: list[tuple[str, str, str]], voices: dict[str, str], direction: str = "") -> bytes:
    """Conversation in one call: lines = [(speaker, text, delivery)], voices = {speaker: voice} (max 2 speakers)."""
    names = list(voices)
    script = "\n".join(f"{who}: [{how}] {text}" if how else f"{who}: {text}" for who, text, how in lines)
    intro = (f"Bacakan percakapan berikut dalam bahasa Indonesia antara {' dan '.join(names)}. "
             f"Natural seperti orang sungguhan bicara, beri jeda singkat antar kalimat. {direction}\n\n")
    if len(names) == 1:
        cfg = [{"voice": voices[names[0]]}]
        script = "\n".join(text for _, text, _ in lines)
    else:
        cfg = [{"speaker": n, "voice": v} for n, v in voices.items()]
    body = {
        "model": model,
        "input": intro + script,
        "response_format": {"type": "audio", "mime_type": "audio/wav", "sample_rate": 24000},
        "generation_config": {"speech_config": cfg},
    }
    res = _post(f"{BASE}/interactions", body)
    data = _find_audio(res)
    if not data:
        raise RuntimeError(f"Tidak ada audio di respons TTS: {json.dumps(res)[:500]}")
    return base64.b64decode(data)


def _find_audio(obj):
    found = None
    if isinstance(obj, dict):
        if obj.get("type") == "audio" and obj.get("data"):
            found = obj["data"]
        for v in obj.values():
            found = _find_audio(v) or found
    elif isinstance(obj, list):
        for v in obj:
            found = _find_audio(v) or found
    return found


def design_voice(description: str, name: str, sample_text: str) -> dict:
    body = {"type": "prompted", "display_name": name, "description": description, "sample_text": sample_text}
    return _post(f"{BASE}/voices", body)


def list_voices(**filters) -> dict:
    q = "&".join(f"{k}={v}" for k, v in filters.items())
    return _get(f"{BASE}/voices?{q}")
