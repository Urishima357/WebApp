# Frontend Garasi Hobby

React + TypeScript + Vite. Satu antarmuka responsif untuk mengelola bengkel dan persediaan, dengan arah visual dari [DESIGN.md](../../DESIGN.md) dan [aset lokal](public/ASSETS.md).

## Menjalankan

Perlu Node.js 22.12+ dan npm. Ikuti [setup backend](../api/README.md#setup-satu-kali), lalu dari root repo jalankan `npm --prefix apps/web run build` dan `python scripts/run_app.py release` untuk [rilis lokal Apache](../../README.md#jalankan-di-windows). Masuk di [http://127.0.0.1:5180/](http://127.0.0.1:5180/) dengan username dan kata sandi akun tim yang aktif. Owner dapat membuat Admin Staf. Admin Staf langsung masuk ke Akun Staf dan hanya dapat melihat, menambah, serta menghapus akun bengkel dan gudang. Pemulihan, perubahan peran, pengaktifan dan reset sandi hanya untuk Owner. Untuk pengembangan, `python scripts/run_app.py` menjalankan Vite yang meneruskan permintaan API ke Laravel dengan database yang sama.

## Struktur dan verifikasi

- [App.tsx](src/app/App.tsx): layar masuk, pemeriksaan sesi saat tab kembali aktif, dan navigasi sesuai hak akses. Tab yang kehilangan sesi tidak membuka akun lain secara otomatis. Pengguna membuka sesi baru dengan memuat ulang. Foto dan data operasional disembunyikan selama sesi diperiksa setelah kembali ke tab.
- [Operations.tsx](src/features/Operations.tsx): Ringkasan Owner, bengkel, pelanggan dan motor, stok, barang masuk, pemasok, dan katalog. Tautan `#/bengkel/<id>` dan `#/showroom/<id>` membuka detail setelah sesi dan hak akses diverifikasi.
- [StaffAccounts.tsx](src/features/StaffAccounts.tsx) dan [AuditHistory.tsx](src/features/AuditHistory.tsx): pengelolaan staf dan riwayat aktivitas khusus Owner. Di HP, keduanya ada di **Lainnya**.
- [Komponen bersama](src/components/) dan [stylesheet](src/styles/): gunakan `useDraftGuard(dirty)` untuk editor yang belum tersimpan. Modal memeriksa draf saat ditutup; tombol Kembali, tautan, dan pemuatan ulang tidak membuang draf tanpa konfirmasi. Sesi yang berakhir tetap menghapus tampilan dan draf dari memori tab.
- Komponen demo lama dipertahankan sebagai referensi desain dan pengujian domain, tetapi tidak dipasang ke entry point aplikasi.

```powershell
npm --prefix apps/web test
npm --prefix apps/web run build
```

Pengujian alur API dengan database uji: `python scripts/database/test_pilot.py`. Siapkan profil Chromium terisolasi pada deployment lokal berisi data uji, lalu jalankan `node apps/web/tests/browser-check.mjs <port-cdp> [url-lokal]`. URL bawaan adalah `http://127.0.0.1:5180/`. Berikan `GARASI_TEST_USERNAME` dan `GARASI_TEST_PASSWORD` hanya untuk akun sintetis. Skrip dapat diulang pada tab yang sama dan menguji navigasi, fokus, serta keluar di akhir tanpa mengubah data bengkel. Tanpa akun uji, skrip hanya memeriksa layar masuk.

Jalankan `node apps/web/tests/contrast-check.mjs <port-cdp> <lebar> [url-lokal]` untuk memeriksa teks layar masuk atau rute yang diizinkan oleh sesi uji. Pemeriksaan mencakup warna solid dan batas kontras konservatif pada gradien. Latar gambar yang tidak dapat dihitung dilaporkan terpisah untuk pemeriksaan visual. Pemeriksaan ini bukan pengganti pemindaian axe dan uji keyboard.

## Catatan pemeliharaan aset

Kredit yang disertakan dalam hasil build ada di [public/ASSETS.md](public/ASSETS.md). Riwayat produksi tidak disalin ke hasil build. Foto contoh berasal dari rancangan Stitch; versi awal logo, ikon stensil, dan ilustrasi motor tertutup diproduksi di Canva, bukan dari percobaan Sunburst yang tidak menghasilkan gambar. Lembar ikon dipotong, latar putihnya diubah menjadi transparan, dan warna ikon dikendalikan dengan CSS mask. Logo awal diganti dengan emblem pintu rolling door. `images/login-sky.png` dan `images/workshop-motor-3d.webp` tetap sebagai referensi, tetapi tidak dimuat di layar masuk atau Ringkasan aktif. Jangan menaruh foto operasional di `public/`; simpan foto di penyimpanan privat backend.

Cakupan yang belum terintegrasi dijelaskan di [README utama](../../README.md#cakupan-aplikasi).
