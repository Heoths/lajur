// Copies custom providers and usage history from 9router. Its database is opened read-only.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const store = require("./store");

const obj = (s) => { try { return JSON.parse(s || "{}") || {}; } catch { return {}; } };

// 9router stored only the final cost, so solve cost = uncached*a + cached*b + output*c for the prices.
// It billed reasoning tokens on top of the output count.
function derivePrices(rows) {
  const pts = rows.filter((r) => r.cost > 0).map((r) => ({ x: [r.tin - r.cached, r.cached, r.tout + (r.reasoning || 0)], y: r.cost * 1e6 }));
  if (pts.length < 4) return null;
  const used = [0, 1, 2].filter((i) => pts.some((p) => p.x[i] > 0));
  const m = used.map((i) => [...used.map((j) => pts.reduce((s, p) => s + p.x[i] * p.x[j], 0)), pts.reduce((s, p) => s + p.x[i] * p.y, 0)]);
  for (let i = 0; i < m.length; i++) {
    const best = m.slice(i).reduce((b, r, k) => (Math.abs(r[i]) > Math.abs(m[b][i]) ? k + i : b), i);
    [m[i], m[best]] = [m[best], m[i]];
    if (!m[i][i]) return null;
    for (let k = 0; k < m.length; k++) if (k !== i) { const f = m[k][i] / m[i][i]; m[k] = m[k].map((v, j) => v - f * m[i][j]); }
  }
  const w = [null, null, null];
  used.forEach((i, k) => { w[i] = Number((m[k].at(-1) / m[k][k]).toFixed(4)); });
  const guess = (p) => p.x.reduce((s, v, i) => s + v * (w[i] ?? 0), 0);
  const fits = pts.every((p) => Math.abs(guess(p) - p.y) <= p.y * 0.02 + 1);
  if (!fits || w[0] == null || w[2] == null || w.some((v) => v < 0)) return null;
  return { in: w[0], cached: w[1], out: w[2] };
}

module.exports = function importFrom9router(dir = path.join(process.env.APPDATA || "", "9router")) {
  const file = path.join(dir, "db", "data.sqlite");
  if (!fs.existsSync(file)) throw new Error("Data 9router tidak ditemukan di " + dir);
  const src = new DatabaseSync(file, { readOnly: true });
  const nodes = src.prepare("SELECT * FROM providerNodes").all();
  const conns = src.prepare("SELECT * FROM providerConnections ORDER BY priority").all();
  const custom = src.prepare("SELECT value FROM kv WHERE scope='customModels'").all().map((r) => obj(r.value));
  const history = src.prepare("SELECT * FROM usageHistory ORDER BY timestamp").all().map((r) => ({
    ts: Date.parse(r.timestamp), node: r.provider, model: r.model, tin: r.promptTokens || 0, tout: r.completionTokens || 0,
    cached: obj(r.tokens).cached_tokens || 0, reasoning: obj(r.tokens).reasoning_tokens || 0, cost: r.cost, ok: r.status === "ok",
  }));
  src.close();

  let added = 0;
  for (const n of nodes) {
    const d = obj(n.data);
    if (!d.baseUrl || !d.prefix) continue;
    const priceOf = (id) => derivePrices(history.filter((h) => h.node === n.id && h.model === id));
    const have = store.config.providers.find((p) => p.prefix.toLowerCase() === d.prefix.toLowerCase());
    if (have) { for (const m of have.models) if (m.in == null) Object.assign(m, priceOf(m.id)); continue; }
    const mine = conns.filter((c) => c.provider === n.id).map((c) => obj(c.data));
    const ids = new Set([...mine.map((c) => c.defaultModel), ...history.filter((h) => h.node === n.id).map((h) => h.model), ...custom.filter((m) => m.providerAlias === n.id).map((m) => m.id)].filter(Boolean));
    store.config.providers.push({
      id: crypto.randomUUID(), name: n.name, prefix: d.prefix, type: /anthropic/.test(n.type) ? "anthropic" : "openai", baseUrl: d.baseUrl,
      keys: [...new Set(mine.map((c) => c.apiKey).filter(Boolean))], enabled: true, timeout: null, headers: {},
      models: [...ids].map((id) => ({ id, in: null, out: null, cached: null, ...priceOf(id) })),
    });
    added++;
  }
  store.save();

  const has = store.db.prepare("SELECT 1 FROM usage WHERE ts=? AND model=?");
  let rows = 0;
  store.db.exec("BEGIN");
  for (const h of history) {
    if (has.get(h.ts, h.model)) continue;
    const node = nodes.find((n) => n.id === h.node);
    store.record({ ts: h.ts, requested: h.model, provider: node?.name || h.node, model: h.model, tin: h.tin, tout: h.tout, cached: h.cached, cost: h.cost, status: h.ok ? "ok" : "gagal" });
    rows++;
  }
  store.db.exec("COMMIT");
  return `${added} provider dan ${rows} baris riwayat dipindahkan.`;
};
module.exports.derivePrices = derivePrices;
