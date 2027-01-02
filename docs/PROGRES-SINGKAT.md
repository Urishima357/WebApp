# Progres Garasi Hobby — ringkas

**Per 2 Januari 2027 (mode sprint).** Update terakhir: 2 Jan 2027 20:xx WIB.

## Sudah jadi ✔ (MVP lengkap)

- **Backend pilot bengkel (Laravel 13, MariaDB 10.11 port 3307)**: auth pelanggan, reservasi & antrian (slot + kuota), Garasi Saya (CRUD motor), tracking WO + estimasi approval, katalog showroom + WA.
- **Alur Booking → WO selesai (T-01..T-04)**:
  - `work_orders.booking_id` FK unik + `bookings.arrived_at` (migrasi 2027_01_02_000001)
  - Booking simpan `vehicle_id` (validasi milik akun, fallback plat app lama, snapshot dari `vehicles`)
  - Status booking: `booked → arrived` (WO dibuat) + `expired` turunan (slot lewat), `cancelled` diblokir kalau sudah `arrived`
  - Endpoint `POST /pilot/api/bookings/{booking}/work-order` → WO `Inspeksi` idempoten
  - Panel "Booking masuk" staf: filter default jadwal belum lewat (`?date=` override), tombol **Buat WO**
  - Daftar/detail WO staf & pelanggan kirim `booking_number` + `queue_code` (format `A-003`)
  - Mobile `ServicesScreen` & `ServiceDetailScreen` tampilkan nomor booking + antrian
- **Mobile (Kotlin 2.0, Compose, Gradle 8.9)**: Splash, Auth, Home, Reservasi, Garasi, Servis (WO + antrian), Showroom, Profil — semua pakai API asli.
- **APK debug 0.2.0-debug** terinstall di HP TECNO LH7n via USB + Wi-Fi adb, base URL `http://localhost:8080/pilot/api/customer/`.
- **Alur end-to-end teruji 2 Jan 2027**: register baru → booking → web terima jadi WO (`Menunggu Persetujuan`) → estimasi → approval → stok → selesai → bayar → serah terima. **Normal.**

## Belum beres

- **Sinkron PRD §8.2** (T-05/T-06) — dokumen alur booking dari app belum masuk PRD.
- **Commit/push WebApp lokal** — perubahan `config/database.php`, halaman Bengkel booking, migrasi baru.
- **Deploy hosting InfinityFree** — menunggu folder WebApp + kredensial FTP/VistaPanel.

## Catatan teknis

- Layanan lokal: Laravel `:8080` (API mobile), Laravel `:8000` + Vite `:5180` (web staf), MariaDB `:3307`.
- `adb reverse tcp:8080 tcp:8080` (USB) / Wi-Fi adb `192.168.100.11:5555` (HP).
- Akun staf sementara `teswo` (role bengkel) sudah diarsipkan.
- Test PHPUnit `release.php` tidak jalan lokal (butuh `pdo_sqlite`).
- Bug crash koneksi putus (`ConnectException`) sudah difix via `GabyCoroutineExceptionHandler` (2 Jan).
- Bug hang app (server 500: `cancel_reason` missing di SELECT) sudah difix di `PilotCustomerWorkOrders` (2 Jan 19:35).

## Siapa kerjakan apa

- **Ilyas**: backend + mobile + uji lokal + docs.
