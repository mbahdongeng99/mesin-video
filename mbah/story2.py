"""Original inspirational stories with a moral, written as animated beats for the 3D studio."""
import re

from . import cek_naskah, gemini
from .common import items, now_wib, save_item, spend

SETTINGS = ["village", "house_front", "under_window", "seaside", "harbor", "harbor_busy", "field", "room",
            "dense_village", "road", "city", "market", "mall", "school", "office", "warung"]
TIMES = ["day", "dusk", "night"]
WEATHER = ["clear", "rain"]
EXPR = ["neutral", "happy", "laugh", "sad", "crying", "worried", "nervous", "angry", "surprised", "shy", "calm", "determined", "sleep"]
ACTIONS = ["stand", "talk", "walk", "sit", "cry", "point", "hug", "grip_stick", "wave", "look_around", "phone", "carry", "pick_up", "work"]
SHOTS = ["wide", "medium", "close", "extreme_close"]
MOVES = ["push_in", "pull_out", "pan", "orbit", "static", "dolly", "crane", "follow"]
HAIR = ["short", "bun", "long", "bald_sides", "none"]
HATS = ["none", "caping", "peci", "blangkon", "kerudung"]
AGES = ["child", "adult", "old"]
PROPS = ["none", "gerobak", "sepeda", "karung", "keranjang", "ember", "tas", "buku", "payung", "handphone", "kotak", "tongkat"]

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
            "pants": S(description="hex"), "batik": {"type": "boolean"}, "sarong": S(description="hex atau kosong"), "scarf": S(description="hex atau kosong"),
        }, "required": ["id", "nama", "age", "gender", "hair", "hat", "skin", "shirt", "pants"]}},
        "parts": {"type": "array", "items": {"type": "object", "properties": {
            "hook": S(), "konteks": S(), "pertanyaan_komentar": S(), "judul_youtube": S(),
            "tags": {"type": "array", "items": S()},
            "beats": {"type": "array", "items": {"type": "object", "properties": {
                "narasi": S(), "suasana": S(description="arahan suara narator untuk kalimat ini"),
                "setting": E(SETTINGS), "time": E(TIMES), "weather": E(WEATHER),
                "characters": {"type": "array", "items": {"type": "object", "properties": {
                    "id": S(), "expression": E(EXPR), "action": E(ACTIONS),
                    "x": {"type": "number"}, "to_x": {"type": "number"}, "facing": {"type": "number"}, "prop": E(PROPS)},
                    "required": ["id", "expression", "action"]}},
                "camera_shot": E(SHOTS), "camera_move": E(MOVES), "camera_target": S(description="id tokoh atau kosong"),
                "dialog_tokoh": S(description="id tokoh yang bicara di beat ini, atau kosong"),
                "dialog_ucapan": S(description="kalimat yang diucapkan tokoh itu sendiri (tanpa tanda kutip), atau kosong"),
                "dialog_gaya": S(description="cara bicara, mis. 'marah', 'menangis', 'berbisik', 'senang'"),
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

GAYA NARASI (narator bercerita dengan suara normal dan santai, seperti orang bercerita ke teman):
- Buka dengan momen paling tegang di tengah/akhir cerita (in medias res) yang bikin penasaran dalam 3 detik, lalu "Semua ini berawal..." dan mundur ke awal.
- Kalimat pendek, berirama, mudah diikuti. Boleh pengulangan untuk efek ("deras, deras, deras").
- Ada DUA jenis suara: narator, dan suara tokoh sendiri. Ucapan tokoh JANGAN ditulis di narasi; tulis di dialog_tokoh + dialog_ucapan (diucapkan tokoh itu dengan suaranya sendiri, setelah narasi beat itu). Narasi boleh mengantar ("Pak Kasim menatap anaknya.") lalu tokoh bicara.
- Dialog hanya dari MAKSIMAL 2 tokoh utama per part. Minimal 6 beat per part berisi dialog. Ucapan pendek dan alami, 3-14 kata.
- Bahasa Indonesia sehari-hari yang sopan.

STRUKTUR:
- Durasi tiap part sekitar 2 menit (120-150 detik, tempo bicara wajar). Tiap part 240-280 kata (narasi + dialog, JANGAN lebih dari 280), 14-18 beat. Cerita lebih lengkap: konflik, perjuangan, titik balik, dan akhir yang menyentuh.
- 1 part jika cerita muat; 2-3 part HANYA jika memang panjang.
- Part bukan terakhir: akhiri dengan cliffhanger + ajakan menunggu part berikutnya.
- Part 2/3: beat pertama rangkuman 1 kalimat.
- Beat terakhir SETIAP part: ajakan singkat like, subscribe, dan follow Mbah Dongeng (variasikan kalimatnya). Part terakhir juga menyebut pesan moral sebelum ajakan.

SETIAP BEAT = 1-2 kalimat narasi + 1 adegan animasi:
- suasana: arahan nada narator yang ringan, mis. "tegang", "hangat", "sedih", "lega". Tempo tetap normal, jangan diperlambat.
- setting/time/weather sesuai cerita. Pilih tempat yang hidup dan ramai, sesuaikan naskah, dan VARIASIKAN (minimal 3 tempat berbeda per part):
  dense_village = pemukiman padat/gang kampung kota; road = jalan raya dengan motor, angkot, dan deretan toko; city = jalan kota besar dengan gedung tinggi;
  market = pasar tradisional; warung = warung kelontong dengan rak toples; mall = di dalam mall; school = halaman sekolah; office = kantor; harbor_busy = pelabuhan ramai;
  village = kampung desa; house_front = depan rumah bambu; under_window = di luar rumah dekat jendela menyala; room = di dalam rumah; seaside = pantai; field = kebun/sawah.
  Latar cerita boleh di desa, kota, atau perantauan. Jangan terus-terusan di kampung sepi.
- characters: 1-3 tokoh dari cast; expression dan action sesuai momen. Buat tokoh HIDUP seperti kehidupan sehari-hari: pakai action yang beragam (walk, carry barang, phone menelepon, work bekerja, pick_up memungut, wave melambai, look_around celingukan, sit duduk), jangan hanya stand. walk: isi x (mulai) dan to_x (akhir), rentang -3..3. Posisi x tokoh lain -2..2 agar tidak bertumpuk. facing derajat (0 = menghadap kamera, 30/-30 = saling menghadap).
- BARANG PENTING WAJIB TAMPIL: benda yang disebut naskah (gerobak, sepeda, karung, keranjang, ember, tas, buku, payung, handphone, kotak, tongkat) harus dipasang di "prop" tokoh yang memakainya di setiap beat terkait. Gerobak/sepeda didorong: pakai action walk + prop gerobak/sepeda. Kalau benda itu judul/inti cerita, tampilkan di sebagian besar beat.
- camera_move: variasikan seperti film: crane (turun dari atas) atau pan untuk adegan pembuka tempat, dolly (kamera bergeser pelan) untuk percakapan, follow saat tokoh berjalan, push_in untuk momen emosional, pull_out untuk penutup.
- camera: kebanyakan wide (seluruh tempat dan tokoh terlihat kecil-sedang di layar, seperti film animasi) dan medium (tokoh terlihat seluruh badan). close HANYA untuk 1-2 momen paling emosional per part. extreme_close maksimal 1 kali. Jangan dua close berturut-turut.

CAST: 2-4 tokoh. Sebagian tokoh boleh memakai baju batik (batik=true). dengan tampilan berbeda jelas (warna baju kontras). Warna hex. Wanita dewasa sering memakai hair=bun atau hat=kerudung. Orang tua: age=old.
Caption: hook (pertanyaan pemancing), konteks (1 kalimat), pertanyaan_komentar, judul_youtube maks 55 karakter, tags 3-5 kata kunci tanpa #.
"""


def _tidy(beats):
    """Keep the camera wide like the reference: at most 2 close shots, never back to back; dialogue from max 2 speakers."""
    close, prev = 0, False
    for b in beats:
        cam = b["shot"]["camera"]
        is_close = cam["shot"] in ("close", "extreme_close")
        if is_close and (close >= 2 or prev):
            cam["shot"] = "medium"; is_close = False
        close += is_close; prev = is_close
    speakers = {}
    for b in beats:
        if b.get("dialog"):
            speakers[b["dialog"]["speaker"]] = speakers.get(b["dialog"]["speaker"], 0) + 1
    keep = sorted(speakers, key=speakers.get, reverse=True)[:2]
    for b in beats:
        if b.get("dialog") and b["dialog"]["speaker"] not in keep:
            b["narasi"] = f'{b["narasi"]} "{b["dialog"]["text"]}"'
            del b["dialog"]


def write_story(cfg) -> list[dict]:
    recent = [f"{i.get('judul')}: {i.get('moral', '')}" for i in sorted(items(), key=lambda x: x["created"])][-20:]
    min_beats = 12 if cfg.get("min_seconds", 61) >= 120 else 8
    for attempt in range(3):     # the model sometimes stops early: insist on a full-length script
        data = gemini.generate_json(cfg["text_model"], prompt(recent), SCHEMA)
        parts = data.get("parts") or []
        if parts and all(len(p.get("beats") or []) >= min_beats for p in parts):
            break
        print("Naskah terlalu pendek, ulang:", [len(p.get("beats") or []) for p in parts])
    else:
        raise RuntimeError("Naskah selalu terlalu pendek")
    spend(0.01 * cfg.get("price_factor", 1.0), f"naskah {data['judul']}")
    cast = {}
    for c in data["cast"]:
        d = {k: v for k, v in c.items() if v not in ("", None, "none") and k not in ("id", "nama")}
        if c.get("hat") == "kerudung":
            d["hatColor"] = c.get("scarf") or "#c96b8f"
        cast[c["id"]] = d
    stamp = now_wib().strftime("%Y%m%d-%H%M")
    slug = re.sub(r"[^a-z0-9]+", "-", data["judul"].lower()).strip("-")[:30]
    parts = data["parts"][:3]
    made = []
    for idx, p in enumerate(parts, start=1):
        beats = []
        for b in p["beats"][:28]:
            chars = [c for c in b.get("characters", []) if c["id"] in cast][:3]
            shot = {"setting": b["setting"], "time": b["time"], "weather": b["weather"], "characters": chars,
                    "camera": {"shot": b["camera_shot"], "move": b["camera_move"]}}
            if b.get("camera_target") in cast:
                shot["camera"]["target"] = b["camera_target"]
            beat = {"narasi": b["narasi"], "suasana": b["suasana"], "shot": shot}
            if b.get("dialog_tokoh") in cast and (b.get("dialog_ucapan") or "").strip():
                beat["dialog"] = {"speaker": b["dialog_tokoh"], "text": b["dialog_ucapan"].strip().strip('"'),
                                  "gaya": b.get("dialog_gaya", "")}
            beats.append(beat)
        _tidy(beats)
        cek_naskah.fix(beats, data["judul"])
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
