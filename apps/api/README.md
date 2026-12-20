# Laravel API Garasi Hobby

Laravel 13 menggunakan MySQL InnoDB untuk aplikasi bengkel. Masuk dari **[http://127.0.0.1:5180/](http://127.0.0.1:5180/)** dengan akun server. Tidak ada halaman masuk terpisah.

## Setup satu kali

Butuh PHP 8.3+ dengan PDO MySQL, cURL, Fileinfo, GD (JPEG/PNG/WebP), Mbstring, OpenSSL dan ZIP, Composer 2, Python 3.11+, GnuPG, OpenSSL CLI serta [runtime MySQL lokal](../../infra/mysql/README.md). Pilih PHP yang sama saat menjalankan Composer, aplikasi dan pengujian. Untuk server, baca [panduan rilis](../../docs/DEPLOYMENT.md).

Dari root repo, instal dependensi API dengan Composer yang memakai PHP 8.3+. Pada mesin yang masih memakai PHP 8.2 di PATH, gunakan contoh PHP portable di bawah. Sesuaikan lokasi Composer PHAR bila perlu.

~~~powershell
# Jika PHP pada PATH sudah 8.3+
composer --working-dir=apps/api install

# Alternatif dengan PHP portable
$pilotPhp = (Resolve-Path '.tools/php-8.3.36-1/php.exe').Path
$pilotExt = (Resolve-Path '.tools/php-8.3.36-1/ext').Path
& $pilotPhp -n -d "extension_dir=$pilotExt" -d extension=curl -d extension=fileinfo -d extension=gd -d extension=mbstring -d extension=openssl -d extension=pdo_mysql -d extension=zip C:/composer/composer.phar --working-dir=apps/api install

~~~

Jika MySQL lokal belum disiapkan, jalankan dua perintah pertama berikut. Untuk instance yang sudah diinisialisasi, lewati keduanya. MySQL lokal memakai sertifikat loopback agar PDO dapat melakukan verifikasi TLS.

~~~powershell
python scripts/database/install_runtime.py
python scripts/database/manage.py setup

python scripts/database/pilot.py setup
npm --prefix apps/web ci
~~~

Jika PHP tidak ada di PATH, skrip juga bisa memakai PHP portable yang didukung, `GARASI_PHP` yang menunjuk ke executable PHP, atau instalasi PHP 8.3+ di `C:\laragon\bin\php`. Composer harus dijalankan dengan PHP yang kompatibel dan ekstensi yang sesuai.

### Menjalankan aplikasi

~~~powershell
python scripts/run_app.py account <username> owner "Nama Owner"
python scripts/run_app.py
~~~

Ganti `<username>` dan nama sebelum menjalankan. Perintah hanya berlaku untuk Owner pertama saat tabel pengguna kosong dan meminta kata sandi secara interaktif. Semua akun baru masuk dengan username, bukan email. Tidak ada pendaftaran mandiri atau pembuatan Owner tambahan melalui API. Owner dapat membuat dan mengelola akun Admin Staf, bengkel, dan gudang dari **Akun Staf**. Admin Staf hanya dapat melihat, membuat dan menghapus akun bengkel serta gudang. Admin Staf tidak dapat mengubah peran atau sandi, memulihkan akun, atau membuka data operasional. Perubahan akses atau kata sandi mencabut sesi lama tanpa menghapus histori transaksi. Mode pengembangan memulai MySQL lokal, Laravel (`127.0.0.1:8000`), dan Vite (`127.0.0.1:5180`). Untuk [rilis lokal Apache](../../README.md#jalankan-di-windows), bangun frontend lalu jalankan `python scripts/run_app.py release`. API, `/up`, `/ready` dan web dilayani langsung di port 5180, tanpa membuka port PHP terpisah.

Setup membuat atau menggunakan database aplikasi **garasi_hobby_pilot** dan menyimpan kredensial di berkas lokal yang diabaikan Git. Akun SQL aplikasi hanya dapat membaca, menambah, dan memperbarui data. Akun migrasi terpisah; kedua koneksi memerlukan TLS. Proxy Vite hanya meneruskan API dari alamat loopback.

## Cakupan bengkel

1. Owner membuat katalog dan pemasok. Staf berizin memfinalisasi draft penerimaan. Persediaan bertambah satu kali, kuantitas kemasan dikonversi ke satuan dasar, dan biaya rata-rata diperbarui.
2. Staf bengkel membuat pelanggan, motor, dan WO. Estimasi menyimpan versi jasa dan barang. Perubahan estimasi meminta persetujuan ulang. Dua foto kondisi diunggah sebelum pengerjaan dan hanya dapat dibaca akun berizin.
3. Pengambilan barang yang dikonfirmasi mengurangi persediaan. Jika persediaan kurang, WO masuk **Menunggu Barang**. Staf mengulang pengecekan setelah barang tersedia. Pembatalan WO yang sudah berdampak pada persediaan memerlukan konfirmasi pengembalian dari owner.
4. Staf menandai servis **Siap Diambil**, memverifikasi pelunasan tunai atau transfer, lalu mencetak nota A4 atau menyimpan PDF lewat browser. Serah terima mengubah WO lunas menjadi **Selesai**.

Aplikasi memakai satu lokasi dan kuantitas bulat dalam satuan dasar. Modal dan mutasi memakai empat angka desimal; tagihan dan pelunasan memakai rupiah bulat. Staf bengkel atau Owner dapat mengembalikan sebagian barang yang sudah keluar dengan alasan. Setelah itu revisi estimasi, catat persetujuan baru dan cocokkan jumlah sebelum menyelesaikan pengerjaan. Hanya Owner yang boleh membuka kembali atau membatalkan WO **Siap Diambil** tanpa nota. Nota lunas tetap terkunci. Unit showroom baru disimpan sebagai draf sampai tiga foto lengkap untuk status Tersedia. Label penjualan dan reservasi lama tidak dapat diganti lewat editor katalog. Penjualan motor, POS, QRIS/e-wallet, impor saldo awal dan koreksi/refund final belum menjadi bagian alur pilot ini. UAT dan persetujuan rilis masih diperlukan.

## Kontrak API

Prefiks internal `/pilot/api/` dipertahankan untuk kompatibilitas. Ini bukan alamat halaman pengguna. Kirim `Accept: application/json`. `GET session` memberikan token CSRF dan status login. Gunakan cookie sesi dan header `X-CSRF-TOKEN` untuk mutasi. `POST session` menerima `username` dan `password`, lalu menerbitkan token baru jika berhasil. Laravel mencari username yang dinormalisasi dan akun aktif dengan peran yang diizinkan sebelum memeriksa hash kata sandi. Untuk username berformat valid, akun tidak ditemukan, nonaktif, atau sandi salah memberikan respons 422 yang sama. `POST staff-accounts` menerima `name`, `username`, `role` dan `password`. Owner bisa memilih `admin`, `bengkel` atau `gudang`; Admin Staf (`admin`) hanya dapat memilih `bengkel` atau `gudang`. Username unik tetap dicadangkan setelah penghapusan. Tidak ada endpoint untuk mengelola akun Owner.

`DELETE staff-accounts/{id}` mengarsipkan akun, menonaktifkan akses dan mencabut sesi. Owner membuka arsip dengan `GET staff-accounts?archived=1`, lalu `POST staff-accounts/{id}/restore` untuk memulihkan akun ke daftar dalam keadaan nonaktif. DELETE dan restore wajib menyertakan JSON `revision` dari daftar terbaru. PATCH dari web juga membawa `revision`. Jika respons 409, periksa ulang akun sebelum bertindak. Semua perubahan dicatat dalam histori Owner.

| Area | Operasi |
| --- | --- |
| Sesi | GET/POST/DELETE session |
| Ringkasan Owner | GET summary · agregat operasional dan 90 hari data nota lunas, pengeluaran tercatat serta serah terima per tanggal WIB |
| Pengeluaran (Owner) | GET/POST expenses · POST expenses/{id}/void. Tidak ada penghapusan fisik atau edit pembayaran |
| Showroom (Owner) | GET/POST showroom · GET/POST showroom/{id} · GET showroom/{id}/photo/{front,right,left}. Kirim multipart berisi photo, photo_right, photo_left. |
| Riwayat (Owner) | GET audit dengan filter q, actor, module, from dan to. |
| Akun Staf | GET/POST staff-accounts · DELETE staff-accounts/{id} sesuai batas peran. Khusus Owner: PATCH staff-accounts/{id}, GET arsip, POST staff-accounts/{id}/restore |
| Master | GET catalog · POST customers, vehicles, suppliers, items |
| Penerimaan | GET/POST receipts · GET/PATCH receipts/{id} · POST receipts/{id}/finalize atau cancel |
| WO | GET/POST work-orders · GET work-orders/{id} |
| Pengerjaan | POST work-orders/{id}/estimate, approval, photos, issue, return, finish, reopen, cancel |
| Nota dan serah terima | POST work-orders/{id}/pay, handover · GET work-orders/{id} memuat nota ketika lunas |

Gunakan `page`, `per_page` dan `q` untuk daftar. Katalog mendukung `group=customers|vehicles|catalog|parts|suppliers`. Respons memuat `data`, `page`, `per_page`, `last_page`, `total`. Kirim `request_id` UUID baru per tindakan, gunakan kembali hanya untuk pengulangan tindakan sama. Ambil `revision` terbaru setelah mutasi WO, showroom dan draf penerimaan. Pada WO, `version` mengidentifikasi estimasi, sedangkan `revision` melindungi kondisi operasional termasuk stok. Jika mendapat 409, baca ulang objek dan minta pengguna memeriksa perbedaannya. Jangan otomatis mengirim ulang dengan revisi baru. `GET /up` hanya mengecek proses, `GET /ready` memeriksa kesiapan layanan.

**Pengeluaran dan ringkasan keuangan.** `GET expenses` menerima `from` dan `to` (tanggal `YYYY-MM-DD` inklusif), `category`, `status=active|void|all`, dan paginasi. `POST expenses` menerima `request_id`, `paid_on` (WIB, tidak di masa depan), `category`, `amount` (rupiah bulat positif), `description`, dan `reference` opsional. Kategori: `supplier`, `payroll`, `utilities`, `rent`, `other`. Pengulangan UUID yang sama oleh pencatat dengan data sama tidak membuat baris ganda. Gunakan filter `request_id` dengan `status=all` untuk memeriksa hasil permintaan pencatat saat koneksi putus. Pembatalan memerlukan `reason` dan tidak menghapus histori. `financial_days` pada `summary` memuat `date`, `income`, `expense`, `paid_invoices`, `expenses`, dan `completed_orders`. Nilai uang dikirim sebagai string rupiah. Dashboard hanya menghitung nota servis lunas dan pengeluaran aktif; finalisasi barang masuk tidak dianggap pembayaran.

## Verifikasi

Pada rilis production, jalankan `php artisan pilot:preflight --no-interaction` dari direktori API, sesudah `artisan optimize` dengan akun runtime. Perintah harus ditolak pada server development biasa. Untuk validasi dari jalur web, gunakan `scripts/verify_https.py` dari server yang diizinkan. Lihat [gerbang rilis](../../docs/DEPLOYMENT.md#gerbang-rilis) untuk semua prasyarat. Definisi izin per tabel berada di `database/runtime-grants.json`.

Dari root, gunakan `php apps/api/tests/Feature/release.php` dengan PHP 8.3+, PDO SQLite dan GD untuk menguji kesiapan, migrasi, batas nomor WIB dan pemulihan Owner di SQLite dalam memori. Tes ini tidak memerlukan akun atau MySQL aplikasi.

Jalankan `python scripts/database/test_pilot.py` hanya di lingkungan uji lokal yang sudah disiapkan. Uji membuat data sintetis di `garasi_hobby_pilot_test`, memakai dua worker HTTP loopback dengan cache dan media sementara, lalu memeriksa pencabutan sesi, hak akses, audit, foto hasil dekode, versi WO, persaingan stok, retur sebagian, pengulangan permintaan, penolakan referensi ganda, penerimaan multi-item dan pembayaran. Jangan menjalankan Python dengan `-O` karena suite memerlukan assertion. Tes menolak dua eksekusi simultan pada mesin yang sama. Detail uji browser ada di [README frontend](../web/README.md).
