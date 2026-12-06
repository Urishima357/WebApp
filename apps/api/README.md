# Laravel API Garasi Hobby

Laravel 13 menggunakan MySQL InnoDB untuk aplikasi bengkel. Masuk dari **[http://127.0.0.1:5180/](http://127.0.0.1:5180/)** dengan akun server. Tidak ada halaman masuk terpisah.

## Setup satu kali

Butuh PHP 8.3+ dengan PDO MySQL, cURL, Fileinfo, Mbstring, OpenSSL dan ZIP, Composer, Python, serta [runtime MySQL lokal](../../infra/mysql/README.md). Skrip menggunakan PHP portable dari .tools jika tersedia.

Dari root repo, instal dependensi API dengan Composer yang memakai PHP 8.3+. Pada mesin yang masih memakai PHP 8.2 di PATH, gunakan contoh PHP portable di bawah. Sesuaikan lokasi Composer PHAR bila perlu.

~~~powershell
# Jika PHP pada PATH sudah 8.3+
composer --working-dir=apps/api install

# Alternatif dengan PHP portable
$pilotPhp = (Resolve-Path '.tools/php-8.3.36-1/php.exe').Path
$pilotExt = (Resolve-Path '.tools/php-8.3.36-1/ext').Path
& $pilotPhp -n -d "extension_dir=$pilotExt" -d extension=curl -d extension=mbstring -d extension=openssl -d extension=zip C:/composer/composer.phar --working-dir=apps/api install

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
python scripts/run_app.py account owner@garasi.test owner "Owner Garasi Hobby"
python scripts/run_app.py
~~~

Buat akun Owner sekali saja. Perintah meminta kata sandi secara interaktif. Owner dapat membuat akun bengkel dan gudang dari **Akun Staf**, mengubah peran, menonaktifkan atau mengaktifkannya kembali, dan mengganti kata sandi. Perubahan akses atau kata sandi mencabut sesi lama tanpa menghapus histori transaksi. Launcher memulai MySQL lokal, Laravel (`127.0.0.1:8000`), dan Vite (`127.0.0.1:5180`).

Setup membuat atau menggunakan database aplikasi **garasi_hobby_pilot** dan menyimpan kredensial di berkas lokal yang diabaikan Git. Akun SQL aplikasi hanya dapat membaca, menambah, dan memperbarui data. Akun migrasi terpisah; kedua koneksi memerlukan TLS. Proxy Vite hanya meneruskan API dari alamat loopback.

## Cakupan bengkel

1. Owner membuat katalog dan pemasok. Staf berizin memfinalisasi draft penerimaan. Persediaan bertambah satu kali, kuantitas kemasan dikonversi ke satuan dasar, dan biaya rata-rata diperbarui.
2. Staf bengkel membuat pelanggan, motor, dan WO. Estimasi menyimpan versi jasa dan barang. Perubahan estimasi meminta persetujuan ulang. Dua foto kondisi diunggah sebelum pengerjaan dan hanya dapat dibaca akun berizin.
3. Pengambilan barang yang dikonfirmasi mengurangi persediaan. Jika persediaan kurang, WO masuk **Menunggu Barang**. Staf mengulang pengecekan setelah barang tersedia. Pembatalan WO yang sudah berdampak pada persediaan memerlukan konfirmasi pengembalian dari owner.
4. Staf menandai servis **Siap Diambil**, memverifikasi pelunasan tunai atau transfer, lalu mencetak nota A4 atau menyimpan PDF lewat browser. Serah terima mengubah WO lunas menjadi **Selesai**.

Aplikasi memakai satu lokasi, kuantitas bulat dalam satuan dasar, dan harga rupiah bulat. Sekali konfirmasi, sistem mengambil sisa barang pada versi estimasi yang disetujui. Staf mengonfirmasi pekerjaan dan kuantitas aktual sesuai versi terakhir sebelum menandai Siap Diambil. Selisih ditangani lewat revisi sebelum finalisasi. Histori kepemilikan lintas domain, diskon dan delegasi approval, impor stok, audit lengkap, QRIS/e-wallet, POS, showroom, serta koreksi/refund final masih bagian dari pekerjaan MVP. Penggunaan operasional memerlukan UAT dan persetujuan rilis.

## Kontrak API

Prefiks internal `/pilot/api/` dipertahankan untuk kompatibilitas. Ini bukan alamat halaman pengguna. Kirim `Accept: application/json`. `GET session` memberikan token CSRF dan status login. Gunakan cookie sesi dan header `X-CSRF-TOKEN` untuk mutasi. `POST session` menerbitkan token baru.

| Area | Operasi |
| --- | --- |
| Sesi | GET/POST/DELETE session |
| Ringkasan Owner | GET summary · agregat WO, stok, draf, dan nilai nota servis lunas untuk 90 tanggal terakhir |
| Showroom (Owner) | GET/POST showroom · GET/POST showroom/{id} · GET showroom/{id}/photo. Kirim multipart untuk foto. Tidak membuat transaksi penjualan. |
| Akun Staf (Owner) | GET/POST staff-accounts · PATCH staff-accounts/{id} untuk peran, status aktif, atau reset kata sandi |
| Master | GET catalog · POST customers, vehicles, suppliers, items |
| Penerimaan | GET/POST receipts · POST receipts/{id}/finalize |
| WO | GET/POST work-orders · GET work-orders/{id} |
| Pengerjaan | POST work-orders/{id}/estimate, approval, photos, issue, finish, cancel |
| Nota dan serah terima | POST work-orders/{id}/pay, handover · GET work-orders/{id} memuat nota ketika lunas |

Pembuatan WO dan draft penerimaan menerima request_id UUID dari klien untuk percobaan ulang. Mutasi estimasi, keputusan pelanggan, pemakaian, penyelesaian, dan pembayaran memakai version untuk mencegah perubahan terhadap versi yang sudah kedaluwarsa. Status stok kurang dikembalikan sebagai Menunggu Barang beserta daftar barang.

## Verifikasi

Jalankan **python scripts/database/test_pilot.py** dari root. Uji membuat data sintetis di **garasi_hobby_pilot_test** dan menjalankan dua server HTTP lokal sementara untuk memeriksa sesi, akses role, foto privat, WAC, persaingan atas stok terakhir, reversal, pelunasan, dan serah terima. Frontend memakai npm test dan npm run build.
