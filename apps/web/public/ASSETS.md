# Aset demo

Foto `images/w175.jpg`, `images/xsr.jpg`, `images/ninja.jpg`, dan `images/workshop.jpg` berasal dari URL aset pada desain Stitch proyek `16675435225937797520` milik pengguna. Foto contoh bukan dokumentasi inventaris atau kondisi motor pelanggan asli. Resolusi sumber terbatas (237-512 px), tidak diklaim sebagai foto produksi.

Font lokal DM Sans (variable Latin) dan Barlow Condensed 600 (Latin) diunduh dari Google Fonts. Keduanya berlisensi SIL Open Font License 1.1; lihat `fonts/DM-Sans-OFL.txt` dan `fonts/Barlow-OFL.txt`.

Sumber font: https://github.com/google/fonts/tree/main/ofl/dmsans dan https://github.com/google/fonts/tree/main/ofl/barlowcondensed.

## Aset raster, 9 November 2026

Pengguna menyetujui konsep dua garis tembaga + G dan piktogram stensil. GPT Image 2.5 Sunburst dicoba, tetapi provider mengembalikan `Codex did not return an image. Account may not be entitled`. Pengguna memilih Canva lewat browser sebagai pengganti. Tidak ada aset hasil Sunburst yang dipakai.

Logo, tiga lembar berisi masing-masing sembilan ikon, dan foto motor berselimut dibuat melalui Lab Imajinasi Canva, model `Canva Craft-1 2K`, kualitas Premium, akun Keqing Account. Operasi ini melalui browser, bukan MCP Canva. Generasi tersimpan di riwayat Lab Imajinasi, bukan desain presentasi baru. Tidak ada desain lama yang ditimpa.

- Logo Canva lama memakai dua garis tembaga dan huruf G. Logo ini sudah diganti dengan emblem rolling door yang dijelaskan di bawah.
- `icons/*.png`: 27 piktogram dari lembar 1 varian 4, lembar 2 varian 2, lembar 3 varian 3. Dipotong, latar putih diubah menjadi alpha, serpihan pinggir dihapus. Pewarnaan UI lewat CSS mask, bukan vektor. Rotasi memakai aset yang sama untuk kembali, turun, dan tutup.
- `images/motor-placeholder.webp`: varian kedua foto berselimut. Hanya placeholder, bukan data inventaris. Komponen mengumumkan foto belum tersedia melalui alt.

Tidak ada SVG di source, aset publik, favicon, atau manifest. Foto operasional yang diunggah pengguna tidak boleh ditempatkan di public pada implementasi produksi; gunakan private storage melalui backend.

Pada revisi visual kedua, halaman masuk memakai `images/workshop.jpg` setelah Sunburst mengembalikan error entitlement.

## Aset layar masuk

- `images/workshop.jpg` (512×279): foto referensi motor custom yang dipakai sebagai latar dekoratif halaman masuk.
- `images/login-sky.png` (1536×1152): aset revisi sebelumnya, tidak lagi dimuat oleh halaman masuk. Langit dan lengkung dari gambar pengguna dipisahkan dari logo dan kartu aslinya.
- `icons/login-*.png` (64×64): piktogram raster untuk pintu masuk, email, kata sandi, dan visibilitas kata sandi.

## Aset Ringkasan Owner

- `images/workshop-motor-3d.webp` (960×660): render motor custom dengan tangki tembaga, dibuat lokal dari geometri 3D menggunakan Three.js 0.160.1. Aset bersifat dekoratif, bukan foto atau model inventaris. WebP transparan dari versi sebelumnya tetap disimpan sebagai referensi; Ringkasan brown–gold tidak memuatnya atau memakai pustaka 3D di runtime.

## Foto referensi Showroom

Ketiga foto di `images/showroom/` hanya untuk unit berlabel **Data contoh**. Foto tidak menunjukkan unit yang dimiliki atau dijual oleh showroom. Berkas memakai thumbnail Wikimedia Commons selebar 960 px, tanpa penyuntingan lain.

| Berkas | Foto asli | Kredit dan lisensi |
| --- | --- | --- |
| `beat.jpg` | [2019 Honda BeAT eSP CBS 110](https://commons.wikimedia.org/wiki/File:2019_Honda_BeAT_eSP_CBS_110_(20211007).jpg) | オーバードライブ83 · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `nmax.jpg` | [2020 Yamaha NMAX 155 ABS](https://commons.wikimedia.org/wiki/File:2020_Yamaha_NMAX_155_ABS_(20200810)_01.jpg) | オーバードライブ83 · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `scoopy.jpg` | [2022 Honda Scoopy 110](https://commons.wikimedia.org/wiki/File:2022_Honda_Scoopy_110.jpg) | MoCars · [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |

## Emblem pintu garasi

Emblem baru memakai bingkai pintu krem dan tiga bilah rolling door tembaga di atas dasar charcoal. Bentuk sederhana mempertahankan siluetnya saat dikecilkan ke ukuran tab browser. Aset dibuat sebagai PNG dari geometri sederhana, bukan dari foto atau generator gambar.

- `brand/emblem.png` (96×96): ikon di layar masuk dan header aplikasi.
- `brand/icon-192.png` (192×192): ikon tab, sentuh, dan manifest.
- `brand/icon-512.png` (512×512): ikon manifest ramah mask, dengan latar sampai ke tepi dan simbol di tengah.
