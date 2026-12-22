<div align="center">

<img src="docs/ikon.png" width="88" alt="">

# Lajur

**Satu alamat buat semua AI kamu.**

Punya API key di mana-mana dan capek ngisi ulang di tiap aplikasi? Taruh semuanya di Lajur, sekali aja.

[Pasang](#pasang) · [Unduh](https://github.com/Heoths/lajur/releases/latest) · [Sambungin aplikasi](#sambungin-aplikasi) · [Yang baru](CHANGELOG.md)

<img src="docs/pemantauan.png" alt="Halaman Pemantauan Lajur: permintaan yang lagi jalan, biaya, dan jumlah token">

</div>

*Angka dan nama provider di gambar cuma contoh.*

## Ini apa sih?

Lajur itu program kecil yang jalan di laptop kamu. Tugasnya jadi perantara: aplikasi AI kamu ngobrol ke Lajur, terus Lajur yang nerusin ke provider.

```mermaid
flowchart LR
  A[Codex] --> L
  B[OpenCode] --> L
  C[VS Code] --> L
  D[Skrip buatanmu] --> L
  L(("Lajur"))
  L --> P1[Provider A]
  L --> P2[Provider B]
  L --> P3[Provider C]
```

Jadi kalau mau ganti provider atau nambah key, kamu ubahnya di satu tempat. Kalau ada provider yang lagi down, Lajur pindah ke yang lain dan kerjaan kamu tetap jalan.

## Pasang

Butuh [Node.js](https://nodejs.org) versi 22.13 ke atas. Buka PowerShell, terus:

```powershell
npm install -g https://github.com/Heoths/lajur/releases/latest/download/lajur.tgz
lajur pasang
```

Habis itu cari **Lajur** di menu Start. Ikonnya nongkrong di dekat jam, dan tombol X cuma nutup jendelanya.

Pakai Mac atau Linux? Ketik `lajur`, nanti kebuka di browser. Ikon dan jendela sendiri baru ada di Windows.

Kalau ada versi baru, tombol **Update** muncul di pojok kiri bawah aplikasinya. Klik, tunggu sebentar, Lajur kebuka lagi dengan versi baru. Provider dan setelan kamu nggak ikut berubah.

## Masukin provider

<img src="docs/provider.png" alt="Halaman Provider: tiap provider dan model punya tombol ON dan OFF sendiri">

Klik **Tambah provider**, tempel Base URL dan API key-nya, simpan. Nama, daftar model, dan harganya dicari sendiri sama Lajur.

- Modelnya sedikit? Langsung nyala semua. Kalau lebih dari 40, kamu pilih dulu mana yang mau dipakai.
- Harga diambil dari provider kalau mereka nyantumin. Kalau nggak ada, Lajur nyari di daftar harga publik [models.dev](https://models.dev) dan nulisnya "kira-kira", soalnya tagihan aslinya bisa beda.
- Model baru dicek sekali sehari.

Bisa buat provider mana pun yang formatnya OpenAI atau Anthropic, termasuk Ollama dan LM Studio di laptop sendiri.

## Sambungin aplikasi

<img src="docs/sambung.png" alt="Halaman OpenCode di Lajur: pilih API key, jalankan satu perintah, langsung pakai">

Paling gampang begini:

```powershell
lajur sambung
```

Lajur nyari aplikasi yang ada di laptop kamu dan nyambungin semuanya. Mau satu aja? `lajur sambung opencode`. Mau dibalikin? `lajur putus opencode`. Kalau lebih suka klik, semuanya ada di halaman **Aplikasi**.

| Aplikasi | Jalan di mana |
|---|---|
| OpenCode | CLI dan aplikasi desktopnya. Nggak perlu buka CLI dulu |
| Codex | CLI, aplikasi desktop, dan ekstensi editor |
| Continue | VS Code dan JetBrains |
| Kilo CLI, Qwen Code, Copilot CLI, Factory Droid, Aider, Crush | CLI |

Buat VS Code Chat, Cline, Roo Code, Kilo Code, Zed, Open WebUI, Jan, Cherry Studio, Chatbox, LibreChat, Goose, llm, n8n, Python, dan JavaScript, alamat dan key-nya masih diisi sendiri. Panduannya ada di aplikasi, tinggal salin.

Aplikasi lain juga bisa asal ada kolom Base URL. Isi `http://127.0.0.1:20128/v1`, terus ambil API key dari halaman **API**.

## Rute yang belajar

Rute itu satu nama yang isinya beberapa model. Yang paling seru namanya **belajar**.

Cara kerjanya simpel. Kalau kamu lanjut ke topik lain, berarti jawaban tadi oke. Kalau kamu ngetik "masih salah", Lajur langsung naikin percakapan itu ke model yang lebih kuat. Lama-lama dia tahu tugas mana yang cukup pakai model murah dan mana yang nggak.

Yang disimpan cuma angka hitungannya, isi chat kamu nggak. Kekurangannya, dia baru ngerti keluhan yang jelas dalam bahasa Indonesia dan Inggris. Kalau kamu nyindir halus, kemungkinan lolos.

Selain itu ada **urut**, **bagi rata**, **tercepat**, dan **pintar**.

## Aman nggak?

- Lajur cuma bisa dibuka dari laptop kamu. Orang lain di Wi-Fi yang sama nggak bisa masuk.
- Tiap permintaan wajib pakai API key Lajur, dan tiap aplikasi bisa dikasih key sendiri.
- Nggak ada pelacakan. Selain ke provider kamu, Lajur cuma ngecek versi baru di GitHub dan ngambil daftar harga dari models.dev. Dua-duanya nggak ngirim data kamu.
- Berkas update dicocokin dulu sama kode sidik dari GitHub. Versi barunya juga dicoba dulu, dan kalau gagal, yang lama tetap dipakai.

Satu hal yang perlu kamu tahu: API key provider disimpan apa adanya di `~/.lajur/config.json`, belum dienkripsi. Jadi jangan bagiin file itu, dan hati-hati kalau laptopnya dipakai bareng.

Nemu celah keamanan? Lapornya lewat [sini](SECURITY.md).

## Semua perintah

```text
lajur                      nyalakan dan buka jendelanya
lajur stop                 matikan
lajur update               pasang versi terbaru
lajur sambung              sambungkan semua aplikasi yang ketemu
lajur sambung <aplikasi>   sambungkan satu aplikasi
lajur putus <aplikasi>     balikin ke setelan awal
lajur pasang               taruh di menu Start dan nyala bareng Windows
lajur lepas                hapus pintasannya
lajur import-9router       pindahin provider dan riwayat dari 9router
```

<details>
<summary>Mau jendela sendiri yang nyatu sama halamannya?</summary>

Bawaannya Lajur kebuka di jendela Brave, Chrome, atau Edge tanpa tab. Kalau mau jendela sendiri, ambil paket [Microsoft.Web.WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2) dari Microsoft, terus taruh tiga berkas ini di folder `lib` di dalam folder Lajur:

- `Microsoft.Web.WebView2.Core.dll` (versi .NET Framework)
- `Microsoft.Web.WebView2.WinForms.dll` (versi .NET Framework)
- `WebView2Loader.dll` (win-x64)

Berkasnya punya Microsoft, jadi nggak aku sertakan di sini.

</details>

<details>
<summary>Mau ngoprek kodenya?</summary>

Nggak ada proses build dan nggak ada paket tambahan. Ubah berkasnya, jalankan lagi, selesai.

| Berkas | Isinya |
|---|---|
| `server.js` | nerima permintaan, milih tujuan, pindah kalau gagal |
| `translate.js`, `responses.js` | nerjemahin antarformat |
| `scan.js` | nyari model dan harga |
| `smart.js`, `learn.js`, `plain.js` | nilai berat tugas dan belajar dari reaksi |
| `apps.js`, `guides.js` | nyambungin aplikasi lain |
| `update.js` | update dari dalam |
| `store.js` | setelan dan riwayat |
| `ui.html` | seluruh tampilan |
| `desktop.js`, `tray.ps1` | ikon dan jendela di Windows |

Tesnya: `node --test test.js`. Isinya 41 pengujian pakai provider bohongan, jadi nggak makan kuota kamu.

Perintah `sambung` sudah dicoba bareng CLI asli Codex, OpenCode, Kilo, Qwen Code, Copilot, dan Crush. Factory Droid, Aider, Continue, dan versi aplikasi desktop baru ngikutin dokumentasi, belum dicoba langsung. Kalau ada yang nggak jalan, buka [issue](https://github.com/Heoths/lajur/issues) ya.

</details>

Idenya dari [9router](https://github.com/decolua/9router), tapi kodenya ditulis dari nol. Lisensinya [MIT](LICENSE), bebas dipakai.
