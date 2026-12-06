# Brown–gold untuk halaman operasional

## Tujuan

Perluas identitas Ringkasan ke seluruh halaman setelah masuk agar aplikasi terasa konsisten ketika pengguna berpindah dari ringkasan ke pekerjaan harian. Pertahankan tampilan Ringkasan yang sudah disetujui. Desain ditujukan untuk Owner dan staf bengkel/gudang. ENERGY 2 / RHYTHM 2 / MOTION 1 di halaman operasional; Ringkasan mempertahankan ritmenya sendiri.

## Pendekatan

- **Dipilih: panel gelap senada.** Kerangka Espresso, panel Midnight, dan Walnut pada area penyuntingan membedakan baca dan ubah tanpa memutus arah visual Ringkasan. Golden Beige menandai aksi utama atau menu aktif; Butter menandai fokus pada permukaan gelap. Status tetap memakai label dan warna semantisnya sendiri.
- **Tidak dipilih: panel terang di dalam kerangka gelap.** Memberi batas terang yang jelas di sekitar formulir, tetapi lebih jauh dari tampilan Ringkasan. Pengguna memilih panel gelap senada.

## Cakupan dan perilaku

- Terapkan kerangka bersama di Bengkel (daftar dan detail WO), Showroom (katalog, detail dan editor), Stok, Barang Masuk (daftar dan formulir), Pelanggan, Pemasok, Katalog, Akun Staf, dan Lainnya. Aturan yang sama berlaku untuk halaman yang dapat diakses staf; jangan menambah menu untuk peran yang tidak berhak.
- Pakai kembali rel navigasi Ringkasan di desktop. Ikon saja saat diam; hover atau fokus keyboard menampilkan label tanpa menggeser konten; Escape menutup rel, fokus tetap. Pertahankan urutan dan tujuan tautan, skip link, navigasi bawah pada layar sempit atau perangkat sentuh, dan aksi Keluar. Identitas dan peran akun yang sekarang ditampilkan tidak dihapus; tampilkan di rel terbuka dan tetap ada di Lainnya.
- Pakai header operasional ringkas dan rata dengan rel. Pertahankan judul, subjudul, tombol Kembali, dan aksi halaman. Tidak ada pemindahan tombol, kolom, isi panel, atau urutan formulir. Barlow Condensed tetap untuk judul, DM Sans untuk label dan data, ikon raster untuk fungsi yang sama.
- List, tabel, panel, dialog, kontrol formulir, placeholder foto, kondisi kosong, memuat, gagal, dan validasi harus terbaca di atas permukaan gelap. Foto tidak digelapkan untuk mengejar keseragaman. Tombol destruktif, status, dan pesan kesalahan tidak memakai emas sebagai satu-satunya penanda. Tidak menambah animasi atau aset.
- Layar Masuk publik dan layar demo tidak berubah. Nota pada layar boleh mengikuti panel gelap; output print tetap kertas putih, teks gelap, tanpa sidebar atau latar tema.

## Panduan implementasi

Pisahkan token dan rel dari aturan kartu khusus yang sekarang berada di `apps/web/src/styles/summary.css`. Tempatkan tema pada shell login sukses di `apps/web/src/app/App.tsx`, bukan pada `:root`, agar global styles, login, dan demo tidak ikut berubah. Gunakan `Page`, `Panel`, `Button`, `Badge`, dan `FormModal` yang sudah ada. Periksa warna literal di `styles/operations.css`, `styles/showroom-catalog.css` dan aturan komponen yang diwarisi dari `styles/global.css`; override di lingkup tema bila diperlukan. Pertahankan konten React, prop dan permission checks, API, state formulir, serta CSS cetak yang sudah dipakai. Tidak menambah dependensi. Detail nada permukaan dan jarak dapat disesuaikan berdasarkan hasil browser, selama hierarki tetap sama.

## Kriteria selesai

- Build dan tes npm lulus. Pengujian browser membuka setiap rute autentikasi, termasuk detail WO/Showroom, dialog yang relevan, dan Lainnya. Gunakan data uji terisolasi jika akun/database uji tidak tersedia; tidak memakai kredensial operasional.
- Verifikasi fokus Tab/Shift+Tab, Escape, hover, dan reduced motion; mobile tidak bergantung hover. Periksa ukuran target, kontras teks dan kontrol, overflow halaman, dan status/validasi pada beberapa lebar termasuk 320, 375, 768, dan 1440 px. Gunakan Playwright dan axe jika tersedia; laporkan yang tidak dijalankan.
- Periksa mode cetak nota, termasuk label, baris tabel, dan subtotal: jangan wariskan warna teks atau latar gelap ke kertas. Periksa bahwa layar Masuk dan susunan serta hierarki Ringkasan tidak berubah.
- Uji navigasi dengan Owner, staf bengkel, dan staf gudang menggunakan fixture: klik menu yang diizinkan, periksa aktif dan tujuan, serta pastikan menu dan deep link yang tidak diizinkan mengikuti aturan saat ini. Jangan mengubah data pengguna atau aturan bisnis selama verifikasi.
