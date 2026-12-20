# MySQL lokal Garasi Hobby

MySQL Community 8.4.13 berjalan di `127.0.0.1:3307`, terpisah dari XAMPP. TLS wajib. Ada dua kelompok schema yang tidak saling menggantikan:

| Schema | Kegunaan | Cara kelola |
| --- | --- | --- |
| `garasi_hobby_pilot` | Database Laravel aktif: login, WO, stok, nota, Showroom | `pilot.py setup`; [backup dan pemulihan pilot](PILOT-RECOVERY.md) |
| `garasi_hobby_pilot_test` | Data sintetis untuk pengujian | `test_pilot.py`, dengan akun, penyimpanan dan cache Laravel terpisah |
| `garasi_hobby_servis` dan `garasi_hobby_showroom` | Acuan ERD/LRS (7 dan 5 tabel); bukan sumber data aplikasi | `manage.py migrate`, `verify.py`, dan viewer phpMyAdmin |

## Setup runtime

Dari akar repo, dengan Python 3.11+, jalankan:

```powershell
python scripts/database/install_runtime.py
python scripts/database/manage.py setup
python scripts/database/pilot.py setup
```

`install_runtime.py` memeriksa hash arsip MySQL dan tanda tangan Oracle dengan GnuPG bawaan Git for Windows atau GnuPG pada PATH. Ekstraksi baru disiapkan di direktori sementara sebelum dipindahkan ke `.tools`. Jika direktori hasil ekstraksi lama tidak lengkap, pindahkan **direktori runtime `.tools` tersebut saja** ke tempat aman, lalu ulangi. Jangan menghapus direktori data `.local/mysql/data`.

`manage.py setup` dapat diulang setelah persiapan akun/config terhenti, selama data, konfigurasi dan kredensial lokal masih utuh. Kredensial yang ada tidak dirotasi dan direktori data yang tidak kosong tidak diinisialisasi ulang. Jika MySQL gagal pada fase inisialisasi fisik, simpan direktori data untuk pemeriksaan; jangan menjalankan `--initialize` langsung atau memakai instance lain.

`pilot.py` memakai PHP 8.3+ yang benar-benar lulus pemeriksaan modul (termasuk `gd`, `fileinfo`, `pdo_mysql`, `mbstring`, `openssl`, `curl`), baik portable, dari PATH, Laragon, atau `GARASI_PHP`. Setup/launcher menggunakan pengaturan runtime lokal terkelola, bukan override DB/cached config dari shell. Setup memeriksa koneksi Laravel, schema, akun, direktori data dan TLS sebelum migrasi. Akun SQL runtime mendapat izin per tabel, tanpa wildcard. `migrations` hanya SELECT dan `catalog_write_locks` hanya SELECT/UPDATE. Nota, audit, mutasi stok dan riwayat perintah tidak dapat diperbarui atau dihapus oleh akun tersebut. Saat ada tabel baru, perbarui `apps/api/database/runtime-grants.json` sesuai kebutuhan API sebelum setup. Laravel membandingkan hak runtime dengan daftar yang sama saat memeriksa `/ready`. Launcher lokal juga membatasi izin Windows pada `apps/api/storage` dan `apps/api/bootstrap/cache` ke operator, pemilik repo, administrator dan SYSTEM. Jalankan dari akun Windows pengelola yang sama, bukan folder bersama layanan lain. Migrasi memakai akun lain. Pengaturan `.env` lama tidak ditimpa.

Sertifikat server lokal diperiksa ketika menyiapkan MySQL/pilot/viewer; sertifikat dengan waktu berlaku kurang dari 30 hari diganti dengan sertifikat SAN `localhost` dan `127.0.0.1` memakai CA dan server key yang sama. Sebelum CA kedaluwarsa jadwalkan rotasi terkoordinasi; script tidak mengganti CA kepercayaan secara diam-diam. Saat server berhenti, `manage.py start` memeriksa dan memperbarui sertifikat server sebelum membuka koneksi. Jika sertifikat terlanjur kedaluwarsa saat server masih berjalan dan koneksi admin tidak bisa dibuka, jadwalkan penghentian terkontrol dengan administrator untuk pemeliharaan offline. Jangan menurunkan verifikasi klien.

## ERD dan viewer lokal

```powershell
python scripts/database/manage.py start
python scripts/database/manage.py status
python scripts/database/manage.py migrate
python scripts/database/verify.py
python scripts/database/manage.py backup
python scripts/database/phpmyadmin.py open
python scripts/database/manage.py stop
```

Migrasi ERD mengikuti [dokumentasi ERD/LRS](../../docs/database/README.md); tidak menambahkan histori migrasi, seed, atau struktur model PRD lama. `manage.py backup` **hanya** mengekspor kedua schema ERD ke `.local/mysql/backups` sebagai SQL + SHA-256, tanpa enkripsi dan tanpa salinan luar lokasi. Untuk data pelanggan dan transaksi aplikasi gunakan alur [backup pilot terenkripsi](PILOT-RECOVERY.md), bukan perintah ERD.

phpMyAdmin memerlukan paket portable terverifikasi di `.tools` dan ekstensi `mysqli` serta `sodium` di PHP lokal. Viewer hanya membaca kedua schema ERD dan tidak mempunyai akses ke pilot. Akun SQL tidak dikirim ke browser; token pembuka sekali pakai berlaku dua menit. Pengaturan ERD lokal `apps/api/.env.database.local` bukan pengaturan Laravel pilot. Tidak ada service Windows, firewall global, atau tugas terjadwal yang diubah otomatis.
