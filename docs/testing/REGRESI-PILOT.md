# Regresi pilot sebelum rilis

Gunakan salinan terisolasi, akun sintetis tanpa akses operasional dan MySQL terpisah. Periksa [panduan rilis](../DEPLOYMENT.md) serta [petunjuk pemulihan](../../infra/mysql/PILOT-RECOVERY.md). Nomor berikut mempertahankan ID audit awal agar skenario tidak hilang pada pembaruan berikutnya. Ini bukan sertifikasi keamanan atau persetujuan produksi.

## Perintah dasar

Dari root setelah dependensi lokal tersedia:

```powershell
npm --prefix apps/web test
npm --prefix apps/web run build
php apps/api/tests/Feature/release.php
python scripts/database/backup_pilot_selftest.py
```

Perintah PHP di atas memakai SQLite dalam memori. Untuk suite dua worker dengan MySQL uji terkelola, gunakan `python scripts/database/test_pilot.py` tanpa `-O`. Jangan menjalankan suite ini pada database produksi. Skrip akan **menambah fixture** ke schema pengujian dan mempertahankan riwayat DB di sana, bukan mengosongkannya; foto, sesi dan cache milik suite bersifat sementara. Gunakan salinan uji baru untuk latihan backup yang memerlukan foto nyata yang persisten. Untuk otomasi browser ikuti [README web](../../apps/web/README.md). Untuk emulator, lint dan build, ikuti [README Android](../../apps/android/README.md).

`API` berarti alur HTTP proyek, `web` berarti interaksi di browser, `lokal` berarti uji alat atau konfigurasi terisolasi. `Tinjau` menandakan pemeriksaan kode atau lingkungan yang tetap harus diuji pada perangkat/hosting tujuan. Beberapa skenario menggunakan data tambahan di luar suite bawaan.

## Skenario 01 sampai 18

| ID | Yang harus tetap benar | Bukti dan batas uji |
|---|---|---|
| 01 | Konfirmasi batal dari revisi lama tidak membalik stok baru. | API: 409, saldo tidak berubah. Pengulangan batal yang sah hanya satu kali. |
| 02 | Dua editor showroom tidak saling menimpa harga. | API dan web: 409, odometer yang belum disimpan tetap ada. |
| 03 | WO lama dapat ditemukan sesudah lebih dari 100 entri. | Web/API: total 103, 20 per halaman, WO ditemukan pada halaman 6 dan lewat pencarian. |
| 04 | Draf penerimaan lama tetap dapat ditinjau. | Web/API: total 103, draf lama ditemukan, dibuka dan dibatalkan. |
| 05 | Pembayaran sukses tidak ditawarkan lagi jika pembacaan berikutnya gagal. | Web: ganggu GET setelah POST, nomor nota masih terlihat, tombol tidak aktif; muat ulang menampilkan nota yang sama. |
| 06 | Nomor pemasok tidak dicatat dua kali di pemasok yang sama. | API: ulangi UUID sama, kemudian kirim UUID berbeda dengan referensi sama. Hanya satu draf aktif. |
| 07 | Data dan foto privat pulih bersama. | Lokal: backup GnuPG, salinan dua volume dan restore karantina dengan 20 tabel dan 5 foto. Belum membuktikan lokasi offsite atau jadwal hosting. |
| 08 | Checkout baru lolos optimasi Laravel. | Lokal: `artisan optimize` dan `optimize --except=views`; konfigurasi, route dan view dapat di-cache. |
| 09 | Keluar menutup tampilan privat pada tab lain. | Web: dua tab, logout, kembali ke login. Sesi uji 60 detik berakhir meski endpoint status diperiksa berkala. |
| 10 | Foto yang disimpan merupakan raster valid tanpa metadata sumber. | API: decode hasil unduh dan periksa piksel serta marker. Tiga sudut wajib sebelum showroom tersedia. |
| 11 | Peristiwa sensitif tercatat dan hanya dapat dibaca Owner. | API: perubahan staf, login, pembayaran dan pengembalian terfilter. Hak UPDATE runtime tidak mencakup tabel audit. |
| 12 | Cache konfigurasi tidak dapat mengubah sasaran migrasi diam-diam. | Lokal: proses dengan target DB yang berbeda ditolak sebelum migrasi. Gunakan direktori cache per rilis. |
| 13 | Liveness tidak dianggap readiness. | Lokal: `/ready` 503 sebelum migrasi, 200 sesudahnya. Launcher juga memeriksa HTML dan sesi anonim. |
| 14 | Nama database hosting yang disetujui dapat digunakan. | MySQL: nama khusus dan CA valid diterima; nama testing, target berbeda atau CA kosong pada deployment ditolak. |
| 15 | Kunci pembuatan WO tidak terbawa ke WO baru. | Web: setelah detail gagal dimuat, pulihkan WO lalu buat WO lain. ID berbeda. |
| 16 | Referensi transfer manual tidak dapat melunasi dua WO. | API: variasi huruf/spasi ditolak pada WO kedua; referensi baru berhasil. |
| 17 | Daftar dan ringkasan memisahkan jawaban pelanggan dari keputusan yang masih tertunda. | API: filter menunggu dan disetujui; cek juga ditolak dan revisi saat UAT. |
| 18 | Biaya unit dan WAC tidak dibulatkan ke rupiah penuh. | API/web: 10.000 dibagi 3 menjadi 3.333,3333. Retur memakai biaya movement asal. |

## Skenario 19 sampai 34

| ID | Yang harus tetap benar | Bukti dan batas uji |
|---|---|---|
| 19 | Nominal nota tidak terbelah pada HP. | Web: nominal satu baris, tidak ada overflow pada 320, 360, 375, 390, 412, 768, 1440 px untuk nilai fixture. |
| 20 | Cetak langsung dari dokumen tidak perlu class sementara. | Web: PDF A4 berisi nomor, dua baris, total dan kembalian. Android: pratinjau A4 terpisah. |
| 21 | Validasi Indonesia mudah ditemukan di field atau ringkasan. | Web: duplikat telepon menandai dan memfokuskan isian; cek foto wajib dan modal. |
| 22 | Membuka WO lama menampilkan judul, bukan panel batal. | Web: buka baris terakhir, periksa posisi judul dan muat ulang URL detail. |
| 23 | Kekurangan stok bukan pesan sukses. | API: menunggu barang dan saldo tidak negatif. Tinjau web: notifikasi peringatan, fokus ke hasil dan aksi periksa ulang. |
| 24 | Duplikat kontak/pelat diperingatkan dan dapat dikonfirmasi jika memang berbeda. | API/web: nomor dinormalisasi, kontak disamarkan dan pilihan kendaraan memiliki ID. |
| 25 | Perubahan formulir tidak hilang karena navigasi biasa. | Web: navigasi, Escape, Back dan reload dengan draf. Saat sesi berakhir data tidak boleh dipertahankan di layar. |
| 26 | Barang bisa dikembalikan sebagian tanpa membatalkan WO. | API/web: retur dicatat satu kali, saldo bertambah, estimasi wajib disesuaikan dan disetujui lagi. |
| 27 | WO belum dibayar dapat dibuka ulang oleh Owner. | API/web: staf ditolak, Owner berhasil, nota lunas tetap terkunci. |
| 28 | Draf penerimaan bisa diperiksa, diperbaiki, dibatalkan, dan difinalisasi. | API/web: draf belum menambah saldo; kesalahan di baris kedua membatalkan seluruh perubahan. |
| 29 | Kirim ulang pembuatan showroom memakai ID stabil. | API: request identik mengembalikan ID sama; payload berbeda dengan ID lama ditolak. Dua kendaraan sah dengan data mirip tidak digabung otomatis. |
| 30 | Fixture gambar dapat dibuka. | API: PNG valid, hasil JPEG didekode, ukuran dan warna diperiksa; raster terpotong ditolak. |
| 31 | Detail WO dan katalog menggunakan pembacaan yang konsisten. | Tinjau: transaksi dan kunci baca di header WO. Dua worker berjalan, tetapi tidak semua urutan kueri diuji secara deterministik. |
| 32 | Nomor dan timestamp memakai satu waktu operasi. | Lokal: satu detik sebelum dan sesudah pergantian tahun WIB menghasilkan dua seri berbeda. |
| 33 | Counter empat digit tidak meluap. | Lokal: 9999 diterima, berikutnya 409 tanpa menimpa nomor atau counter. |
| 34 | Gangguan startup tidak menghasilkan layar buntu. | Web: blokir bundel, lalu muat ulang. Pembacaan dan penulisan memiliki batas waktu terpisah. |

## Skenario 35 sampai 43

| ID | Yang harus tetap benar | Bukti dan batas uji |
|---|---|---|
| 35 | SAN yang cocok tidak boleh menutupi sertifikat yang hampir kedaluwarsa. | Lokal: sertifikat uji berlaku satu hari, perbarui sebelum server mulai, verifikasi TLS dan data lama. |
| 36 | Setup dapat dilanjutkan tanpa menghapus data. | Lokal: pulih setelah bootstrap terhenti; setup baru dijalankan dua kali; ulang migrasi. Direktori fisik yang tidak lengkap tetap harus diperiksa administrator. |
| 37 | Dua suite tidak menulis agregat ke schema uji bersamaan. | Lokal: lock OS eksklusif dan ruang kerja sementara. Jalankan terpisah per mesin bila berbagi infrastruktur. |
| 38 | Interpreter dan modul PHP dipilih berdasarkan kemampuan, bukan nama folder. | Lokal: PHP 8.3.37 terpilih dengan GD, Fileinfo dan PDO. Verifikasi juga PATH pada mesin tujuan. |
| 39 | Pemulihan Activity atau renderer tidak mengirim foto ke dokumen lain. | Tinjau: riwayat origin tervalidasi dan callback lama ditolak. Pemilih foto diuji di emulator; setelah proses mati mungkin perlu memilih ulang. Uji penghentian renderer dan pemulihan penuh di perangkat tujuan. |
| 40 | HTTP 503 pada halaman utama menawarkan pemulihan. | Emulator: halaman error, Coba lagi, React berhasil dimuat melalui HTTPS lokal. |
| 41 | Pencetakan tidak mengunci thread JS atau menunggu timeout lima menit. | Emulator: pratinjau ISO A4 berisi nota, batal kembali ke nota, Back kembali ke daftar. Printer fisik belum diuji. |
| 42 | Wrapper dapat dijalankan pada clone Linux. | Mode Git 100755, LF, Gradle 8.9 dengan checksum. Build APK dan lint via wrapper Windows; clone Linux belum dijalankan. |
| 43 | Contoh Composer portable memuat Fileinfo. | PHP CLI: modul tersedia setelah flag ditambahkan; `composer validate`, `check-platform-reqs` dan dry run instalasi dari lockfile. |

## Regresi khusus rilis

- `php apps/api/tests/Feature/release.php` juga memeriksa izin per tabel, origin HTTPS, baris lock yang hilang, versi skema lebih baru daripada rilis dan penolakan mode nonproduction.
- `php apps/api/artisan pilot:preflight --no-interaction` harus gagal pada launcher development, tetapi wajib keluar dengan kode 0 pada rilis production yang siap. Jalankan sebelum mengalihkan trafik, tanpa sekali pun memakai akun migrator untuk runtime.
- `python scripts/verify_https.py "$ORIGIN" --dist apps/web/dist` memeriksa endpoint GET dan aset rilis dari loopback hosting atau pemantau yang diizinkan. Verifikasi sertifikat tetap aktif. Lihat [gerbang rilis](../DEPLOYMENT.md#gerbang-rilis).
- Uji ulang penolakan cache kedaluwarsa ketika `APP_URL`, `DB_DATABASE`, `DB_ALLOWED_DATABASE` atau `LARAVEL_STORAGE_PATH` berubah. Jangan menguji perubahan ini pada proses yang melayani pengguna.

## Batas hasil

Skenario HTTP memakai Laravel dan MySQL asli yang terisolasi. Tes WebView memakai varian debug sementara dengan CA yang hanya tepercaya untuk localhost dan respons sintetis, bukan situs staging. Tidak ada CA uji di APK standar. Pengujian browser dan axe tidak menggantikan TalkBack, UAT, validasi perangkat fisik, advisory dependensi, pemantauan hosting atau verifikasi backup offsite. Nomor yang disebut di sini adalah fixture uji, bukan data pelanggan.
