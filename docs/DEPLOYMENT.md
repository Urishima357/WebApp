# Rilis pilot bengkel

Gunakan staging privat dan data sintetis sebelum memasukkan data pelanggan. Ini panduan untuk satu origin HTTPS, satu lokasi bengkel, PHP-FPM 8.3+ dan MySQL 8.4 dengan InnoDB. Perintah `python scripts/run_app.py release` memakai hasil build, Apache dan MySQL operasional di loopback Windows. Ini bukan konfigurasi hosting: akses hanya dari komputer lokal, tanpa TLS web, dengan `APP_ENV=local`. Jangan membuka port launcher ke internet atau menjadikan seluruh folder proyek sebagai document root. Di hosting, gunakan paket rilis terpisah dan HTTPS.

## Persiapan dan upgrade

1. Pastikan PHP CLI dan PHP-FPM memiliki PDO MySQL, cURL, Fileinfo, GD dengan JPEG/PNG/WebP, Mbstring, XML, DOM, OpenSSL dan ZIP. Gunakan `upload_max_filesize=5M`, `post_max_size=20M`, `memory_limit=256M` atau lebih sesuai kapasitas, `display_errors=Off`, `expose_php=Off`. Atur batas request proxy ke 20 MiB agar tiga foto dapat terkirim. Gunakan Composer 2, Node.js 22.12+ dan npm sesuai lockfile.
2. Buat rilis baru terpisah dari rilis berjalan, tanpa menyalin `.env`, cache Laravel, sesi, `.local`, `.tools`, `node_modules` atau kredensial lokal. Sediakan direktori `storage` persisten yang tidak disajikan web, `bootstrap/cache` khusus rilis dan izin tulis terbatas bagi PHP. Bila memakai `LARAVEL_STORAGE_PATH` tetapkan path absolut sebagai environment proses, bukan hanya di berkas dotenv. Jangan membuat symlink publik ke `storage/app/private`. Untuk beberapa instance gunakan storage privat bersama dan penyimpanan sesi/cache bersama dengan dukungan lock; akun runtime bawaan tidak mempunyai hak menghapus tabel sesi/cache.
3. Simpan `APP_KEY` acak 32 byte berformat Laravel pada secret manager. Buat sekali per lingkungan, gunakan kembali untuk semua worker dan setelah redeploy. Jangan mengganti kunci setiap deploy. Simpan cadangan kunci terpisah dari data. Akun SQL migrasi berbeda dari runtime. Jangan setel nilai rahasia pada frontend atau APK.
4. Pastikan DB terisolasi dan TLS memverifikasi hostname serta CA. Server SQL harus mewajibkan TLS. Izinkan SELECT dan INSERT hanya pada tabel bisnis yang dibutuhkan, UPDATE hanya pada tabel yang berubah (`users`, `catalog`, `catalog_write_locks`, `document_counters`, `work_orders`, `receipts`, `receipt_lines`, `showroom_units`, `expenses` untuk pembatalan tercatat). Tabel `audit_events` hanya memerlukan SELECT/INSERT, tidak UPDATE/DELETE. `migrations` cukup SELECT, `catalog_write_locks` hanya SELECT/UPDATE. Gunakan daftar persis di `apps/api/database/runtime-grants.json` sesudah migrasi. Pemeriksaan runtime mengharuskan akun khusus dengan grant langsung per tabel, tanpa role, wildcard, akses ke schema lain atau hak delegasi. Jalankan `SHOW GRANTS` sebagai akun aplikasi dan cocokkan hasilnya. Jangan beri izin seluruh schema ke runtime: tabel baru memerlukan peninjauan hak akses tersendiri. Untuk deploy baru, jangan memberi DDL atau GRANT OPTION ke runtime. Cabut akses internet ke MySQL, phpMyAdmin dan PHP-FPM. Jangan mencampur kredensial produksi, staging dan pengujian.
5. Hentikan sementara semua penulis, selesaikan request yang berjalan, cadangkan DB dan foto privat pada titik yang sama, serta uji restore di target baru. Untuk MySQL Windows lokal gunakan [prosedur pilot](../infra/mysql/PILOT-RECOVERY.md), bukan perintah backup ERD. Pada hosting jadwalkan snapshot DB dan media harian terenkripsi, salinan di lokasi terpisah, notifikasi bila gagal dan latihan pemulihan berkala. Tetapkan penanggung jawab, retensi, target waktu pemulihan dan kebijakan penghapusan foto. Script lokal tidak mengatur layanan provider.

## Parameter nonrahasia

Contoh berikut harus disesuaikan sebelum digunakan. `DB_DATABASE` dan `DB_ALLOWED_DATABASE` wajib ditetapkan secara eksplisit dan sama persis pada setiap lingkungan deployment. Gunakan target yang disetujui, bukan input klien. Gunakan nama berbeda untuk staging. Database yang ditandai test/testing dan skema ERD tidak diterima di production. `DB_USERNAME`, `DB_PASSWORD` dan `APP_KEY` harus diisi melalui mekanisme rahasia server.

```dotenv
APP_ENV=production
APP_DEBUG=false
APP_URL=https://bengkel.example.invalid
APP_TIMEZONE=Asia/Jakarta
APP_LOCALE=id
DB_CONNECTION=mysql
DB_HOST=db.example.invalid
DB_PORT=3306
DB_DATABASE=bengkel_live
DB_ALLOWED_DATABASE=bengkel_live
MYSQL_ATTR_SSL_CA=/run/secrets/mysql-ca.pem
SESSION_DRIVER=file
SESSION_COOKIE=gh_live_session
SESSION_SECURE_COOKIE=true
SESSION_LIFETIME=30
CACHE_STORE=file
LOG_CHANNEL=daily
LOG_LEVEL=warning
LOG_DAILY_DAYS=14
TRUSTED_PROXIES=
```

Satu instance dapat menggunakan `file` dengan volume persisten dan hak akses privat. Jangan memilih driver `database` tanpa migrasi dan grant untuk tabel `sessions`, `cache` serta `cache_locks`. Gunakan Redis yang sudah dikonfigurasi dan terisolasi bila perlu distribusi sesi. Bila TLS berhenti di reverse proxy internal, isi `TRUSTED_PROXIES` hanya dengan IP/CIDR proxy yang diketahui. Proxy harus menimpa header forward klien dan meneruskan Host asli serta protokol HTTPS yang benar. Tidak boleh memakai wildcard. Direct HTTPS tidak membutuhkan proxy tepercaya. Pastikan jam OS benar dan zona waktu koneksi MySQL konsisten saat menulis dan membaca histori. Jangan gunakan socket `localhost` bila MySQL perlu TLS; gunakan hostname yang cocok dengan sertifikat. `DB_HOST`, `DB_PORT`, `DB_USERNAME`, dan `DB_PASSWORD` wajib diisi, tidak ada fallback kredensial lokal pada deployment. Untuk PHP-FPM tetapkan `LARAVEL_STORAGE_PATH` ke path absolut yang sama dengan CLI, termasuk saat `clear_env` aktif. Pakai direktori rilis fisik saat membuat cache, lalu alihkan symlink `current` setelah verifikasi.

## Paket web dan API

Dari checkout sumber, jalankan `npm --prefix apps/web ci`, `npm --prefix apps/web test`, lalu `python scripts/package_release.py`. Perintah terakhir membangun frontend di direktori tersendiri dan mencetak nama serta SHA-256 ZIP di `.local/releases/`. Paket berisi build web, sumber API, migrasi, lock Composer, panduan ini dan konfigurasi Nginx dengan hash CSP yang sesuai. Paket tidak memuat `.env`, `vendor`, database, foto privat, log, kunci atau APK. Jangan mengunggah ZIP ke direktori yang bisa diakses web. Cocokkan checksum, ekstrak ke folder rilis kosong di luar document root, dan periksa sumber sebelum menjalankan Composer.

Untuk **ZIP yang sudah dibangun**, lewati perintah npm di server. Jalankan dua perintah Composer di bawah. Atur pemilik dan grup sesuai proses PHP-FPM dan Nginx. Berkas publik memakai mode 0644, berkas internal 0640, direktori runtime 0750 di ZIP. Pastikan PHP-FPM bisa membaca source dan menulis storage privat, serta operator rilis bisa menulis cache saat optimasi. Jangan memakai `chmod -R 777`. Siapkan environment dan storage persisten, lalu ikuti prosedur migrasi. Jangan menimpa data hosting dengan database lokal. Pindah data adalah proses terpisah dengan persetujuan, backup dan verifikasi pemulihan.

Untuk Nginx dengan terminasi HTTPS langsung, gunakan `infra/nginx-app.conf` dari ZIP sebagai include pada blok `server` khusus, bukan file `.in` mentah. Definisikan `upstream gh_php` di blok `http` sesuai socket atau alamat PHP-FPM internal. Muat `mime.types`, gunakan sertifikat dan `server_name` domain tujuan. Contoh bagian dalam blok `server` setelah pengaturan TLS:

```nginx
set $gh_release /srv/garasi/current;
include /srv/garasi/current/infra/nginx-app.conf;
```

`/ready` dan `/up` hanya tersedia dari loopback pada konfigurasi ini. Arahkan pemantau melalui host HTTPS yang benar. Konfigurasi ini menghapus header forward dari klien dan tidak untuk balancer yang menghentikan TLS di hulu. Sesuaikan lokasi rilis, pengaturan log, batas akses, pemantauan dan HSTS di hosting. Validasi `nginx -t` sebelum reload. Jangan layani file konfigurasi atau sumber Laravel sebagai aset.

## Build dan migrasi

Dari root salinan rilis baru:

```sh
composer --working-dir=apps/api install --no-dev --prefer-dist --optimize-autoloader --no-interaction
composer --working-dir=apps/api check-platform-reqs --no-dev
npm --prefix apps/web ci
npm --prefix apps/web test
npm --prefix apps/web run build
```

Periksa advisory dependensi dengan sumber tepercaya yang disetujui organisasi. Jalankan perintah berikut hanya sesudah backup teruji. Gunakan lingkungan migrator terpisah tanpa cache konfigurasi lama. Verifikasi terlebih dahulu hostname, schema, identitas SQL dan CA. Jangan memakai `migrate:fresh`, `db:wipe`, atau skema pengujian untuk upgrade. MySQL dapat melakukan commit DDL walaupun langkah berikutnya gagal.

```sh
cd apps/api
php artisan config:clear
php artisan migrate:status
php artisan migrate --force
php artisan migrate:status
```

Pada instalasi baru `migrate:status` pertama dapat memberitahu bahwa tabel migrasi belum ada. Bila muncul pada instalasi berisi data, hentikan proses dan verifikasi target. Jalankan `php artisan optimize` dengan **variabel runtime**, bukan akun migrator. Gunakan direktori cache per rilis dan lingkungan. Cache memuat rahasia dan tidak boleh masuk repositori. Bila hanya ingin cache API gunakan `php artisan optimize --except=views`. Setelah perubahan lingkungan, buat ulang cache dari lingkungan bersih dan muat ulang worker. Jika mengubah role, password atau format sesi, pengguna perlu masuk ulang. Hanya saat belum ada pengguna, buat satu Owner pertama dengan `php artisan pilot:account <username> owner "Nama Owner"`. Setelah itu perintah terkunci. Owner membuat Admin Staf di aplikasi. Owner atau Admin Staf dapat menambah dan menghapus akun bengkel serta gudang. Untuk mengganti kata sandi Owner aktif yang sudah ada, administrator server berizin menjalankan `php artisan pilot:recover-owner <username>` di terminal privat dan mengisi dua prompt tersembunyi. Perintah mencabut sesi lama dan mencatat pemulihan.

Migrasi 18 Desember 2026 mempertahankan histori, memberi nomor `GR-LEGACY-*` pada penerimaan lama, membuat kode unit dan merekam referensi yang telah digunakan. Biaya yang dibulatkan pada versi lama tidak dapat dipulihkan secara otomatis. Rekonsiliasi duplikat lama, selisih stok dan referensi transfer sebelum cutover. Referensi pemasok harus unik untuk pemasok yang sama pada dokumen yang belum dibatalkan. Referensi transfer manual tidak boleh dipakai lagi untuk WO lain. Jika bank menggunakan nomor berulang, tetapkan format unik yang dapat ditelusuri sebelum penggunaan nyata. Hentikan penulisan jika aturan ini tidak sesuai operasi; jangan mengarang bukti pembayaran.

Migrasi username 19 Desember 2026 mempertahankan ID, email lama, hash sandi, status dan peran. Username dibuat dari bagian email sebelum `@`, dalam huruf kecil. Karakter yang tidak didukung disesuaikan dan benturan diberi akhiran berdasarkan ID. Email bukan kredensial lagi dan akun baru tidak memerlukannya. Periksa pemetaan secara privat (`SELECT id, username, role, is_active FROM users ORDER BY id`), terutama semua Owner lama. Hanya anggota tim inti yang berwenang boleh tetap aktif. Perbarui API dan frontend bersamaan, tutup tab versi lama dan minta pengguna masuk ulang. Jangan jalankan rollback yang menghilangkan username atau mengarang email pengganti.

Migrasi `2026_12_19_000002_archive_staff_accounts` menambahkan `users.archived_at`. Penghapusan tidak menghapus baris pengguna atau transaksi. Tidak ada akun Admin yang dibuat otomatis dan migrasi tidak mengubah status Owner. Pastikan sekurangnya satu Owner aktif dengan kredensial yang diketahui pengelola. Hanya Owner dapat memulihkan akun yang dihapus; pengaktifan merupakan tindakan terpisah. Verifikasi bahwa Admin Staf hanya dapat melihat, membuat dan menghapus akun bengkel dan gudang, bukan data operasional. Server harus meneruskan metode DELETE beserta body JSON, cookie sesi dan token CSRF ke Laravel.

Migrasi `2026_12_20_000001_create_expenses` menambahkan jurnal pengeluaran yang awalnya kosong. Tidak mengubah atau menyalin nota, penerimaan, akun, atau transaksi lama. Terapkan migrasi dan izin tabel `expenses` sebelum mengaktifkan frontend baru. Tidak ada prosedur rollback destruktif untuk jurnal. Untuk mundur setelah jurnal digunakan, pertahankan snapshot yang mencakup jurnal dan tentukan prosedur pemulihan dengan Owner.

## Gerbang rilis

Pada host tujuan, gunakan identitas **runtime**, bukan migrator. Setelah migrasi dan pemberian hak per tabel, pastikan Owner sudah tersedia. Atur `display_errors=Off`, `display_startup_errors=Off`, `expose_php=Off`, `file_uploads=On`, `max_file_uploads` minimal 3, serta batas ukuran di atas pada PHP-FPM. Lindungi `bootstrap/cache` karena hasil optimasi memuat rahasia. Jalankan dari root rilis:

```sh
php apps/api/artisan optimize
php apps/api/artisan pilot:preflight --no-interaction
nginx -t
```

`pilot:preflight` harus berakhir dengan kode 0. Perintah ini menolak mode development, cache yang belum dibuat, cookie salah, target MySQL read-only, hak berlebih atau kurang, perbedaan skema, tidak adanya Owner aktif, dan referensi foto yang hilang atau kosong. Pemeriksaan juga mencocokkan InnoDB, presisi modal, indeks unik serta saldo suku cadang dengan riwayat mutasinya. Jalankan ketika penulis berhenti agar perbandingan konsisten. Perintah tidak mengubah transaksi. Pemindaian media dilakukan saat preflight, bukan tiap probe. Jika gagal, perbaiki baris yang gagal sebelum mengalihkan trafik. Jangan ubah izin ke wildcard demi meloloskan pemeriksaan. Hasil CLI tidak cukup karena konfigurasi PHP-FPM dan CLI dapat berbeda.

Setelah server HTTPS rilis siap secara internal, jalankan dari mesin yang diizinkan mengakses kedua probe. Gunakan Python 3.11+ dan tetapkan `ORIGIN` ke URL HTTPS final tanpa path. Gunakan `--ca /path/ca.pem` hanya bila memakai CA internal, jangan menonaktifkan verifikasi sertifikat.

```sh
python3 scripts/verify_https.py "$ORIGIN" --dist apps/web/dist
```

Pemeriksaan GET ini membandingkan HTML dan aset dengan paket, memeriksa CSP dan hash skrip, TLS, `/up`, `/ready`, sesi anonim yang bertahan dan penolakan delapan kelompok API privat, termasuk pengeluaran. Tidak memakai kata sandi. Jika `/ready` memberi 503, lihat `stage` di log Laravel privat: `runtime`, `database`, `https`, `php-web`, `schema`, `storage`, atau `session-lock`. Jangan hapus pemeriksaan yang gagal. Kode 0 belum menggantikan pengujian login, transaksi, pemulihan, dan persetujuan operasional.

## Penyajian dan verifikasi

- Publikasikan hanya isi `apps/web/dist` pada `/`. Teruskan `/pilot/api/*`, `/up` dan `/ready` ke `apps/api/public/index.php`, dengan URI asli (jangan menghapus prefiks). Batasi probe pada pemantau internal. Jangan arahkan kesalahan API ke HTML SPA. Semua dokumen dan API berada pada origin yang sama, tanpa CORS lintas domain. Gunakan TLS valid, redirect HTTP di tepi dan HSTS setelah HTTPS stabil. Tolak eksekusi PHP di direktori aset serta akses file tersembunyi.
- HTML harus divalidasi kembali setiap deploy; cache panjang hanya untuk aset yang **namanya berisi hash**. Pertahankan aset rilis sebelumnya sampai semua tab lama diperbarui. Jangan cache sesi, JSON terautentikasi, maupun foto privat. Jangan catat query pencarian pelanggan, isi POST atau cookie ke access log.
- Terapkan `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` dan CSP pada **HTML web**. Contoh: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'`. Jika memakai pemantau startup inline, sertakan hash SHA-256 blok script pada HTML hasil build atau gunakan nonce server. Jangan longgarkan `script-src` ke `unsafe-inline`. Tanpa izin inline, tautan muat ulang tetap tersedia. Kebijakan JSON Laravel tidak menggantikan header shell React.
- `GET /up` untuk proses. Wajib `GET /ready` mengembalikan 200 `{"status":"ready"}`; 503 berarti jangan kirim trafik. Verifikasi `GET /pilot/api/session` anonim mengembalikan JSON dengan `user:null`, cookie sesi Secure/HttpOnly/SameSite dan `Cache-Control: private, no-store`. Kemudian login menggunakan akun uji khusus, cek satu halaman berizin, logout, akses tab lama dan pastikan permintaan berikutnya ditolak. Pantau 5xx, 429, kapasitas storage, umur backup, dan masa berlaku CA/sertifikat.
- Sebelum cutover, selesaikan UAT untuk dua perangkat, pengembalian sebagian, draf penerimaan, pembayaran, hasil cetak, jaringan buruk, sesi dan pemulihan data. Untuk Android ikuti [panduan APK](../apps/android/README.md). Jangan mengaktifkan checkout atau pembayaran gateway yang belum terintegrasi.
- **Rollback:** hentikan trafik tulis, pertahankan salinan insiden, pulihkan snapshot database dan media pasangan ke target terisolasi, cocokkan jumlah baris, mutasi, saldo, nomor nota dan foto, lalu alihkan rilis dan koneksi secara terkoordinasi setelah persetujuan. Jangan melakukan rollback migrasi yang akan membuang riwayat atau presisi modal.
