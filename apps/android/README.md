# GABY: Android WebView shell

Pembungkus ringan untuk aplikasi web Garasi Hobby. Frontend dan API tetap berada di `apps/web/` dan `apps/api/`. Aplikasi ini bekerja secara online; `apps/web/dist` tidak dibundel dalam APK.

## Kebutuhan build

- JDK 17 (gunakan JDK ini untuk menjalankan Gradle, bukan hanya untuk kompilasi Java).
- Android SDK Platform 35 (`android-35`) dan Android SDK Build-Tools 35.0.0.
- Android Gradle Plugin 8.7.3, Gradle Wrapper 8.9 (sudah ada di repo). Jangan mengganti wrapper ke Gradle 9 untuk plugin ini.
- System WebView terbaru yang tersedia untuk perangkat; Android minimal API 26 (Android 8.0).
- Internet untuk unduhan pertama kali. `--offline` hanya bisa dipakai jika semua dependency dan SDK yang diperlukan telah terpasang.

Cek versi Gradle dan JVM dengan `gradlew.bat --version` di Windows atau `sh ./gradlew --version` di Linux/macOS. Pastikan `ANDROID_HOME` mengarah ke direktori SDK yang berisi `platforms` dan `build-tools`; gunakan `ANDROID_SDK_ROOT` yang sama atau tidak perlu mengaturnya. Jangan commit `local.properties`, keystore, atau pengaturan signing lokal.

## Build debug

Dari root repo, Windows (PowerShell, sesuaikan lokasi JDK dan SDK):

```powershell
Set-Location apps/android
$env:JAVA_HOME = 'C:\path\ke\jdk-17'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
.\gradlew.bat --no-daemon assembleDebug lintDebug
```

Linux/macOS:

```bash
cd apps/android
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 # sesuaikan dengan lokasi JDK
export ANDROID_HOME="$HOME/Android/Sdk" # macOS umumnya $HOME/Library/Android/sdk
sh ./gradlew --no-daemon assembleDebug lintDebug
```

`sh ./gradlew` juga bekerja saat checkout Windows tidak membawa bit executable. APK debug tersimpan di `app/build/outputs/apk/debug/app-debug.apk` dan laporan lint di `app/build/reports/lint-results-debug.html`.

Contoh memeriksa versi package dan target SDK, dari direktori `apps/android` (Linux/macOS):

```bash
"$ANDROID_HOME/build-tools/35.0.0/aapt2" dump badging app/build/outputs/apk/debug/app-debug.apk
```

## URL aplikasi

Tanpa `gabyAppUrl`, APK menampilkan pesan “URL belum dikonfigurasi” dan tidak membuat WebView. URL yang tidak valid juga tidak dimuat. Gunakan URL HTTPS final dan tersertifikasi.

```bash
sh ./gradlew --no-daemon assembleDebug -PgabyAppUrl=https://contoh.invalid
```

Di Windows, ganti `sh ./gradlew` dengan `.\gradlew.bat`. `contoh.invalid` hanya placeholder, bukan server yang dapat digunakan.

- Satu origin (skema HTTPS, hostname, port efektif) untuk frontend, API (`/pilot/api/`), dan aset aplikasi. Port `443` yang eksplisit setara dengan port default.
- Gunakan URL akhir setelah redirect (misalnya apex vs `www`). Redirect ke origin yang berbeda, HTTP, dan URL berisi kredensial ditolak. Navigasi kembali menggunakan entri riwayat yang berasal dari origin aplikasi.
- Tautan HTTPS ke situs lain hanya diteruskan ke browser jika diawali tindakan pengguna pada halaman utama, bukan redirect otomatis. Popup tidak mempunyai WebView tersendiri; tautan tab baru diproses dengan kebijakan navigasi yang sama.
- Jangan gunakan `localhost`, `127.0.0.1`, IP LAN, domain contoh, kredensial, atau rahasia di URL APK production. Alamat server merupakan konfigurasi publik di APK.

## Perilaku aplikasi

- **Pemilihan foto:** pemilih dokumen Android menyediakan tipe JPEG, PNG, atau WebP sesuai input web. Hanya URI `content://` dengan izin baca yang diterima; hasil lain ditolak. Aplikasi tidak meminta izin kamera atau storage, dan tidak menyimpan izin baca permanen. Validasi isi dan batas ukuran tetap dilakukan oleh frontend/API.
- **Cetak atau Simpan PDF:** tombol nota servis menggunakan layanan cetak Android dengan preferensi ukuran A4. Kanal pesan khusus cetak hanya diteruskan ke frame utama pada origin HTTPS aplikasi. Saat pengguna menekan tombol, hanya teks nota yang dipindahkan ke WebView cetak sementara tanpa JavaScript, akses berkas, jaringan, atau bridge. Karena terpisah dari halaman kerja, penguncian sesi saat aplikasi berpindah ke layanan cetak tidak membuat pratinjau kosong. Halaman cetak dilepas saat proses selesai atau dibatalkan. Browser biasa menggunakan CSS cetak tanpa class sementara di `body`.
- **Kesalahan:** kegagalan sertifikat tidak dapat dilewati. Kesalahan jaringan dan HTTP pada halaman utama mempunyai pesan dan tombol Coba lagi. Kesalahan gambar atau request API tidak menggantikan seluruh halaman; ditangani di web. Retry halaman menggunakan GET agar POST transaksi tidak dikirim ulang otomatis.
- **Pemulihan:** shell memulihkan riwayat yang diizinkan ketika Activity dibuat ulang dan mengganti WebView jika renderer berhenti. Jika draf transaksi belum disimpan saat renderer/process berhenti, draf di memori web mungkin hilang. Layar konfigurasi dan kesalahan bisa digulir saat teks sistem diperbesar. Pinch zoom tersedia di WebView. Tombol Back/gestur mengikuti riwayat aplikasi; saat tidak ada tujuan sebelumnya, perilakunya sama dengan aplikasi Android lain.

## Build release dan distribusi

Gunakan `assembleRelease` dengan URL production HTTPS final, setelah deployment yang disetujui siap. APK release yang dihasilkan tanpa konfigurasi signing bukan APK siap distribusi. Tanda tangani dengan keystore release melalui Android Studio **Generate Signed App Bundle / APK** atau konfigurasi signing tersendiri yang tidak disimpan di repository. Jangan memakai keystore debug untuk release. Untuk APK hasil signing, verifikasi dengan `apksigner verify --verbose --print-certs` dari Build Tools 35.0.0. Simpan kunci signing dengan aman; pembaruan harus memakai identitas aplikasi dan signing key yang sama serta `versionCode` lebih tinggi. Jangan membagikan APK release sebelum pengujian runtime berhasil.

## Uji regresi tanpa Android

Ada pengujian JVM ringan di `tests/OriginTest.java`, tanpa Android SDK, dependency JUnit, atau koneksi ke server. Dari `apps/android`, gunakan direktori output yang diabaikan Git:

```bash
mkdir -p build/origin-test
javac --release 17 -d build/origin-test app/src/main/java/id/garasihobby/gaby/AppOrigin.java tests/OriginTest.java
java -cp build/origin-test id.garasihobby.gaby.OriginTest
```

Di Windows PowerShell, ganti `mkdir -p build/origin-test` dengan `New-Item -ItemType Directory -Force build/origin-test`.

Jalankan `assembleDebug lintDebug` dan uji di emulator/perangkat dengan server uji HTTPS yang disetujui serta data sintetis:

1. Login, buka beberapa menu, lalu Back, termasuk setelah rotasi dan Activity dibuat ulang. URL tanpa konfigurasi/invalid tidak memulai WebView.
2. Redirect satu origin tetap di aplikasi; redirect beda hostname, port, atau skema tidak boleh mengambil alih WebView. Tautan eksternal HTTPS yang diklik terbuka di browser. Cek bahwa WebView release tidak bisa di-debug menggunakan DevTools.
3. Uji koneksi putus, sertifikat invalid, respons HTTP 403/500 halaman utama, ketukan Coba lagi, serta kegagalan renderer. Uji kesalahan pada gambar agar tidak menutup halaman yang sudah tampil.
4. Pilih foto JPEG/PNG/WebP, batalkan pemilih, coba pilihan yang tidak didukung, dan pilih ulang. Upload foto kemudian buka fotonya pada aplikasi.
5. Buka WO uji yang telah lunas, cetak nota, pilih PDF, cek A4 dengan isi nota lengkap dan tanpa menu aplikasi. Batalkan dialog cetak lalu cetak kembali. Periksa nota panjang lebih dari satu halaman.
6. Cek ukuran layar HP kecil dan tablet, orientasi tegak/mendatar, zoom, ukuran teks terbesar, TalkBack, keyboard, tombol Back, dan kontras pada layar native serta web. Periksa console WebView debug untuk error.

Verifikasi lokal revisi ini: 38 cek origin JVM, Gradle Wrapper 8.9, `assembleDebug`, `lintDebug`, verifikasi tanda tangan debug dan target SDK 35 lulus. Pengujian menggunakan JDK 17 serta platform dan Build Tools 35.0.0 di direktori sementara, bukan pemasangan permanen. APK standar tanpa URL menampilkan layar konfigurasi. Varian uji terpisah dengan CA khusus localhost dan respons sintetis di emulator API 37 berhasil pulih dari HTTP 503, membuka WO dan menampilkan pratinjau cetak Android A4 lengkap. Membatalkan cetak kembali ke nota, lalu Back kembali ke daftar. Pemilih dokumen Android juga berhasil dibuka, dibatalkan, dibuka lagi, dan mengirim gambar sintetis sebagai JPEG ke server uji. CA uji tidak termasuk source atau APK standar. Uji ulang dengan origin staging yang sesungguhnya, perangkat fisik, TalkBack, penyimpanan PDF dan printer tujuan sebelum distribusi. Jika Android membuat ulang Activity saat galeri terbuka, callback dokumen lama tidak digunakan kembali: periksa WO dan pilih ulang foto.

## Catatan keamanan

- Permission aplikasi hanya `INTERNET`. Cleartext dan mixed content ditolak, akses file/content dari halaman web dinonaktifkan, dan cookie pihak ketiga dinonaktifkan. Safe Browsing tetap aktif pada WebView yang mendukungnya.
- WebView mengandalkan backend yang tepercaya. Native messaging tidak memberi kemampuan mencetak pada origin lain. Sebagai lapisan tambahan, backend wajib memakai CSP yang membatasi frame, script, dan koneksi yang dapat dimuat.
- WebView debugging hanya tersedia pada build debug, bukan release. Gunakan build debug dengan data uji saja; jangan distribusikan ke operator produksi.
