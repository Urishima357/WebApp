# Garasi Hobby: bengkel, bukan template SaaS

Reading this as: aplikasi operasional bengkel dan showroom untuk tim Garasi Hobby, custom atelier sesuai proyek Stitch 16675435225937797520, ENERGY 2 / RHYTHM 2 / MOTION 3 pada transisi konteks dan foto, tanpa gerak dekoratif berulang.

## Arah yang dipertahankan

- Krem `#F6F3EC` sebagai meja kerja, charcoal `#292D2C` sebagai rangka, tembaga gelap `#914B2D` hanya untuk aksi utama. Sage dan merah hanya menyatakan status.
- Barlow Condensed mengingatkan tulisan papan bengkel; DM Sans membuat tabel dan formulir terbaca. Keduanya lokal, bukan font baru.
- Ringkasan mengikuti layar Stitch `6498508645f54b09b0c08a1104f6d39a` dan mobile `e24a40c9d8b243cc88d47badac96dd26`: panel pendapatan, pembayaran, servis penuh, lalu showroom dan stok. Bukan versi buku kerja tanpa panel dari revisi sebelumnya.
- Desktop punya header judul/tanggal/aksi satu tingkat, sidebar 220-248 px, body 14-16 px. Mobile memiliki kartu servis, bukan tabel desktop yang diperkecil. Ukuran 12 px hanya metadata.
- Panel 12 px mengelompokkan satu jenis keputusan; kontrol 8 px, badge 6 px. Ruang 24-32 px memisahkan modul, 12-16 px mengikat isi.
- Katalog motor mengikuti komposisi foto besar + nama + tahun/harga dari Stitch. Foto belum tersedia tetap placeholder berlabel, bukan motor fiktif.
- Emblem raster memakai siluet pintu rolling door: bingkai krem dan tiga bilah tembaga dengan kontras yang tetap terlihat pada favicon. Piktogram stensil mengacu pada penandaan peti perkakas dan tetap dipakai untuk navigasi dan tindakan.
- Aset publik memakai format raster PNG/WebP. Tidak ada ikon SVG.
- Tema terang tetap: tabel, formulir, dan nota dipakai sepanjang hari di bengkel. Charcoal membatasi navigasi, bukan memaksa halaman gelap.
- Foto hanya referensi demo, bukan inventaris nyata. Angka berasal dari state demo dengan penanda yang terlihat.

## Ringkasan operasional

ENERGY 2 / RHYTHM 2 / MOTION 1. Ringkasan Owner memakai angka Laravel. Panel charcoal memusatkan perhatian pada WO aktif; daftar berlabel menampilkan urutan kerja tanpa legenda atau kode warna. Stok dan penerimaan dikelompokkan agar bisa dipindai berdampingan di desktop dan dibaca berurutan di HP. Barlow Condensed membedakan angka utama dari label DM Sans. Tautan memakai kontrol yang sama dengan halaman kerja, tanpa animasi grafik.

## Layar masuk

ENERGY 2 / RHYTHM 1 / MOTION 1. Susunan referensi tetap: merek di kiri atas dan satu kartu fokus di tengah. Palet operasional tidak berubah.

- Emblem pintu rolling door dan tulisan Bengkel · Priok memberi konteks tempat. Foto referensi motor custom mengisi layar; lapisan gelap menyisakan detail motor di pinggir sambil menjaga tulisan merek terbaca.
- Kartu krem mengingatkan permukaan meja kerja dan tetap buram agar formulir tidak bersaing dengan foto. Tepi serta bayangan hangat memisahkan kartu dari latar. Sudut kartu lebih besar dari sudut kontrol.
- Barlow Condensed menghubungkan judul dengan papan bengkel dan DM Sans menjaga label mudah dipindai. Jarak antara pengantar dan formulir memisahkan konteks dari tindakan; jarak mengecil di HP tanpa mengecilkan target sentuh. Tembaga menandai tombol utama dan fokus.
- Ikon pintu, amplop, gembok, dan mata menunjukkan fungsi masing-masing. Label tetap terlihat setelah pengisian. Bantuan kata sandi membuka petunjuk menghubungi pengelola; tidak ada tombol penyedia akun yang belum terintegrasi.
- Foto tidak bergerak. Umpan balik proses masuk memakai teks, dan perubahan visual tombol hanya mengonfirmasi interaksi.

## Ruang kerja setelah masuk

ENERGY 2 / RHYTHM 2 / MOTION 1. Kelompok navigasi mengikuti pekerjaan nyata: Operasional, Data Bengkel, dan Administrasi. Ikon stensil yang sama menghubungkan menu, judul, dan jenis rekaman. Krem yang sedikit lebih hangat membedakan formulir yang mengubah data dari panel baca. Garis antarbaris menjaga buku kerja mudah dipindai, sementara angka saldo memakai bentuk tabular. Pada Ringkasan, angka WO aktif menjadi fokus di panel charcoal; bilah pintu bengkel memberi konteks visual tanpa membawa informasi dan disembunyikan di HP. Status servis tetap berupa daftar angka berlabel, karena jumlah persis lebih berguna daripada grafik tanpa dimensi waktu. Di HP, nama rekaman memakai baris penuh sebelum status atau tindakan; ikon, tombol, dan panel mempertahankan jarak yang konsisten tanpa gerak baru.

## Showroom

ENERGY 2 / RHYTHM 2 / MOTION 1. Kartu setara memudahkan perbandingan unit: foto berbingkai 4:3 di atas, tahun dan odometer sebelum nama, harga tembaga di bawah. Barlow Condensed memisahkan nama dan harga dari metadata DM Sans. Detail menaruh foto lebih lebar daripada spesifikasi di desktop, lalu menyusunnya vertikal di HP. Status selalu tertulis, dan unit contoh diberi tanda tersendiri. Ikon motor stensil yang sudah ada menandai ruang foto kosong, bukan menggantikan foto stok. Tidak ada animasi atau aset baru.

## Akun Staf

ENERGY 2 / RHYTHM 2 / MOTION 1. Daftar memakai satu panel bergaris seperti buku kerja bengkel. Nama dan email dikelompokkan di kiri agar Owner tahu akun mana yang dipilih; di HP identitas mendapat satu baris penuh agar email panjang tidak mendorong tombol. Barlow Condensed mempertahankan karakter judul bengkel, dengan DM Sans untuk data akun. Tembaga menandai tindakan tambah dan simpan; sage dan merah hanya membantu membedakan status akses yang juga tertulis. Ikon perisai yang sudah ada menandai pengelolaan akses. Formulir memakai dialog standar untuk memisahkan perubahan akses dari daftar tanpa menambah animasi baru.

## Motion yang punya pekerjaan

| Momen | Alasan | Perilaku |
| --- | --- | --- |
| Navigasi | Menjaga konteks antarhalaman | CSS konten 360 ms, heading 300 ms, shell tetap; native View Transition hanya foto katalog/detail 420 ms agar menu operasional tidak menahan klik |
| Tab | Menunjukkan pilihan bergerak | Garis indikator bergeser 180 ms, keyboard langsung berpindah |
| Dialog | Memisahkan tugas sementara | Masuk 320 ms, keluar 180 ms; desktop scale kecil, mobile bottom sheet; backdrop berpasangan |
| Foto detail | Menghubungkan thumbnail dengan foto utama | Crossfade 180 ms, tidak menggeser formulir |
| Tombol dan kartu motor | Mengonfirmasi sentuhan | Tekan langsung; lepas 140 ms. Foto membesar sedikit saat hover/fokus |
| Transaksi sukses | Menegaskan hasil yang sudah tersimpan | Stempel centang 280 ms, tidak ada confetti atau klaim pembayaran dari animasi |

Kurva `cubic-bezier(0.22, 1, 0.36, 1)`. Tidak ada animasi baris tabel, parallax formulir, loop dekoratif, atau scroll reveal yang menyembunyikan data. Reduced motion menghilangkan perpindahan spasial. Tidak menambah dependency motion.
