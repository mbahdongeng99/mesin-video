"""Pick the next story and write the script (1 to 3 parts) with Gemini."""
import re
import yaml

from . import gemini
from .common import ROOT, items, save_item, now_wib, spend

CATALOG = ROOT / "stories" / "catalog.yaml"

STYLE = (
    "2D cartoon storybook illustration for all ages, soft warm colors, clean outlines, gentle shading, "
    "Indonesian setting, friendly expressive characters, vertical 9:16 composition, no text, no letters, no watermark"
)
MBAH = (
    "Mbah Dongeng: a cheerful elderly Javanese grandfather with a round friendly face, warm smile, big brown eyes, "
    "fluffy white hair at the sides, bushy white eyebrows, thick white mustache and short white goatee, "
    "brown-and-gold batik blangkon headwear with floral pattern, dark green vertically striped lurik shirt with a "
    "mandarin collar; often holding an old brown leather storybook with ornate gold corners that glows warmly, "
    "with a golden wayang kulit shadow-puppet figure and sparkles rising from its pages"
)


def pick_story() -> dict:
    cat = yaml.safe_load(CATALOG.read_text())
    used_genres = [i.get("genre") for i in sorted(items(), key=lambda x: x["created"])][-3:]
    fresh = [s for s in cat if s.get("status") == "baru"]
    if not fresh:
        raise SystemExit("Semua cerita di katalog sudah dipakai. Tambah cerita di stories/catalog.yaml")
    # rotate genre so feed is not repetitive
    for s in fresh:
        if s["genre"] not in used_genres[-1:]:
            return s
    return fresh[0]


def mark_used(judul: str) -> None:
    text = CATALOG.read_text()
    text = re.sub(r'(\{judul: "' + re.escape(judul) + r'".*?status: )baru', r"\1dipakai", text)
    CATALOG.write_text(text)


SCHEMA = {
    "type": "object",
    "properties": {
        "judul": {"type": "string"},
        "moral": {"type": "string"},
        "karakter": {"type": "array", "items": {"type": "object", "properties": {
            "nama": {"type": "string"}, "visual_en": {"type": "string"}}, "required": ["nama", "visual_en"]}},
        "parts": {"type": "array", "items": {"type": "object", "properties": {
            "hook": {"type": "string"},
            "konteks": {"type": "string"},
            "pertanyaan_komentar": {"type": "string"},
            "judul_youtube": {"type": "string"},
            "tags": {"type": "array", "items": {"type": "string"}},
            "scenes": {"type": "array", "items": {"type": "object", "properties": {
                "narasi": {"type": "string"},
                "gambar_en": {"type": "string"},
                "mbah_tampil": {"type": "boolean"},
            }, "required": ["narasi", "gambar_en", "mbah_tampil"]}},
        }, "required": ["hook", "konteks", "pertanyaan_komentar", "judul_youtube", "tags", "scenes"]}},
    },
    "required": ["judul", "moral", "karakter", "parts"],
}


def prompt_for(story: dict, n_scenes: int, recent_hooks: list[str]) -> str:
    avoid = "\n".join(f"- {h}" for h in recent_hooks) or "- (belum ada)"
    return f"""Kamu penulis naskah video pendek vertikal untuk akun "Mbah Dongeng".
Mbah Dongeng adalah kakek Jawa yang ramah, mendongeng cerita rakyat Indonesia untuk keluarga dan penonton semua umur (bukan konten khusus anak).

Cerita: "{story['judul']}" dari {story['asal']} (genre: {story['genre']}).

ATURAN:
1. Tentukan jumlah part: 1 jika cerita bisa diceritakan utuh dan seru dalam ±60 detik. 2 atau 3 HANYA jika ceritanya memang panjang.
2. Setiap part: tepat {n_scenes} adegan. Total narasi per part 85-100 kata, JANGAN lebih (±55-60 detik dibaca pelan oleh kakek). Bahasa Indonesia sederhana dan hangat, seru untuk remaja dan dewasa juga; boleh sesekali kata Jawa ringan ("le", "nduk", "monggo").
3. Kalimat pertama part 1 = pertanyaan pemancing yang bikin penasaran dalam 2 detik, lalu Mbah menyapa singkat. JANGAN memakai pembuka yang mirip daftar ini:
{avoid}
4. Part 2/3 dibuka dengan rangkuman 1 kalimat cerita sebelumnya.
5. Part yang bukan terakhir ditutup dengan cliffhanger dan ajakan menunggu part berikutnya besok.
6. Part terakhir ditutup dengan pesan moral singkat dan satu pertanyaan untuk dijawab di komentar.
6b. SETIAP part (termasuk yang bukan terakhir) diakhiri kalimat penutup Mbah yang mengajak like, subscribe, dan follow Mbah Dongeng (video ini tayang di YouTube, Instagram, dan Facebook, jadi sebut ketiganya secara natural, misalnya "like, subscribe, dan follow"). Ucapkan dengan gaya kakek yang hangat dan VARIASIKAN kalimatnya; jangan sama dengan contoh ini: "Jangan lupa like dan subscribe ya".
7. Adegan pertama dan terakhir tiap part: mbah_tampil=true (Mbah bercerita). Adegan lain menampilkan isi cerita (mbah_tampil=false).
8. gambar_en: deskripsi adegan dalam bahasa Inggris (siapa, sedang apa, latar, suasana, sudut kamera). Sebut nama tokoh persis seperti di daftar karakter. Tanpa tulisan di gambar. Hindari kekerasan berdarah dan adegan sadis; aman untuk semua umur.
9. karakter.visual_en: ciri visual tetap tiap tokoh (umur, pakaian, rambut, warna) supaya konsisten di semua gambar. Jangan masukkan Mbah Dongeng di daftar karakter.
10. hook: pertanyaan pemancing untuk caption. konteks: 1 kalimat konteks. pertanyaan_komentar: pertanyaan ajakan komentar.
11. judul_youtube: maks 55 karakter, menarik, tanpa hashtag. tags: 3-5 kata kunci tanpa tanda #.
"""


def write_script(cfg: dict) -> list[dict]:
    story = pick_story()
    recent = [i.get("hook", "") for i in sorted(items(), key=lambda x: x["created"])][-15:]
    n = cfg["images_per_video"]
    data = gemini.generate_json(cfg["text_model"], prompt_for(story, n, recent), SCHEMA)
    spend(0.01, f"naskah {story['judul']}")
    parts = data["parts"][:3]
    chars = "; ".join(f"{c['nama']}: {c['visual_en']}" for c in data["karakter"])
    stamp = now_wib().strftime("%Y%m%d-%H%M")
    slug = re.sub(r"[^a-z0-9]+", "-", story["judul"].lower()).strip("-")[:30]
    created = []
    for idx, p in enumerate(parts, start=1):
        scenes = p["scenes"][:n]
        for s in scenes:
            who = MBAH + ". " if s["mbah_tampil"] else ""
            s["prompt"] = f"{STYLE}. {who}Characters: {chars}. Scene: {s['gambar_en']}"
        item = {
            "id": f"{stamp}-{slug}-p{idx}",
            "series": f"{stamp}-{slug}",
            "judul": data["judul"],
            "asal": story["asal"],
            "genre": story["genre"],
            "moral": data["moral"],
            "part": idx,
            "parts": len(parts),
            "hook": p["hook"],
            "konteks": p["konteks"],
            "pertanyaan_komentar": p["pertanyaan_komentar"],
            "judul_youtube": p["judul_youtube"][:60],
            "tags": p["tags"][:5],
            "scenes": scenes,
            "state": "scripted",
            "created": now_wib().isoformat(timespec="seconds"),
            "published": {},
        }
        save_item(item)
        created.append(item)
    mark_used(story["judul"])
    return created
