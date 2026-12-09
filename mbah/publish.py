"""Upload a finished video to YouTube Shorts, Instagram Reels and Facebook Reels."""
import json
import os
import subprocess
import time
from pathlib import Path

import requests

from . import captions
from .common import env

GRAPH = "https://graph.facebook.com/v27.0"
PAGE_ID = "1411853605354264"
IG_ID = "17841479803352324"


# ---------------------------------------------------------------- YouTube

def _yt_token() -> str:
    r = requests.post("https://oauth2.googleapis.com/token", data={
        "client_id": env("YT_CLIENT_ID"), "client_secret": env("YT_CLIENT_SECRET"),
        "refresh_token": env("YT_REFRESH_TOKEN"), "grant_type": "refresh_token"}, timeout=30)
    r.raise_for_status()
    return r.json()["access_token"]


def youtube(cfg, item, video: Path, thumb: Path | None = None) -> dict:
    meta = captions.youtube(item)
    token = _yt_token()
    body = {
        "snippet": {"title": meta["title"], "description": meta["description"], "tags": meta["tags"],
                    "categoryId": cfg.get("youtube_category_id", "1"), "defaultLanguage": "id",
                    "defaultAudioLanguage": "id"},
        "status": {"privacyStatus": "public", "selfDeclaredMadeForKids": bool(cfg.get("youtube_made_for_kids")),
                   "containsSyntheticMedia": True, "embeddable": True},
    }
    size = video.stat().st_size
    r = requests.post(
        "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json; charset=UTF-8",
                 "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": str(size)},
        data=json.dumps(body), timeout=60)
    r.raise_for_status()
    up = r.headers["Location"]
    with open(video, "rb") as f:
        r = requests.put(up, headers={"Authorization": f"Bearer {token}", "Content-Type": "video/mp4"},
                         data=f, timeout=600)
    r.raise_for_status()
    v = r.json()
    status = v.get("status", {})
    out = {"id": v["id"], "url": f"https://youtube.com/shorts/{v['id']}",
           "privacy": status.get("privacyStatus"), "upload_status": status.get("uploadStatus")}
    try:                                  # Mbah's question as the first comment (needs the youtube.force-ssl scope)
        c = requests.post("https://www.googleapis.com/youtube/v3/commentThreads?part=snippet",
                          headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                          data=json.dumps({"snippet": {"videoId": v["id"], "topLevelComment": {"snippet": {
                              "textOriginal": captions.komentar(item)}}}}), timeout=60)
        out["komentar"] = "ok" if c.ok else f"{c.status_code}: {c.text[:300]}"
    except Exception as e:  # noqa: BLE001
        out["komentar"] = str(e)[:300]
    if thumb and Path(thumb).exists():    # custom thumbnail (needs a verified channel; a refusal must not fail the post)
        # set it once YouTube has finished processing: set earlier, the Short kept its own frame (Gunung Meletus, 9 Dec)
        _wait_processed(token, v["id"])
        out["thumbnail"] = _set_thumb(token, v["id"], thumb)
    return out


def _wait_processed(token, vid, limit=600):
    t0 = time.time()
    while time.time() - t0 < limit:
        try:
            r = requests.get("https://www.googleapis.com/youtube/v3/videos", params={"part": "status,processingDetails", "id": vid},
                             headers={"Authorization": f"Bearer {token}"}, timeout=60).json()
            it = (r.get("items") or [{}])[0]
            if it.get("status", {}).get("uploadStatus") == "processed" or \
                    it.get("processingDetails", {}).get("processingStatus") in ("succeeded", "failed", "terminated"):
                return True
        except Exception:  # noqa: BLE001
            pass
        time.sleep(20)
    return False


def _set_thumb(token, vid, thumb) -> str:
    try:
        t = requests.post(f"https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId={vid}",
                          headers={"Authorization": f"Bearer {token}", "Content-Type": "image/jpeg"},
                          data=Path(thumb).read_bytes(), timeout=120)
        return "ok" if t.ok else f"{t.status_code}: {t.text[:300]}"
    except Exception as e:  # noqa: BLE001
        return str(e)[:300]


# ---------------------------------------------------------------- Meta helpers

_PAGE_TOKEN = None


def _page_token() -> str:
    """The Page's own token. If META_PAGE_TOKEN is a user token, swap it for the Page token."""
    global _PAGE_TOKEN
    if _PAGE_TOKEN is None:
        tok = env("META_PAGE_TOKEN")
        try:
            r = requests.get(f"{GRAPH}/{PAGE_ID}", params={"fields": "access_token", "access_token": tok}, timeout=60)
            _PAGE_TOKEN = r.json().get("access_token") or tok
        except Exception:  # noqa: BLE001
            _PAGE_TOKEN = tok
    return _PAGE_TOKEN


def meta_safe(video: Path) -> Path:
    """Re-encode to what Instagram/Facebook accept: H.264 yuv420p (TV range), AAC 48 kHz stereo."""
    out = video.with_name(video.stem + "_meta.mp4")
    if not out.exists():
        r = subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(video),
                            "-vf", "scale=1080:1920:out_range=tv,format=yuv420p", "-c:v", "libx264", "-profile:v", "high",
                            "-level", "4.1", "-preset", "veryfast", "-crf", "20", "-r", "30", "-color_range", "tv",
                            "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", str(out)],
                           capture_output=True, text=True)
        if r.returncode:
            raise RuntimeError("ffmpeg gagal: " + r.stderr[-800:])
    return out


def _graph(method, path, **kw):
    kw.setdefault("timeout", 120)
    params = kw.pop("params", {})
    params["access_token"] = _page_token()
    r = requests.request(method, f"{GRAPH}/{path}", params=params, **kw)
    if r.status_code >= 400:
        raise RuntimeError(f"Meta {r.status_code}: {r.text[:800]}")
    return r.json()


def _rupload(url, video: Path, extra_headers=None):
    headers = {"Authorization": f"OAuth {_page_token()}", "offset": "0",
               "file_size": str(video.stat().st_size)}
    headers.update(extra_headers or {})
    with open(video, "rb") as f:
        r = requests.post(url, headers=headers, data=f.read(), timeout=600)
    if r.status_code >= 400:
        raise RuntimeError(f"Upload Meta {r.status_code}: {r.text[:800]}")
    return r.json()


# ---------------------------------------------------------------- Instagram

def _ig_container(item, **extra) -> str:
    return _graph("POST", f"{IG_ID}/media", data={
        "media_type": "REELS", "caption": captions.instagram(item), "share_to_feed": "true", **extra})["id"]


def _ig_wait(cid) -> None:
    for _ in range(60):          # up to ~10 minutes
        st = _graph("GET", cid, params={"fields": "status_code,status"})
        if st.get("status_code") == "FINISHED":
            return
        if st.get("status_code") in ("ERROR", "EXPIRED"):
            raise RuntimeError(f"Instagram menolak video: {st}")
        time.sleep(10)
    raise RuntimeError("Instagram terlalu lama memproses video")


def _ig_from_facebook(item, err) -> str:
    """Let Instagram fetch the copy already posted on the Facebook Page."""
    fb = (item.get("published") or {}).get("facebook", {}).get("id")
    if not fb:
        raise err
    src = _graph("GET", fb, params={"fields": "source"}).get("source")
    if not src:
        raise RuntimeError(f"{err} (dan video FB belum punya source)") from err
    cid = _ig_container(item, video_url=src)
    _ig_wait(cid)
    return cid


def instagram(cfg, item, video: Path, thumb: Path | None = None) -> dict:
    video = meta_safe(video)
    try:
        cid = _ig_container(item, upload_type="resumable")
        _rupload(f"https://rupload.facebook.com/ig-api-upload/v27.0/{cid}", video,
                 {"Content-Type": "application/octet-stream"})
        _ig_wait(cid)
    except RuntimeError as e:
        # Upload rejected or processing failed (e.g. code 2207076): retry from the Facebook copy.
        cid = _ig_from_facebook(item, e)
    pub = _graph("POST", f"{IG_ID}/media_publish", data={"creation_id": cid})
    info = _graph("GET", pub["id"], params={"fields": "permalink"})
    return {"id": pub["id"], "url": info.get("permalink")}


# ---------------------------------------------------------------- Facebook

def facebook(cfg, item, video: Path, thumb: Path | None = None) -> dict:
    """Regular Page video (Reels via API are capped at 90 s), with our thumbnail when Meta accepts it."""
    video = meta_safe(video)
    title = (item.get("judul_youtube") or item["judul"])[:100]
    for with_thumb in ([True, False] if thumb and Path(thumb).exists() else [False]):
        with open(video, "rb") as f:
            files = {"source": (video.name, f, "video/mp4")}
            if with_thumb:
                files["thumb"] = ("thumb.jpg", Path(thumb).read_bytes(), "image/jpeg")
            r = requests.post(f"https://graph-video.facebook.com/v27.0/{PAGE_ID}/videos",
                              params={"access_token": _page_token()},
                              data={"title": title, "description": captions.facebook(item), "published": "true"},
                              files=files, timeout=900)
        if r.status_code < 400 or not with_thumb:
            break
        print("Facebook menolak thumbnail, ulang tanpa thumbnail:", r.text[:300])
    if r.status_code >= 400:
        raise RuntimeError(f"Meta {r.status_code}: {r.text[:800]}")
    vid = r.json()["id"]
    out = {"id": vid, "url": f"https://www.facebook.com/{PAGE_ID}/videos/{vid}"}
    try:                                  # Mbah's question as the first comment (needs pages_manage_engagement)
        c = requests.post(f"{GRAPH}/{vid}/comments", params={"access_token": _page_token()},
                          data={"message": captions.komentar(item)}, timeout=60)
        out["komentar"] = "ok" if c.ok else f"{c.status_code}: {c.text[:300]}"
    except Exception as e:  # noqa: BLE001
        out["komentar"] = str(e)[:300]
    return out


PLATFORMS = {"youtube": youtube, "instagram": instagram, "facebook": facebook}


def thumbnail_existing(item, thumb) -> str:
    """Set the custom thumbnail on an item that is already live on YouTube."""
    yt = (item.get("published") or {}).get("youtube") or {}
    if not yt.get("id"):
        return "belum tayang di YouTube"
    return _set_thumb(_yt_token(), yt["id"], thumb)


def comment_existing(item) -> dict:
    """Post Mbah's question as a comment on an item that is already live (test of the comment permissions)."""
    out = {}
    yt = (item.get("published") or {}).get("youtube") or {}
    if yt.get("id"):
        token = _yt_token()
        info = requests.get("https://oauth2.googleapis.com/tokeninfo", params={"access_token": token}, timeout=30).json()
        out["youtube_scopes"] = info.get("scope")
        c = requests.post("https://www.googleapis.com/youtube/v3/commentThreads?part=snippet",
                          headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                          data=json.dumps({"snippet": {"videoId": yt["id"], "topLevelComment": {"snippet": {
                              "textOriginal": captions.komentar(item)}}}}), timeout=60)
        out["youtube"] = "ok" if c.ok else f"{c.status_code}: {c.text[:400]}"
    fb = (item.get("published") or {}).get("facebook") or {}
    if fb.get("id"):
        c = requests.post(f"{GRAPH}/{fb['id']}/comments", params={"access_token": _page_token()},
                          data={"message": captions.komentar(item)}, timeout=60)
        out["facebook"] = "ok" if c.ok else f"{c.status_code}: {c.text[:400]}"
    return out
