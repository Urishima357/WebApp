# Frontend Garasi Hobby

React + TypeScript + Vite. Satu antarmuka responsif untuk mengelola bengkel dan persediaan, dengan arah visual dari [DESIGN.md](../../DESIGN.md) dan [aset lokal](public/ASSETS.md).

## Menjalankan

Perlu Node.js 22.12+ dan npm. Ikuti [setup backend](../api/README.md#setup-satu-kali), lalu dari root repo jalankan `python scripts/run_app.py`. Masuk di [http://127.0.0.1:5180/](http://127.0.0.1:5180/) dengan akun Laravel. Vite meneruskan permintaan API ke server lokal.

## Struktur dan verifikasi

- [App.tsx](src/app/App.tsx): sesi pengguna, layar masuk, dan navigasi berdasarkan hak akses akun.
- [Operations.tsx](src/features/Operations.tsx): Ringkasan Owner, bengkel, pelanggan dan motor, stok, barang masuk, pemasok, dan katalog. Data berasal dari API; foto yang diunggah disimpan privat di server.
- [StaffAccounts.tsx](src/features/StaffAccounts.tsx): daftar dan formulir Akun Staf, khusus Owner. Di HP, menu ini ada di **Lainnya**.
- [Komponen bersama](src/components/) dan [stylesheet](src/styles/) menyediakan formulir, panel, dan tampilan responsif.
- Komponen demo lama dipertahankan sebagai referensi desain dan pengujian domain, tetapi tidak dipasang ke entry point aplikasi.

```powershell
npm --prefix apps/web test
npm --prefix apps/web run build
```

Pengujian alur API dengan database uji: `python scripts/database/test_pilot.py`. Untuk smoke test browser, buka aplikasi dalam profil Chromium uji lalu jalankan `node apps/web/tests/browser-check.mjs <port-cdp>`. Berikan `GARASI_TEST_EMAIL` dan `GARASI_TEST_PASSWORD` melalui environment hanya jika ingin menguji masuk, membuka Stok, dan keluar dengan akun uji. Skrip `contrast-check.mjs <port-cdp> <lebar>` memeriksa teks berlatar solid di tampilan yang dapat diakses oleh sesi browser tersebut.

Cakupan yang belum terintegrasi dijelaskan di [README utama](../../README.md#cakupan-aplikasi).
