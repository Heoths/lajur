const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const DIR = process.env.LAJUR_HOME || path.join(os.homedir(), ".lajur");
const FILE = path.join(DIR, "config.json");
fs.mkdirSync(DIR, { recursive: true });

const newKey = () => "sk-lajur-" + crypto.randomBytes(24).toString("hex");

function save() {
  const tmp = FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}
let config;
if (fs.existsSync(FILE)) config = JSON.parse(fs.readFileSync(FILE, "utf8"));
else { config = { port: 20128, key: newKey(), providers: [], routes: [] }; save(); }

// Extra API keys for other programs. config.key stays the one Lajur writes into the apps it switches on.
config.clients ||= [];
// Every name a client may ask for: routes first, then the models that are switched on.
const modelNames = () => [...config.routes.filter((r) => r.name !== "*").map((r) => r.name),
  ...config.providers.filter((p) => p.enabled).flatMap((p) => p.models.filter((m) => m.on !== false).map((m) => `${p.prefix}/${m.id}`))];

const db = new DatabaseSync(path.join(DIR, "usage.db"));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
CREATE TABLE IF NOT EXISTS usage(
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, requested TEXT, provider TEXT, model TEXT,
  tin INTEGER, tout INTEGER, cached INTEGER, est INTEGER, cost REAL,
  status TEXT, ms INTEGER, ttft INTEGER, attempts TEXT);
CREATE INDEX IF NOT EXISTS usage_ts ON usage(ts);`);
const columns = db.prepare("PRAGMA table_info(usage)").all().map((c) => c.name);
for (const c of ["note", "client"]) if (!columns.includes(c)) db.exec(`ALTER TABLE usage ADD COLUMN ${c} TEXT`);

const insert = db.prepare(`INSERT INTO usage(ts,requested,provider,model,tin,tout,cached,est,cost,status,ms,ttft,attempts,note,client)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
function record(r) {
  insert.run(r.ts, r.requested ?? null, r.provider ?? null, r.model ?? null, r.tin || 0, r.tout || 0, r.cached || 0,
    r.est ? 1 : 0, r.cost ?? null, r.status, r.ms ?? null, r.ttft ?? null, JSON.stringify(r.attempts || []), r.note || null, r.client || "");
}

// Prices are USD per 1M tokens; `tin` includes cached tokens. Unknown price => null, never a silent 0.
function cost(provider, model, tin, tout, cached) {
  const m = provider.models?.find((x) => x.id === model);
  if (!m || m.in == null || m.out == null) return null;
  return ((tin - cached) * m.in + cached * (m.cached ?? m.in) + tout * m.out) / 1e6;
}

// When a price becomes known later, requests that had none are counted after all.
const qPrice = db.prepare("UPDATE usage SET cost=((tin-cached)*?+cached*?+tout*?)/1e6 WHERE cost IS NULL AND status='ok' AND provider=? AND model=?");
const reprice = (provider, m) => qPrice.run(m.in, m.cached ?? m.in, m.out, provider, m.id);

const SUMS = `count(*) n, coalesce(sum(status='ok'),0) ok, coalesce(sum(tin),0) tin, coalesce(sum(tout),0) tout,
  coalesce(sum(cached),0) cached, coalesce(sum(cost),0) cost, coalesce(sum(status='ok' AND cost IS NULL),0) unpriced,
  avg(CASE WHEN status='ok' THEN ttft END) ttft`;
const qTotal = db.prepare(`SELECT ${SUMS} FROM usage WHERE ts>=? AND ts<?`);
const qModels = db.prepare(`SELECT provider, model, ${SUMS}
  FROM usage WHERE ts>=? AND provider IS NOT NULL GROUP BY provider, model ORDER BY cost DESC, n DESC LIMIT 50`);
const qRecent = db.prepare("SELECT * FROM usage ORDER BY id DESC LIMIT ?");
const qFlows = db.prepare("SELECT requested, provider, count(*) n, sum(status='ok') ok FROM usage WHERE ts>=? AND provider IS NOT NULL GROUP BY requested, provider ORDER BY n DESC LIMIT 40");
const qClients = db.prepare("SELECT coalesce(client,'') id, count(*) n, coalesce(sum(cost),0) cost, max(ts) last FROM usage WHERE ts>=? GROUP BY 1");
// Cost and requests per hour for one day, per day for longer ranges, in local time.
const qSeries = (f) => db.prepare(`SELECT strftime('${f}', ts/1000, 'unixepoch', 'localtime') k, coalesce(sum(cost),0) cost, count(*) n, coalesce(sum(tin+tout),0) tok FROM usage WHERE ts>=? GROUP BY k ORDER BY k`);
const qHours = qSeries("%Y-%m-%d %H"), qDays = qSeries("%Y-%m-%d");
// `before` covers the same stretch one period earlier, up to the same time of day, so the two compare fairly.
const usage = (since, days) => ({ total: qTotal.get(since, Date.now() + 1), before: days > 30 ? null : qTotal.get(since - days * 864e5, Date.now() - days * 864e5), models: qModels.all(since), flows: qFlows.all(since), clients: qClients.all(since), series: (days === 1 ? qHours : qDays).all(since) });
const recent = (n) => qRecent.all(n).map((r) => ({ ...r, attempts: JSON.parse(r.attempts) }));

module.exports = { DIR, db, config, save, newKey, modelNames, record, cost, reprice, usage, recent };
