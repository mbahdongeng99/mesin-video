"""Build per-platform captions from a queue item."""
import re


def _tag(word: str) -> str:
    return "#" + re.sub(r"[^0-9A-Za-z]", "", word.title().replace(" ", ""))


def _part_label(item) -> str:
    return f" (Part {item['part']}/{item['parts']})" if item["parts"] > 1 else ""


def _next_line(item) -> str:
    if item["parts"] > 1 and item["part"] < item["parts"]:
        return f"Part {item['part'] + 1} tayang besok, jangan sampai ketinggalan!"
    return ""


AI_NOTE = "Cerita fiksi. Naskah dan suara narator dibuat dengan bantuan AI."


def youtube(item) -> dict:
    label = f" | Part {item['part']}/{item['parts']}" if item["parts"] > 1 else ""
    title = (item["judul_youtube"][: 60 - len(label) - 8] + label).strip() + " #Shorts"
    tags = [_tag(t) for t in item["tags"][:4]]
    lines = [
        item["hook"],
        item["konteks"],
        "",
        f"💬 {item['pertanyaan_komentar']} Tulis di komentar ya!",
        "🔔 Subscribe Mbah Dongeng untuk cerita rakyat Nusantara setiap hari.",
    ]
    nxt = _next_line(item)
    if nxt:
        lines.append(nxt)
    lines += ["", AI_NOTE, "", " ".join(["#Shorts"] + tags + ["#MbahDongeng"])]
    return {
        "title": title[:100],
        "description": "\n".join(lines),
        "tags": item["tags"][:5] + ["cerita rakyat", "dongeng nusantara", "Mbah Dongeng"],
    }


def instagram(item) -> str:
    base = [_tag(t) for t in item["tags"][:3]]
    tags = ["#mbahdongeng", "#ceritarakyat", "#ceritanusantara"] + base + ["#reelsindonesia"]
    lines = [
        f"{item['hook']}{_part_label(item)}",
        item["konteks"],
        "",
        f"💬 {item['pertanyaan_komentar']}",
        "👴 Follow @mbahdongeng biar nggak ketinggalan cerita berikutnya.",
    ]
    nxt = _next_line(item)
    if nxt:
        lines.append(nxt)
    lines += ["", AI_NOTE, "", " ".join(dict.fromkeys(tags[:8]))]
    return "\n".join(lines)


def facebook(item) -> str:
    tags = ["#MbahDongeng", "#CeritaRakyat"] + [_tag(t) for t in item["tags"][:2]]
    lines = [
        f"{item['hook']}{_part_label(item)}",
        item["konteks"],
    ]
    if item["part"] == item["parts"]:
        lines.append(f"Pesan moral: {item['moral']}")
    lines += [
        "",
        f"💬 {item['pertanyaan_komentar']}",
        "👍 Ikuti halaman Mbah Dongeng untuk cerita rakyat setiap hari.",
    ]
    nxt = _next_line(item)
    if nxt:
        lines.append(nxt)
    lines += ["", AI_NOTE, "", " ".join(dict.fromkeys(tags[:5]))]
    return "\n".join(lines)
