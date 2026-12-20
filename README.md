# Garasi Hobby

Aplikasi operasional bengkel: satu antarmuka React, satu login Laravel, dan satu database aplikasi MySQL. Modul yang tersedia memakai data server, bukan data contoh di browser.

## Jalankan di Windows

Setelah [setup satu kali](apps/api/README.md#setup-satu-kali), jalankan dari root repo. Untuk menyajikan hasil build React dan API Laravel pada satu alamat, gunakan Apache 2.4 dan PHP 8.3+ Thread Safe dengan modul Apache. Launcher mendeteksi instalasi Laragon. Jika diperlukan, arahkan `GARASI_HTTPD` ke `httpd.exe` dan `GARASI_PHP` ke `php.exe` yang cocok.

```powershell
npm --prefix apps/web run build
python scripts/run_app.py release
```

Buka **[http://127.0.0.1:5180/](http://127.0.0.1:5180/)** dan masuk dengan **username dan kata sandi**. Akses hanya untuk akun aktif dengan peran Owner, Admin Staf, staf bengkel, atau staf gudang. Tidak ada pendaftaran umum. Untuk akun lama, gunakan bagian email sebelum `@`, tanpa domain, dengan kata sandi sebelumnya. Jika nama bertabrakan atau tidak sesuai format, minta pengelola memeriksa username hasil migrasi. Build cukup diulang ketika sumber web berubah, saat server berhenti. Launcher memverifikasi koneksi MySQL, konfigurasi Apache, `/ready`, HTML hasil build dan sesi anonim sebelum menyatakan siap. Jika gagal, launcher berhenti tanpa mengganti database atau membuat akun.

Untuk pengembangan dengan Vite, jalankan `python scripts/run_app.py` tanpa `release`. **Kedua perintah memakai data MySQL operasional yang sama.** Jangan menjalankannya bersamaan. `Ctrl+C` menghentikan frontend dan API. MySQL tetap aktif sampai dihentikan dengan `python scripts/database/manage.py stop`.

Hanya untuk instalasi kosong, buat Owner pertama melalui `python scripts/run_app.py account <username> owner "Nama Owner"` dengan mengganti `<username>` dan nama. Pilih kata sandi saat diminta (minimal 12 karakter). Tidak ada akun atau kata sandi bawaan. Setelah ada satu akun, perintah ini terkunci. Owner dapat membuat Admin Staf melalui **Akun Staf → Tambah akun → Peran → Admin Staf**. Owner dan Admin Staf dapat membuat akun bengkel dan gudang. Username unik 3–32 karakter, diawali huruf atau angka, boleh mengandung titik, garis bawah atau tanda hubung. Huruf besar dan kecil dianggap sama.

**Upgrade instalasi lokal:** hentikan penulis dan [cadangkan database aplikasi beserta foto privat](infra/mysql/PILOT-RECOVERY.md) terlebih dahulu. Pastikan pemulihan berhasil di karantina. Jalankan `python scripts/database/pilot.py setup` sekali, baru mulai ulang aplikasi. Versi ini mengganti penyimpanan sesi dan membutuhkan login ulang. Kedua launcher hanya untuk komputer lokal, bukan hosting publik. Buat ZIP web dan API dengan `python scripts/package_release.py`, lalu ikuti [panduan rilis](docs/DEPLOYMENT.md#paket-web-dan-api).

## Cakupan aplikasi

- **Bengkel:** pelanggan dan motor, perintah kerja (WO), estimasi, foto kondisi, persetujuan, pemakaian stok, pelunasan tunai/transfer manual, cetak nota, dan serah terima.
- **Persediaan:** pencarian suku cadang, biaya rata-rata empat desimal, pengembalian sebagian barang WO, serta tinjau, ubah, batalkan dan finalisasi draf penerimaan. Stok berubah saat finalisasi penerimaan atau mutasi WO, bukan saat menyimpan draf.
- **Ringkasan dan pengeluaran:** khusus Owner. Pilih 7, 30, atau 90 hari untuk melihat pemasukan dari nota servis lunas, pengeluaran yang dibayar, selisih kas, dan jumlah servis selesai. Catat pengeluaran melalui **Lainnya → Pengeluaran** di HP atau menu **Pengeluaran** di desktop. Koreksi catatan dengan alasan tanpa menghapus histori. Selisih kas bukan laba bersih dan draf barang masuk tidak dihitung sebagai pembayaran.
- **Riwayat aktivitas:** khusus Owner, dengan filter petugas, tanggal, modul, dokumen dan tindakan. Hanya tindakan yang dicatat sejak pembaruan ini yang tersedia.
- **Akun Staf:** Admin Staf hanya dapat melihat, membuat, dan menghapus akun bengkel serta gudang. Admin Staf tidak bisa melihat data bisnis, mengelola Owner atau sesama Admin, mengubah peran, atau mereset sandi. Owner juga bisa mengelola Admin Staf, mengubah peran, mengatur status dan mereset sandi. Di HP, Owner membuka **Lainnya → Akun Staf**.
- **Hapus akun** mencabut sesi, memblokir login, dan menyembunyikan akun dari daftar biasa. Username dan histori tetap dipertahankan. Hanya Owner dapat memilih **Lihat akun yang dihapus → Pulihkan**. Akun kembali nonaktif; periksa sandi dan pilih **Kelola → Aktif** bila akses perlu dibuka kembali.
- **Showroom:** katalog internal khusus Owner. Cari, filter, dan urutkan motor; buka detail harga dan kondisi, atau tambahkan unit dengan foto sendiri. Katalog, jumlah unit, filter merek, detail dan foto hanya membaca inventaris asli. Unit contoh dari versi lama tetap tersimpan tetapi tidak ditampilkan.
- **Belum terintegrasi:** transaksi penjualan motor, POS barang, QRIS/e-wallet, refund dan laporan lengkap. Showroom belum mempunyai checkout atau katalog publik. Gunakan data uji sampai UAT, pemulihan dan pemeriksaan hosting selesai.

## Struktur repo

| Folder | Isi |
| --- | --- |
| [apps/web/](apps/web/) | Antarmuka React, TypeScript, dan Vite. |
| [apps/api/](apps/api/) | Laravel API dan migrasi database. |
| [scripts/](scripts/) dan [infra/](infra/) | Launcher lokal, setup, pengujian integrasi, dan pemeliharaan MySQL. |
| [Regresi pilot](docs/testing/REGRESI-PILOT.md) | 43 skenario perbaikan, bukti uji, dan batas verifikasi. |
| [apps/android/](apps/android/README.md) | Shell WebView, build Android dan pengujian perangkat. |
| [docs/product/](docs/product/) | [PRD aktif](<docs/product/Product Requirements Document (PRD) v1.2.md>), use case, dan arsip versi lama. |
| [docs/database/](docs/database/) | [ERD/LRS](<docs/database/ERD Garasi Hobby Priok.drawio>), skema acuan, dan catatan keamanan. |
| [docs/reference/](docs/reference/) | Dokumen referensi: presentasi, timeline, dan contoh nota. |
| [designs/](designs/) | BPMN, referensi desain dan pemetaan ERD. Arah visual ada di [DESIGN.md](DESIGN.md). |

**Alur rilis lokal:** browser → Apache (5180, React + Laravel) → MySQL (3307). Mode pengembangan memakai Vite (5180) → Laravel (8000) → MySQL (3307). Database aplikasi tetap memakai nama internal `garasi_hobby_pilot` untuk menjaga kompatibilitas dengan data yang sudah ada. Dua skema ERD/LRS adalah acuan desain, bukan database yang dipakai untuk login dan operasional aplikasi ini.
