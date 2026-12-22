// Updates Lajur from inside. The new files are checked against the checksum GitHub publishes and loaded once in
// a separate process before anything is replaced. Providers, keys, and history live elsewhere and are not touched.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { execFile } = require("node:child_process");
const store = require("./store");

const SOURCE = { api: "https://api.github.com/repos/Heoths/lajur/releases/latest", files: "https://github.com/Heoths/lajur/releases/download/" };
const HERE = { dir: __dirname };
const current = () => JSON.parse(fs.readFileSync(path.join(HERE.dir, "package.json"), "utf8")).version;
const running = current(); // what this process was started with, also after the files were replaced
const bad = (m, status = 502) => Object.assign(new Error(m), { status });
const parts = (v) => String(v).replace(/^[^\d]*/, "").split(/[.-]/).slice(0, 3).map((n) => Number(n) || 0);
const newer = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

let latest = null, busy = false;
const pending = () => (latest && newer(latest.version, current()) ? { version: latest.version, notes: latest.notes } : null);

async function check() {
  let r, j;
  try { r = await fetch(SOURCE.api, { headers: { accept: "application/vnd.github+json", "user-agent": "lajur" }, signal: AbortSignal.timeout(15000) }); j = await r.json(); }
  catch { throw bad("GitHub belum bisa dihubungi. Cek internetnya, lalu coba lagi."); }
  if (!r.ok) throw bad(r.status === 403 || r.status === 429 ? "GitHub lagi membatasi permintaan. Coba lagi sebentar lagi." : `GitHub menjawab ${r.status}`);
  const a = (j.assets || []).find((x) => x.name === "lajur.tgz");
  if (!a) throw bad("Rilis terbaru belum punya berkas pasang");
  latest = { version: String(j.tag_name).replace(/^v/, ""), notes: String(j.body || "").slice(0, 20000), url: a.browser_download_url, digest: a.digest };
  return pending();
}

// Plain files from an npm package. Folders, links, and names that point elsewhere are left out.
function unpack(tgz) {
  const t = zlib.gunzipSync(tgz, { maxOutputLength: 5e7 }), files = new Map(), str = (a, b) => t.toString("utf8", a, b).replace(/\0.*$/s, "");
  for (let i = 0; i + 512 <= t.length && t[i];) {
    const name = str(i, i + 100), size = parseInt(str(i + 124, i + 136), 8) || 0, type = String.fromCharCode(t[i + 156] || 48), m = /^package\/((?:[\w-][\w.-]*\/)*[\w-][\w.-]*)$/.exec(name);
    if (type === "0" && m && !m[1].startsWith("lib/")) files.set(m[1], t.subarray(i + 512, i + 512 + size));
    i += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}
const put = (dir, name, data) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + ".baru", data); fs.renameSync(f + ".baru", f); };

async function install() {
  if (busy) throw bad("Update lagi berjalan", 409);
  busy = true;
  const work = path.join(store.DIR, "pembaruan"), stage = path.join(work, "baru"), keep = path.join(work, "lama");
  try {
    if (fs.existsSync(path.join(HERE.dir, ".git"))) throw bad("Lajur ini dijalankan dari folder git. Perbarui lewat git pull.", 400);
    await check();
    if (!pending()) return null;
    const { version, url, digest } = latest;
    if (!url.startsWith(SOURCE.files) || !/^sha256:[0-9a-f]{64}$/.test(digest || "")) throw bad("Berkas update tidak bisa dipastikan keasliannya, jadi tidak kupasang");
    let data;
    try { const r = await fetch(url, { signal: AbortSignal.timeout(120000) }); if (!r.ok) throw new Error(); data = Buffer.from(await r.arrayBuffer()); } catch { throw bad("Unduhan update terputus. Coba lagi."); }
    if ("sha256:" + crypto.createHash("sha256").update(data).digest("hex") !== digest) throw bad("Berkas update rusak di jalan, jadi tidak kupasang. Coba lagi.");
    const files = unpack(data), pkg = JSON.parse(files.get("package.json")?.toString() || "{}");
    if (pkg.name !== "lajur" || pkg.version !== version || !files.has("cli.js") || !files.has("ui.html")) throw bad("Isi berkas update tidak cocok, jadi tidak kupasang");
    const need = /\d[\d.]*/.exec(pkg.engines?.node || "")?.[0];
    if (need && newer(need, process.versions.node)) throw bad(`Versi ${version} butuh Node.js ${need} ke atas. Yang terpasang ${process.versions.node}.`, 400);

    fs.rmSync(work, { recursive: true, force: true });
    for (const [n, d] of files) put(stage, n, d);
    await new Promise((ok, no) => execFile(process.execPath, ["-e", "for (const f of ['server','desktop','apps','update']) require(process.argv[1] + '/' + f); process.exit(0)", stage], { env: { ...process.env, LAJUR_HOME: path.join(work, "coba") }, timeout: 30000, windowsHide: true }, (e) => (e ? no(bad("Versi baru gagal dicoba, jadi versi lama tetap dipakai")) : ok())));

    const had = [...files.keys()].filter((n) => fs.existsSync(path.join(HERE.dir, n)));
    for (const n of had) put(keep, n, fs.readFileSync(path.join(HERE.dir, n)));
    try { for (const [n, d] of files) put(HERE.dir, n, d); } catch (e) {
      for (const n of had) try { put(HERE.dir, n, fs.readFileSync(path.join(keep, n))); } catch {}
      throw bad(/EACCES|EPERM/.test(e.code) ? "Folder Lajur tidak bisa ditulis oleh akun ini. Jalankan lajur update dari terminal admin." : "Gagal menulis versi baru, jadi versi lama dikembalikan: " + e.message, 500);
    }
    for (const d of [stage, path.join(work, "coba")]) try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
    return { version };
  } finally { busy = false; }
}

module.exports = { SOURCE, HERE, running, current, newer, check, pending, install, unpack };
