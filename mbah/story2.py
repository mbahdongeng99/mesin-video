"""Original inspirational stories with a moral, written as animated beats for the 3D studio."""
import re

from . import gemini
from .common import items, now_wib, save_item, spend

SETTINGS = ["village", "house_front", "under_window", "seaside", "harbor", "field", "room"]
TIMES = ["day", "dusk", "night"]
WEATHER = ["clear", "rain"]
EXPR = ["neutral", "happy", "laugh", "sad", "crying", "worried", "angry", "surprised", "shy", "sleep"]
ACTIONS = ["stand", "talk", "walk", "sit", "cry", "point", "hug", "grip_stick"]
SHOTS = ["wide", "medium", "close", "extreme_close"]
MOVES = ["push_in", "pull_out", "pan", "orbit", "static"]
HAIR = ["short", "bun", "long", "bald_sides", "none"]
HATS = ["none", "caping", "peci", "blangkon", "kerudung"]
AGES = ["child", "adult", "old"]

S = lambda **kw: {"type": "string", **kw}
E = lambda vals: {"type": "string", "enum": vals}

SCHEMA = {
    "type": "object",
    "properties": {
        "judul": S(), "moral": S(), "genre": S(),
        "cast": {"type": "array", "items": {"type": "object", "properties": {
            "id": S(description="huruf kecil tanpa spasi"), "nama": S(), "age": E(AGES), "gender": E(["male", "female"]),
            "hair": E(HAIR), "hat": E(HATS), "mustache": {"type": "boolean"}, "beard": {"type": "boolean"},
            "skin": S(description="hex, contoh #e2b38a"), "hairColor": S(description="hex"), "shirt": S(description="hex"),
            "pants": S(description="hex"), "sarong": S(description="hex atau kosong"), "scarf": S(description="hex atau kosong"),
        }, "required": ["id", "nama", "age", "gender", "hair", "hat", "skin", "shirt", "pants"]}},
        "parts": {"type": "array", "items": {"type": "object", "properties": {
            "hook": S(), "konteks": S(), "pertanyaan_komentar": S(), "judul_youtube": S(),
            "tags": {"type": "array", "items": S()},
            "beats": {"type": "array", "items": {"type": "object", "properties": {
                "narasi": S(), "suasana": S(description="arahan suara narator untuk kalimat ini"),
                "setting": E(SETTINGS), "time": E(TIMES), "weather": E(WEATHER),
                "characters": {"type": "array", "items": {"type": "object", "properties": {
                    "id": S(), "expression": E(EXPR), "action": E(ACTIONS),
                    "x": {"type": "number"}, "to_x": {"type": "number"}, "facing": {"type": "number"}},
                    "required": ["id", "expression", "action"]}},
                "camera_shot": E(SHOTS), "camera_move": E(MOVES), "camera_target": S(description="id tokoh atau kosong"),
            }, "required": ["narasi", "suasana", "setting", "time", "weather", "characters", "camera_shot", "camera_move"]}},
        }, "required": ["hook", "konteks", "pertanyaan_komentar", "judul_youtube", "tags", "beats"]}},
    },
    "required": ["judul", "moral", "genre", "cast", "parts"],
}


def prompt(recent: list[str]) -> str:
    avoid = "\n".join(f"- {t}" for t in recent) or "- (belum ada)"
    return f"""Kamu penulis cerita pendek viral untuk akun video "Mbah Dongeng" (YouTube Shorts, Reels).
Buat SATU cerita ORISINAL (rekayasa, bukan dongeng terkenal) yang dramatis dan menyentuh dengan pesan moral kuat.
Latar: kehidupan sederhana di Indonesia (kampung, nelayan, petani, perantau, pedagang, keluarga). Tokoh orang biasa.
Tema bergantian: pengorbanan orang tua, kejujuran, kesabaran, balas budi, penyesalan, kerja keras, persahabatan, rezeki tak terduga.
Jangan mirip judul/tema yang sudah dipakai:
{avoid}

GAYA NARASI (dibaca narator laki-laki bersuara berat, gaya dokumenter):
- Buka dengan momen paling tegang di tengah/akhir cerita (in medias res) yang bikin penasaran dalam 3 detik, lalu "Semua ini berawal..." dan mundur ke awal.
- Kalimat pendek, berirama, mudah diikuti. Boleh pengulangan untuk efek ("deras, deras, deras").
- Dialog ditulis dalam narasi ("Jumadi berkata, ...").
- Bahasa Indonesia sehari-hari yang sopan.

STRUKTUR:
- 1 part jika cerita muat ±60 detik; 2-3 part HANYA jika memang panjang. Tiap part 85-110 kata total, 7-10 beat.
- Part bukan terakhir: akhiri dengan cliffhanger + ajakan menunggu part berikutnya.
- Part 2/3: beat pertama rangkuman 1 kalimat.
- Beat terakhir SETIAP part: ajakan singkat like, subscribe, dan follow Mbah Dongeng (variasikan kalimatnya). Part terakhir juga menyebut pesan moral sebelum ajakan.

SETIAP BEAT = 1-2 kalimat narasi + 1 adegan animasi:
- suasana: arahan suara, mis. "berat, pelan, tegang, jeda dramatis", "hangat dan ringan", "sedih, suara bergetar", "lega dan penuh syukur".
- setting/time/weather sesuai cerita. under_window = di luar rumah dekat jendela menyala. room = di dalam rumah.
- characters: 1-3 tokoh dari cast; expression dan action sesuai momen. walk: isi x (mulai) dan to_x (akhir), rentang -3..3. Posisi x tokoh lain -2..2 agar tidak bertumpuk. facing derajat (0 = menghadap kamera, 30/-30 = saling menghadap).
- camera: close/extreme_close untuk emosi, wide untuk suasana/tempat, medium untuk dialog. Variasikan.

CAST: 2-4 tokoh dengan tampilan berbeda jelas (warna baju kontras). Warna hex. Wanita dewasa sering memakai hair=bun atau hat=kerudung. Orang tua: age=old.
Caption: hook (pertanyaan pemancing), konteks (1 kalimat), pertanyaan_komentar, judul_youtube maks 55 karakter, tags 3-5 kata kunci tanpa #.
"""


def write_story(cfg) -> list[dict]:
    recent = [f"{i.get('judul')}: {i.get('moral', '')}" for i in sorted(items(), key=lambda x: x["created"])][-20:]
    data = gemini.generate_json(cfg["text_model"], prompt(recent), SCHEMA)
    spend(0.01 * cfg.get("price_factor", 1.0), f"naskah {data['judul']}")
    cast = {}
    for c in data["cast"]:
        d = {k: v for k, v in c.items() if v not in ("", None, "none") and k not in ("id", "nama", "gender")}
        if c.get("hat") == "kerudung":
            d["hatColor"] = c.get("scarf") or "#c96b8f"
        cast[c["id"]] = d
    stamp = now_wib().strftime("%Y%m%d-%H%M")
    slug = re.sub(r"[^a-z0-9]+", "-", data["judul"].lower()).strip("-")[:30]
    parts = data["parts"][:3]
    made = []
    for idx, p in enumerate(parts, start=1):
        beats = []
        for b in p["beats"][:12]:
            chars = [c for c in b.get("characters", []) if c["id"] in cast][:3]
            shot = {"setting": b["setting"], "time": b["time"], "weather": b["weather"], "characters": chars,
                    "camera": {"shot": b["camera_shot"], "move": b["camera_move"]}}
            if b.get("camera_target") in cast:
                shot["camera"]["target"] = b["camera_target"]
            beats.append({"narasi": b["narasi"], "suasana": b["suasana"], "shot": shot})
        item = {
            "id": f"{stamp}-{slug}-p{idx}", "series": f"{stamp}-{slug}", "format": "animasi",
            "judul": data["judul"], "genre": data["genre"], "moral": data["moral"],
            "part": idx, "parts": len(parts), "hook": p["hook"], "konteks": p["konteks"],
            "pertanyaan_komentar": p["pertanyaan_komentar"], "judul_youtube": p["judul_youtube"][:60],
            "tags": p["tags"][:5], "cast": cast, "beats": beats,
            "state": "scripted", "created": now_wib().isoformat(timespec="seconds"), "published": {},
        }
        save_item(item)
        made.append(item)
    return made
