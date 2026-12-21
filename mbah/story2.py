"""Original inspirational stories with a moral, written as animated beats for the 3D studio."""
import re

from . import cek_naskah, gemini
from .common import items, now_wib, save_item, spend

SETTINGS = ["village", "house_front", "under_window", "seaside", "harbor", "harbor_busy", "field", "room",
            "dense_village", "road", "city", "market", "mall", "school", "office", "warung", "space",
            "hutan", "sungai", "candi", "piramida", "istana", "bawah_laut", "kamar_anak", "dapur", "kelas", "khusus"]
TIMES = ["day", "dusk", "night"]
WEATHER = ["clear", "rain"]
EXPR = ["neutral", "happy", "laugh", "sad", "crying", "worried", "nervous", "angry", "surprised", "shy", "calm", "determined", "sleep"]
ACTIONS = ["stand", "talk", "walk", "sit", "cry", "point", "hug", "grip_stick", "wave", "look_around", "phone", "carry", "pick_up", "work",
           "run", "jump", "kick", "dance", "stretch", "jumping_jack", "squat", "magic"]
SHOTS = ["wide", "medium", "close", "extreme_close"]
MOVES = ["push_in", "pull_out", "pan", "orbit", "static", "dolly", "crane", "follow"]
HAIR = ["short", "side_part", "spiky", "curly", "afro", "mohawk", "bun", "long", "wavy", "bob", "ponytail", "pigtails", "braid",
        "bald_sides", "none"]
HATS = ["none", "caping", "peci", "blangkon", "kerudung", "topi", "helm", "helm_proyek", "topi_polisi", "topi_koki", "topi_perawat",
        "helm_astronot", "helm_pemadam", "baret", "mahkota", "sorban", "iket", "topi_ultah"]
AGES = ["balita", "child", "teen", "adult", "old"]
OUTFITS = ["none", "seragam_sd", "seragam_smp", "seragam_sma", "dokter", "perawat", "ilmuwan", "polisi", "satpam", "koki",
           "pekerja_proyek", "ojol", "kantor", "astronot", "nelayan", "petani", "pedagang", "guru", "atlet", "pilot", "pramugari",
           "pemadam", "tentara", "montir", "santri", "pemain_bola", "pengusaha", "petugas_kebersihan", "tukang_kayu", "raja", "ratu",
           "pendekar", "pahlawan_super", "penyelam"]
VEHICLES = ["mobil", "taksi", "mobil_polisi", "ambulans", "angkot", "bus", "truk", "pemadam", "motor", "sepeda", "becak", "bajaj",
            "delman", "perahu", "kapal", "kereta", "pesawat", "helikopter", "roket", "traktor", "globe", "peta", "papan_tulis"]
SPECIES = ["manusia", "kucing", "anjing", "kancil", "kelinci", "tikus", "monyet", "beruang", "harimau", "gajah", "sapi", "kambing",
           "ayam", "burung", "bebek", "kura_kura", "buaya", "katak", "ikan", "hantu", "genderuwo", "raksasa", "jin", "peri",
           "lebah", "semut", "kupu_kupu", "gurita", "kepiting", "hiu", "kuda_nil", "kuda", "dinosaurus", "boneka", "robot_mainan", "pensil"]
PART = {"type": "object", "properties": {"s": {"type": "string", "enum": ["box", "sphere", "cylinder", "cone", "torus", "capsule"]},
        "d": {"type": "array", "items": {"type": "number"}}, "p": {"type": "array", "items": {"type": "number"}},
        "r": {"type": "array", "items": {"type": "number"}}, "c": {"type": "string", "description": "hex"}, "glow": {"type": "boolean"}},
        "required": ["s", "d", "c"]}
SHAPES = ["box", "sphere", "cylinder", "cone", "torus", "capsule"]
NUMS = {"type": "array", "items": {"type": "number"}}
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
            "species": E(SPECIES), "outfit": E(OUTFITS),
            "tambahan": {"type": "array", "description": "bagian tambahan bebas untuk tokoh unik (0-8)", "items": {**PART, "properties": {
                **PART["properties"], "on": E(["kepala", "badan", "tangan"])}}}, "build": E(["biasa", "kurus", "gemuk"]), "glasses": {"type": "boolean"}, "skirt": {"type": "boolean"},
        }, "required": ["id", "nama", "age", "gender", "hair", "hat", "skin", "shirt", "pants"]}},
        "objects": {"type": "array", "minItems": 1, "items": {"type": "object", "properties": {
            "id": S(description="huruf kecil tanpa spasi"), "nama": S(),
            "kata": {"type": "array", "items": S(), "description": "kata di naskah yang menyebut benda ini, huruf kecil"},
            "model": E(VEHICLES + ["custom"]), "warna": S(description="hex, untuk kendaraan"),
            "skala": E(["kecil", "sedang", "besar", "raksasa"]), "posisi": E(["tanah", "langit"]), "gerak": E(["diam", "putar", "melayang", "denyut", "goyang", "maju", "terbang"]),
            "parts": {"type": "array", "items": {"type": "object", "properties": {
                "s": E(SHAPES), "d": NUMS, "p": NUMS, "r": NUMS, "c": S(description="hex"), "glow": {"type": "boolean"}},
                "required": ["s", "d", "c"]}},
        }, "required": ["id", "nama", "kata", "model", "skala"]}},
        "latar": {"type": "array", "items": {"type": "object", "properties": {
            "id": S(description="huruf kecil tanpa spasi"), "nama": S(), "dalam_ruangan": {"type": "boolean"},
            "langit": S(description="hex"), "tanah": S(description="hex"), "dinding": S(description="hex, jika dalam ruangan"),
            "benda": {"type": "array", "items": S(), "description": "id benda cerita yang disebar sebagai pemandangan"},
            "jumlah": {"type": "number"}}, "required": ["id", "nama", "langit", "tanah"]}},
        "parts": {"type": "array", "items": {"type": "object", "properties": {
            "hook": S(), "konteks": S(), "pertanyaan_komentar": S(), "judul_youtube": S(),
            "thumb_teks": {"type": "array", "items": S(), "description": "2-3 baris teks besar thumbnail, total maksimal 7 kata"},
            "thumb_label": S(description="label merah 1-3 kata, mis. APA JADINYA?, KOK BISA?, TERNYATA..."),
            "tags": {"type": "array", "items": S()},
            "beats": {"type": "array", "items": {"type": "object", "properties": {
                "narasi": S(), "suasana": S(description="arahan suara narator untuk kalimat ini"),
                "setting": E(SETTINGS), "time": E(TIMES), "weather": E(WEATHER),
                "characters": {"type": "array", "items": {"type": "object", "properties": {
                    "id": S(), "expression": E(EXPR), "action": E(ACTIONS),
                    "x": {"type": "number"}, "to_x": {"type": "number"}, "facing": {"type": "number"}, "prop": E(PROPS),
                    "pegang": S(description="id benda cerita (skala kecil) yang dipegang, atau kosong"),
                    "naik": S(description="id kendaraan yang dinaiki/dikendarai, atau kosong"),
                    "efek": E(["none", "sihir", "cahaya", "api", "es"])},
                    "required": ["id", "expression", "action"]}},
                "objek": {"type": "array", "items": S(), "description": "id benda cerita yang tampil di adegan ini"},
                "latar_id": S(description="id latar khusus jika setting = khusus, atau kosong"),
                "camera_shot": E(SHOTS), "camera_move": E(MOVES), "camera_target": S(description="id tokoh atau kosong"),
                "dialog_tokoh": S(description="id tokoh yang bicara di beat ini, atau kosong"),
                "dialog_ucapan": S(description="kalimat yang diucapkan tokoh itu sendiri (tanpa tanda kutip), atau kosong"),
                "dialog_gaya": S(description="cara bicara, mis. 'marah', 'menangis', 'berbisik', 'senang'"),
            }, "required": ["narasi", "suasana", "setting", "time", "weather", "characters", "camera_shot", "camera_move"]}},
        }, "required": ["hook", "konteks", "pertanyaan_komentar", "judul_youtube", "thumb_teks", "thumb_label", "tags", "beats"]}},
    },
    "required": ["judul", "moral", "genre", "cast", "objects", "parts"],
}


FORMATS = {   # Jo: topics are free; rotate so the channel isn't only parent-and-child drama
    "edukasi": """FORMAT: VIDEO EDUKASI berbentuk cerita (bukan ceramah). Seorang tokoh penasaran bertanya "kenapa ..." tentang hal
sehari-hari, tokoh lain (tukang, guru, nelayan, dokter, kakek, teman yang pintar) menjelaskan sambil menunjukkan di tempat aslinya.
Contoh jenis topik: kenapa nasi basi lebih cepat di musim hujan, kenapa nelayan melaut malam hari, kenapa laut asin,
kenapa harus cuci tangan, kenapa daun berubah warna, kenapa motor tidak boleh panas lama, kenapa pasar pagi lebih murah.
Benda yang tidak ada di daftar prop boleh dibuat sendiri sebagai BENDA CERITA (lihat aturan objects). Fakta harus BENAR dan sederhana. Buka dengan pertanyaan pemancing dalam 3 detik,
tutup dengan rangkuman 1 kalimat + ajakan.""",
    "lucu": """FORMAT: CERITA LUCU MASA KECIL / KEHIDUPAN SEHARI-HARI. Kejadian kocak yang relate (salah paham, ketahuan bolos,
lomba 17-an, main layangan, disuruh ibu ke warung lalu lupa pesanan, dll). Tokoh: anak-anak, teman sekelas, tetangga, guru,
penjual. Humor ringan dan sopan, ada kejutan lucu di akhir, boleh tetap ada pelajaran kecil. Buka dengan momen paling
kocak (in medias res) lalu "Semua ini berawal..." """,
    "inspiratif": """FORMAT: CERITA INSPIRATIF yang dramatis dan menyentuh dengan pesan moral kuat. Tokoh BERAGAM, bukan selalu
orang tua dan anak: sahabat, tetangga, rekan kerja, guru dan murid, kakak-adik, pedagang dan pembeli, orang asing.
Tema: kejujuran, kesabaran, balas budi, penyesalan, kerja keras, persahabatan, rezeki tak terduga. Buka dengan momen
paling tegang (in medias res) lalu "Semua ini berawal..." dan mundur ke awal.""",
    "kejutan": """FORMAT: CERITA DENGAN PLOT TWIST di akhir (salah sangka, identitas tersembunyi, niat baik yang disalahpahami).
Tokoh beragam (anak muda, ibu-ibu, pekerja kota, pedagang, siswa). Bangun rasa penasaran, twist yang masuk akal dan
menghangatkan hati.""",
}


def pick_format(recent_formats: list[str]) -> str:
    """The format used least in the last 6 videos (ties: the one not used for longest)."""
    last = recent_formats[-6:]
    return min(FORMATS, key=lambda f: (last.count(f), max([i for i, x in enumerate(last) if x == f] or [-1])))


SENSITIF = """TOPIK SENSITIF (kesehatan, mental, keuangan, zat berbahaya): fakta harus benar menurut pengetahuan umum yang
diterima ahli, bahasa aman untuk semua umur, beri saran umum saja, tidak menyebut merek/produk, tidak menyarankan membeli
investasi tertentu, dan sarankan menghubungi tenaga ahli (dokter, psikolog, konselor keuangan) bila perlu."""


def pick_topic(done: list[dict]):
    """Jo's topic bank (topics.yaml): the active topic used least, preferring a format different from the last video."""
    import yaml
    from .common import ROOT
    f = ROOT / "topics.yaml"
    if not f.exists():
        return None
    bank = [t for t in yaml.safe_load(f.read_text()) if t.get("status") == "aktif"]
    used = {}
    for i in done:
        if i.get("topik_no"):
            used[i["topik_no"]] = used.get(i["topik_no"], 0) + 1
    last_fmt = next((i.get("format_konten") for i in reversed(done) if i.get("format_konten")), None)
    last_seen = {i.get("topik_no"): k for k, i in enumerate(done) if i.get("topik_no")}
    return min(bank, key=lambda t: (used.get(t["no"], 0), t["format"] == last_fmt, last_seen.get(t["no"], -1), (t["no"] * 37) % 101))


def strategi() -> str:
    """Weekly strategy from the analytics review (strategi.md, updated by Claude every Monday)."""
    from .common import ROOT
    f = ROOT / "strategi.md"
    if not f.exists():
        return ""
    body = f.read_text().split("\n---\n", 1)[-1].strip()
    return ("\nSTRATEGI MINGGU INI dari evaluasi data penonton (WAJIB diikuti, mengalahkan contoh di atas bila bertentangan):\n"
            + body + "\n") if body else ""


def variasi(done: list[dict]) -> str:
    """Repetition guard from the last videos: title openings and the settings that keep coming back."""
    from collections import Counter
    last = [i for i in done if i.get("beats")][-6:]
    titles = [i.get("judul_youtube") or i.get("judul") or "" for i in done][-10:]
    first = Counter(t.split()[0].lower() for t in titles if t.split())
    sets = Counter(b["shot"]["setting"] for i in last for b in i["beats"])
    top = [k for k, _ in sets.most_common(5)]
    out = ["VARIASI (penonton bosan kalau mirip video sebelumnya):",
           "- 10 judul terakhir: " + " | ".join(titles),
           "- Judul baru JANGAN diawali kata " + ", ".join(f'"{w}"' for w, n in first.items() if n >= 2) +
           " dan jangan berpola sama dengan judul-judul itu." if any(n >= 2 for n in first.values()) else "",
           f"- Latar yang terlalu sering dipakai 6 video terakhir: {', '.join(top)}. Latar UTAMA cerita ini harus tempat lain "
           "(pilih dari daftar yang jarang dipakai, atau buat latar khusus yang unik untuk cerita ini), dan minimal 3 tempat berbeda."]
    return "\n".join(x for x in out if x) + "\n"


CERITA = """CERITA YANG BIKIN PENASARAN (wajib, juga untuk edukasi):
- Tokoh utama punya TUJUAN jelas dan taruhan nyata (apa yang hilang/rusak/memalukan kalau gagal), disebut di 10 detik pertama.
- Buka dengan MISTERI atau MASALAH yang sedang terjadi; jawabannya ditahan sampai 20 persen terakhir (open loop).
- Hambatan makin berat: minimal 2 kali rencana tokoh gagal atau ada kejutan sebelum berhasil. Jangan langsung dijelaskan orang pintar.
- Edukasi bukan ceramah: faktanya ditemukan tokoh lewat percobaan/kejadian di layar, bukan dijelaskan panjang oleh guru/mandor.
- Akhir ada twist kecil atau balasan lucu/haru yang tidak tertebak. Tidak ada adegan yang hanya "menjelaskan" lebih dari 2 beat berturut-turut.
"""


def prompt(recent: list[str], fmt: str = "inspiratif", topic: dict | None = None, done: list[dict] | None = None) -> str:
    avoid = "\n".join(f"- {t}" for t in recent) or "- (belum ada)"
    return f"""Kamu penulis video pendek viral untuk akun "Mbah Dongeng" (YouTube Shorts, Reels).
Buat SATU naskah ORISINAL (bukan dongeng terkenal). Latar Indonesia sehari-hari (desa, kota, pasar, sekolah, pelabuhan,
perantauan). Tokoh BERAGAM usia, gender, dan profesi; jangan selalu bapak/ibu tua dan anaknya.
{FORMATS[fmt]}
{f"TOPIK WAJIB video ini: {topic['topik']}." + (f" Arahan: {topic['catatan']}." if topic.get('catatan') else "") + " Kemas topik ini jadi cerita bergaya Mbah Dongeng dengan tokoh beragam. Peragakan dengan tempat dan orang yang tersedia; benda khusus yang dibutuhkan topik (organ tubuh, gunung api, planet, dinosaurus, robot, makanan, bola, kendaraan, dll) dibuat sebagai BENDA CERITA." if topic else ""}
{SENSITIF if topic and "SENSITIF" in (topic.get("catatan") or "") else ""}
Jangan mirip judul/tema yang sudah dipakai:
{avoid}
{variasi(done or [])}
{CERITA}
GAYA NARASI (narator bercerita dengan suara normal dan santai, seperti orang bercerita ke teman):
- Pembuka harus bikin penasaran dalam 3 detik (ikuti arahan FORMAT di atas).
- Kalimat pendek, berirama, mudah diikuti. Boleh pengulangan untuk efek ("deras, deras, deras").
- Ada DUA jenis suara: narator, dan suara tokoh sendiri. Ucapan tokoh JANGAN ditulis di narasi; tulis di dialog_tokoh + dialog_ucapan (diucapkan tokoh itu dengan suaranya sendiri, setelah narasi beat itu). Narasi boleh mengantar ("Pak Kasim menatap anaknya.") lalu tokoh bicara.
- Dialog hanya dari MAKSIMAL 2 tokoh utama per part. Minimal 6 beat per part berisi dialog. Ucapan pendek dan alami, 3-14 kata.
- Bahasa Indonesia sehari-hari yang sopan.

STRUKTUR:
- Durasi tiap part sekitar 2 menit (120-150 detik, tempo bicara wajar). Tiap part 290-320 kata (narasi + dialog; JANGAN kurang dari 280 kata, karena di bawah itu video jadi kurang dari 2 menit; JANGAN lebih dari 330), 16-18 beat, tiap narasi 12-20 kata. Alur lengkap sesuai FORMAT, dengan akhir yang memuaskan.
- 1 part jika cerita muat. Kalau ceritanya panjang atau punya banyak kejadian/misteri, jadikan SERI 2-3 part (sekitar 1 dari 3 cerita),
  karena seri membuat penonton subscribe agar tidak ketinggalan. Maksimal 3 part.
- Part bukan terakhir: akhiri MENGGANTUNG tepat di momen paling penasaran (cliffhanger) + ajakan menunggu part berikutnya.
- Part 2/3: beat pertama rangkuman 1 kalimat.
- Beat terakhir SETIAP part: SATU kalimat ajakan khas Mbah Dongeng yang natural dan hangat, menyebut "Mbah", mis. "Besok Mbah ceritakan yang
  lebih seru, subscribe biar nggak ketinggalan ya!" atau "Lanjutannya besok, jangan sampai ketinggalan, subscribe Mbah Dongeng ya!"
  (variasikan kalimatnya). Part terakhir juga menyebut pesan/pelajaran sebelum ajakan.

SETIAP BEAT = 1-2 kalimat narasi + 1 adegan animasi:
- suasana: arahan nada narator yang ringan, mis. "tegang", "hangat", "sedih", "lega". Tempo tetap normal, jangan diperlambat.
- setting/time/weather sesuai cerita. Pilih tempat yang hidup dan ramai, sesuaikan naskah, dan VARIASIKAN (minimal 3 tempat berbeda per part):
  dense_village = pemukiman padat/gang kampung kota; road = jalan raya dengan motor, angkot, dan deretan toko; city = jalan kota besar dengan gedung tinggi;
  market = pasar tradisional; warung = warung kelontong dengan rak toples; mall = di dalam mall; school = halaman sekolah; office = kantor; harbor_busy = pelabuhan ramai;
  village = kampung desa; house_front = depan rumah bambu; under_window = di luar rumah dekat jendela menyala; room = di dalam rumah; seaside = pantai; field = kebun/sawah.
  hutan = hutan lebat; sungai = tepi sungai; candi = candi batu kuno; piramida = gurun dengan piramida; istana = aula istana kerajaan; space = luar angkasa;
  bawah_laut = dasar laut dengan karang dan ikan; kamar_anak = kamar tidur anak dengan mainan; dapur = dapur rumah (kulkas, kompor, mesin cuci); kelas = ruang kelas (papan tulis, meja guru, murid duduk di bangku); school = halaman sekolah di luar gedung.
  TEMPAT LAIN yang tidak ada di daftar (gua, kutub es, padang bunga, laboratorium, negeri permen, zaman purba, kota masa depan, dll): buat di
  "latar" (id, nama, warna langit dan tanah, dinding jika dalam ruangan, benda = id benda cerita untuk pemandangan, mis. stalaktit, bongkahan es,
  pohon permen) lalu di beat pakai setting "khusus" + latar_id.
  Latar cerita boleh di desa, kota, atau perantauan. Jangan terus-terusan di kampung sepi.
- characters: 1-3 tokoh dari cast; expression dan action sesuai momen (run berlari, jump melompat, kick menendang bola, dance menari,
  stretch/jumping_jack/squat untuk olahraga, magic merapal sihir). efek: sihir/cahaya/api/es di tangan tokoh untuk cerita fantasi. Buat tokoh HIDUP seperti kehidupan sehari-hari: pakai action yang beragam (walk, carry barang, phone menelepon, work bekerja, pick_up memungut, wave melambai, look_around celingukan, sit duduk), jangan hanya stand. walk: isi x (mulai) dan to_x (akhir), rentang -3..3. Posisi x tokoh lain -2..2 agar tidak bertumpuk. facing derajat (0 = menghadap kamera, 30/-30 = saling menghadap).
- BARANG PENTING WAJIB TAMPIL: benda yang disebut naskah (gerobak, sepeda, karung, keranjang, ember, tas, buku, payung, handphone, kotak, tongkat) harus dipasang di "prop" tokoh yang memakainya di setiap beat terkait. Gerobak/sepeda didorong: pakai action walk + prop gerobak/sepeda. Kalau benda itu judul/inti cerita, tampilkan di sebagian besar beat.
- BENDA CERITA ("objects", 1-5 buah, minimal 1; benda PERTAMA di daftar = benda inti yang dijanjikan judul/hook dan otomatis tampil di detik pertama: mis. robot kardus yang rusak, lem, koin, mainan, surat; WAJIB diisi bila naskah menyebut benda penting di luar daftar prop, mis. gunung berapi mini, botol,
  planet, organ, kuman, bola, kue, kompor): benda penting yang tidak ada di daftar prop. Benda inti topik HARUS ada di sini. Tiap benda: id, nama, kata (semua kata di naskah
  yang menyebutnya, huruf kecil, mis. ["gunung", "gunung berapi"]), skala (kecil = dipegang tangan; sedang = setinggi orang; besar = sebesar
  rumah; raksasa = gunung/planet besar di kejauhan), gerak (putar untuk planet/roda, melayang, denyut untuk jantung/lampu, goyang,
  maju untuk kendaraan yang lewat, terbang untuk roket/pesawat lepas landas, diam). posisi: langit untuk bulan, matahari, planet, pesawat atau
  helikopter yang sedang terbang (di setting selain space); tanah untuk yang lain.
  KENDARAAN dan alat belajar (globe = bola dunia, peta = peta dunia, papan_tulis): pakai model siap pakai ({", ".join(VEHICLES)}) dan warna hex, tanpa parts.
  Benda lain: model "custom" + parts = susunan 3-25 bentuk dasar (s: box [lebar,tinggi,tebal] | sphere [jari2] | cylinder [jari2 atas, jari2 bawah, tinggi] |
  cone [jari2, tinggi] | torus [jari2, tebal] | capsule [jari2, panjang]; p = posisi [x,y,z] dengan y ke atas; r = rotasi derajat [x,y,z];
  c = warna hex cerah; glow true untuk lava/lampu/mata robot). Buat bentuknya jelas dikenali dan berdetail (mis. gunung api = kerucut coklat
  + kawah merah menyala + asap abu-abu bulat; jantung = 2 bola merah + kerucut merah terbalik; bola sepak = bola putih + bola-bola kecil hitam).
  Di tiap beat: "objek" = id benda yang tampil; tokoh yang memegang benda kecil isi "pegang"; tokoh yang naik kendaraan isi "naik".
  Benda yang disebut naskah WAJIB tampil di beat itu.
- camera_move: variasikan seperti film: crane (turun dari atas) atau pan untuk memperkenalkan tempat (JANGAN di beat pertama: beat pertama langsung tokoh dan konfliknya), dolly (kamera bergeser pelan) untuk percakapan, follow saat tokoh berjalan, push_in untuk momen emosional, pull_out untuk penutup.
- camera: kebanyakan wide (seluruh tempat dan tokoh terlihat kecil-sedang di layar, seperti film animasi) dan medium (tokoh terlihat seluruh badan). close HANYA untuk 1-2 momen paling emosional per part. extreme_close maksimal 1 kali. Jangan dua close berturut-turut.

CAST: 2-4 tokoh, beragam (balita, anak, remaja/teen, dewasa muda, orang tua; laki-laki dan perempuan; badan biasa/kurus/gemuk; warna kulit
beragam) dengan tampilan berbeda jelas (warna baju kontras). Warna hex. Pakai "outfit" sesuai profesi/peran di cerita (siswa pakai seragam_sd/smp/sma,
dokter, perawat, polisi, pemadam, pilot, koki, petani, nelayan, ojol, santri, pemain_bola, raja/ratu untuk dongeng kerajaan, pendekar, dll; "none" untuk
baju biasa). Rambut beragam (side_part, spiky, curly, afro, mohawk, bun, long, wavy, bob, ponytail, pigtails, braid); jangan semua "short".
Sebagian tokoh boleh batik=true atau berkacamata (glasses).
TOKOH HEWAN dan MAKHLUK (species, selain "manusia"): untuk fabel, cerita hewan peliharaan, legenda, dan misteri. Hewan berdiri dan bicara
seperti kartun (kancil, buaya, kura_kura, kelinci, kucing, anjing, monyet, gajah, harimau, ayam, dll); skin = warna bulu (boleh kosong).
Serangga dan hewan laut juga ada (lebah, semut, kupu_kupu, gurita, kepiting, hiu, ikan), juga kuda, kuda_nil, dinosaurus lucu, dan mainan
yang hidup (boneka, robot_mainan, pensil). Outfit pahlawan_super dan penyelam tersedia.
TOKOH UNIK yang tidak ada di daftar (alien, unicorn, manusia salju, robot raksasa, dll): pakai species/outfit terdekat lalu tambahkan
"tambahan" = bentuk dasar yang ditempel (on: kepala = relatif ke tengah kepala berjari-jari 0.52, z ke depan; badan = relatif ke telapak kaki,
tinggi badan 2.6; tangan = dipegang). Contoh tanduk unicorn: cone [0.08, 0.4] on kepala p [0, 0.6, 0.3] warna emas glow.
Makhluk legenda/misteri (hantu, genderuwo, raksasa, jin, peri) digambarkan RAMAH dan lucu untuk semua umur: tidak sadis, tidak berdarah,
tidak menakut-nakuti anak; cerita misteri berakhir hangat atau ternyata salah paham. Wanita boleh hat=kerudung. Orang tua: age=old. Siswi boleh skirt=true.
KEMASAN (penentu orang mau menonton, contoh video ramai: "Apa jadinya kalau... TIDAK MAKAN GORENGAN selama 100 hari"):
- Angkat sisi topik yang DEKAT dengan kehidupan semua orang (makanan sehari-hari, sekolah, keluarga, uang jajan, HP, kebiasaan).
- judul_youtube maks 55 karakter, bikin PENASARAN dan jujur sesuai isi (bukan clickbait bohong). Pola yang terbukti: "Apa jadinya kalau...",
  pertanyaan "Kenapa ...?", angka ("100 hari", "3 detik"), kejutan ("Ternyata ..."), konflik emosional. Kata kunci utama di depan.
- thumb_teks: 2-3 baris SANGAT singkat (total maks 7 kata, huruf besar), inti rasa penasaran, mis. ["100 HARI", "TANPA GORENGAN?"].
- thumb_label: 1-3 kata untuk label merah, mis. "APA JADINYA?", "KOK BISA?", "TERNYATA...", "JANGAN DITIRU!".
- HOOK 2 DETIK: narasi beat pertama maksimal 10 kata, langsung momen paling mengejutkan atau pertanyaan yang bikin penasaran; ekspresi tokoh kuat
  (surprised/crying/laugh/angry) dan kamera medium/close.
Caption: hook (pertanyaan pemancing), konteks (1 kalimat), pertanyaan_komentar, tags 3-5 kata kunci yang dicari orang (tanpa #).
{strategi()}"""


def _tidy(beats):
    """Keep the camera wide like the reference: at most 2 close shots, never back to back; dialogue from max 2 speakers."""
    if beats:      # hook: the first beat opens on the characters, never a slow establishing shot (FB data: viewers leave at ~10 s)
        cam0 = beats[0]["shot"]["camera"]
        if cam0.get("move") in ("crane", "pan"):
            cam0["move"] = "push_in"
        if cam0.get("shot") == "wide":
            cam0["shot"] = "medium"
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


def _objects(raw: list[dict]) -> dict:
    """Story objects from the writer, cleaned: built-in vehicles keep only their model; custom ones need parts."""
    out = {}
    for o in raw[:6]:
        oid = re.sub(r"[^a-z0-9_]", "", (o.get("id") or "").lower())
        if not oid:
            continue
        d = {"nama": o.get("nama", oid), "kata": [k.lower().strip() for k in o.get("kata") or [] if k.strip()],
             "skala": o.get("skala", "sedang"), "gerak": o.get("gerak", "diam"), "posisi": o.get("posisi", "tanah")}
        if o.get("model") in VEHICLES:
            d["model"] = o["model"]
            if re.fullmatch(r"#[0-9a-fA-F]{6}", o.get("warna") or ""):
                d["warna"] = o["warna"]
        else:
            parts = [{k: v for k, v in p.items() if k in ("s", "d", "p", "r", "c", "glow")} for p in o.get("parts") or []
                     if p.get("s") in SHAPES and p.get("d")]
            if not parts:
                continue
            d["parts"] = parts[:40]
        out[oid] = d
    return out


def spoken_words(beats) -> int:
    """Words that will be spoken (narration + dialog), raw or stored beat format."""
    n = 0
    for b in beats or []:
        n += len((b.get("narasi") or "").split())
        n += len((b.get("dialog_ucapan") or (b.get("dialog") or {}).get("text") or "").split())
    return n


def min_words(cfg) -> int:
    """About 2.25 spoken words per second (narrator speed 1.05 incl. pauses): 170 words came out at 75 s."""
    return int(cfg.get("min_seconds", 61) * 2.25)


def _text_models(cfg):
    """Main text model first, then the configured backups, then any other text model the key can use
    (ListModels), newest first, so a busy or retired model never stops the day's video."""
    models = [cfg["text_model"]] + list(cfg.get("text_model_fallback") or [])
    try:
        found = []
        for m in gemini._get(f"{gemini.BASE}/models?pageSize=1000").get("models", []):
            name = m.get("name", "").split("/")[-1]
            if ("generateContent" in m.get("supportedGenerationMethods", []) and name.startswith("gemini-")
                    and "flash" in name and not any(k in name for k in ("tts", "image", "audio", "live", "embed", "think", "exp"))):
                found.append(name)
        found.sort(key=lambda n: [int(x) if x.isdigit() else 0 for x in n.replace("gemini-", "").replace("-", ".").split(".")[:2]], reverse=True)
        models += found
    except Exception as e:
        print("Daftar model tidak terbaca:", str(e)[:200])
    out = []
    for m in models:
        if m not in out:
            out.append(m)
    return out


def _gen(cfg, prompt_text, schema):
    """Write with the main text model; when Google says it is busy (503) even after retries, or a backup
    model no longer exists (404), try the next model."""
    models = [cfg["text_model"]]
    n = 0
    while True:
        m = models[n]
        try:
            return gemini.generate_json(m, prompt_text, schema)
        except Exception as e:
            busy = any(k in str(e) for k in ("503", "UNAVAILABLE", "500", "INTERNAL", "504", "429"))
            missing = n > 0 and any(k in str(e) for k in ("404", "NOT_FOUND"))
            if len(models) == 1:
                models = _text_models(cfg)
            if n >= len(models) - 1 or n >= 6 or not (busy or missing):
                raise
            print(f"Model {m} sibuk/tidak ada, coba {models[n + 1]}:", str(e)[:160])
            n += 1


def write_story(cfg) -> list[dict]:
    done = sorted(items(), key=lambda x: x["created"])
    recent = [f"{i.get('judul')}: {i.get('moral', '')}" for i in done][-20:]
    topic = pick_topic(done)
    fmt = topic["format"] if topic and topic["format"] in FORMATS else pick_format([i.get("format_konten", "inspiratif") for i in done])
    print("Format konten:", fmt, "| topik:", topic and topic["topik"])
    min_beats = 12 if cfg.get("min_seconds", 61) >= 120 else 8
    extra, best = "", None
    series = list(dict.fromkeys(i["series"] for i in done if i.get("series")))[-4:]
    if series and all(max(i["parts"] for i in done if i.get("series") == sr) == 1 for sr in series):
        # no series in the last 4 stories: this one is a 2-part series (cliffhanger -> viewers subscribe for part 2)
        extra = ("\n\nWAJIB: cerita ini dibuat SERI 2 PART (parts berisi 2 part, masing-masing lengkap ±2 menit). Part 1 berakhir "
                 "menggantung tepat di momen paling penasaran; ajakan terakhir part 1: \"Part 2 besok, subscribe biar nggak ketinggalan!\"")
    base_extra = extra
    for attempt in range(3):     # the model sometimes stops early: insist on a full-length script
        try:
            data = _gen(cfg, prompt(recent, fmt, topic, done) + extra, SCHEMA)
        except Exception as e:   # the API refusing the bigger schema must not stop the day's video: write without story objects
            if "400" not in str(e) and "INVALID_ARGUMENT" not in str(e):
                raise
            print("Skema benda cerita ditolak, tulis tanpa benda cerita:", str(e)[:300])
            basic = {**SCHEMA, "properties": {k: v for k, v in SCHEMA["properties"].items() if k not in ("objects", "latar")}}
            ci = SCHEMA["properties"]["cast"]["items"]
            basic["properties"]["cast"] = {**SCHEMA["properties"]["cast"], "items": {**ci, "properties": {
                k: v for k, v in ci["properties"].items() if k != "tambahan"}}}
            data = _gen(cfg, prompt(recent, fmt, topic, done) + extra, basic)
        parts = data.get("parts") or []
        has_obj = bool(_objects(data.get("objects") or []))
        if parts and (has_obj or attempt > 0) and all(len(p.get("beats") or []) >= min_beats and spoken_words(p.get("beats")) >= min_words(cfg) for p in parts):
            break
        if parts and not has_obj and attempt == 0:   # ask once for story objects; after that the AI audit builds them
            print("Naskah tanpa benda cerita, ulang")
            extra = base_extra + ("\n\nPERHATIAN: naskah sebelumnya TIDAK punya benda cerita (objects kosong atau tanpa parts). "
                     "Isi objects dengan benda inti cerita (model custom + parts, atau model siap pakai) dan pasang di objek tiap beat terkait.")
            continue
        got = [(len(p.get("beats") or []), spoken_words(p.get("beats"))) for p in parts]
        print("Naskah terlalu pendek, ulang:", got)
        if parts and all(len(p.get("beats") or []) >= min_beats for p in parts):
            short = min(w for _, w in got)
            if best is None or short > best[0]:
                best = (short, data)
        extra = base_extra + (f"\n\nPERHATIAN: naskah sebelumnya terlalu pendek ({', '.join(f'{b} beat, {w} kata' for b, w in got) or 'kosong'}). "
                 f"Tulis ulang LENGKAP: tiap part 16-18 beat dan 290-320 kata narasi + dialog, tiap narasi 12-20 kata. "
                 f"Kembangkan cerita: tambah adegan, detail, dan dialog; jangan dipadatkan.")
    else:   # three tries: keep the longest one if it still makes about 2 minutes (the backup model writes a bit short)
        if best and best[0] >= min_words(cfg) * 0.93:
            print("Pakai naskah terpanjang:", best[0], "kata")
            data = best[1]
        else:
            raise RuntimeError("Naskah selalu terlalu pendek")
    spend(0.01 * cfg.get("price_factor", 1.0), f"naskah {data['judul']}")
    cast = {}
    for c in data["cast"]:
        d = {k: v for k, v in c.items() if v not in ("", None, "none", "biasa", "manusia", False) and k not in ("id", "nama")}
        if c.get("hat") == "kerudung":
            d["hatColor"] = c.get("scarf") or "#c96b8f"
        cast[c["id"]] = d
    objs = _objects(data.get("objects") or [])
    if objs:
        cast["__objects"] = objs
    latar = {}
    for L in (data.get("latar") or [])[:4]:
        lid = re.sub(r"[^a-z0-9_]", "", (L.get("id") or "").lower())
        if lid:
            latar[lid] = {k: v for k, v in L.items() if k in ("nama", "dalam_ruangan", "langit", "tanah", "dinding", "jumlah")}
            latar[lid]["benda"] = [b for b in L.get("benda") or [] if b in objs]
    if latar:
        cast["__latar"] = latar
    for c in cast.values():
        if isinstance(c, dict) and c.get("tambahan"):
            c["tambahan"] = [p for p in c["tambahan"] if isinstance(p, dict) and p.get("s") and p.get("d")][:8]
    stamp = now_wib().strftime("%Y%m%d-%H%M")
    slug = re.sub(r"[^a-z0-9]+", "-", data["judul"].lower()).strip("-")[:30]
    parts = data["parts"][:3]
    made = []
    for idx, p in enumerate(parts, start=1):
        beats = []
        for b in p["beats"][:28]:
            chars = [c for c in b.get("characters", []) if c["id"] in cast and not c["id"].startswith("__")][:3]
            shown = [o for o in b.get("objek") or [] if o in objs]
            for c in chars:
                hold, ride = c.pop("pegang", ""), c.pop("naik", "")
                if c.get("efek") in ("none", "", None):
                    c.pop("efek", None)
                if hold in objs:
                    if c.get("prop", "none") in ("none", "", None):
                        c["prop"] = f"obj:{hold}"
                    else:
                        c["prop2"] = f"obj:{hold}"
                if ride in objs and objs[ride].get("model"):
                    c["naik"] = ride
                    if ride not in shown:
                        shown.append(ride)
            held = {c.get(k) for c in chars for k in ("prop", "prop2")}
            shot = {"setting": b["setting"], "time": b["time"], "weather": b["weather"], "characters": chars,
                    "camera": {"shot": b["camera_shot"], "move": b["camera_move"]}}
            if b["setting"] == "khusus":
                if b.get("latar_id") in latar:
                    shot["latar"] = b["latar_id"]
                else:
                    shot["setting"] = "field"
            shown = [o for o in shown if f"obj:{o}" not in held]
            if shown:
                shot["objects"] = [{"id": o} for o in dict.fromkeys(shown)][:4]
            if b.get("camera_target") in cast:
                shot["camera"]["target"] = b["camera_target"]
            beat = {"narasi": b["narasi"], "suasana": b["suasana"], "shot": shot}
            if b.get("dialog_tokoh") in cast and (b.get("dialog_ucapan") or "").strip():
                beat["dialog"] = {"speaker": b["dialog_tokoh"], "text": b["dialog_ucapan"].strip().strip('"'),
                                  "gaya": b.get("dialog_gaya", "")}
            beats.append(beat)
        if beats and objs:    # visual hook: the core story object is on screen from the first second (data 14 Des)
            inti = next(iter(objs))
            s0 = beats[0]["shot"]
            held0 = {c.get(k) for c in s0["characters"] for k in ("prop", "prop2")}
            if f"obj:{inti}" not in held0 and inti not in [o["id"] for o in s0.get("objects", [])]:
                s0["objects"] = ([{"id": inti}] + s0.get("objects", []))[:4]
        _tidy(beats)
        cek_naskah.fix(beats, data["judul"], objs)
        item = {
            "id": f"{stamp}-{slug}-p{idx}", "series": f"{stamp}-{slug}", "format": "animasi",
            "judul": data["judul"], "genre": data["genre"], "moral": data["moral"], "format_konten": fmt,
            **({"topik_no": topic["no"], "topik": topic["topik"]} if topic else {}),
            "part": idx, "parts": len(parts), "hook": p["hook"], "konteks": p["konteks"],
            "pertanyaan_komentar": p["pertanyaan_komentar"], "judul_youtube": p["judul_youtube"][:60],
            "thumb_teks": [t for t in p.get("thumb_teks") or [] if t.strip()][:3], "thumb_label": p.get("thumb_label", ""),
            "tags": p["tags"][:5], "cast": cast, "beats": beats,
            "state": "scripted", "created": now_wib().isoformat(timespec="seconds"), "published": {},
        }
        save_item(item)
        made.append(item)
    return made
