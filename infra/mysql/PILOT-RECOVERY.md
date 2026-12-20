# Backup dan pemulihan pilot lokal

`backup_pilot.py` hanya menangani database operasional `garasi_hobby_pilot` pada **instance MySQL lokal terkelola**, plus foto privat yang dirujuk oleh WO dan showroom. Database ERD, data uji, foto tanpa referensi, sesi, cache, log, `.env`, kredensial SQL runtime, dan kunci aplikasi tidak masuk backup. Prosedur ini bukan layanan backup untuk hosting produksi; buat prosedur tersendiri di hosting, dan simpan key/kredensial yang diperlukan untuk pemulihan deployment secara terpisah.

## Siapkan satu kali

- Gunakan GnuPG 2.4 dari Git for Windows atau PATH tepercaya; tidak perlu paket Python tambahan. Gunakan media cadangan yang didukung oleh akun Windows operator. Script menolak volume kedua yang sama dengan tempat backup lokal. Simpan media kedua secara off-device/offsite; beda drive letter saja tidak membuktikan beda perangkat atau lokasi fisik. Sediakan ruang kosong dan koneksi media sebelum menjadwalkan tugas.
- Buat folder privat untuk kunci pada volume NTFS di luar repo, misalnya `$env:LOCALAPPDATA\GarasiRecoveryKeys`, dan folder tujuan backup pada volume terpisah, misalnya `E:\GarasiOffsite`. Gunakan direktori khusus untuk satu instance pilot saja; jangan gabungkan beberapa sumber backup dalam satu folder retensi.
- Buat kunci satu kali. Jangan cetak isinya, salin ke repo, task scheduler, chat, atau simpan bersama arsip. Simpan salinan kunci pada penyimpanan rahasia kedua yang terpisah dari media backup, dan pastikan operator pemulihan dapat mengambilnya. Tanpa kunci yang benar, arsip lama tidak bisa dipulihkan. Rotasi berarti memulai arsip baru dan tetap menyimpan kunci lama hingga semua arsip yang memakainya berakhir retensinya.

```powershell
$key = "$env:LOCALAPPDATA\GarasiRecoveryKeys\pilot.key"
python scripts/database/backup_pilot.py key-init --key-file "$key"
```

## Pencadangan harian

1. Jadwalkan jendela pemeliharaan setelah bengkel tutup. Hentikan proses Laravel/Vite, task antrean, integrasi lain, dan semua penulis file foto; tunggu permintaan yang berjalan selesai. Biarkan MySQL terkelola tetap hidup. File lock menolak benturan dengan launcher, migrasi atau akun yang dijalankan via script pilot; layanan di luar script harus dihentikan oleh operator. Jangan gunakan `--writers-stopped` bila kondisi itu belum dikonfirmasi.
2. Jalankan dari root repo. Untuk media privat di luar path standar gunakan `--private-storage` dengan **root disk privat** yang memuat folder `pilot/`, bukan path ke folder `pilot/` itu sendiri.

```powershell
python scripts/database/backup_pilot.py backup --key-file "$key" --offsite 'E:\GarasiOffsite' --writers-stopped
```

Kunci baca `FLUSH TABLES WITH READ LOCK` berlaku untuk **seluruh instance MySQL**, termasuk penulis di kedua skema ERD, sampai dump dan pembacaan foto selesai (batas 15 menit). Gunakan jendela pemeliharaan untuk seluruh instance lokal, bukan server bersama. Untuk hosting gunakan snapshot terkoordinasi dari penyedia. Script menolak schema tanpa tabel inti, tabel non-InnoDB, view, relasi antarschema, trigger/routine/event, referensi foto di luar pola, serta foto yang hilang. Dump dan foto diproses melalui stream ke GnuPG AES-256; tidak ada SQL atau TAR plaintext yang disimpan oleh proses backup. Arsip diverifikasi ulang, disimpan lokal di `.local/mysql/pilot-backups`, disalin ke tujuan kedua, dan kedua salinan dicocokkan SHA-256. SID operator dan ACL direktori lokal membatasi akses runtime, tetapi ACL bukan pengganti enkripsi. Setelah kedua salinan berhasil, default retensi menyimpan 7 titik lokal dan 30 titik luar lokasi. `--keep-local` dan `--keep-offsite` mengatur masing-masing antara 2 dan 365; arsip rusak dan folder asing tidak dihapus otomatis.

3. Anggap backup berhasil hanya bila exit code `0` **dan** titik baru tersedia di dua tempat. Jika salinan luar lokasi gagal, titik lokal yang sudah terverifikasi tetap ada, tidak dilakukan rotasi retensi, dan perintah gagal. Pasang kembali media tujuan, ulangi dan verifikasi. Nyalakan kembali aplikasi setelah jendela berakhir. Jangan mengandalkan snapshot yang hanya tersimpan pada komputer sumber.

Di **Windows Task Scheduler**, buat trigger harian pada jam pemeliharaan. Gunakan path absolut executable `python.exe` dari instalasi tepercaya, argumen path absolut `backup_pilot.py` diikuti perintah `backup` di atas (ganti variabel PowerShell dengan path absolut, jangan isi kunci), dan isi **Start in** dengan root repo. Jalankan sebagai akun operator yang mempunyai akses ke MySQL terkelola, foto, kunci dan volume luar lokasi. Hubungkan pemantauan exit code/Last Run Result dan umur backup terakhir; jangan biarkan dua job berjalan bersamaan. Otomatiskan penghentian dan verifikasi semua penulis jika memilih backup tanpa pengawasan. Jika itu tidak bisa dipastikan, jalankan manual. Script tidak membuat task atau menghentikan proses yang tidak dimilikinya.

Sebelum go-live, tetapkan penanggung jawab yang memeriksa hasil harian, mengelola media/kunci dan retensi sesuai kebijakan privasi, serta menjalankan latihan pemulihan minimal tiap bulan. Satu backup harian berarti makin lama sejak backup terakhir, makin banyak data yang belum tercakup.

## Verifikasi dan pemulihan

Gunakan salinan offsite dan kunci dari penyimpanan terpisah. Sebagai contoh, isi `$bundle` dengan path absolut ke **direktori** bernama `pilot-YYYYMMDDTHHMMSSZ-…` yang berisi `pilot.tar.gpg` dan `pilot.tar.gpg.sha256`.

```powershell
python scripts/database/backup_pilot.py verify --key-file "$key" --bundle "$bundle"
python scripts/database/backup_pilot.py restore --key-file "$key" --bundle "$bundle"
```

`verify` tidak menyentuh MySQL: memeriksa checksum ciphertext, autentikasi GnuPG, dan hash dump beserta setiap foto. Untuk latihan pemulihan, siapkan instance lokal terkelola baru tanpa data pelanggan lain. Restore hanya membuat **schema karantina baru** `garasi_hobby_restore_<acak>` dan direktori baru `.local/mysql/pilot-restores/<schema>/storage/app/private`. Tidak ada argumen untuk memilih schema aktif, tidak mengubah konfigurasi Laravel dan tidak melakukan cutover. Importer hanya menerima hak pada schema karantina; akun buatan restore dihapus setelah verifikasi. Dump diverifikasi sebelum impor dan dibandingkan dengan hasil dump ulang deterministik sesudahnya; script juga memeriksa jumlah baris, daftar tabel, referensi foto dan hash foto hasil restore. Hanya hasil lengkap yang memperoleh `VERIFIED.json`. Jika gagal, target baru dibersihkan sejauh koneksi dan filesystem mengizinkan; bila proses dihentikan paksa atau instance tidak tersedia, bersihkan hanya sisa karantina tanpa marker setelah memastikan proses berhenti. Jangan hapus schema aktif.

Sesudah restore terverifikasi, catat waktu dari awal sampai verifikasi, uji secara terisolasi bahwa transaksi dan foto bisa dipakai pada versi aplikasi yang sesuai, lalu hapus salinan latihan privat menurut kebijakan retensi. Pemindahan data dari karantina ke instalasi operasional, migrasi tambahan, rotasi kredensial dan keputusan membuka kembali akses dilakukan oleh penanggung jawab dalam prosedur cutover terpisah. Jangan mengarahkan frontend ke hasil restore tanpa verifikasi dan persetujuan operasi.

Uji offline utilitas dapat diulang tanpa menyentuh instance lokal:

```powershell
python scripts/database/backup_pilot_selftest.py
```

Uji offline bukan pengganti latihan restore MySQL pada instance kosong sebelum penggunaan nyata.
