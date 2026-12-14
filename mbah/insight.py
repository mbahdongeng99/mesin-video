"""Insight YouTube + Facebook: snapshot harian dan laporan mingguan untuk Jo.

python -m mbah.main insight   -> queue/insight/YYYY-MM-DD.json (snapshot hari ini)
python -m mbah.main laporan   -> laporan/YYYY-MM-DD.md + laporan/terbaru.md (7 hari terakhir)

Setiap bagian yang gagal (izin/scope kurang) dicatat di "errors" dan tidak menggagalkan yang lain.
"""
import datetime as dt
import json
import re

import requests

from . import publish
from .common import QUEUE, ROOT, WIB, items, now_wib, read_json, write_json

YT = "https://www.googleapis.com/youtube/v3"
YTA = "https://youtubeanalytics.googleapis.com/v2/reports"
G = publish.GRAPH
INSIGHT = QUEUE / "insight"
LAPORAN = ROOT / "laporan"


def _err(errors, where, e):
    msg = str(e)
    if isinstance(e, requests.HTTPError) and e.response is not None:
        msg = f"{e.response.status_code}: {e.response.text[:400]}"
    errors[where] = msg[:500]


# ---------------------------------------------------------------- YouTube

def _yt_get(token, url, **params):
    r = requests.get(url, headers={"Authorization": f"Bearer {token}"}, params=params, timeout=60)
    r.raise_for_status()
    return r.json()


def _iso_dur(s):
    m = re.match(r"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", s or "")
    return sum(int(x or 0) * k for x, k in zip(m.groups(), (3600, 60, 1))) if m else None


def _yt_report(token, start, end, metrics, **extra):
    d = _yt_get(token, YTA, ids="channel==MINE", startDate=start, endDate=end, metrics=metrics, **extra)
    cols = [c["name"] for c in d.get("columnHeaders", [])]
    return [dict(zip(cols, row)) for row in d.get("rows", []) or []]


def youtube(errors) -> dict:
    out = {}
    token = publish._yt_token()
    ch = _yt_get(token, f"{YT}/channels", part="statistics,contentDetails", mine="true")["items"][0]
    st = ch["statistics"]
    out["channel"] = {"subscribers": int(st.get("subscriberCount", 0)), "views": int(st.get("viewCount", 0)),
                      "videos": int(st.get("videoCount", 0))}
    uploads = ch["contentDetails"]["relatedPlaylists"]["uploads"]
    ids, page = [], None
    while True:
        p = _yt_get(token, f"{YT}/playlistItems", part="contentDetails", playlistId=uploads, maxResults=50,
                    **({"pageToken": page} if page else {}))
        ids += [i["contentDetails"]["videoId"] for i in p.get("items", [])]
        page = p.get("nextPageToken")
        if not page or len(ids) >= 500:
            break
    vids = {}
    for k in range(0, len(ids), 50):
        v = _yt_get(token, f"{YT}/videos", part="snippet,statistics,contentDetails,status", id=",".join(ids[k:k + 50]))
        for it in v.get("items", []):
            s = it.get("statistics", {})
            vids[it["id"]] = {"title": it["snippet"]["title"], "published": it["snippet"]["publishedAt"],
                              "duration_s": _iso_dur(it["contentDetails"].get("duration")),
                              "privacy": it.get("status", {}).get("privacyStatus"),
                              "views": int(s.get("viewCount", 0)), "likes": int(s.get("likeCount", 0)),
                              "comments": int(s.get("commentCount", 0))}
    out["videos"] = vids

    # YouTube Analytics (butuh scope yt-analytics.readonly). Data Analytics telat ±2-3 hari.
    end = (now_wib().date() - dt.timedelta(days=1)).isoformat()
    start = (now_wib().date() - dt.timedelta(days=28)).isoformat()
    try:
        m = "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,comments,shares,subscribersGained,subscribersLost"
        out["analytics_daily"] = _yt_report(token, start, end, m, dimensions="day", sort="day")
        per = _yt_report(token, "2026-12-01", end, m, dimensions="video", sort="-views", maxResults=200)
        out["analytics_video"] = {r.pop("video"): r for r in per}
        try:
            src = _yt_report(token, start, end, "views", dimensions="insightTrafficSourceType", sort="-views")
            out["traffic_sources"] = {r["insightTrafficSourceType"]: r["views"] for r in src}
        except Exception as e:  # noqa: BLE001
            _err(errors, "youtube_traffic", e)
        try:
            hrs = _yt_report(token, start, end, "views", dimensions="ageGroup,gender", sort="-views")
            out["audience"] = hrs
        except Exception as e:  # noqa: BLE001
            _err(errors, "youtube_audience", e)
    except Exception as e:  # noqa: BLE001
        _err(errors, "youtube_analytics", e)
    return out


# ---------------------------------------------------------------- Facebook

def _fb_get(path, **params):
    params["access_token"] = publish._page_token()
    r = requests.get(f"{G}/{path}", params=params, timeout=60)
    d = r.json()
    if r.status_code >= 400 or "error" in d:
        raise RuntimeError(f"{r.status_code}: {json.dumps(d.get('error', d))[:400]}")
    return d


FB_VIDEO_METRICS = ["fb_reels_total_plays", "blue_reels_play_count", "post_impressions_unique",
                    "post_video_avg_time_watched", "post_video_view_time", "post_video_followers",
                    "post_video_social_actions", "post_video_likes_by_reaction_type"]


def facebook(errors) -> dict:
    out = {}
    try:
        out["page"] = _fb_get(publish.PAGE_ID, fields="followers_count,fan_count")
        out["page"].pop("id", None)
    except Exception as e:  # noqa: BLE001
        _err(errors, "facebook_page", e)
    vids = {}
    d = _fb_get(f"{publish.PAGE_ID}/videos", limit=100,
                fields="id,title,description,created_time,permalink_url,length,"
                       "likes.summary(true).limit(0),comments.summary(true).limit(0)")
    for v in d.get("data", []):
        vids[v["id"]] = {"title": v.get("title") or (v.get("description") or "")[:60],
                         "published": v.get("created_time"), "duration_s": v.get("length"),
                         "likes": v.get("likes", {}).get("summary", {}).get("total_count"),
                         "comments": v.get("comments", {}).get("summary", {}).get("total_count")}
    first_err = None
    for vid, v in vids.items():
        try:
            ins = _fb_get(f"{vid}/video_insights")
            for m in ins.get("data", []):
                val = (m.get("values") or [{}])[0].get("value")
                if m["name"] in FB_VIDEO_METRICS or isinstance(val, (int, float)):
                    v[m["name"]] = val
        except Exception as e:  # noqa: BLE001
            first_err = first_err or e
    if first_err:
        _err(errors, "facebook_video_insights", first_err)
    for v in vids.values():
        v["views"] = v.get("fb_reels_total_plays") or v.get("blue_reels_play_count")
    out["videos"] = vids
    since = int((now_wib() - dt.timedelta(days=28)).timestamp())
    daily, first_err = {}, None
    for metric in ("page_follows", "page_video_views", "page_impressions_unique", "page_views_total"):
        try:
            pi = _fb_get(f"{publish.PAGE_ID}/insights", metric=metric, period="day", since=since)
            for m in pi.get("data", []):
                daily[m["name"]] = {x["end_time"][:10]: x["value"] for x in m.get("values", [])}
        except Exception as e:  # noqa: BLE001
            first_err = first_err or e
    if daily:
        out["page_daily"] = daily
    elif first_err:
        _err(errors, "facebook_page_insights", first_err)
    return out


# ---------------------------------------------------------------- snapshot

def snapshot() -> dict:
    errors = {}
    snap = {"taken": now_wib().isoformat(timespec="seconds")}
    for name, fn in (("youtube", youtube), ("facebook", facebook)):
        try:
            snap[name] = fn(errors)
        except Exception as e:  # noqa: BLE001
            _err(errors, name, e)
    snap["errors"] = errors
    write_json(INSIGHT / f"{now_wib().date().isoformat()}.json", snap)
    for p in sorted(INSIGHT.glob("*.json"))[:-120]:       # simpan ±4 bulan
        p.unlink()
    print(json.dumps({"errors": errors, "yt_videos": len(snap.get("youtube", {}).get("videos", {})),
                      "fb_videos": len(snap.get("facebook", {}).get("videos", {}))}, indent=1))
    return snap


# ---------------------------------------------------------------- laporan

def _snap_near(day: dt.date):
    """Snapshot paling dekat ke `day` (pada atau sebelum hari itu)."""
    snaps = sorted(INSIGHT.glob("*.json"))
    best = None
    for p in snaps:
        if p.stem <= day.isoformat():
            best = p
    if best is None and snaps and snaps[0].stem < (now_wib().date() - dt.timedelta(days=3)).isoformat():
        best = snaps[0]           # first weeks: the oldest snapshot is the best baseline we have
    return read_json(best) if best else None


def _item_index():
    """id video platform -> item antrean (judul, genre, format, jam tayang)."""
    idx = {}
    for it in items():
        for plat, pub in (it.get("published") or {}).items():
            if isinstance(pub, dict) and pub.get("id"):
                idx[(plat, pub["id"])] = it
    return idx


HARI = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"]
BULAN = ["", "Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]


def _tgl(d, jam=True):
    if not d:
        return ""
    t = f"{HARI[d.weekday()]} {d.day} {BULAN[d.month]}"
    return t + (d.strftime(" %H:%M") if jam else "")


def _wib(ts):
    if not ts:
        return None
    return dt.datetime.fromisoformat(ts.replace("Z", "+00:00").replace("+0000", "+00:00")).astimezone(WIB)


def ringkasan(days=7) -> dict:
    """Angka minggu ini vs minggu lalu, dan tabel per video (dipakai laporan dan Claude)."""
    today = now_wib().date()
    cur = _snap_near(today) or snapshot()
    prev = _snap_near(today - dt.timedelta(days=days)) or {}
    prev2 = _snap_near(today - dt.timedelta(days=2 * days)) or {}
    if prev2.get("taken") == prev.get("taken"):
        prev2 = {}
    idx = _item_index()
    week_start = today - dt.timedelta(days=days)
    rows = []
    ytv = cur.get("youtube", {}).get("videos", {})
    yta = cur.get("youtube", {}).get("analytics_video", {})
    ytv_prev = prev.get("youtube", {}).get("videos", {})
    for vid, v in ytv.items():
        it = idx.get(("youtube", vid), {})
        pub = _wib(v["published"])
        a = yta.get(vid, {})
        rows.append({
            "platform": "YouTube", "id": vid, "judul": re.sub(r"\s*#\w+", "", v["title"]).strip(), "tayang": _tgl(pub),
            "baru": bool(pub and pub.date() > week_start), "jam": pub.strftime("%H:%M") if pub else "",
            "durasi": v.get("duration_s"), "views": v["views"],
            "views_minggu_ini": v["views"] - ytv_prev.get(vid, {}).get("views", 0) if prev else None,
            "likes": v["likes"],
            # the channel posts Mbah's question as the first comment: count only viewers' comments
            "komentar": max(0, v["comments"] - (1 if (it.get("published", {}).get("youtube", {}).get("komentar") == "ok") else 0)),
            "rata_tonton_detik": a.get("averageViewDuration"), "rata_tonton_persen": a.get("averageViewPercentage"),
            "menit_ditonton": a.get("estimatedMinutesWatched"), "share": a.get("shares"),
            "subs_dari_video": a.get("subscribersGained"),
            "genre": it.get("genre"), "format_konten": it.get("format_konten"), "hook": it.get("hook"),
            "thumb_teks": it.get("thumb_teks"),
        })
    fbv = cur.get("facebook", {}).get("videos", {})
    fbv_prev = prev.get("facebook", {}).get("videos", {})
    for vid, v in fbv.items():
        it = idx.get(("facebook", vid), {})
        pub = _wib(v.get("published"))
        views = v.get("views")
        pv = fbv_prev.get(vid, {}).get("views")
        avg_ms = v.get("post_video_avg_time_watched")
        rows.append({
            "platform": "Facebook", "id": vid, "judul": it.get("judul_youtube") or it.get("judul") or v.get("title"),
            "tayang": _tgl(pub), "baru": bool(pub and pub.date() > week_start),
            "jam": pub.strftime("%H:%M") if pub else "", "durasi": v.get("duration_s"), "views": views,
            "views_minggu_ini": (views - (pv or 0)) if (prev and views is not None) else None,
            "likes": v.get("likes"), "komentar": v.get("comments"),
            "rata_tonton_detik": round(avg_ms / 1000, 1) if isinstance(avg_ms, (int, float)) else None,
            "jangkauan": v.get("post_impressions_unique"), "follow_dari_video": v.get("post_video_followers"),
            "genre": it.get("genre"), "format_konten": it.get("format_konten"),
        })
    for r in rows:
        if r.get("rata_tonton_detik") and r.get("durasi") and not r.get("rata_tonton_persen"):
            r["rata_tonton_persen"] = round(100 * r["rata_tonton_detik"] / r["durasi"], 1)

    def subs(s):
        return s.get("youtube", {}).get("channel", {}).get("subscribers")

    def fbf(s):
        return s.get("facebook", {}).get("page", {}).get("followers_count")

    def total(s, plat, key="views"):
        vids = s.get(plat, {}).get("videos", {})
        vals = [v.get(key) for v in vids.values() if isinstance(v.get(key), (int, float))]
        return sum(vals) if vals else None

    def delta(a, b):
        return None if a is None or b is None else a - b
    # (an empty snapshot gives None, so "minggu lalu" shows "-" until two weeks of data exist)

    yt_daily = cur.get("youtube", {}).get("analytics_daily", [])
    wk = [d for d in yt_daily if d["day"] > week_start.isoformat()]
    wk_prev = [d for d in yt_daily if (week_start - dt.timedelta(days=days)).isoformat() < d["day"] <= week_start.isoformat()]

    def sumk(rs, k):
        return round(sum(r.get(k, 0) for r in rs), 1) if rs else None

    def avgk(rs, k):
        rs = [r for r in rs if r.get("views")]
        return round(sum(r[k] * r["views"] for r in rs) / sum(r["views"] for r in rs), 1) if rs else None

    return {
        "periode": f"{_tgl(week_start + dt.timedelta(days=1), False)} - {_tgl(today, False)} {today.year}",
        "snapshot": cur.get("taken"), "pembanding": prev.get("taken"),
        "errors": cur.get("errors", {}),
        "youtube": {
            "subscriber": subs(cur), "subscriber_naik": delta(subs(cur), subs(prev)),
            "subscriber_naik_minggu_lalu": delta(subs(prev), subs(prev2)),
            "views_total": total(cur, "youtube"), "views_minggu_ini": delta(total(cur, "youtube"), total(prev, "youtube")),
            "views_minggu_lalu": delta(total(prev, "youtube"), total(prev2, "youtube")),
            "analytics_7hari": {"views": sumk(wk, "views"), "menit_ditonton": sumk(wk, "estimatedMinutesWatched"),
                                "rata_tonton_detik": avgk(wk, "averageViewDuration"),
                                "rata_tonton_persen": avgk(wk, "averageViewPercentage"),
                                "subs_naik": sumk(wk, "subscribersGained"), "share": sumk(wk, "shares")},
            "analytics_7hari_lalu": {"views": sumk(wk_prev, "views"), "menit_ditonton": sumk(wk_prev, "estimatedMinutesWatched"),
                                     "rata_tonton_persen": avgk(wk_prev, "averageViewPercentage")},
            "sumber_trafik": cur.get("youtube", {}).get("traffic_sources"),
        },
        "facebook": {
            "followers": fbf(cur), "followers_naik": delta(fbf(cur), fbf(prev)),
            "views_total": total(cur, "facebook"), "views_minggu_ini": delta(total(cur, "facebook"), total(prev, "facebook")),
        },
        "video": sorted(rows, key=lambda r: -(r.get("views") or 0)),
    }


def _n(x, suf=""):
    if x is None:
        return "-"
    if isinstance(x, float):
        x = round(x, 1)
    if isinstance(x, (int, float)) and abs(x) >= 1000:
        return f"{x / 1000:.1f} rb".replace(".", ",") + suf
    return f"{x}{suf}".replace(".", ",")


def _tabel(rows):
    out = ["| Video | Tayang | Views | +Minggu ini | Rata tonton | Like | Komen |", "|---|---|---|---|---|---|---|"]
    for r in rows:
        rt = "-" if r.get("rata_tonton_detik") is None else f"{_n(r['rata_tonton_detik'])} dtk ({_n(r.get('rata_tonton_persen'))}%)"
        out.append(f"| {r['judul'][:45]} | {r['tayang']} | {_n(r['views'])} | {_n(r.get('views_minggu_ini'))} | {rt} | "
                   f"{_n(r.get('likes'))} | {_n(r.get('komentar'))} |")
    return "\n".join(out)


IZIN = {
    "youtube_analytics_off": "Retensi & watch time YouTube belum bisa dibaca: \"YouTube Analytics API\" belum diaktifkan di "
                             "Google Cloud project mbah-dongeng-autopost, dan token perlu scope `yt-analytics.readonly`.",
    "youtube_analytics": "Retensi & watch time YouTube belum bisa dibaca: refresh token belum punya scope "
                         "`yt-analytics.readonly`. Perlu buat token baru di OAuth Playground (sekali saja).",
    "facebook_video_insights": "Plays & rata-rata tonton per Reel Facebook belum bisa dibaca: token Meta belum punya izin "
                               "`read_insights`. Perlu buat token baru dengan izin itu.",
    "facebook_page_insights": "Statistik harian halaman Facebook belum bisa dibaca (izin `read_insights`).",
}


def laporan(days=7) -> str:
    s = ringkasan(days)
    y, f = s["youtube"], s["facebook"]
    a = y["analytics_7hari"]
    rows_yt = [r for r in s["video"] if r["platform"] == "YouTube"]
    rows_fb = [r for r in s["video"] if r["platform"] == "Facebook"]
    L = [f"# Laporan mingguan Mbah Dongeng", f"Periode {s['periode']} (data diambil {s['snapshot'][:16].replace('T', ' ')} WIB)", ""]
    L += ["## Angka utama", "",
          "| | YouTube | Facebook |", "|---|---|---|",
          f"| Views minggu ini | {_n(y['views_minggu_ini'])} (minggu lalu {_n(y['views_minggu_lalu'])}) | {_n(f['views_minggu_ini'])} |",
          f"| Total views semua video | {_n(y['views_total'])} | {_n(f['views_total'])} |",
          f"| Subscriber / pengikut | {_n(y['subscriber'])} ({'+' if (y['subscriber_naik'] or 0) >= 0 else ''}{_n(y['subscriber_naik'])}) | "
          f"{_n(f['followers'])} ({'+' if (f['followers_naik'] or 0) >= 0 else ''}{_n(f['followers_naik'])}) |",
          f"| Rata-rata ditonton | {_n(a['rata_tonton_detik'])} dtk ({_n(a['rata_tonton_persen'])}%) | - |",
          f"| Jam tonton | {_n(round(a['menit_ditonton'] / 60, 1) if a['menit_ditonton'] else None)} jam | - |", ""]
    if y.get("sumber_trafik"):
        tot = sum(y["sumber_trafik"].values()) or 1
        L += ["Sumber penonton YouTube (28 hari): " + ", ".join(
            f"{k.replace('_', ' ').lower()} {round(100 * v / tot)}%" for k, v in list(y["sumber_trafik"].items())[:5]), ""]
    L += ["## Video YouTube (terbanyak dulu)", "", _tabel(rows_yt[:20]), ""]
    if rows_fb:
        L += ["## Reels Facebook", "", _tabel(rows_fb[:20]), ""]
    errs = dict(s["errors"])
    if "has not been used" in errs.get("youtube_analytics", "") or "disabled" in errs.get("youtube_analytics", ""):
        errs.pop("youtube_analytics")
        errs["youtube_analytics_off"] = ""
    if s["pembanding"] is None:
        L += ["_Belum ada data minggu lalu, jadi kolom \"+Minggu ini\" baru terisi mulai laporan berikutnya._", ""]
    kurang = [IZIN[k] for k in errs if k in IZIN]
    lain = {k: v for k, v in errs.items() if k not in IZIN}
    if kurang or lain:
        L += ["## Data yang belum bisa diambil", ""] + [f"- {t}" for t in kurang] + [f"- {k}: {v[:200]}" for k, v in lain.items()] + [""]
    L += ["## Evaluasi dan strategi minggu depan", "", "_(diisi Claude setiap Senin pagi setelah membaca angka di atas)_", ""]
    md = "\n".join(L)
    LAPORAN.mkdir(exist_ok=True)
    (LAPORAN / f"{now_wib().date().isoformat()}.md").write_text(md)
    (LAPORAN / "terbaru.md").write_text(md)
    write_json(LAPORAN / "ringkasan-terbaru.json", s)
    print(md)
    return md
