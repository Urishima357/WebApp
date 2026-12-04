# Garasi Hobby

Aplikasi operasional bengkel: satu antarmuka React, satu login Laravel, dan satu database aplikasi MySQL. Modul yang tersedia memakai data server, bukan data contoh di browser.

## Jalankan di Windows

Setelah [setup satu kali](apps/api/README.md#setup-satu-kali), jalankan dari root repo:

```powershell
python scripts/run_app.py
```

Buka **[http://127.0.0.1:5180/](http://127.0.0.1:5180/)** dan masuk dengan akun aplikasi. Kalau belum punya akun lokal, buat dari terminal:

```powershell
python scripts/run_app.py account owner@garasi.test owner "Owner Garasi Hobby"
```

Pilih kata sandi saat diminta (minimal 12 karakter). Tidak ada akun atau kata sandi bawaan. Jika memperbarui instalasi lama, jalankan `python scripts/database/pilot.py setup` sekali untuk menerapkan migrasi database terbaru, termasuk Akun Staf dan Showroom. `Ctrl+C` menghentikan frontend dan API; MySQL tetap aktif sampai dihentikan dengan `python scripts/database/manage.py stop`.

## Cakupan aplikasi

- **Bengkel:** pelanggan dan motor, perintah kerja (WO), estimasi, foto kondisi, persetujuan, pemakaian stok, pelunasan tunai/transfer manual, cetak nota, dan serah terima.
- **Persediaan:** saldo suku cadang, katalog barang/jasa, pemasok, serta penerimaan draft dan finalisasi. Menu mengikuti hak akses akun.
- **Akun Staf:** Owner dapat membuat akun staf bengkel dan gudang, mengubah peran, menonaktifkan atau mengaktifkan akses, serta mereset kata sandi. Di HP, buka **Lainnya → Akun Staf**. Setup awal Owner tetap lewat terminal.
- **Showroom:** katalog internal khusus Owner. Cari, filter, dan urutkan motor; buka detail harga dan kondisi, atau tambahkan unit dengan foto sendiri. Contoh lokal berlabel **Data contoh**, bukan stok yang dijual.
- **Belum terintegrasi:** transaksi penjualan motor, kasir penjualan, QRIS/e-wallet, audit lengkap, dan laporan. Showroom belum mempunyai checkout atau katalog publik. Gunakan data uji sampai siap untuk penggunaan operasional.

## Struktur repo

| Folder | Isi |
| --- | --- |
| [apps/web/](apps/web/) | Antarmuka React, TypeScript, dan Vite. |
| [apps/api/](apps/api/) | Laravel API dan migrasi database. |
| [scripts/](scripts/) dan [infra/](infra/) | Launcher lokal, setup, pengujian integrasi, dan pemeliharaan MySQL. |
| [docs/product/](docs/product/) | [PRD aktif](<docs/product/Product Requirements Document (PRD) v1.2.md>), use case, dan arsip versi lama. |
| [docs/database/](docs/database/) | [ERD/LRS](<docs/database/ERD Garasi Hobby Priok.drawio>), skema acuan, dan catatan keamanan. |
| [docs/reference/](docs/reference/) | Dokumen referensi: presentasi, timeline, dan contoh nota. |
| [designs/](designs/) | BPMN, referensi desain dan pemetaan ERD. Arah visual ada di [DESIGN.md](DESIGN.md). |

**Alur lokal:** browser → Vite (5180) → Laravel (8000) → MySQL (3307). Database aplikasi tetap memakai nama internal `garasi_hobby_pilot` untuk menjaga kompatibilitas dengan data yang sudah ada. Dua skema ERD/LRS adalah acuan desain, bukan database yang dipakai untuk login dan operasional aplikasi ini.
