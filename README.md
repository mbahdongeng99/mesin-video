# Mesin video Mbah Dongeng

Setiap hari mesin ini membuat video cerita rakyat ±60 detik dan mempostingnya ke YouTube Shorts, Instagram Reels, dan Facebook Reels.

Alur: cerita (katalog) → naskah (Gemini) → gambar (Nano Banana, batch setengah harga) → suara Mbah (Gemini TTS) → video (ffmpeg: gerak zoom/geser, subtitle, PART x/y, ajakan like & subscribe) → caption per platform → posting.

## Jadwal (GitHub Actions)
- **Buat video**: 01:10, 04:10, 08:10 WIB. Menjaga stok video untuk 2 hari.
- **Posting video**: 11:15 dan 19:15 WIB, satu video per jadwal. Part 2/3 tayang sehari setelah part sebelumnya.
- **Setujui atau tolak video**: manual (mode review).

## Pengaturan
Semua di `config.yaml`: paket (hemat/rekomendasi), jumlah posting per hari, mode (review/otomatis), batas biaya.

## Rahasia (GitHub > Settings > Secrets and variables > Actions)
`GEMINI_API_KEY`, `META_PAGE_TOKEN`, `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`.

## Musik
Taruh file `.mp3` bebas royalti (YouTube Audio Library / Pixabay) di `assets/music/`. Kalau kosong, video tanpa musik latar.

## Perintah
```
python -m mbah.main status
python -m mbah.main produce 15
python -m mbah.main publish
python -m mbah.main approve <id>
python -m mbah.main reject <id>
```
