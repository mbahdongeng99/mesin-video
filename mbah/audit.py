"""Audit naskah vs adegan dengan AI (aturan wajib Jo: setiap benda yang disebut naskah harus muncul dan dipakai).

Pengecek kata (cek_naskah) hanya mengenal daftar benda tertentu. Audit ini membaca naskah seperti penonton:
setiap benda konkret yang disebut judul, narasi, atau dialog dicatat beserta adegannya. Benda yang belum punya
wujud dibuatkan sebagai benda cerita (bentuk dasar), lalu dipasang di adegan yang menyebutnya: dipegang tokoh
kalau kecil, atau berdiri di adegan kalau besar. Hasilnya disimpan di item["benda_wajib"] dan dicek ulang oleh
cek_naskah.problems() sebelum render; kalau masih ada yang hilang, video ditahan (perlu_perbaikan).
"""
import json
import re

from . import gemini  # noqa: F401  (kept for tests)

S = lambda **kw: {"type": "string", **kw}
SHAPES = ["box", "sphere", "cylinder", "cone", "torus", "capsule"]
NUMS = {"type": "array", "items": {"type": "number"}}

SCHEMA = {"type": "object", "properties": {"benda": {"type": "array", "items": {"type": "object", "properties": {
    "nama": S(description="nama benda, mis. 'rompi hijau menyala'"),
    "kata": {"type": "array", "items": S(), "description": "kata persis di naskah yang menyebut benda ini, huruf kecil"},
    "adegan": {"type": "array", "items": {"type": "integer"}, "description": "nomor adegan (mulai 1) yang menyebut atau memakai benda ini"},
    "di_judul": {"type": "boolean", "description": "benda ini disebut di judul/teks thumbnail"},
    "wujud_ada": S(description="id prop atau id benda cerita yang SUDAH mewakili benda ini (dari daftar), atau kosong"),
    "pemegang": S(description="id tokoh yang memegang/memakai benda ini, atau kosong kalau benda berdiri sendiri"),
    "skala": {"type": "string", "enum": ["kecil", "sedang", "besar", "raksasa"]},
    "gerak": {"type": "string", "enum": ["diam", "putar", "melayang", "denyut", "goyang", "maju", "terbang"]},
    "parts": {"type": "array", "description": "jika wujud_ada kosong: 4-20 bentuk dasar yang membentuk benda ini", "items": {
        "type": "object", "properties": {"s": {"type": "string", "enum": SHAPES}, "d": NUMS, "p": NUMS, "r": NUMS,
                                         "c": S(description="hex"), "glow": {"type": "boolean"}}, "required": ["s", "d", "c"]}},
}, "required": ["nama", "kata", "adegan", "di_judul", "wujud_ada"]}}}, "required": ["benda"]}

PROMPT = """Kamu pengawas kualitas film animasi pendek. Penonton kesal kalau narator menyebut sebuah benda tapi bendanya
tidak terlihat di layar. Baca judul dan naskah SATU PER SATU per adegan di bawah (jangan ada adegan yang dilewati), lalu daftar SEMUA benda konkret (barang, pakaian khusus,
alat, makanan, hewan kecil, kendaraan, bangunan khusus) yang disebut atau dipakai, yang penonton harapkan TERLIHAT.
Abaikan bagian tubuh biasa (tangan, kepala, dada), pakaian biasa (baju, celana), hal abstrak (waktu, rasa, ilmu), dan
tempat umum (pasar, jalan, rumah) karena itu latar.

Untuk tiap benda isi:
- kata: kata persis di naskah yang menyebutnya (huruf kecil, termasuk sinonim yang dipakai naskah).
- adegan: semua nomor adegan yang menyebut atau jelas memakai benda itu.
- wujud_ada: id dari DAFTAR WUJUD yang benar-benar mewakili benda itu (mis. 'keranjang' untuk keranjang). Kosongkan kalau
  tidak ada yang cocok. JANGAN memaksakan: rompi bukan 'tas', helm bukan 'kotak'.
- pemegang: id tokoh yang memegang/memakai benda itu (rompi dan helm dipakai tokoh; kalau dipakai, tetap isi pemegangnya).
- Jika wujud_ada kosong: isi skala, gerak, dan parts. Skala kecil = dipegang tangan (helm, rompi, biskuit, timer), skala sedang =
  setinggi orang, besar = sebesar rumah. parts: bentuk dasar s (box [lebar,tinggi,tebal] | sphere [jari2] | cylinder [jari2 atas,
  jari2 bawah, tinggi] | cone [jari2, tinggi] | torus [jari2, tebal] | capsule [jari2, panjang]), p posisi [x,y,z] (y ke atas,
  benda kecil muat di kotak 0,6 x 0,6 x 0,6), r rotasi derajat, c warna hex cerah, glow untuk yang menyala. Buat jelas dikenali
  (rompi = 2 box hijau terang + strip perak glow; helm = setengah bola kuning + pinggiran torus).

TOKOH: {tokoh}
DAFTAR WUJUD (prop siap pakai dan benda cerita yang sudah ada): {wujud}
JUDUL: {judul}
TEKS THUMBNAIL: {thumb}

NASKAH:
{naskah}
"""

BUAT_SCHEMA = {"type": "object", "properties": {"benda": {"type": "array", "items": {"type": "object", "properties": {
    "nama": S(), "skala": {"type": "string", "enum": ["kecil", "sedang", "besar", "raksasa"]},
    "parts": {"type": "array", "minItems": 3, "items": {"type": "object", "properties": {
        "s": {"type": "string", "enum": SHAPES}, "d": NUMS, "p": NUMS, "r": NUMS, "c": S(description="hex"),
        "glow": {"type": "boolean"}}, "required": ["s", "d", "p", "c"]}}}, "required": ["nama", "skala", "parts"]}}},
    "required": ["benda"]}

BUAT = """Buat model 3D sederhana dari bentuk dasar untuk setiap benda di bawah (untuk film animasi kartun anak, warna cerah).
Bentuk dasar s: box d=[lebar,tinggi,tebal] | sphere d=[jari2] | cylinder d=[jari2 atas, jari2 bawah, tinggi] | cone d=[jari2, tinggi] |
torus d=[jari2, tebal] | capsule d=[jari2, panjang]. p = posisi pusat [x,y,z] (y ke atas, alas benda di y=0), r = rotasi derajat [x,y,z],
c = warna hex, glow true untuk bagian menyala/memantul. Skala kecil: muat di kotak 0,6 x 0,6 x 0,6 (dipegang tangan).
Pakai 4-20 bagian supaya jelas dikenali dari jauh (contoh helm = sphere kuning dipotong + torus pinggiran + box lidah depan;
rompi = 2 box hijau stabilo badan depan + 2 box strip perak glow melintang + 2 box bahu; lilin = cylinder putih + cone api kuning glow).
Benda: {daftar}"""

PROP_IDS = ["gerobak", "sepeda", "karung", "keranjang", "ember", "tas", "buku", "payung", "handphone", "kotak", "tongkat"]


def _slug(s):
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")[:24] or "benda"


def _naskah(beats):
    out = []
    for i, b in enumerate(beats, 1):
        d = b.get("dialog") or {}
        ch = ", ".join(c["id"] for c in b["shot"].get("characters") or [])
        line = f"{i}. [{b['shot'].get('setting')}; tokoh: {ch}] {b.get('narasi', '')}"
        if d.get("text"):
            line += f' {d.get("speaker")}: "{d["text"]}"'
        out.append(line)
    return "\n".join(out)


def _hold(shot, holder, ref):
    """Put ref (prop id or obj:id) in holder's hand; returns True when shown."""
    for c in shot.get("characters") or []:
        if c["id"] != holder:
            continue
        if ref in (c.get("prop"), c.get("prop2")):
            return True
        if c.get("prop", "none") in ("none", "", None):
            c["prop"] = ref
            return True
        if not c.get("prop2"):
            c["prop2"] = ref
            return True
    return False


def shown(shot, ref):
    chars = shot.get("characters") or []
    if ref.startswith("obj:"):
        oid = ref[4:]
        if any(o.get("id") == oid for o in shot.get("objects") or []) or any(c.get("naik") == oid for c in chars):
            return True
    return any(ref in (c.get("prop"), c.get("prop2")) for c in chars)


def place(shot, ref, holder, objs):
    """Show ref in this scene: in the holder's hand (or any free hand for small things), else standing in the scene."""
    if shown(shot, ref):
        return
    small = ref[4:] not in objs or objs[ref[4:]].get("skala") == "kecil" if ref.startswith("obj:") else True
    if holder and _hold(shot, holder, ref):
        return
    if small:
        for c in shot.get("characters") or []:
            if _hold(shot, c["id"], ref):
                return
    if ref.startswith("obj:"):
        shot["objects"] = ([o for o in shot.get("objects") or []] + [{"id": ref[4:]}])[-4:]


def _ask(cfg, text, schema):
    from . import story2          # main text model first, then the backups when it is busy or out of quota
    return story2._gen(cfg, text, schema)


def run(cfg, beats, cast, judul, thumb=()):
    """Audit one part. Adds missing story objects to cast['__objects'], places every named object in its scenes,
    and returns the list of required objects [{ref, nama, adegan, di_judul}] for cek_naskah.problems()."""
    objs = cast.setdefault("__objects", {})
    tokoh = ", ".join(k for k in cast if not k.startswith("__"))
    wujud = ", ".join(PROP_IDS + [f"{k} ({v.get('nama', k)})" for k, v in objs.items()])
    res = _ask(cfg, PROMPT.format(tokoh=tokoh, wujud=wujud, judul=judul, thumb=" / ".join(thumb or []),
                                  naskah=_naskah(beats)), SCHEMA)
    benda = res.get("benda") or []
    def _ok(b):
        return any(p.get("s") in SHAPES and p.get("d") for p in b.get("parts") or [])
    perlu = [b for b in benda if (b.get("wujud_ada") or "").strip().lower() not in PROP_IDS + list(objs) and not _ok(b)]
    if perlu:                  # the auditor lists what is missing; build those in a second, focused call
        daftar = "; ".join(f"{b['nama']} (skala {b.get('skala') or 'kecil'})" for b in perlu)
        try:
            made = {m["nama"].lower(): m for m in _ask(cfg, BUAT.format(daftar=daftar), BUAT_SCHEMA).get("benda") or []}
        except Exception as e:  # noqa: BLE001
            print("Buat wujud benda gagal:", str(e)[:200])
            made = {}
        for k, b in enumerate(perlu):
            m = made.get(b["nama"].lower()) or (list(made.values())[k] if len(made) == len(perlu) else None)
            if not m:              # not in the batch answer: ask for this one object alone
                try:
                    one = _ask(cfg, BUAT.format(daftar=f"{b['nama']} (skala {b.get('skala') or 'kecil'})"), BUAT_SCHEMA).get("benda") or []
                    m = one[0] if one else None
                except Exception as e:  # noqa: BLE001
                    print("Buat wujud", b["nama"], "gagal:", str(e)[:200])
            if m:
                b["parts"], b["skala"] = m.get("parts"), b.get("skala") or m.get("skala")
    wajib = []
    for b in benda:
        adegan = sorted({i for i in b.get("adegan") or [] if 1 <= i <= len(beats)})
        if not adegan and not b.get("di_judul"):
            continue
        w = (b.get("wujud_ada") or "").strip().lower()
        if w in PROP_IDS:
            ref = w
        elif w in objs:
            ref = f"obj:{w}"
        else:
            parts = [{k: v for k, v in p.items() if k in ("s", "d", "p", "r", "c", "glow")} for p in b.get("parts") or []
                     if p.get("s") in SHAPES and p.get("d")]
            if not parts:
                wajib.append({"ref": None, "nama": b["nama"], "adegan": adegan, "di_judul": bool(b.get("di_judul"))})
                continue
            oid = _slug(b["nama"])
            while oid in objs:
                oid += "_2"
            objs[oid] = {"nama": b["nama"], "kata": [k.lower() for k in b.get("kata") or [] if k.strip()] or [b["nama"].lower()],
                         "skala": b.get("skala") or "kecil", "gerak": b.get("gerak") or "diam", "posisi": "tanah", "parts": parts[:30]}
            ref = f"obj:{oid}"
        holder = b.get("pemegang") if b.get("pemegang") in cast else ""
        if b.get("di_judul"):        # aturan 4: benda judul tampil di sebagian besar adegan (min. 60 persen)
            need = max(len(adegan), int(len(beats) * 0.6 + 0.99))
            extra = [i for i in range(1, len(beats) + 1) if i not in adegan]
            adegan = sorted(adegan + extra[:max(0, need - len(adegan))])
            if 1 not in adegan:
                adegan = [1] + adegan
        for i in adegan:
            sh = beats[i - 1]["shot"]
            h = holder if any(c["id"] == holder for c in sh.get("characters") or []) else ""
            place(sh, ref, h, objs)
        wajib.append({"ref": ref, "nama": b["nama"], "adegan": adegan, "di_judul": bool(b.get("di_judul"))})
    if not objs:
        cast.pop("__objects", None)
    return wajib


def ensure(it, cfg) -> None:
    """Audit an item once (before render). A failed API call is retried by the next run, not skipped silently."""
    if it.get("benda_wajib") is not None:
        return
    try:
        it["benda_wajib"] = run(cfg, it["beats"], it["cast"], it.get("judul_youtube") or it.get("judul", ""),
                                it.get("thumb_teks"))
        from . import cek_naskah     # objects the audit just made: also show them wherever the script names them
        cek_naskah.show_objects(it["beats"], it["cast"].get("__objects"))
    except Exception as e:  # noqa: BLE001
        print("Audit benda gagal:", str(e)[:300])


def problems(beats, wajib):
    out = []
    for w in wajib or []:
        if not w.get("ref"):
            out.append(f"'{w['nama']}' disebut naskah tapi tidak bisa dibuat wujudnya")
            continue
        miss = [i for i in w["adegan"] if i <= len(beats) and not shown(beats[i - 1]["shot"], w["ref"])]
        if miss:
            out.append(f"'{w['nama']}' tidak tampil di adegan {', '.join(map(str, miss))}")
    return out


if __name__ == "__main__":     # uji: python -m mbah.audit <item_id>
    import sys
    from .common import get_item, load_config
    it = get_item(sys.argv[1])
    w = run(load_config(), it["beats"], it["cast"], it.get("judul_youtube") or it["judul"], it.get("thumb_teks"))
    print(json.dumps(w, ensure_ascii=False, indent=1))
    print("masalah:", problems(it["beats"], w))
