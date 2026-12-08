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


FORMAT_TAGS = {   # hashtags/keywords people actually search for, per kind of video
    "edukasi": ["#FaktaUnik", "#Edukasi", "#BelajarSeru"],
    "lucu": ["#CeritaLucu", "#Komedi", "#Ngakak"],
    "inspiratif": ["#KisahInspiratif", "#CeritaHaru", "#PesanMoral"],
    "kejutan": ["#PlotTwist", "#CeritaSeru", "#Misteri"],
}


def youtube(item) -> dict:
    label = f" | Part {item['part']}/{item['parts']}" if item["parts"] > 1 else ""
    title = (item["judul_youtube"][: 60 - len(label) - 8] + label).strip() + " #Shorts"
    ftags = FORMAT_TAGS.get(item.get("format_konten"), ["#CeritaSeru"])
    tags = list(dict.fromkeys([_tag(t) for t in item["tags"][:4]] + ftags))[:6]
    lines = [
        item["hook"],
        item["konteks"],
        "",
        f"💬 {item['pertanyaan_komentar']} Tulis jawabanmu di komentar!",
        "🔔 Subscribe Mbah Dongeng: cerita seru, lucu, dan penuh pelajaran, 2 video baru setiap hari.",
    ]
    nxt = _next_line(item)
    if nxt:
        lines.append(nxt)
    lines += ["", AI_NOTE, "", " ".join(["#Shorts"] + tags + ["#MbahDongeng", "#AnimasiIndonesia"])]
    words = [t.lstrip("#") for t in ftags]
    return {
        "title": title[:100],
        "description": "\n".join(lines),
        "tags": list(dict.fromkeys(item["tags"][:5] + words + ["animasi indonesia", "cerita animasi", "Mbah Dongeng"]))[:15],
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
    tags = ["#MbahDongeng"] + FORMAT_TAGS.get(item.get("format_konten"), ["#CeritaSeru"])[:2] + [_tag(t) for t in item["tags"][:2]]
    lines = [
        f"{(item.get('judul_youtube') or item['hook'])}{_part_label(item)}",
        item["hook"],
        item["konteks"],
    ]
    if item["part"] == item["parts"]:
        lines.append(f"Pesan moral: {item['moral']}")
    lines += [
        "",
        f"💬 {item['pertanyaan_komentar']}",
        "👍 Ikuti Mbah Dongeng: cerita seru, lucu, dan penuh pelajaran setiap hari.",
    ]
    nxt = _next_line(item)
    if nxt:
        lines.append(nxt)
    lines += ["", AI_NOTE, "", " ".join(dict.fromkeys(tags[:5]))]
    return "\n".join(lines)


def komentar(item) -> str:
    """First comment from the channel (Jo: get people talking): Mbah asks the question, and points to the next part."""
    lines = [f"Mbah mau tanya nih: {item['pertanyaan_komentar']}", "Jawab di bawah ya, cukup satu kata, nanti Mbah balas 👇"]
    if item["parts"] > 1 and item["part"] < item["parts"]:
        lines.append(f"Part {item['part'] + 1} tayang besok! Subscribe dan nyalakan 🔔 biar nggak ketinggalan.")
    else:
        lines.append("Cerita baru tiap hari jam 11 siang dan 7 malam. Subscribe biar nggak ketinggalan 🔔")
    return "\n".join(lines)
