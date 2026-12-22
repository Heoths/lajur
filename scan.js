// Fills in what nobody wants to type: the name of a provider, its models, and what they cost.
const fs = require("node:fs");
const path = require("node:path");
const store = require("./store");

// ---- names ----

const LOCAL = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])/;
function nameFrom(host) {
  if (LOCAL.test(host) || /^[\d.]+$/.test(host)) return "Lokal";
  const parts = host.split(".").filter((x) => !/^(api|www|gateway|gw|ai-gateway|openai|v\d+)$/.test(x));
  parts.pop();
  if (parts.length > 1 && /^(co|com|net|org|or|ac|my|web|biz)$/.test(parts.at(-1))) parts.pop();
  const n = parts.at(-1) || host.split(".")[0];
  return n[0].toUpperCase() + n.slice(1);
}
function prefixFrom(name, taken) {
  const base = name.toLowerCase().replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "provider", used = new Set(taken.map((t) => t.toLowerCase()));
  let p = base; for (let i = 2; used.has(p); i++) p = `${base}-${i}`;
  return p;
}

// ---- prices, USD per 1M tokens ----

// The public list covers providers that do not publish prices themselves. It is a plain download: nothing about
// this computer or its settings is sent along.
const SOURCE = { url: "https://models.dev/api.json" };
const BOOK = path.join(store.DIR, "harga.json"), WEEK = 7 * 864e5;
// Makers first, so a model gets the price of the company that made it. OpenRouter fills the gaps.
const MAKERS = ["openai", "anthropic", "google", "deepseek", "xai", "zai", "moonshotai", "alibaba", "xiaomi", "stepfun", "meta", "minimax", "cohere", "mistral", "perplexity", "openrouter"];
const plainId = (id) => id.toLowerCase().split("/").pop().replace(/:.*$/, "").replace(/\./g, "-");
const num = (v) => { const n = v == null || v === "" ? NaN : Number(v); return n >= 0 ? n : null; };
const round = (n) => (n == null ? null : Number(n.toPrecision(6)));
let tried = 0;

function digest(all) {
  const hosts = {}, by = {};
  for (const [id, p] of Object.entries(all)) {
    let host = null; try { host = new URL(p.api).host; } catch {}
    if (!host && !MAKERS.includes(id)) continue;
    const list = {};
    for (const [m, x] of Object.entries(p.models || {})) { const i = num(x.cost?.input), o = num(x.cost?.output); if (i != null && o != null) list[m.toLowerCase()] = [i, o, num(x.cost.cache_read)]; }
    if (!Object.keys(list).length) continue;
    by[id] = list; if (host && !hosts[host]) hosts[host] = id;
  }
  if (!Object.keys(by).length) throw new Error("Daftar harga kosong");
  return { at: Date.now(), hosts, by };
}
async function book() {
  let old = null; try { old = JSON.parse(fs.readFileSync(BOOK, "utf8")); } catch {}
  if ((old && Date.now() - old.at < WEEK) || Date.now() - tried < 6e5) return old;
  tried = Date.now();
  try {
    const r = await fetch(SOURCE.url, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error("status " + r.status);
    const b = digest(await r.json());
    fs.writeFileSync(BOOK + ".tmp", JSON.stringify(b)); fs.renameSync(BOOK + ".tmp", BOOK);
    return b;
  } catch (e) { console.error("Daftar harga: " + e.message); return old; }
}
// Some providers put the price in their own model list, per token or per million.
function ownPrice(raw) {
  const p = raw?.pricing || {}, scale = (v) => (num(v) == null ? null : round(num(v) * 1e6));
  const each = (a, b, c) => (scale(a) != null && scale(b) != null ? [scale(a), scale(b), scale(c)] : null);
  return each(p.prompt, p.completion, p.input_cache_read) || each(raw?.input_cost_per_token, raw?.output_cost_per_token, raw?.cache_read_input_token_cost)
    || (num(p.input) != null && num(p.output) != null ? [num(p.input), num(p.output), num(p.cached_input)] : null);
}
function listPrice(b, host, id) {
  if (/:free$/.test(id) || /^(localhost|127\.0\.0\.1):(11434|1234)$/.test(host)) return [0, 0, 0]; // Ollama and LM Studio run on this computer
  if (!b) return null;
  const here = b.by[b.hosts[host]]?.[id.toLowerCase()];
  if (here) return here;
  const want = plainId(id), bare = want.replace(/-(latest|\d{8}|\d{4}-\d{2}-\d{2})$/, "");
  for (const w of new Set([want, bare])) for (const maker of MAKERS) for (const [k, v] of Object.entries(b.by[maker] || {})) if (plainId(k) === w && !/:free$/.test(k)) return v;
  return null;
}
// A price typed by hand has no `src` and is never replaced.
function setPrice(m, host, raw, b) {
  if (!m.src && (m.in != null || m.out != null)) return;
  const own = ownPrice(raw), p = own || (m.src === "provider" ? null : listPrice(b, host, m.id));
  if (p) { [m.in, m.out, m.cached] = [p[0], p[1], p[2] ?? null]; m.src = own ? "provider" : "umum"; }
}

// ---- models ----

// These answer something other than chat, so they start switched off.
const NOT_CHAT = /embed|rerank|moderation|whisper|transcri|tts|speech|audio|realtime|dall-?e|image|imagine|video|sora|veo-|guard/i;
const MANY = 40;

async function readList(url, headers) {
  const fail = (m, status) => Object.assign(new Error(m), { status: 502, from: status });
  let r, raw, j;
  try { r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) }); raw = await r.text(); } catch (e) { throw fail(e.name === "TimeoutError" ? "Provider tidak menjawab" : e.cause?.code || e.message); }
  if (r.status === 401 || r.status === 403) throw fail(`API key ditolak provider (${r.status})`, r.status);
  if (!r.ok) throw fail(`Provider menjawab ${r.status}`, r.status);
  try { j = JSON.parse(raw); } catch { throw fail("Daftar model bukan JSON", 404); }
  const list = (Array.isArray(j) ? j : j.data || j.models || []).map((m) => (typeof m === "string" ? { id: m } : { ...m, id: m.id || m.name })).filter((m) => typeof m.id === "string" && m.id);
  if (!list.length) throw fail("Provider tidak memberi daftar model", 404);
  return list.sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
}
const find = (id) => store.config.providers.find((p) => p.id === id);
const priced = (p) => p.models.filter((m) => m.in != null && m.out != null).length;
function finish(p) { for (const m of p.models) if (m.in != null && m.out != null) store.reprice(p.name, m); store.save(); }

// Reads the models and prices of one provider. `all` also brings back models the user removed earlier.
async function scan(id, { endpoint, headersFor }, all = false) {
  const at = (base) => { const p = find(id); return readList(endpoint({ ...p, baseUrl: base }, "models"), headersFor(p, p.keys[0])); };
  const base = find(id).baseUrl; let list, good = base;
  const [found, b] = await Promise.allSettled([(async () => {
    try { return await at(base); } catch (e) {
      // People often leave out the /v1 at the end.
      if (e.from !== 404 || /\/v\d+[a-z]*$/.test(base)) throw e;
      const l = await at(base + "/v1").catch(() => { throw e; }); good = base + "/v1"; return l;
    }
  })(), book()]);
  if (found.status === "rejected") throw found.reason; list = found.value;
  const p = find(id); if (!p) return { added: 0, total: 0, priced: 0 }; // deleted while we were waiting
  if (p.baseUrl === base) p.baseUrl = good;
  const have = new Map(p.models.map((m) => [m.id, m])), skip = new Set(all ? [] : p.skip), host = new URL(p.baseUrl).host;
  const fresh = list.filter((m) => !have.has(m.id) && !skip.has(m.id)), on = have.size + fresh.length <= MANY && p.models.every((m) => m.on !== false);
  for (const m of fresh) p.models.push({ id: m.id, in: null, out: null, cached: null, on: on && !NOT_CHAT.test(m.id) });
  if (all) p.skip = [];
  const raw = new Map(list.map((m) => [m.id, m]));
  for (const m of p.models) setPrice(m, host, raw.get(m.id), b.value);
  p.scanned = Date.now(); finish(p);
  return { added: fresh.length, total: p.models.length, on: p.models.filter((m) => m.on !== false).length, priced: priced(p) };
}
// Only the prices, for models that were typed by hand.
async function prices(id) {
  let p = find(id);
  const b = p.models.some((m) => m.src === "umum" || (!m.src && m.in == null && m.out == null)) ? await book() : null;
  if (!(p = find(id))) return;
  if (b) for (const m of p.models) if (m.src !== "provider") setPrice(m, new URL(p.baseUrl).host, null, b);
  finish(p);
}
// Once a day, one provider at a time.
async function daily(tools, done) {
  for (const { id, enabled, scanned } of [...store.config.providers]) if (enabled && find(id)) try { await (scanned ? scan(id, tools) : prices(id)); } catch (e) { console.error(`${find(id)?.name}: ${e.message}`); }
  done();
}

module.exports = { SOURCE, nameFrom, prefixFrom, digest, listPrice, ownPrice, scan, prices, daily, readList, LOCAL };
