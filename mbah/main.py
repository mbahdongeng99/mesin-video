"""Command line: python -m mbah.main <produce|publish|approve|reject|status|voices|design-voice>"""
import subprocess
import sys
import time
import traceback
from pathlib import Path

from . import media, publish, story
from .common import (env, WORK, get_item, items, load_config, now_wib, save_item, spent_month,
                     spent_today, today_wib)

ACTIVE = ("scripted", "images_pending", "images_done", "ready", "approved")


def _stock():
    return [i for i in items() if i["state"] in ACTIVE]


def _release(item, video: Path):
    notes = f"{item['judul']} part {item['part']}/{item['parts']}\n\n{item['hook']}"
    r = subprocess.run(["gh", "release", "create", item["id"], str(video), "--title", item["id"],
                        "--notes", notes])
    if r.returncode:   # release already exists (re-render): replace the video in it
        subprocess.run(["gh", "release", "upload", item["id"], str(video), "--clobber"], check=True)


def _download(item) -> Path:
    d = WORK / item["id"]
    d.mkdir(parents=True, exist_ok=True)
    out = d / "final.mp4"
    if not out.exists():
        subprocess.run(["gh", "release", "download", item.get("video_from", item["id"]), "-p", "final.mp4", "-D", str(d), "--clobber"],
                       check=True)
    return out


def produce_animasi(cfg):
    """3D animated stories: script -> narration -> code-drawn animation -> ready."""
    from . import anim, story2
    need = cfg["posts_per_day"] * cfg["buffer_days"]
    if len(_stock()) < need:
        made = story2.write_story(cfg)
        print("Naskah baru:", [m["id"] for m in made])
    done = 0
    for it in sorted(items(), key=lambda x: (x["created"], x["part"])):
        if it["state"] != "scripted" or it.get("format") != "animasi" or done >= cfg.get("max_videos_per_run", 2):
            continue
        from . import audit, cek_naskah
        cek_naskah.fix(it["beats"], it.get("judul", ""), it.get("cast", {}).get("__objects"))
        cek_naskah.fix_names(it["beats"], it.get("judul", ""), it.get("cast", {}).keys())
        cek_naskah.inserts(it["beats"], it.get("judul", ""), objs=it.get("cast", {}).get("__objects"))
        audit.ensure(it, cfg)
        if it.get("benda_wajib") is None:     # audit not done (API busy): no render without it, try next run
            continue
        masalah = cek_naskah.problems(it["beats"], it.get("judul", ""), it.get("cast", {}).keys(), it.get("cast", {}).get("__objects"),
                                      it.get("benda_wajib"))
        it["cek_naskah"] = masalah or ["cocok"]
        if masalah:            # Jo's rule: never post a video whose animation misses what the script says
            it["state"] = "perlu_perbaikan"
            save_item(it)
            print("Naskah vs animasi tidak cocok:", masalah)
            continue
        try:
            video = anim.build(anim.narrator_cfg(cfg, it), it["beats"], it["cast"], WORK / it["id"])
            anim.fit_shorts(video, cfg.get("shorts_limit", 175.0))
            it["duration"] = round(anim.duration(video), 1)
            if it["duration"] < cfg.get("min_seconds", 61) * 0.85:
                raise RuntimeError(f"Video terlalu pendek: {it['duration']} detik")
            _release(it, video)
            it["state"] = "approved" if cfg["mode"] == "otomatis" else "ready"
            it["ready_at"] = now_wib().isoformat(timespec="seconds")
            save_item(it)
            done += 1
            print("Video siap:", it["id"], it["duration"], "detik")
        except Exception:  # noqa: BLE001
            it.setdefault("errors", []).append(traceback.format_exc()[-1500:])
            save_item(it)
            traceback.print_exc()


def produce(wait_minutes: int = 40):
    cfg = load_config()
    if cfg.get("format") == "animasi":
        return produce_animasi(cfg)
    need = cfg["posts_per_day"] * cfg["buffer_days"]
    # 1. write new scripts until the stock is full (and budget allows)
    while len(_stock()) < need:
        per_video = cfg["images_per_video"] * media.price(cfg, cfg.get("use_batch_for_images", True)) + 0.03
        if spent_month() + per_video > cfg["max_usd_per_month"] or spent_today() + per_video > cfg["max_usd_per_day"]:
            print("Batas biaya tercapai, tidak membuat naskah baru.")
            break
        made = story.write_script(cfg)
        print("Naskah baru:", [m["id"] for m in made])
        for m in made:   # start images right away
            if not media.submit_images(cfg, m):
                break
    # 2. start images for any script still waiting
    for it in items():
        if it["state"] == "scripted":
            if not media.submit_images(cfg, it):
                break
    # 3. finish everything whose images are ready
    deadline = time.time() + wait_minutes * 60
    while True:
        pending = [i for i in items() if i["state"] in ("images_pending", "images_done")]
        if not pending:
            break
        for it in pending:
            try:
                if not media.fetch_images(cfg, it):
                    continue
                durs = media.make_voice(cfg, it)
                video = media.render(cfg, it, durs)
                _release(it, video)
                it["state"] = "approved" if cfg["mode"] == "otomatis" else "ready"
                it["ready_at"] = now_wib().isoformat(timespec="seconds")
                save_item(it)
                print("Video siap:", it["id"])
            except Exception:  # noqa: BLE001
                it.setdefault("errors", []).append(traceback.format_exc()[-1500:])
                save_item(it)
                traceback.print_exc()
        still = [i for i in items() if i["state"] == "images_pending"]
        if not still or time.time() > deadline:
            break
        time.sleep(60)


def write_report():
    """queue/report.json: read by the daily report to Jo (budget alerts, videos to review)."""
    from .common import QUEUE, write_json
    cfg = load_config()
    month = spent_month()
    cap = cfg["max_usd_per_month"]
    pct = round(100 * month / cap) if cap else 0
    all_items = items()
    write_json(QUEUE / "report.json", {
        "updated": now_wib().isoformat(timespec="seconds"),
        "budget": {"spent_usd_month": round(month, 2), "cap_usd_month": cap, "percent": pct,
                   "estimate_idr_with_tax": round(month * 1.12 * 18400, -3),
                   "level": "habis" if pct >= 97 else "mepet" if pct >= 80 else "aman"},
        "to_review": [i["id"] for i in all_items if i["state"] == "ready"],
        "stock_ready": len([i for i in all_items if i["state"] in ("ready", "approved")]),
        "recent_errors": [{"id": i["id"], "error": i["errors"][-1][-300:]} for i in all_items
                          if i.get("errors") and i["state"] not in ("published", "rejected")][:5],
    })


def _eligible(cfg):
    ok_states = ("approved",) if cfg["mode"] == "review" else ("approved", "ready")
    today = today_wib()
    all_items = items()
    for it in sorted(all_items, key=lambda x: (x.get("ready_at", ""), x["part"])):
        if it["state"] not in ok_states:
            continue
        if it["part"] > 1:
            prev = [p for p in all_items if p["series"] == it["series"] and p["part"] == it["part"] - 1]
            if not prev or prev[0]["state"] != "published" or prev[0].get("published_day") == today:
                continue          # parts go one per day, in order
        return it
    return None


def _post_item(cfg, it) -> bool:
    """Post one item to every platform it still needs. True if something new went live."""
    video = _download(it)
    if it.get("format") == "animasi":      # last line of defence: never upload >2:55 or non-9:16 (must stay a Short)
        from . import anim
        try:
            anim.fit_shorts(video, cfg.get("shorts_limit", 175.0))
        except Exception as e:  # noqa: BLE001  too long/wrong ratio: skip it, the next video takes the slot
            it.setdefault("errors", []).append(f"shorts: {e}"[:500])
            save_item(it)
            print("Dilewati:", e)
            return False
    thumb = None
    try:                                   # Jo: thumbnail + hook text cover; never let packaging block a post
        from . import kemasan
        video, thumb = kemasan.prepare(it, video)
    except Exception as e:  # noqa: BLE001
        print("Kemasan gagal, pakai video asli:", e)
    posted = False
    for name in cfg["platforms"]:
        if it["published"].get(name, {}).get("url") or it["published"].get(name, {}).get("gagal"):
            continue
        fails = sum(1 for e in it.get("errors", []) if e.startswith(name + ":"))
        if fails >= 4:      # don't let one stubborn platform block the queue
            it["published"][name] = {"gagal": True, "url": None}
            continue
        try:
            it["published"][name] = publish.PLATFORMS[name](cfg, it, video, thumb=thumb)
            posted = True
            print(name, it["published"][name])
        except Exception as e:  # noqa: BLE001
            it.setdefault("errors", []).append(f"{name}: {e}"[:1500])
            traceback.print_exc()
        save_item(it)
    done = [n for n in cfg["platforms"] if it["published"].get(n, {}).get("url")]
    if done or all(it["published"].get(n, {}).get("gagal") for n in cfg["platforms"]):
        # live on at least one platform = this slot is used; a platform that failed is retried later (susul),
        # so the next slot never re-posts this video and the next story keeps its turn
        it["state"] = "published"
        it.setdefault("published_day", today_wib())
        save_item(it)
    return posted


def susul(ids=None, reset=False):
    """Post published videos to the platforms they are still missing (e.g. Facebook after a token problem)."""
    cfg = load_config()
    today = today_wib()
    for it in sorted(items(), key=lambda x: x.get("ready_at", "")):
        if it["state"] != "published" or (ids and it["id"] not in ids):
            continue
        if not ids and it.get("published_day", "") < (dt_date_minus(today, 2)):
            continue
        yt = it["published"].get("youtube") or {}
        if not ids and yt.get("id") and not yt.get("thumbnail_ulang"):
            # set the thumbnail a second time hours later: YouTube sometimes keeps its own frame on a fresh Short
            try:
                from . import kemasan
                video = _download(it)
                th = kemasan.thumbnail(it, video, video.parent / "thumb.jpg", video.parent / "thumb_frame.png")
                yt["thumbnail_ulang"] = publish.thumbnail_existing(it, th)
                print("Thumbnail ulang", it["id"], yt["thumbnail_ulang"])
                save_item(it)
            except Exception as e:  # noqa: BLE001
                print("Thumbnail ulang gagal:", e)
        missing = [n for n in cfg["platforms"] if not it["published"].get(n, {}).get("url")
                   and (reset or not it["published"].get(n, {}).get("gagal"))]
        if not missing:
            continue
        if reset:
            for n in missing:
                it["published"].pop(n, None)
            it["errors"] = [e for e in it.get("errors", []) if not any(e.startswith(n + ":") for n in missing)]
        print("Susulan", it["id"], "ke", missing)
        try:
            _post_item(cfg, it)
        except Exception as e:  # noqa: BLE001
            print("Susulan gagal:", e)


def dt_date_minus(day: str, n: int) -> str:
    import datetime as dt
    return (dt.date.fromisoformat(day) - dt.timedelta(days=n)).isoformat()


def ready_stock():
    return [i for i in items() if i["state"] in ("approved", "ready") and i.get("format") == "animasi"]


def publish_next():
    """Every slot must post a video: take the next ready one; if it fails everywhere, take the next from stock."""
    cfg = load_config()
    tried = set()
    for _ in range(6):
        it = _eligible(cfg)
        if not it or it["id"] in tried:
            break
        tried.add(it["id"])
        if _post_item(cfg, it):
            print(f"STOK SIAP TAYANG: {len(ready_stock())} video")
            return
        if it["state"] != "published":       # posting failed on every platform: park it, use the next one
            it["state"] = "gagal_posting"
            save_item(it)
    print("SLOT KOSONG: tidak ada video yang berhasil diposting!")
    raise SystemExit(1)                     # failed run -> GitHub emails the account owner


SLOTS_UTC = ((4, 15), (12, 15))     # 11:15 and 19:15 WIB


def publish_slot():
    """GitHub cron often starts late (once 77 min). Several early crons call this: the first one waits until the slot
    time and posts; the others see the slot is done and stop. A slot is never posted twice."""
    import datetime as dt
    import json
    from .common import QUEUE
    now = dt.datetime.now(dt.timezone.utc)
    cands = []
    for day in (now.date() - dt.timedelta(days=1), now.date()):
        for h, m in SLOTS_UTC:
            t = dt.datetime(day.year, day.month, day.day, h, m, tzinfo=dt.timezone.utc)
            if t - dt.timedelta(minutes=135) <= now <= t + dt.timedelta(hours=5):
                cands.append(t)
    if not cands:
        print("Tidak ada slot dekat sekarang.")
        return
    slot = min(cands, key=lambda t: abs((t - now).total_seconds()))
    key = slot.strftime("%Y-%m-%dT%H:%M")
    f = QUEUE / "slots.json"
    done = json.loads(f.read_text()) if f.exists() else {}
    if key in done:
        print("Slot", key, "sudah diposting:", done[key])
        return
    cfg = load_config()
    try:                                   # download + thumbnail + hook cover now, so posting at the slot is instant
        nxt = _eligible(cfg)
        if nxt:
            from . import kemasan
            kemasan.prepare(nxt, _download(nxt))
    except Exception as e:  # noqa: BLE001
        print("Persiapan awal gagal (dicoba lagi saat slot):", e)
    wait = (slot - dt.datetime.now(dt.timezone.utc)).total_seconds()
    if wait > 0:
        print(f"Menunggu {wait / 60:.0f} menit sampai slot {key} UTC")
        time.sleep(wait)
        subprocess.run(["git", "pull", "-q", "--rebase", "origin", "main"])   # pick up holds/changes made while waiting
    before = {i["id"] for i in items() if i["state"] == "published"}
    try:
        publish_next()
    finally:
        new = [i["id"] for i in items() if i["state"] == "published" and i["id"] not in before]
        if new:              # nothing posted: leave the slot open so a backup cron retries it
            done[key] = new[0]
            f.write_text(json.dumps(done, indent=1))
        try:                 # then catch up platforms that failed earlier (max 4 tries each)
            susul()
        except Exception as e:  # noqa: BLE001
            print("Susulan gagal:", e)
        write_report()


def probe():
    """Check which models this API key can use (free tier or paid). Writes queue/probe.json."""
    from . import gemini
    from .common import QUEUE, write_json
    import json
    cfg = load_config()
    out = {"checked": now_wib().isoformat(timespec="seconds")}
    try:
        gemini.generate_json(cfg["text_model"], "Balas JSON {\"ok\": true}", {"type": "object", "properties": {"ok": {"type": "boolean"}}})
        out["text:" + cfg["text_model"]] = "ok"
    except Exception as e:  # noqa: BLE001
        out["text:" + cfg["text_model"]] = str(e)[:300]
    for m in ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts", "gemini-2.5-flash-preview-tts"]:
        try:
            gemini.tts(m, "Sugeng sonten, cucu-cucu.", cfg["prebuilt_voice"], cfg["voice_style"])
            out["tts:" + m] = "ok"
        except Exception as e:  # noqa: BLE001
            out["tts:" + m] = str(e)[:300]
    for m in ["gemini-3.1-flash-lite-image", "gemini-3.1-flash-image", "gemini-2.5-flash-image"]:
        try:
            gemini.generate_image(m, gemini.image_request("A small red apple on a wooden table, cartoon"))
            out["image:" + m] = "ok"
        except Exception as e:  # noqa: BLE001
            out["image:" + m] = str(e)[:300]
    write_json(QUEUE / "probe.json", out)
    print(json.dumps(out, indent=2))


def meta_probe():
    """What the Meta token can do (type, scopes, Page tasks). Never prints the token."""
    import json
    import requests
    from .common import QUEUE, write_json
    from . import publish
    G = publish.GRAPH
    tok = env("META_PAGE_TOKEN")
    out = {"checked": now_wib().isoformat(timespec="seconds")}
    for label, t in (("secret", tok), ("page", publish._page_token())):
        d = requests.get(f"{G}/debug_token", params={"input_token": t, "access_token": t}, timeout=60).json().get("data", {})
        out[label] = {k: d.get(k) for k in ("type", "is_valid", "scopes", "granular_scopes", "expires_at", "data_access_expires_at", "profile_id")}
    out["same_token"] = tok == publish._page_token()
    out["page"] = requests.get(f"{G}/{publish.PAGE_ID}", params={"fields": "name,tasks,instagram_business_account",
                               "access_token": publish._page_token()}, timeout=60).json()
    out["page"].pop("access_token", None)
    pt = publish._page_token()
    out["page_status"] = requests.get(f"{G}/{publish.PAGE_ID}", params={"fields": "is_published,link,verification_status,fan_count",
                                      "access_token": pt}, timeout=60).json()
    out["videos"] = requests.get(f"{G}/{publish.PAGE_ID}/videos", params={"fields": "id,title,created_time,published,status,permalink_url,privacy",
                                 "limit": 25, "access_token": pt}, timeout=60).json()
    out["posts"] = requests.get(f"{G}/{publish.PAGE_ID}/posts", params={"fields": "id,created_time,permalink_url,is_published",
                                "limit": 10, "access_token": pt}, timeout=60).json()
    write_json(QUEUE / "meta_probe.json", out)
    print(json.dumps(out, indent=1))


def status():
    cfg = load_config()
    print(f"Mode: {cfg['mode']} | paket: {cfg['paket']} | biaya hari ini {spent_today():.2f} USD | bulan ini {spent_month():.2f} USD")
    for it in sorted(items(), key=lambda x: x["created"])[-20:]:
        links = " ".join(v.get("url", "") for v in it.get("published", {}).values())
        print(f"{it['id']:45s} {it['state']:15s} {links}")


def set_state(item_id: str, state: str):
    it = get_item(item_id)
    it["state"] = state
    save_item(it)
    print(item_id, "->", state)


def main(argv):
    cmd = argv[1] if len(argv) > 1 else "status"
    if cmd == "produce":
        try:
            produce(int(argv[2]) if len(argv) > 2 else 40)
        finally:
            write_report()
        n = len(ready_stock())
        print(f"STOK SIAP TAYANG: {n} video")
        if n < 2:
            print("PERINGATAN: stok video siap tayang kurang dari 2!")
            raise SystemExit(1)
    elif cmd == "publish-slot":
        publish_slot()
    elif cmd == "publish":
        try:
            publish_next()
        finally:
            write_report()
    elif cmd == "approve":
        for i in argv[2:]:
            set_state(i, "approved")
        write_report()
    elif cmd == "reject":
        for i in argv[2:]:
            set_state(i, "rejected")
        write_report()
    elif cmd == "susul":             # post already published videos to the platforms they are missing
        susul(argv[2:] or None, reset=bool(argv[2:]))
    elif cmd == "komentar":          # test: Mbah's question as a comment on an already published video
        import json
        from .common import QUEUE, write_json
        res = {i: publish.comment_existing(get_item(i)) for i in argv[2:]}
        write_json(QUEUE / "uji_komentar.json", res)
        print(json.dumps(res, indent=1, ensure_ascii=False))
    elif cmd == "thumbnail":         # set the packaging thumbnail on already published videos
        import json
        from . import kemasan
        from .common import QUEUE, write_json
        res = {}
        for i in argv[2:]:
            it = get_item(i)
            try:
                video = _download(it)
                th = kemasan.thumbnail(it, video, video.parent / "thumb.jpg", video.parent / "thumb_frame.png")
                res[i] = publish.thumbnail_existing(it, th)
                it.setdefault("published", {}).setdefault("youtube", {})["thumbnail"] = res[i]
                save_item(it)
            except Exception as e:  # noqa: BLE001
                res[i] = str(e)[:300]
        write_json(QUEUE / "uji_thumbnail.json", res)
        print(json.dumps(res, indent=1, ensure_ascii=False))
    elif cmd == "probe":
        probe()
    elif cmd == "insight":           # snapshot harian YouTube + Facebook
        from . import insight
        insight.snapshot()
    elif cmd == "laporan":           # laporan mingguan (7 hari terakhir)
        from . import insight
        insight.laporan()
    elif cmd == "meta-probe":
        meta_probe()
    elif cmd == "voices":
        from . import gemini
        import json
        print(json.dumps(gemini.list_voices(language_code="id-ID"), indent=2)[:6000])
    elif cmd == "design-voice":
        from . import gemini
        import json
        print(json.dumps(gemini.design_voice(
            "Suara kakek Jawa berusia sekitar 70 tahun, hangat, sedikit serak, pelan dan sabar, "
            "berbicara bahasa Indonesia dengan logat Jawa yang lembut, seperti mendongeng untuk cucu.",
            "Mbah Dongeng",
            "Sini, le, nduk, duduk dekat Mbah. Malam ini Mbah mau cerita tentang anak yang lupa pada ibunya."),
            indent=2))
    else:
        status()


if __name__ == "__main__":
    main(sys.argv)
