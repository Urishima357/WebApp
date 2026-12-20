# Garasi Hobby: bengkel, bukan template SaaS

Reading this as: aplikasi operasional bengkel dan showroom untuk tim Garasi Hobby, custom atelier sesuai proyek Stitch 16675435225937797520, ENERGY 2 / RHYTHM 2 / MOTION 3 pada transisi konteks dan foto, tanpa gerak dekoratif berulang.

## Arah yang dipertahankan

- Lima swatch dari referensi pemilik menjadi dasar seluruh antarmuka: espresso `#1A0F0A` untuk bingkai dan inka gelap, cokelat kayu `#3A2316` untuk panel gelap, walnut `#5B3B2A` untuk aksi utama di atas krem, taupe `#A68C7B` sebagai aksen, dan krem `#F4EFEA` untuk panel terang serta teks di latar gelap. Warna permukaan pendukung diturunkan dari kelima swatch. Status selalu disertai teks, bukan bergantung pada warna.
- Barlow Condensed mengingatkan tulisan papan bengkel; DM Sans membuat tabel, formulir, dan nominal tabular terbaca. Keduanya lokal, bukan font baru.
- Login, Ringkasan, modul operasional, dan bingkai Android menggunakan palet yang sama. Login tetap krem. Setelah masuk, pilihan terang atau gelap berlaku di seluruh modul, tersimpan di browser, dan tidak berubah saat berpindah halaman.
- Di desktop, header judul dan aksi mengikuti tepi atas rel. Rel ikon 72 px melebar ke 232 px di atas konten. Ruang di sekeliling emblem dan sebelum menu pertama memisahkan identitas bengkel dari navigasi. Di HP, navigasi bawah tetap berlabel. Ukuran 12 px dikhususkan untuk metadata dan label navigasi.
- Panel 12 px mengelompokkan satu jenis keputusan; kontrol 8 px, badge 6 px. Ruang 24-32 px memisahkan modul, 12-16 px mengikat isi.
- Katalog motor mengikuti komposisi foto besar + nama + tahun/harga dari Stitch. Foto belum tersedia tetap placeholder berlabel, bukan motor fiktif.
- Emblem raster memakai siluet pintu rolling door: bingkai krem dan tiga bilah tembaga dengan kontras yang tetap terlihat pada favicon. Piktogram stensil mengacu pada penandaan peti perkakas dan tetap dipakai untuk navigasi dan tindakan.
- Aset publik memakai format raster PNG/WebP. Tidak ada ikon SVG.
- Tabel dan formulir memakai permukaan netral sesuai tema yang dipilih. Mode cetak nota tetap hitam di atas putih, terlepas dari tema layar.
- Foto referensi dekoratif bukan inventaris. Angka di ruang kerja utama hanya berasal dari Laravel dan MySQL.

## Ringkasan Owner

Reading this as: buku kerja keuangan dan operasional untuk Owner bengkel, ENERGY 2 / RHYTHM 3 / MOTION 1. Ringkasan membuka dengan filter 7, 30, atau 90 hari dan satu jalur langsung untuk mencatat pengeluaran. Nilai selisih kas mendapat panel espresso agar langsung terbaca sebelum pemasukan dan pengeluaran. Di HP, angka keuangan tetap lebih dulu, diikuti grafik dan kegiatan bengkel.

- Satu sumbu rupiah membandingkan pembayaran servis dan pengeluaran per hari. Garis solid dan penanda bulat menandai pemasukan; garis putus-putus dan penanda kotak menandai pengeluaran. Seri memakai kontras terang-gelap dari satu keluarga warna, bukan pengodean berdasarkan rona. Legenda teks, pilihan tanggal dengan keyboard, tooltip, dan tabel harian menghindari pengandalan pada warna saja. Keduanya tetap memakai inka teks yang sama. Grafik punya keadaan kosong, bukan grafik buatan untuk mengisi bidang.
- Pemasukan hanya nota yang sudah dibayar. Pengeluaran hanya catatan pembayaran aktif menurut tanggal WIB. Selisih arus yang tercatat bukan laba bersih dan bukan saldo bank. Angka servis selesai mengikuti periode; WO aktif, stok habis, dan draf adalah kondisi saat ini. Angka ditampilkan dengan label, tanpa mengandalkan warna.
- Judul Barlow Condensed mempertahankan karakter papan bengkel. Nominal DM Sans tabular memudahkan membandingkan panjang angka. Jarak antarbagian memisahkan kas, kegiatan, dan tindak lanjut tanpa bayangan dekoratif.
- Rel desktop melebar di atas area kerja saat disorot atau menerima fokus. Escape mengembalikan rel ke lebar semula tanpa memindahkan fokus. Indikator halaman aktif berbeda dari garis fokus, dan reduced motion menonaktifkan transisi rel. Navigasi bawah mengikuti izin yang sama.

## Jurnal pengeluaran

ENERGY 2 / RHYTHM 2 / MOTION 1. Owner melihat tanggal bayar, kategori, keterangan, referensi opsional, jumlah, dan status. Daftar memisahkan metadata dan rupiah, dengan baris detail utuh pada HP untuk mencegah nominal pecah. Formulir dan konfirmasi pembatalan memanfaatkan dialog yang sudah ada. Konfirmasi pembatalan memakai tombol gelap dengan teks tindakan yang eksplisit. Catatan batal tetap dapat dilihat melalui filter status beserta alasannya. Permintaan simpan yang belum terkonfirmasi memakai pemeriksaan ulang dengan ID yang sama; tidak menyimpan keterangan transaksi di browser.

## Layar masuk

ENERGY 2 / RHYTHM 1 / MOTION 1. Desain asli: merek di kiri atas dan satu kartu krem sebagai fokus di tengah. Halaman login tidak mengikuti preferensi tema ruang kerja dan tidak memiliki tombol tema.

- Emblem pintu rolling door dan tulisan Bengkel · Priok memberi konteks tempat. Foto referensi motor custom mengisi layar; lapisan gelap menyisakan detail motor di pinggir sambil menjaga tulisan merek terbaca.
- Panel krem yang buram memisahkan formulir dari detail foto bengkel. Bayangan memisahkan panel dari foto, dan sudut panel lebih besar dari sudut kontrol.
- Barlow Condensed menghubungkan judul dengan papan bengkel dan DM Sans menjaga label mudah dipindai. Jarak antara pengantar dan formulir memisahkan konteks dari tindakan; jarak mengecil di HP tanpa mengecilkan target sentuh. Walnut menandai tombol utama dan fokus.
- Ikon pintu, pengguna, gembok, dan mata membedakan akses tim, username, kata sandi, dan pengaturan visibilitas sandi. Label tetap terlihat setelah pengisian. Bantuan kata sandi membuka petunjuk menghubungi pengelola; tidak ada tombol penyedia akun yang belum terintegrasi.
- Foto tidak bergerak. Umpan balik proses masuk memakai teks, dan perubahan visual tombol hanya mengonfirmasi interaksi.

## Ruang kerja setelah masuk

ENERGY 2 / RHYTHM 2 / MOTION 1. Kelompok navigasi mengikuti pekerjaan nyata: Operasional, Keuangan, Data Bengkel, dan Administrasi. Ikon stensil menghubungkan menu, judul, dan jenis rekaman. Rel dapat diperluas tanpa menggeser posisi ikon dan halaman. Rel espresso membingkai daftar dan dialog: panel krem di mode terang, panel cokelat kayu di mode gelap. Identitas akun tampil pada rel terbuka dan di Lainnya. Taupe menandai halaman aktif dengan teks espresso. Tombol utama memakai walnut di mode terang dan taupe terang di mode gelap agar mudah dikenali. Jurnal Pengeluaran, tabel, dan formulir menggunakan peran warna yang sama dengan Ringkasan. Garis antarbaris memudahkan pemindaian dan angka saldo tetap tabular. Di HP, nama rekaman memakai baris penuh sebelum status atau tindakan, tanpa mengubah urutan kerja.

## Showroom

ENERGY 2 / RHYTHM 2 / MOTION 1. Kartu setara memudahkan perbandingan unit: foto berbingkai 4:3 di atas, tahun dan odometer sebelum nama, harga dengan penekanan kontras krem di bawah. Barlow Condensed memisahkan nama dan harga dari metadata DM Sans. Detail menaruh foto lebih lebar daripada spesifikasi di desktop, lalu menyusunnya vertikal di HP. Status selalu tertulis. Katalog hanya memuat unit operasional; saat belum ada unit, tampilkan keadaan kosong dan tindakan tambah unit. Ikon motor stensil yang sudah ada menandai ruang foto kosong, bukan menggantikan foto stok. Tidak ada animasi atau aset baru.

## Akun Staf

ENERGY 2 / RHYTHM 2 / MOTION 1. Daftar memakai satu panel bergaris seperti buku kerja bengkel. Nama dan username dikelompokkan di kiri agar Owner atau Admin Staf tahu akun mana yang dipilih; di HP identitas mendapat satu baris penuh agar username panjang tidak mendorong tombol. Barlow Condensed mempertahankan karakter judul bengkel, dengan DM Sans untuk data akun. Aksen taupe menandai tindakan tambah dan simpan; warna status hanya mendukung label tertulis. Ikon perisai yang sudah ada menandai pengelolaan akses. Tombol Hapus memakai warna bahaya dan dialog konfirmasi berisi identitas serta konsekuensi. Hanya Owner melihat arsip dan tindakan pemulihan. Navigasi HP Admin Staf membagi lebar antara Akun Staf dan Lainnya. Formulir memakai dialog standar untuk memisahkan perubahan akses dari daftar tanpa menambah animasi baru.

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
