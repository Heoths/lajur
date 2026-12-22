// The "belajar" strategy: the next thing you say in a conversation is the grade for the previous answer.
// Only counters are stored (level, model, fine, complained). No prompt text is ever written down.
const S = require("./smart");
const store = require("./store");

const HALF_LIFE = 14 * 864e5; // old evidence fades, so a model that got better is given another chance
const TRUST = 8, PRIOR = 0.9;  // every model starts as if 8 answers had been 90% fine
const ENOUGH = 0.75;           // two complaints in a row are enough to move up one model
const PROBE = 12;              // 1 in 12 new conversations tries one model lighter
const KEEP = 500;              // conversations remembered, in memory only

const COMPLAINT = /\b(salah|keliru|ngawur|jelek|bukan (itu|begitu|gitu|yang)|(masih|tetap) (error|salah|gagal|sama|rusak|belum|ga|gak|nggak|tidak)|(ga|gak|nggak|tidak|belum) (bisa|jalan|berhasil|sesuai|benar|beres|muncul)|ulangi|coba lagi|wrong|incorrect|still (broken|failing|wrong|errors?|not)|(doesn'?t|didn'?t|not) work(ing)?|try again|that'?s not|not what i)\b/i;

const talks = new Map(); // conversation -> { asked, size, level, target, waiting }
const key = (level, target) => `${level}|${target}`;

const db = store.db;
db.exec("CREATE TABLE IF NOT EXISTS learn(k TEXT PRIMARY KEY, good REAL NOT NULL, bad REAL NOT NULL, ts INTEGER NOT NULL)");
const qGet = db.prepare("SELECT good, bad, ts FROM learn WHERE k=?");
const qPut = db.prepare("INSERT INTO learn(k,good,bad,ts) VALUES(?,?,?,?) ON CONFLICT(k) DO UPDATE SET good=excluded.good, bad=excluded.bad, ts=excluded.ts");

function evidence(level, target, now = Date.now()) {
  const r = qGet.get(key(level, target));
  if (!r) return { good: 0, bad: 0 };
  const fade = 0.5 ** (Math.max(0, now - r.ts) / HALF_LIFE);
  return { good: r.good * fade, bad: r.bad * fade };
}
const quality = (e) => (e.good + TRUST * PRIOR) / (e.good + e.bad + TRUST);
function grade(level, target, fine) {
  const now = Date.now(), e = evidence(level, target, now);
  qPut.run(key(level, target), e.good + (fine ? 1 : 0), e.bad + (fine ? 0 : 1), now);
}

// What a person typed: tool results and injected reminders are not a reaction to anything.
function humanTurns(body) {
  const out = [];
  for (const m of body.messages || []) {
    if (m.role !== "user") continue;
    if (Array.isArray(m.content) && m.content.some((b) => b.type === "tool_result")) continue;
    const t = (typeof m.content === "string" ? m.content : (m.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n")).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
    if (t) out.push(t);
  }
  return out;
}
const complains = (text) => text.length < 600 && COMPLAINT.test(text);

// Targets are listed strongest first. Take the lightest one that is good enough, never lighter than
// the plain "pintar" choice unless there is evidence for it.
function settle(level, targets) {
  const base = S.startOf(level, targets.length), q = targets.map((t) => { const e = evidence(level, t); return { q: quality(e), n: e.good + e.bad }; });
  for (let i = targets.length - 1; i >= 0; i--) if (q[i].q >= ENOUGH && (i <= base || q[i].n >= 3)) return i;
  return q.reduce((best, x, i) => (x.q > q[best].q ? i : best), 0);
}

// Returns where to start in `targets`, and why.
function choose(talk, body, level, targets) {
  const turns = humanTurns(body), size = (body.messages || []).length, old = talks.get(talk);
  let at = settle(level, targets), why = "";
  if (old) {
    const now = targets.indexOf(old.target), next = turns.length > old.asked, again = turns.length === old.asked && size === old.size;
    if (now >= 0) at = now; // same conversation, same model: the provider's prompt cache stays warm
    if (old.waiting && (next || again)) {
      const fine = next && !complains(turns.at(-1));
      grade(old.level, old.target, fine);
      if (!fine && now > 0) { at = now - 1; why = "naik kelas"; }
    }
  } else if (talk % PROBE === 0 && at < targets.length - 1 && quality(evidence(level, targets[at + 1])) >= ENOUGH) { at++; why = "mencoba yang lebih ringan"; }
  talks.delete(talk);
  talks.set(talk, { asked: turns.length, size, level, target: targets[at], waiting: false });
  if (talks.size > KEEP) talks.delete(talks.keys().next().value);
  return { at, why };
}
// The answer arrived in full, so the next message in this conversation may grade it.
function answered(talk, target) {
  const t = talks.get(talk);
  if (t) { t.target = target; t.waiting = true; }
}

function summary(targets) {
  return S.LEVELS.map((level) => {
    const pick = targets.length ? targets[settle(level, targets)] : null, seen = targets.map((t) => evidence(level, t));
    return { level, pick, good: Math.round(seen.reduce((a, e) => a + e.good, 0)), bad: Math.round(seen.reduce((a, e) => a + e.bad, 0)) };
  });
}
function forget(targets) {
  const del = db.prepare("DELETE FROM learn WHERE k=?");
  for (const t of targets) for (const l of S.LEVELS) del.run(key(l, t));
  talks.clear();
}

module.exports = { choose, answered, summary, forget, complains, talks };
