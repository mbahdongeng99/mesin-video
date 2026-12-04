"""Shared helpers: config, paths, state files, time (WIB)."""
import json
import os
import datetime as dt
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
QUEUE = ROOT / "queue"
WORK = ROOT / "work"          # not committed: images, audio, video
WIB = dt.timezone(dt.timedelta(hours=7))


def now_wib() -> dt.datetime:
    return dt.datetime.now(WIB)


def today_wib() -> str:
    return now_wib().strftime("%Y-%m-%d")


def load_config() -> dict:
    cfg = yaml.safe_load((ROOT / "config.yaml").read_text())
    cfg.update(cfg["paket_detail"][cfg["paket"]])
    if cfg["paket"] == "gratis":
        cfg["price_factor"] = 0.0
    return cfg


def env(name: str) -> str:
    v = os.environ.get(name, "").strip()
    if not v:
        raise SystemExit(f"Secret {name} belum diisi (GitHub > Settings > Secrets and variables > Actions).")
    return v


def read_json(p: Path, default=None):
    return json.loads(p.read_text()) if p.exists() else default


def write_json(p: Path, data) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")


# ---- queue items -------------------------------------------------------
# Item states: scripted -> images_pending -> images_done -> ready -> approved -> published
#              (rejected / failed are terminal)

def items() -> list[dict]:
    out = []
    for p in sorted((QUEUE / "items").glob("*.json")):
        out.append(read_json(p))
    return out


def save_item(item: dict) -> None:
    item["updated"] = now_wib().isoformat(timespec="seconds")
    write_json(QUEUE / "items" / f"{item['id']}.json", item)


def get_item(item_id: str) -> dict:
    p = QUEUE / "items" / f"{item_id}.json"
    if not p.exists():
        raise SystemExit(f"Item {item_id} tidak ada")
    return read_json(p)


# ---- spending log ------------------------------------------------------

def spend(usd: float, what: str) -> None:
    p = QUEUE / "spend.json"
    log = read_json(p, {})
    day = today_wib()
    log.setdefault(day, {"usd": 0.0, "items": []})
    log[day]["usd"] = round(log[day]["usd"] + usd, 4)
    log[day]["items"].append(what)
    # keep 60 days
    for k in sorted(log)[:-60]:
        del log[k]
    write_json(p, log)


def spent_month() -> float:
    month = today_wib()[:7]
    return sum(v["usd"] for k, v in read_json(QUEUE / "spend.json", {}).items() if k.startswith(month))


def spent_today() -> float:
    return read_json(QUEUE / "spend.json", {}).get(today_wib(), {}).get("usd", 0.0)
