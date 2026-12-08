# GABY — Android WebView shell

Pembungkus ringan (online) untuk aplikasi web Garasi Hobby. Frontend dan API tetap berada di `apps/web/` dan `apps/api/`; proyek ini hanya shell WebView, bukan aplikasi native dan bukan mode offline.

Status: **Tahap 2** — WebView shell + file chooser foto + print bridge nota. Build debug sukses; uji runtime menunggu hosting/perangkat.

## Kebutuhan

- JDK 17 (`/usr/lib/jvm/java-17-openjdk-amd64`)
- Android SDK platform `android-35`
- Android build-tools `35.0.0`
- Gradle Wrapper 8.9 (sudah disimpan di repository ini)
- Internet untuk unduhan dependency pertama kali

## Build debug

```bash
cd apps/android
JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 \
ANDROID_HOME="$HOME/Android/Sdk" \
ANDROID_SDK_ROOT="$HOME/Android/Sdk" \
./gradlew --no-daemon assembleDebug
```

Hasil:

```
apps/android/app/build/outputs/apk/debug/app-debug.apk
```

Verifikasi metadata:

```bash
"$HOME/Android/Sdk/build-tools/35.0.0/aapt2" dump badging \
  apps/android/app/build/outputs/apk/debug/app-debug.apk | head -20
```

## URL aplikasi

Tanpa properti URL, APK hanya menampilkan layar “URL belum dikonfigurasi” dan tidak memuat apa pun.

```bash
./gradlew --no-daemon assembleDebug -PgabyAppUrl=https://domain-anda
```

Aturan:

- Wajib `https://`.
- Harus satu origin dengan API (`/pilot/api/`) agar cookie sesi dan CSRF tetap berjalan.
- Gunakan URL final setelah redirect (apex vs `www`). Host yang berbeda dari URL build dianggap tautan luar dan dibuka di browser.
- Jangan memakai `localhost`, `127.0.0.1`, IP LAN, atau domain rekaan di APK production.
- URL bisa diganti tanpa mengubah kode, cukup build ulang dengan properti `-PgabyAppUrl`.

## Fitur Tahap 2

- **Unggah foto**: `<input type="file">` membuka file picker Android (galeri/file), tanpa permission kamera.
- **Print nota**: `window.print()` diarahkan ke print service Android. JS menunggu job print selesai supaya class `ops-print` tidak keburu dihapus.
- **Navigasi**: host yang sama tetap di WebView; host lain dibuka di browser. `target="_blank"`/`window.open` tidak membuka layar kosong.

## Batasan Tahap 2

- Belum diuji di perangkat fisik/emulator (belum ada hosting).
- Kualitas cetak nota perlu dicek di perangkat setelah hosting tersedia.
- Hanya online; `apps/web/dist` tidak dibundel.
- Permission hanya `INTERNET`.

## Struktur

```
apps/android/
├── app/src/main/AndroidManifest.xml
├── app/src/main/java/id/garasihobby/gaby/MainActivity.java
├── app/src/main/res/...
├── gradle/wrapper/...
├── build.gradle.kts
├── settings.gradle.kts
└── gradle.properties
```

Cek kualitas kode:

```bash
./gradlew --no-daemon lintDebug
```

## Catatan keamanan

- `usesCleartextTraffic="false"` dan `MIXED_CONTENT_NEVER_ALLOW` dipertahankan.
- Error sertifikat selalu dibatalkan, tidak pernah dilanjutkan.
- Tidak ada rahasia, token, atau kredensial di proyek ini.
