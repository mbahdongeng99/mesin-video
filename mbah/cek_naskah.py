"""Script vs. scene check (Jo's rule: every object, action and place named in the script must be on screen).

fix(beats, judul) repairs what it can; problems(beats, judul) lists what is still missing.
"""
import re

PROPS = {  # word in the script -> prop
    "gerobak": "gerobak", "sepeda": "sepeda", "karung": "karung", "keranjang": "keranjang", "bakul": "keranjang",
    "ember": "ember", "tas": "tas", "ransel": "tas", "buku": "buku", "payung": "payung", "ponsel": "handphone",
    "handphone": "handphone", "hp": "handphone", "telepon": "handphone", "kotak": "kotak", "kardus": "kotak",
    "paket": "kotak", "tongkat": "tongkat",
}
ACTIONS = {  # word -> action
    "mendorong": "walk", "berjalan": "walk", "melangkah": "walk", "pulang": "walk", "pergi": "walk",
    "duduk": "sit", "menangis": "cry", "terisak": "cry", "memeluk": "hug", "dipeluk": "hug", "menunjuk": "point",
    "melambai": "wave", "menelepon": "phone", "memungut": "pick_up", "mengambil": "pick_up", "memikul": "carry",
    "membawa": "carry", "mengangkat": "carry", "bekerja": "work", "mengetik": "work", "celingukan": "look_around",
    "berlari": "run", "lari": "run", "melompat": "jump", "meloncat": "jump", "menendang": "kick", "menari": "dance", "berjoget": "dance",
    "peregangan": "stretch", "jongkok": "squat", "merapal": "magic",
}
PLACES = {  # word -> allowed settings
    "pasar": {"market"}, "jalan raya": {"road", "city"}, "kota": {"city", "road"}, "mall": {"mall"},
    "sekolah": {"school", "kelas"}, "kantor": {"office"}, "pelabuhan": {"harbor", "harbor_busy"}, "dermaga": {"harbor", "harbor_busy"},
    "pantai": {"seaside", "harbor"}, "laut": {"seaside", "harbor", "harbor_busy", "bawah_laut"}, "warung": {"warung", "road", "dense_village"},
    "sawah": {"field"}, "kebun": {"field"}, "gang": {"dense_village"}, "kampung": {"village", "dense_village", "house_front"},
    "hutan": {"hutan"}, "sungai": {"sungai"}, "candi": {"candi"}, "istana": {"istana"}, "piramida": {"piramida"}, "gurun": {"piramida"},
    "luar angkasa": {"space"}, "angkasa": {"space"}, "bawah laut": {"bawah_laut"}, "dasar laut": {"bawah_laut"},
    "kamar": {"kamar_anak", "room"}, "dapur": {"dapur"},
    "kelas": {"kelas"}, "ruang kelas": {"kelas"}, "papan tulis": {"kelas"}, "bangku": {"kelas", "school", "warung"},
}
CARRY = {"karung", "keranjang", "kotak", "ember"}


def _objs_in(text, objs):
    """Story objects (cast.__objects) named in a text: id list, by their words (kata) or name."""
    out = []
    for oid, d in (objs or {}).items():
        words = [w for w in (d.get("kata") or []) + [d.get("nama") or ""] if w and len(w) >= 3]
        if any(re.search(r"\b" + re.escape(w.lower()) + r"\b", text) for w in words):
            out.append(oid)
    return out


def _obj_words(b, objs):
    """Words of the story objects named in this beat (so 'sepeda' ridden as a vehicle is not also a hand prop)."""
    out = set()
    for oid in _objs_in(_text(b), objs):
        for w in (objs[oid].get("kata") or []) + [objs[oid].get("nama") or ""]:
            out |= set(_words(w))
    return out


def _obj_shown(shot, oid):
    chars = shot.get("characters") or []
    return (any(o.get("id") == oid for o in shot.get("objects") or [])
            or any(c.get("naik") == oid or f"obj:{oid}" in (c.get("prop"), c.get("prop2")) for c in chars))


def show_objects(beats, objs):
    """Every story object the script names is on screen in that scene: small ones in a hand, the rest in the scene."""
    for b in beats:
        sh = b["shot"]
        for oid in _objs_in(_text(b), objs):
            if _obj_shown(sh, oid):
                continue
            chars = sh.get("characters") or []
            free = next((c for c in chars if c.get("prop", "none") in ("none", None, "")), None)
            if objs[oid].get("skala") == "kecil" and objs[oid].get("model", "custom") == "custom" and free:
                free["prop"] = f"obj:{oid}"
            else:
                sh.setdefault("objects", []).append({"id": oid})
    return beats


def _words(text):
    return re.findall(r"[a-z]+", text.lower())


def _text(b):
    return (b.get("narasi", "") + " " + (b.get("dialog") or {}).get("text", "")).lower()


def _main_char(b):
    chars = b["shot"].get("characters") or []
    return chars[0] if chars else None


def _owner(beats, prop):
    """Who uses the object: the person named where it is pushed/carried, else where it is mentioned, else the most seen."""
    verbs = {"mendorong", "membawa", "memikul", "mengayuh", "menuntun", "memegang"}
    for need_verb in (True, False):
        for b in beats:
            ws = set(_words(_text(b)))
            if not any(PROPS.get(w) == prop for w in ws) or (need_verb and not ws & verbs):
                continue
            named = [c["id"] for c in b["shot"].get("characters") or [] if c["id"].lower() in ws]
            if named:
                return named[0]
    counts = {}
    for b in beats:
        for c in b["shot"].get("characters") or []:
            counts[c["id"]] = counts.get(c["id"], 0) + 1
    return max(counts, key=counts.get) if counts else None


def _places(t):
    return [(w, ok) for w, ok in PLACES.items()
            if re.search(r"\b" + w + r"\b", t) and not re.search(r"\b(dari|ke|menuju)\s+" + w + r"\b", t)]


HAND = {"karung", "keranjang", "ember", "tas", "buku", "payung", "handphone", "kotak", "tongkat"}


def clean(beats):
    """Repair broken scene data from the writer: a character listed twice in one scene, or a position that is not
    a real number (the renderer cannot read -Infinity/NaN, and one bad scene stopped all posting for 4 days)."""
    import math
    for b in beats:
        sh = b["shot"]; seen = {}
        for c in sh.get("characters") or []:
            if c["id"] in seen:
                first = seen[c["id"]]
                if first.get("prop", "none") in ("none", "", None) and c.get("prop"):
                    first["prop"] = c["prop"]
                continue
            for k in ("x", "to_x", "z", "facing"):
                if k in c and not (isinstance(c[k], (int, float)) and math.isfinite(c[k])):
                    del c[k]
            seen[c["id"]] = c
        sh["characters"] = list(seen.values())


def fix(beats, judul="", objs=None):
    clean(beats)
    show_objects(beats, objs)
    core = {PROPS[w] for w in _words(judul) if w in PROPS}
    owners = {p: _owner(beats, p) for p in core}
    for b in beats:
        t = _text(b); ws = set(_words(t)) - _obj_words(b, objs); chars = b["shot"].get("characters") or []
        props = [PROPS[w] for w in ws if w in PROPS]
        c = None
        for p in props + list(core):
            c = next((x for x in chars if x["id"] == owners.get(p)), None)
            if c:
                break
        c = c or _main_char(b)
        if not c:
            continue
        if not props and core and b["shot"].get("setting") not in ("room", "mall", "office"):
            props = [p for p in core if owners.get(p) == c["id"]]   # the title object stays with its owner
        if props and c.get("prop", "none") in ("none", None, ""):
            c["prop"] = props[0]
        acts = [ACTIONS[w] for w in ws if w in ACTIONS]
        if "mendorong" in ws and c.get("prop") in ("gerobak", "sepeda"):
            c["action"] = "walk"
        elif acts and c.get("action", "stand") in ("stand", "talk"):
            c["action"] = acts[0]
        if c.get("action") == "walk" and "to_x" not in c:
            c["x"] = c.get("x", -2.5); c["to_x"] = c["x"] + 4
        if c.get("prop") in CARRY and c.get("action") in ("stand", "talk", "walk") and "mendorong" not in ws:
            c.setdefault("carry_prop", True)
        pl = _places(t)
        if pl and b["shot"].get("setting") != "khusus" and not any(b["shot"].get("setting") in ok for _, ok in pl):
            b["shot"]["setting"] = sorted(pl[0][1])[0]
        # a second object in the same scene: other person holds it, or the same person's free hand
        for extra in props[1:]:
            if any(x.get("prop") == extra or x.get("prop2") == extra for x in chars):
                continue
            free = next((x for x in chars if x.get("prop", "none") in ("none", None, "")), None)
            if free:
                free["prop"] = extra
            elif extra in HAND:
                c["prop2"] = extra
    return beats


HONOR = r"(?:Pak|Bu|Wak|Mbak|Mas|Kak|Mbah|Paman|Bibi|Om|Tante|Nenek|Kakek|Bang|Ustaz|Bapak|Ibu|Mak|Abah|Teh|Kang|Uda|Uni|Bli|Cak|Ning)"


def name_problems(beats, judul="", cast_ids=()):
    """Same person must keep one name (no Karli/Kardi/Karbi): a name that is a near-miss of a cast name is a typo."""
    import difflib
    known = {c.lower() for c in cast_ids if not c.startswith("__")}
    texts = [judul] + [b.get("narasi", "") + " " + (b.get("dialog") or {}).get("text", "") for b in beats]
    seen = set()
    for t in texts:
        seen |= {m.lower() for m in re.findall(HONOR + r"\s+([A-Z][a-z]{2,})", t or "")}
        seen |= {w.lower() for w in re.findall(r"\b([A-Z][a-z]{2,})\b", t or "")}
    out = []
    for n in sorted(seen - known):
        for k in known:
            if len(k) >= 3 and n not in k and k not in n and difflib.SequenceMatcher(None, n, k).ratio() >= 0.75:
                out.append(f"nama tidak konsisten: '{n.title()}' mirip tokoh '{k.title()}'")
    return out


def inserts(beats, judul="", most=3, objs=None):
    """Close-up 'insert' shots of the key objects (like the reference videos): the first time an object is
    named, show it big. At most `most` per video, never back to back, never on a dialogue beat."""
    have = sum(1 for b in beats if b["shot"].get("camera", {}).get("shot") == "insert")
    shown, last = set(), -9
    for i, b in enumerate(beats):
        if have >= most:
            break
        if i == 0 or b.get("dialog") or i - last < 3:
            continue
        ws = set(_words(_text(b)))
        done = False
        for oid in _objs_in(_text(b), objs):   # story objects first: they are what the video is about
            if oid in shown or (objs[oid].get("skala") == "raksasa" and not objs[oid].get("model")):
                continue
            sh = b["shot"]
            holder = next((c for c in sh.get("characters") or [] if f"obj:{oid}" in (c.get("prop"), c.get("prop2"))), None)
            if holder:
                sh["camera"] = {"shot": "insert", "move": "push_in", "target": holder["id"], "prop": f"obj:{oid}"}
            elif any(o.get("id") == oid for o in sh.get("objects") or []):
                sh["camera"] = {"shot": "insert", "move": "push_in", "target": f"obj:{oid}"}
            else:
                continue
            shown.add(oid); last = i; have += 1; done = True
            break
        if done:
            continue
        for w in ws:
            p = PROPS.get(w)
            if not p or p in shown or p == "tongkat":
                continue
            c = next((x for x in b["shot"].get("characters") or [] if p in (x.get("prop"), x.get("prop2"))), None)
            if c:
                b["shot"]["camera"] = {"shot": "insert", "move": "push_in", "target": c["id"], "prop": p}
                shown.add(p); last = i; have += 1
                break


def fix_names(beats, judul="", cast_ids=()):
    """Replace near-miss spellings of a cast name with the real one, in narration and dialogue."""
    for msg in name_problems(beats, judul, cast_ids):
        bad, good = re.findall(r"'([^']+)'", msg)[:2]
        pat = re.compile(r"\b" + re.escape(bad) + r"\b")
        for b in beats:
            b["narasi"] = pat.sub(good, b.get("narasi", ""))
            if b.get("dialog"):
                b["dialog"]["text"] = pat.sub(good, b["dialog"].get("text", ""))


def problems(beats, judul="", cast_ids=(), objs=None, wajib=None):
    from . import audit
    out = name_problems(beats, judul, cast_ids)
    out += audit.problems(beats, wajib)
    shown = set()
    for i, b in enumerate(beats, 1):
        t = _text(b); ws = set(_words(t))
        for oid in _objs_in(t, objs):
            if not _obj_shown(b["shot"], oid):
                out.append(f"adegan {i}: '{objs[oid].get('nama', oid)}' disebut tapi tidak tampil")
        ws -= _obj_words(b, objs)
        chars = b["shot"].get("characters") or []
        have_props = {c.get("prop") for c in chars} | {c.get("prop2") for c in chars}
        shown |= have_props
        for w in ws:
            if w in PROPS and PROPS[w] not in have_props:
                out.append(f"adegan {i}: '{w}' disebut tapi tidak tampil")
        if "mendorong" in ws and not any(c.get("action") == "walk" and c.get("prop") in ("gerobak", "sepeda") for c in chars):
            out.append(f"adegan {i}: 'mendorong' tidak terlihat")
        pl = _places(t)
        if pl and b["shot"].get("setting") != "khusus" and not any(b["shot"].get("setting") in ok for _, ok in pl):
            out.append(f"adegan {i}: tempat '{pl[0][0]}' tidak sesuai latar")
    core = {PROPS[w] for w in _words(judul) if w in PROPS}
    for p in core:
        n = sum(1 for b in beats if any(c.get("prop") == p for c in b["shot"].get("characters") or []))
        if n < len(beats) / 2:
            out.append(f"'{p}' (inti cerita) hanya tampil di {n} dari {len(beats)} adegan")
    return out
