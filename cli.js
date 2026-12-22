#!/usr/bin/env node
const D = require("./desktop");

const args = process.argv.slice(2);
const HELP = `Lajur, router AI lokal

  lajur                    jalankan dan buka jendelanya
  lajur --no-open          jalankan tanpa membuka jendela
  lajur stop               hentikan Lajur yang sedang jalan
  lajur sambung <aplikasi> [--key nama] [--model nama]
                           masukkan setelan Lajur ke aplikasi itu
  lajur putus <aplikasi>   kembalikan setelan aslinya
  lajur pasang             buat ikon di menu Start dan jalankan otomatis saat Windows menyala
  lajur lepas              hapus kedua pintasan itu
  lajur autostart on|off   jalankan otomatis saat Windows menyala
  lajur import-9router     pindahkan provider dan riwayat dari 9router`;

const local = (port, what, method = "GET", body) => fetch(`http://127.0.0.1:${port}/api/${what}`, { method, headers: { "x-lajur": "1" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(body ? 20000 : 1500) });
async function isRunning(port) {
  try { return (await (await local(port, "state")).json()).app === "lajur"; } catch { return false; }
}

(async () => {
  const [what, value] = args;
  if (what === "autostart" && ["on", "off"].includes(value)) { D.shortcut("autostart", value === "on"); return console.log(value === "on" ? "Autostart aktif." : "Autostart dimatikan."); }
  if (what === "pasang" || what === "lepas") {
    for (const w of ["menu", "autostart"]) D.shortcut(w, what === "pasang");
    return console.log(what === "pasang" ? "Siap. Cari Lajur di menu Start." : "Pintasan Lajur dihapus.");
  }
  if (what && !["--no-open", "import-9router", "stop", "sambung", "putus"].includes(what)) return console.log(HELP);

  const { config } = require("./store");
  const url = `http://127.0.0.1:${config.port}/`, quiet = what === "--no-open";
  const running = await isRunning(config.port);
  if (what === "import-9router") {
    // A running server keeps the config in memory and would overwrite the import.
    if (running) throw new Error("Hentikan Lajur dulu dengan perintah: lajur stop");
    return console.log(require("./import-9router")());
  }
  if (what === "sambung" || what === "putus") {
    if (!value || value.startsWith("--")) return console.log(HELP);
    if (!running) throw new Error("Lajur belum jalan. Buka dulu dari menu Start, atau jalankan: lajur");
    const opt = (n) => { const i = args.indexOf("--" + n); return i > 0 ? args[i + 1] : undefined; };
    const r = await local(config.port, "apps/" + encodeURIComponent(value), "POST", { on: what === "sambung", client: opt("key"), model: opt("model") }), j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || "Lajur menolak permintaan ini");
    const a = j.find((x) => x.id === value);
    return console.log(a.on ? `${a.name} sekarang lewat Lajur, model ${a.model}.\nSetelan: ${a.file}\nBuka ulang ${a.name} kalau sedang terbuka. Untuk mengembalikan: lajur putus ${value}` : `Setelan asli ${a.name} sudah dikembalikan.`);
  }
  if (what === "stop") { if (running) await local(config.port, "stop", "POST"); return console.log(running ? "Lajur dihentikan." : "Lajur tidak sedang jalan."); }
  if (running) {
    if (!quiet) await local(config.port, "open", "POST");
    return console.log("Lajur sudah jalan di " + url);
  }

  const { server, start } = require("./server");
  try { await start(); } catch (e) {
    // Two starts at the same moment: the other one won the port, so just use it.
    if (e.code !== "EADDRINUSE" || !(await isRunning(config.port))) throw e;
    if (!quiet) await local(config.port, "open", "POST");
    process.exit(0);
  }
  console.log(`Lajur jalan di ${url}\nBase URL: ${url}v1 (OpenAI) atau ${url.slice(0, -1)} (Anthropic)`);
  const quit = () => { server.close(); server.closeAllConnections(); require("./store").db.close(); process.exit(0); };
  server.on("lajur-stop", () => setTimeout(quit, 100));
  process.on("SIGINT", quit);
  const open = D.isWindows ? D.startTray({ url, server, quit }) : () => D.openBrowser(url);
  if (!D.isWindows) server.on("lajur-open", open);
  if (!quiet) open();
})().catch((e) => {
  console.error(e.code === "EADDRINUSE" ? "Port sudah dipakai program lain. Ubah \"port\" di ~/.lajur/config.json." : "Gagal: " + e.message);
  process.exit(1);
});
