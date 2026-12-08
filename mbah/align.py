"""Exact timings from the real audio: speech recognition (faster-whisper, free, runs on the GitHub runner) gives the time
of every spoken word; the script's words are matched to them. Used to cut each beat's voice and to time the subtitles,
so subtitles follow the voice and one beat never carries another beat's (or a name label's) words."""
import difflib
import os
import re
from pathlib import Path

_model = None


def _norm(w: str) -> str:
    return re.sub(r"[^a-z0-9]", "", w.lower())


def transcribe(wav: Path) -> list[tuple[str, float, float]]:
    global _model
    from faster_whisper import WhisperModel
    if _model is None:
        _model = WhisperModel(os.environ.get("WHISPER_MODEL", "small"), device="cpu", compute_type="int8")
    import subprocess
    import numpy as np
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", str(wav), "-f", "s16le", "-ac", "1", "-ar", "16000", "-"],
                         capture_output=True, check=True).stdout          # own decoding: PyAV versions differ
    audio = np.frombuffer(pcm, np.int16).astype(np.float32) / 32768.0
    segs, _ = _model.transcribe(audio, language="id", word_timestamps=True, beam_size=1, vad_filter=False,
                                condition_on_previous_text=False)
    return [(w.word, float(w.start), float(w.end)) for s in segs for w in (s.words or [])]


def align(wav: Path, texts: list[str]):
    """-> per text, its words [{w, s, e}] in seconds of `wav`; None if the audio can't be trusted to match the text."""
    try:
        rec = transcribe(wav)
    except Exception as e:  # noqa: BLE001  no recogniser: caller falls back to the old estimate
        print("Penyelarasan suara tidak tersedia:", str(e)[:200])
        return None
    script = [(ti, w) for ti, t in enumerate(texts) for w in t.split()]
    if not script or not rec:
        return None
    sn, rn = [_norm(w) for _, w in script], [_norm(w) for w, _, _ in rec]
    sm = difflib.SequenceMatcher(None, sn, rn, autojunk=False)
    times = [None] * len(script)
    matched = 0
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                times[i1 + k] = (rec[j1 + k][1], rec[j1 + k][2]); matched += 1
        elif tag == "replace":          # misheard words: spread over the heard span
            s, e, n = rec[j1][1], rec[j2 - 1][2], i2 - i1
            for k in range(n):
                times[i1 + k] = (s + (e - s) * k / n, s + (e - s) * (k + 1) / n)
    if matched < 0.55 * len(script):
        print(f"Penyelarasan lemah ({matched}/{len(script)} kata cocok), pakai perkiraan lama")
        return None
    # words not heard at all: share the gap between their neighbours
    i = 0
    while i < len(times):
        if times[i] is not None:
            i += 1; continue
        j = i
        while j < len(times) and times[j] is None:
            j += 1
        s = times[i - 1][1] if i else max(0.0, (times[j][0] if j < len(times) else 0.0) - 0.3 * (j - i))
        e = times[j][0] if j < len(times) else s + 0.3 * (j - i)
        for k in range(i, j):
            times[k] = (s + (e - s) * (k - i) / (j - i), s + (e - s) * (k - i + 1) / (j - i))
        i = j
    out = [[] for _ in texts]
    for (ti, w), (s, e) in zip(script, times):
        out[ti].append({"w": w, "s": round(s, 3), "e": round(max(e, s + 0.08), 3)})
    return out


def segments(words: list[list[dict]], total: float, pre=0.15, post=0.25) -> list[tuple[float, float]]:
    """Each text's own audio: from just before its first word to just after its last word, never past the
    midpoint of the pause to the neighbouring text (so stray sounds, like a spoken name label, stay out)."""
    out = []
    for i, ws in enumerate(words):
        lo = (words[i - 1][-1]["e"] + ws[0]["s"]) / 2 if i and words[i - 1] else 0.0
        hi = (ws[-1]["e"] + words[i + 1][0]["s"]) / 2 if i + 1 < len(words) and words[i + 1] else total
        a = max(lo, ws[0]["s"] - pre) if i else max(0.0, ws[0]["s"] - pre)
        out.append((a, max(a + 0.1, min(hi, ws[-1]["e"] + post))))
    return out
