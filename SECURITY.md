# Melaporkan celah keamanan

Jangan menulis celah keamanan di Issues, karena semua orang bisa membacanya. Buka tab **Security** di repo ini, lalu pilih **Report a vulnerability**. Laporannya hanya terlihat oleh pemilik repo.

Sertakan versi Lajur, langkah untuk mengulanginya, dan akibatnya. Jangan sertakan API key asli.

Perbaikan hanya dibuat untuk versi terbaru.

## Yang termasuk celah

- Perangkat lain atau halaman web bisa memakai Lajur tanpa izin.
- API key provider bocor ke log, riwayat, tampilan, atau provider lain.
- API key Lajur yang OFF atau dibatasi masih bisa memakai model di luar izinnya.
- Perintah `lajur sambung` merusak setelan yang bukan miliknya.

## Yang memang begitu adanya

API key provider disimpan sebagai teks biasa di `~/.lajur/config.json`. Lajur tidak melindunginya dari orang atau program yang sudah masuk ke akun komputermu.
