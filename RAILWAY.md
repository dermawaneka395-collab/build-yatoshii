# Deploy ke Railway (24 jam + data tidak hilang)

## 1. Buat service
1. Railway -> New Project -> Deploy from GitHub repo (atau upload folder via CLI).
2. Railway otomatis pakai `Dockerfile` dan `railway.json`.

## 2. Pasang Volume (WAJIB, supaya data tidak hilang)
1. Buka service -> tab **Settings** -> **Volumes** -> **+ New Volume**
2. Mount Path: `/app/data`
3. Volume ini menyimpan: users.json, stats, admin, credits, sesi Telegram,
   api.json (wolker), githubworkers.json, dan backup.

## 3. Variables
Token dan config tetap ada di `config.js` seperti biasa, tidak perlu diisi di Railway.
Variable opsional kalau mau: `DANA_NUMBER`, `DANA_NAME`, `PANEL_DOMAIN`, `PANEL_APIKEY`.
`DATA_DIR` sudah di-set di Dockerfile (`/app/data`), jangan diubah.

## 4. Jalankan sekali dan cek log
Di log harus muncul:
`💾 [storage] DATA_DIR = /app/data (seed baru disalin: N file)`

Kalau baris itu muncul, data awal sudah pindah ke volume.

## 5. Penting
- Jangan jalankan lebih dari 1 replica (Settings -> Replicas = 1). Volume tidak
  bisa dipakai bersama dan bot polling bentrok kalau dobel.
- Redeploy / restart aman, data tetap di volume.
- Setelah deploy pertama beres, hapus folder `seed/` dari repo supaya data
  awal tidak ikut ter-upload ke GitHub.
- Biar 24 jam, pakai plan berbayar Railway (trial/credit gratis habis dan
  service berhenti).

## Backup manual
Fitur backup yang sudah ada di bot tetap jalan, file backup disimpan di
`/app/data/backups`. Download lewat bot secara berkala untuk jaga-jaga.
