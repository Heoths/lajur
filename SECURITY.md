# Nemu celah keamanan?

Jangan ditulis di Issues ya, soalnya semua orang bisa baca. Buka tab **Security** di repo ini, terus pilih **Report a vulnerability**. Laporannya cuma kelihatan sama pemilik repo.

Tulis versi Lajur kamu, langkah buat ngulang masalahnya, dan apa akibatnya. API key asli jangan ikut dikirim.

Yang diperbaiki cuma versi terbaru.

## Yang dihitung celah

- Perangkat lain atau halaman web bisa makai Lajur tanpa izin.
- API key provider bocor ke log, riwayat, tampilan, atau provider lain.
- API key Lajur yang OFF atau dibatasi masih bisa makai model di luar izinnya.
- `lajur sambung` ngerusak setelan yang bukan punyanya.
- Update memasang berkas yang bukan dari rilis resmi di repo ini.

## Yang memang begitu

API key provider disimpan apa adanya di `~/.lajur/config.json`. Kalau ada orang atau program yang sudah masuk ke akun komputer kamu, Lajur nggak bisa ngelindungin itu.
