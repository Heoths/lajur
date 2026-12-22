<div align="center">

<img src="docs/ikon.png" width="88" alt="">

# Lajur

**Satu alamat untuk semua model AI-mu, dengan rute yang belajar dari reaksimu.**

Router AI yang berjalan di laptop sendiri. Tanpa akun, tanpa server orang lain, tanpa satu pun paket npm tambahan.

[Pasang](#pasang) · [Unduh](https://github.com/Heoths/lajur/releases/latest) · [Sambungkan aplikasi](#sambungkan-aplikasi) · [Rute yang belajar](#rute-yang-belajar) · [Keamanan](#keamanan)

<img src="docs/pemantauan.png" alt="Halaman Pemantauan: permintaan mengalir dari rute ke provider secara langsung, beserta biaya, jumlah permintaan, token, dan jeda awal">

</div>

*Semua angka dan nama provider di gambar adalah data contoh.*

## Kenapa ada Lajur

Setiap layanan AI punya alamat, API key, dan format sendiri. Kalau memakai tiga layanan di lima aplikasi, ada lima belas setelan yang harus dijaga. Lajur berdiri di tengahnya:

```mermaid
flowchart LR
  A[Codex] --> L
  B[OpenCode] --> L
  C[VS Code] --> L
  D[Skrip buatanmu] --> L
  L(("Lajur<br/>127.0.0.1:20128"))
  L --> P1[Provider A]
  L --> P2[Provider B]
  L --> P3[Provider C]
```

Aplikasi cukup tahu satu alamat. Kalau satu provider gagal, Lajur pindah ke berikutnya sebelum aplikasimu sadar.

## Yang bisa dilakukan

| | |
|---|---|
| **Satu Base URL** | Menerima format OpenAI Chat Completions, OpenAI Responses, dan Anthropic Messages, lalu menerjemahkannya ke format provider. Streaming dan pemanggilan alat ikut diterjemahkan. |
| **Model ON dan OFF** | Hanya model yang kamu nyalakan yang muncul di aplikasi lain, dengan nama seperti `rap/deepseek` atau `kelontong/glm`. |
| **Banyak API key** | Buat key terpisah untuk tiap aplikasi, batasi model yang boleh dipakainya, dan matikan kapan saja. |
| **Panggilan bersamaan** | Banyak model dan provider berjalan sekaligus tanpa antre. |
| **Pindah otomatis** | Provider yang gagal diistirahatkan sebentar dan permintaannya dilanjutkan ke tujuan lain. |
| **Biaya terlihat** | Estimasi per model, per hari, dan per API key dari harga yang kamu isi. Model tanpa harga ditandai, bukan dihitung nol. |

## Pasang

Butuh [Node.js](https://nodejs.org) 22.13 atau lebih baru.

```powershell
npm install -g https://github.com/Heoths/lajur/releases/latest/download/lajur.tgz
lajur pasang
```

Setelah itu cari **Lajur** di menu Start. Ikonnya ada di dekat jam, dan tombol X hanya menutup jendela.

Di macOS dan Linux, jalankan `lajur`. Tampilannya terbuka di browser. Ikon dan jendela sendiri hanya ada di Windows.

<details>
<summary>Jendela sendiri di Windows</summary>

Tanpa langkah ini, Lajur memakai jendela Brave, Chrome, atau Edge tanpa tab. Untuk jendela sendiri yang bilah judulnya menyatu dengan halaman, ambil paket [Microsoft.Web.WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2) dari Microsoft, lalu taruh tiga berkas ini di folder `lib` di dalam folder Lajur:

- `Microsoft.Web.WebView2.Core.dll` (versi .NET Framework)
- `Microsoft.Web.WebView2.WinForms.dll` (versi .NET Framework)
- `WebView2Loader.dll` (win-x64)

Berkas milik Microsoft itu tidak disertakan di repo ini.

</details>

## Sambungkan aplikasi

<img src="docs/sambung.png" alt="Halaman OpenCode: pilih API key dan model, salin satu perintah, lalu jalankan">

Buka **Aplikasi**, pilih API key dan model, lalu salin perintahnya:

```powershell
lajur sambung opencode --key "Laptop" --model "rap/deepseek"
```

Lajur menulis setelan ke tempat yang benar dan membiarkan setelanmu yang lain. `lajur putus opencode` mengembalikan yang asli.

**Satu perintah:** Codex, OpenCode, Kilo CLI, Qwen Code, Copilot CLI, Factory Droid, Aider, Crush, Continue.

**Dengan panduan isi:** VS Code Chat, Cline, Roo Code, Kilo Code, Zed, Open WebUI, Jan, Cherry Studio, Chatbox, LibreChat, Goose, llm, n8n, Python, JavaScript, dan terminal.

Program lain juga bisa, asal menerima alamat sendiri:

| Isian | Nilai |
|---|---|
| Base URL (OpenAI) | `http://127.0.0.1:20128/v1` |
| Base URL (Anthropic) | `http://127.0.0.1:20128` |
| API key | dari halaman **API** |
| Model | `prefix/model` atau nama rute |

Daftar model tersedia di `/v1/models`, jadi program yang bisa membacanya menampilkan model yang ON dengan sendirinya.

## Rute yang belajar

Rute adalah satu nama untuk beberapa model. Ada lima cara memilih: **urut**, **bagi**, **cepat**, **pintar**, dan **belajar**.

Router biasa menebak tingkat kesulitan dari isi pertanyaan. Rute **belajar** memakai tanda yang lebih jujur, yaitu pesanmu berikutnya:

- Kamu lanjut ke hal lain. Berarti jawaban tadi cukup.
- Kamu menulis "masih salah" atau "still broken". Berarti modelnya kurang kuat, dan percakapan itu langsung naik ke model yang lebih besar.

Dari situ Lajur menghitung model termurah yang masih cukup untuk tugas ringan, sedang, dan berat. Hitungannya memudar setengahnya tiap 14 hari, dan sesekali percakapan baru mencoba model yang lebih ringan, supaya rutenya ikut berubah saat modelnya berubah.

Yang disimpan hanya angka. Isi pesanmu tidak pernah ditulis ke disk.

> Batasnya: Lajur mengenali keluhan dari kata-kata umum dalam bahasa Indonesia dan Inggris. Sindiran halus bisa terlewat. Semua hitungannya terlihat di halaman **Rute** dan bisa dihapus dengan satu tombol.

## Provider

<img src="docs/provider.png" alt="Halaman Provider dengan saklar ON dan OFF untuk tiap provider dan tiap model">

Provider apa pun yang memakai format OpenAI atau Anthropic bisa ditambahkan sendiri dengan Base URL dan API key. Kalau satu provider punya beberapa key, Lajur membaginya per percakapan supaya cache prompt di sana tetap terpakai.

## Perintah

```text
lajur                      jalankan dan buka jendelanya
lajur --no-open            jalankan tanpa membuka jendela
lajur stop                 hentikan
lajur sambung <aplikasi>   masukkan setelan Lajur ke aplikasi itu
lajur putus <aplikasi>     kembalikan setelan aslinya
lajur pasang               ikon di menu Start dan jalan otomatis saat Windows menyala
lajur lepas                hapus kedua pintasan itu
lajur autostart on|off     jalan otomatis saat Windows menyala
lajur import-9router       pindahkan provider dan riwayat dari 9router
```

## Keamanan

- Server hanya mendengarkan di `127.0.0.1`. Perangkat lain di jaringan yang sama tidak bisa membukanya.
- Setiap panggilan ke `/v1` wajib memakai API key Lajur. Halaman web lain di browser tidak bisa memakai panelnya.
- Tidak ada telemetri. Lajur hanya menghubungi provider yang kamu isi sendiri.
- **Yang perlu kamu tahu:** API key provider disimpan sebagai teks biasa di `~/.lajur/config.json`. Siapa pun yang bisa masuk ke akun komputermu bisa membacanya.

Menemukan celah? Lihat [SECURITY.md](SECURITY.md).

## Untuk yang ingin mengubahnya

Tanpa proses build dan tanpa dependensi. Ubah berkasnya, lalu jalankan lagi.

| Berkas | Isinya |
|---|---|
| `server.js` | menerima permintaan, memilih tujuan, pindah saat gagal |
| `translate.js`, `responses.js` | terjemahan antarformat |
| `smart.js`, `learn.js`, `plain.js` | menilai berat tugas dan belajar dari reaksi |
| `store.js` | setelan dan riwayat (SQLite bawaan Node.js) |
| `apps.js`, `guides.js` | menyambungkan aplikasi lain |
| `ui.html` | seluruh tampilan |
| `desktop.js`, `tray.ps1` | ikon dan jendela di Windows |

```powershell
node --test test.js
```

37 pengujian berjalan dengan provider tiruan, termasuk sepuluh panggilan bersamaan dan pengembalian setelan aplikasi. Perintah `sambung` juga dicoba dengan program aslinya untuk Codex, OpenCode, Kilo CLI, Qwen Code, Copilot CLI, dan Crush. Sisanya mengikuti dokumentasi resminya, tetapi belum dicoba dengan program aslinya.

## Terima kasih

Ide awalnya dari [9router](https://github.com/decolua/9router). Lajur ditulis dari nol dan tidak memakai kodenya.

Lisensi [MIT](LICENSE).
