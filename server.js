const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const store = require("./store");
const T = require("./translate");
const R = require("./responses");
const S = require("./smart");
const L = require("./learn");
const apps = require("./apps");
const Scan = require("./scan");
const U = require("./update");
const { config } = store;

const UI = path.join(__dirname, "ui.html");
const MAX_BODY = 64 * 1024 * 1024;
const IDLE_MS = 300_000; // longest silence allowed in the middle of a stream
const STRATEGIES = ["urut", "bagi", "cepat", "pintar", "belajar"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- picking where a request goes ----

const cooldowns = new Map(); // "provider|key|model" (model "*" = whole key) -> { until, fails }
const turns = new Map();     // round-robin counters
const speed = new Map();     // "provider|model" -> smoothed time to first token
const learned = new Map();   // "provider|model" -> names of the request fixes that worked there

const slot = (c, model = c.model) => `${c.provider.id}|${c.key.slice(-12)}|${model}`;
const startAt = (list, n) => [...list.slice(n % list.length), ...list.slice(0, n % list.length)];
function rotate(list, name) {
  const n = turns.get(name) || 0;
  turns.set(name, n + 1);
  return startAt(list, n);
}
// The same conversation keeps using the same key, so the provider's prompt cache stays warm.
function conversationHash(body) {
  const first = (body.messages || []).find((m) => m.role === "user");
  return crypto.createHash("sha1").update(JSON.stringify([body.system ?? null, first?.content ?? null])).digest().readUInt32BE(0);
}
function resolveModel(name) {
  const cut = name.indexOf("/");
  const prefix = cut > 0 ? name.slice(0, cut).toLowerCase() : null;
  const direct = prefix && config.providers.find((p) => p.enabled && p.prefix.toLowerCase() === prefix);
  const off = (p, id) => p.models.some((m) => m.id === id && m.on === false);
  if (direct) return off(direct, name.slice(cut + 1)) ? [] : [{ provider: direct, model: name.slice(cut + 1) }];
  return config.providers.filter((p) => p.enabled && p.models.some((m) => m.id === name && m.on !== false)).map((provider) => ({ provider, model: name }));
}
function restingUntil(c) {
  const until = Math.max(cooldowns.get(slot(c))?.until || 0, cooldowns.get(slot(c, "*"))?.until || 0);
  return until > Date.now() ? until : 0;
}
const label = (t) => `${t.provider.prefix}/${t.model}`;
function plan(name, body) {
  const hash = conversationHash(body);
  const find = (n) => config.routes.find((r) => r.name.toLowerCase() === n.toLowerCase());
  let route = find(name);
  let targets = route ? [] : resolveModel(name);
  if (!route && !targets.length) route = find("*"); // catch-all route
  if (route) {
    targets = (route.strategy === "bagi" ? rotate(route.targets, "r:" + route.name) : route.targets).flatMap(resolveModel);
    const ms = (t) => speed.get(`${t.provider.id}|${t.model}`) ?? 0; // unmeasured targets get tried first
    if (route.strategy === "cepat") targets.sort((a, b) => ms(a) - ms(b));
  }
  const level = route && (["pintar", "belajar"].includes(route.strategy) || route.effort === "auto") ? S.difficulty(body) : null;
  if (route?.strategy === "pintar") targets = S.orderBy(level, targets);
  let talk = null, why = "";
  if (route?.strategy === "belajar" && targets.length) {
    talk = hash;
    const c = L.choose(hash, body, level, targets.map(label));
    why = c.why; targets = S.orderBy(level, targets, c.at);
  }
  // "auto" only fills the gap when the app did not choose an effort itself; a fixed level always wins.
  const effort = !route?.effort ? null : route.effort !== "auto" ? route.effort : S.effortOf(body) || body.thinking ? null : S.effortFor(level);
  const list = targets.flatMap((t) => startAt(t.provider.keys.length ? t.provider.keys : [""], hash).map((key) => ({ ...t, key })));
  // Resting slots go last instead of being dropped, so a request never fails only because of a cooldown.
  const queue = list.map((c, i) => ({ c, i, r: restingUntil(c) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.c);
  return { queue, level, effort, talk, why };
}
function punish(c, status, retryAfter) {
  const badKey = [401, 402, 403].includes(status);
  const k = slot(c, badKey ? "*" : c.model);
  const old = cooldowns.get(k), fails = (old && Date.now() - old.until < 600_000 ? old.fails : 0) + 1; // an old failure does not count
  const [base, max] = badKey ? [600, 600] : status === 404 ? [60, 60] : status === 429 ? [5, 300] : [3, 120];
  cooldowns.set(k, { until: Date.now() + (retryAfter || Math.min(base * 2 ** (fails - 1), max)) * 1000, fails });
}
function reward(c, ttft) {
  cooldowns.delete(slot(c)); cooldowns.delete(slot(c, "*"));
  const k = `${c.provider.id}|${c.model}`, old = speed.get(k);
  if (ttft != null) speed.set(k, old == null ? ttft : old * 0.7 + ttft * 0.3);
}

// ---- token saver (optional) ----

// Shortens tool output only: drops terminal colour codes and folds long runs of identical lines.
function squeeze(s) {
  const lines = s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").split("\n");
  const out = [];
  for (let i = 0; i < lines.length;) {
    let n = 1;
    while (i + n < lines.length && lines[i + n] === lines[i]) n++;
    if (n >= 5) out.push(lines[i], `[baris di atas berulang ${n} kali]`); else for (let k = 0; k < n; k++) out.push(lines[i]);
    i += n;
  }
  return out.join("\n");
}
const squeezeContent = (c) => (typeof c === "string" ? squeeze(c) : Array.isArray(c) ? c.map((b) => (b.type === "text" ? { ...b, text: squeeze(b.text) } : b)) : c);
const saveTokens = (body) => ({
  ...body,
  messages: (body.messages || []).map((m) => (m.role === "tool" ? { ...m, content: squeezeContent(m.content) }
    : Array.isArray(m.content) ? { ...m, content: m.content.map((b) => (b.type === "tool_result" ? { ...b, content: squeezeContent(b.content) } : b)) } : m)),
});

// ---- talking to providers ----

function endpoint(p, kind) {
  let base = p.baseUrl.replace(/\/+$/, "").replace(/\/(chat\/completions|messages)$/, "");
  if (p.type === "anthropic" && !/\/v\d+$/.test(base)) base += "/v1";
  return base + (kind === "models" ? "/models" : p.type === "anthropic" ? "/messages" : "/chat/completions");
}
function headersFor(p, key, client = {}) {
  const h = { "content-type": "application/json", ...p.headers };
  if (p.type === "anthropic") {
    h["anthropic-version"] = client["anthropic-version"] || "2023-06-01";
    if (client["anthropic-beta"]) h["anthropic-beta"] = client["anthropic-beta"];
    if (key) h["x-api-key"] = key;
  } else if (key) h.authorization = `Bearer ${key}`;
  return h;
}
function errorText(raw) {
  try { const j = JSON.parse(raw); const e = j.error ?? j; raw = typeof e === "string" ? e : e.message || raw; } catch {}
  return String(raw).replace(/\s+/g, " ").slice(0, 400);
}
const errorStatus = (e) => { const n = Number(e?.code ?? e?.status); return n >= 400 && n < 600 ? n : 502; };

async function* sse(body) {
  const dec = new TextDecoder();
  let buf = "";
  for await (const part of body) {
    buf += dec.decode(part, { stream: true });
    let m;
    while ((m = /\r?\n\r?\n/.exec(buf))) {
      const raw = buf.slice(0, m.index);
      buf = buf.slice(m.index + m[0].length);
      const data = raw.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
      if (!data) continue;
      let json = null;
      if (data !== "[DONE]") { try { json = JSON.parse(data); } catch { continue; } }
      yield { raw: raw + "\n\n", json, done: data === "[DONE]" || json?.type === "message_stop" };
    }
  }
}
// Some providers end the stream without the last blank line; adding one keeps that final event.
async function* closed(body) { yield* body; yield new Uint8Array([10, 10]); }

// Feeds the chunks of one converter (or the provider itself) into the Responses converter.
function chain(first, last) {
  const chunks = (text) => text.split("\n\n").filter((l) => l.startsWith("data: {")).map((l) => last.push(JSON.parse(l.slice(6)))).join("");
  return { push: (j) => (first ? chunks(first.push(j)) : last.push(j)), end: (u) => (first ? chunks(first.end(u)) : "") + last.end(u), fail: last.fail };
}

const roughTokens = (chars) => Math.ceil(chars / 4);
const isClientError = (s) => [400, 413, 422].includes(s);

// One try against one provider key. Returns { ok:false } only while nothing has been sent to the client.
// `names` is only there for Responses clients (Codex); their request is already in chat form by now.
async function attempt(c, req, res, body, fmt, clientGone, effort, names, progress) {
  const p = c.provider, chatFmt = names ? "openai" : fmt, same = p.type === chatFmt, name = body.model;
  const out = !same ? (p.type === "openai" ? T.requestToOpenAI(body) : T.requestToAnthropic(body)) : fmt === "anthropic" ? { ...T.dropForeignThinking(body) } : { ...body };
  out.model = c.model;
  const wantsUsage = !!body.stream_options?.include_usage;
  if (p.type === "openai" && body.stream) out.stream_options = { ...out.stream_options, include_usage: true };
  if (effort) S.setEffort(out, p.type, effort);
  const spot = `${p.id}|${c.model}`, tried = new Set(learned.get(spot));
  S.applyKnown(out, tried);

  const slow = new AbortController();
  let timer;
  const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => slow.abort(), ms); };
  arm((p.timeout || (body.stream ? 120 : 600)) * 1000);
  const signal = AbortSignal.any([slow.signal, clientGone]);
  const send = () => fetch(endpoint(p), { method: "POST", headers: headersFor(p, c.key, req.headers), body: JSON.stringify(out), signal });
  const t0 = Date.now();
  let sent = false, usage = null, chars = 0, ttft = null, conv = null;
  const finish = (status, error) => ({
    ok: true, status, error, ttft,
    usage: usage || { tin: roughTokens(JSON.stringify(body).length), tout: roughTokens(chars), cached: 0, est: true },
  });
  const route = { "x-lajur-route": encodeURI(`${p.prefix}/${c.model}`) };
  try {
    let r = await send();
    // Refused because of an optional field: change it, ask again, and remember what helped.
    while ([400, 422].includes(r.status)) {
      const msg = await r.text(), fix = S.repair(out, msg, tried);
      if (!fix) return { ok: false, status: r.status, error: errorText(msg) };
      tried.add(fix);
      r = await send();
    }
    if (r.ok && tried.size) learned.set(spot, tried);
    if (!r.ok) {
      const wait = Number(r.headers.get("retry-after"));
      return { ok: false, status: r.status, error: errorText(await r.text()), retryAfter: wait > 0 ? Math.min(wait, 3600) : 0 };
    }

    if (!body.stream) {
      const raw = await r.text();
      let j; try { j = JSON.parse(raw); } catch { return { ok: false, status: 502, error: "Balasan provider bukan JSON" }; }
      if (j.error) return { ok: false, status: errorStatus(j.error), error: errorText(raw) };
      usage = T.readUsage(j.usage);
      ttft = Date.now() - t0;
      chars = raw.length;
      const reply = same ? { ...j, model: name } : chatFmt === "anthropic" ? T.responseToAnthropic(j, name) : T.responseToOpenAI(j, name);
      json(res, 200, names ? R.fromChat(reply, name, names, usage || { tin: 0, tout: 0, cached: 0 }) : reply, route);
      return finish("ok");
    }

    if (!/event-stream/.test(r.headers.get("content-type") || "")) {
      const raw = await r.text();
      return { ok: false, status: 502, error: errorText(raw) || "Provider tidak mengirim stream" };
    }
    conv = same ? null : chatFmt === "anthropic" ? T.streamToAnthropic(name) : T.streamToOpenAI(name, wantsUsage);
    if (names) conv = chain(conv, R.stream(name, names));
    const write = async (s) => {
      if (!s || res.write(s) || res.destroyed) return;
      await new Promise((ok) => { const go = () => { res.off("drain", go); res.off("close", go); ok(); }; res.on("drain", go); res.on("close", go); });
    };
    let done = false, finished = false;
    for await (const e of sse(closed(r.body))) {
      arm(IDLE_MS);
      const j = e.json;
      if (j && (j.error || j.type === "error")) {
        const message = errorText(JSON.stringify(j));
        if (!sent) return { ok: false, status: errorStatus(j.error), error: message };
        throw new Error(message);
      }
      if (!sent) {
        if (j?.type === "ping") continue; // not an answer yet, another provider can still take over
        ttft = Date.now() - t0;
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", ...route });
        sent = true;
      }
      if (j) {
        const u = T.readUsage(j.usage || j.message?.usage);
        if (u) usage = { tin: Math.max(u.tin, usage?.tin || 0), tout: Math.max(u.tout, usage?.tout || 0), cached: Math.max(u.cached, usage?.cached || 0) };
        const d = j.choices?.[0]?.delta || j.delta || {};
        chars += (d.content || d.text || d.thinking || d.partial_json || d.reasoning_content || "").length + (d.tool_calls?.[0]?.function?.arguments || "").length;
        if (j.choices?.[0]?.finish_reason || j.delta?.stop_reason) finished = true;
        progress(roughTokens(chars));
      }
      if (e.done) done = true;
      if (!conv) {
        const usageOnly = j?.usage && Array.isArray(j.choices) && !j.choices.length;
        if (!usageOnly || wantsUsage) await write(e.raw);
      } else if (j) await write(conv.push(j));
      if (done) break;
    }
    if (!sent) return { ok: false, status: 502, error: "Stream kosong" };
    if (!done && !finished) throw new Error("Stream terputus di tengah jalan");
    if (conv) await write(conv.end(usage || { tin: 0, tout: roughTokens(chars), cached: 0 }));
    res.end();
    return finish("ok");
  } catch (e) {
    if (clientGone.aborted) return sent ? finish("batal") : { ok: false, status: 499, error: "Dibatalkan klien", gone: true };
    const message = slow.signal.aborted ? "Provider terlalu lama menjawab" : e.cause?.code || e.message;
    if (!sent) return { ok: false, status: slow.signal.aborted ? 504 : 502, error: message };
    // Too late to switch provider: say the stream broke instead of pretending it finished.
    const error = { type: "upstream_error", message };
    res.end(names ? conv.fail(message) : fmt === "anthropic" ? `event: error\ndata: ${JSON.stringify({ type: "error", error })}\n\n` : `data: ${JSON.stringify({ error })}\n\n`);
    return finish("putus", message);
  } finally { clearTimeout(timer); }
}

function apiError(res, fmt, status, message, extra) {
  const type = status === 401 ? "authentication_error" : status === 403 ? "permission_error" : status === 404 ? "not_found_error" : status === 429 ? "rate_limit_error" : status < 500 ? "invalid_request_error" : "api_error";
  json(res, status, fmt === "anthropic" ? { type: "error", error: { type, message } } : { error: { message, type, code: status } }, extra);
}

// ---- live view: the dashboard gets a push instead of asking every few seconds ----

const watchers = new Set(), active = new Map();
let pending = null, nextId = 1, finished = [];
function announce() {
  if (!watchers.size) { finished = []; return; }
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    const line = JSON.stringify({ active: [...active.values()], done: finished }) + "\n";
    finished = [];
    for (const w of watchers) w.write(line);
  }, 120);
}

async function proxy(req, res, fmt, client) {
  let body = await readJson(req), names = null;
  if (!body.model) return apiError(res, fmt, 400, "Field 'model' wajib diisi");
  if (fmt !== "responses" && !Array.isArray(body.messages)) return apiError(res, fmt, 400, "Field 'messages' harus berupa daftar");
  if (!mayUse(client, body.model)) return apiError(res, fmt, 403, `API key '${client.name}' tidak boleh memakai model '${body.model}'`);
  if (fmt === "responses") ({ chat: body, names } = R.requestToChat(body));
  const id = nextId++;
  const show = (more) => { active.set(id, { id, requested: body.model, since: Date.now(), ...active.get(id), ...more }); announce(); };
  let end;
  try { end = await route(req, res, fmt, body, names, client.id, (to) => show({ to, phase: "kirim", out: 0 }), (out) => show({ phase: "jawab", out })); }
  finally { active.delete(id); if (end) finished.push({ id, requested: body.model, ...end }); announce(); }
}
async function route(req, res, fmt, body, names, client, going, progress) {
  const t0 = Date.now(), attempts = [], gone = new AbortController();
  res.on("close", () => { if (!res.writableFinished) gone.abort(); });
  res.on("error", () => {});
  const { queue, level, effort, talk, why } = plan(String(body.model), body);
  const note = [level && `tugas ${level}`, effort && `penalaran ${effort}`, why].filter(Boolean).join(", ");
  if (!queue.length) return apiError(res, fmt, 404, `Model '${body.model}' tidak ada atau sedang OFF di Lajur`);
  if (config.saver) body = saveTokens(body);

  let clientError = null, last = null;
  const skip = new Set();
  const only = queue.length === 1;
  const steps = only ? [queue[0], queue[0], queue[0]] : queue; // nothing to fall back to, so retry briefly
  for (let i = 0; i < steps.length; i++) {
    const c = steps[i], target = `${c.provider.prefix}/${c.model}`;
    if (skip.has(target)) continue;
    if (only && i) await sleep(800 * i);
    if (gone.signal.aborted) break;
    const a0 = Date.now();
    going(target);
    const r = await attempt(c, req, res, body, fmt, gone.signal, effort, names, progress);
    attempts.push({ to: target, key: c.key.slice(-4), status: r.ok ? 200 : r.status, ms: Date.now() - a0, ...(r.error && { error: r.error }) });
    if (r.ok) {
      if (r.status === "ok") { reward(c, r.ttft); if (talk != null) L.answered(talk, target); } else if (r.status === "putus") punish(c, 502);
      const u = r.usage, cost = store.cost(c.provider, c.model, u.tin, u.tout, u.cached), ms = Date.now() - t0;
      store.record({ ts: t0, requested: body.model, provider: c.provider.name, model: c.model, ...u, cost, status: r.status, ms, ttft: r.ttft, attempts, note, client });
      return { to: target, status: r.status, ms, cost, out: u.tout };
    }
    if (r.gone) break;
    last = r;
    if (isClientError(r.status)) { clientError ||= r; skip.add(target); if (only) break; continue; }
    punish(c, r.status, r.retryAfter);
    if (r.status === 404) skip.add(target);
    if (only && r.status < 500) break;
  }
  store.record({ ts: t0, requested: body.model, status: gone.signal.aborted ? "batal" : "gagal", ms: Date.now() - t0, attempts, note, client });
  if (gone.signal.aborted) return;
  const e = clientError || last;
  apiError(res, fmt, e.status, `${attempts.at(-1).to}: ${e.error}`, e.retryAfter && { "retry-after": String(e.retryAfter) });
  return { to: attempts.at(-1).to, status: "gagal", ms: Date.now() - t0, cost: null, out: 0 };
}

// ---- dashboard API ----

const maskKey = (k) => "…" + (k.length > 8 ? k.slice(-4) : "");
const publicProvider = (p) => ({
  ...p, headers: undefined, keys: p.keys.map(maskKey),
  resting: [...cooldowns].filter(([k, v]) => k.startsWith(p.id + "|") && v.until > Date.now())
    .map(([k, v]) => ({ model: k.split("|").slice(2).join("|"), secs: Math.ceil((v.until - Date.now()) / 1000) })),
});
const bad = (message) => Object.assign(new Error(message), { status: 400 });
function price(v) {
  if (v === "" || v == null) return null;
  const n = Number(String(v).replace(",", "."));
  if (!(n >= 0)) throw bad("Harga harus angka 0 atau lebih");
  return n;
}

function saveProvider(b) {
  const old = b.id && config.providers.find((p) => p.id === b.id);
  if (b.id && !old) throw bad("Provider tidak ditemukan");
  // Only the address is needed. The rest is worked out from it unless it was filled in.
  let url = String(b.baseUrl || "").trim(); if (!url) throw bad("Isi Base URL-nya dulu");
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(url)) url = (Scan.LOCAL.test(url) ? "http://" : "https://") + url;
  try { url = new URL(url); } catch { throw bad("Base URL tidak valid"); }
  if (!/^https?:$/.test(url.protocol)) throw bad("Base URL harus diawali http atau https");
  const name = String(b.name || "").trim() || old?.name || Scan.nameFrom(url.host);
  const prefix = String(b.prefix || "").trim() || old?.prefix || Scan.prefixFrom(name, config.providers.map((p) => p.prefix));
  if (!/^[\w.-]+$/.test(prefix)) throw bad("Prefix hanya boleh huruf, angka, titik, strip, dan garis bawah");
  if (config.providers.some((p) => p !== old && p.prefix.toLowerCase() === prefix.toLowerCase())) throw bad("Prefix sudah dipakai provider lain");
  const type = ["openai", "anthropic"].includes(b.type) ? b.type : old?.type || (/anthropic/.test(url.host + url.pathname) ? "anthropic" : "openai");
  const removed = new Set(b.removeKeys || []);
  const added = String(b.addKeys || "").split(/\s+/).filter(Boolean);
  const p = {
    id: old?.id || crypto.randomUUID(), name, prefix, type, baseUrl: url.href.replace(/\/+$/, ""),
    keys: [...new Set([...(old?.keys || []).filter((_, i) => !removed.has(i)), ...added])],
    enabled: b.enabled !== false, timeout: Number(b.timeout) > 0 ? Number(b.timeout) : null, headers: old?.headers || {},
    models: (b.models || []).filter((m) => m.id?.trim()).map((m) => {
      const was = old?.models.find((x) => x.id === m.id.trim()), now = { id: m.id.trim(), in: price(m.in), out: price(m.out), cached: price(m.cached), on: (m.on ?? was?.on) !== false };
      if (was?.src && ["in", "out", "cached"].every((k) => (was[k] ?? null) === now[k])) now.src = was.src; // still the automatic price
      return now;
    }),
  };
  if (old?.scanned) p.scanned = old.scanned;
  // Models removed by hand stay away at the next scan.
  p.skip = [...new Set([...(old?.skip || []), ...(old?.models || []).map((m) => m.id)])].filter((id) => !p.models.some((m) => m.id === id));
  if (old) config.providers[config.providers.indexOf(old)] = p; else config.providers.push(p);
  for (const k of cooldowns.keys()) if (k.startsWith(p.id + "|")) cooldowns.delete(k);
  store.save();
  return publicProvider(p);
}
function saveRoute(b) {
  const name = String(b.name || "").trim();
  if (!name || /\s/.test(name)) throw bad("Nama rute wajib diisi, tanpa spasi");
  const targets = (b.targets || []).map((t) => String(t).trim()).filter(Boolean);
  if (!targets.length) throw bad("Isi minimal satu tujuan");
  const unknown = targets.find((t) => !resolveModel(t).length);
  if (unknown) throw bad(`Tujuan tidak dikenal: ${unknown}`);
  const old = config.routes.find((r) => r.name === b.oldName);
  if (config.routes.some((r) => r !== old && r.name.toLowerCase() === name.toLowerCase())) throw bad("Nama rute sudah dipakai");
  const r = { name, strategy: STRATEGIES.includes(b.strategy) ? b.strategy : "urut", effort: b.effort === "auto" || S.EFFORTS.includes(b.effort) ? b.effort : "", targets };
  if (old) config.routes[config.routes.indexOf(old)] = r; else config.routes.push(r);
  if (old && old.name !== name) { // everything that pointed at the old name follows
    for (const a of Object.values(config.apps || {})) if (a.model === old.name) a.model = name;
    for (const c of config.clients) c.models = c.models.map((m) => (m === old.name ? name : m));
  }
  store.save();
  return r;
}
const publicRoute = (r) => (r.strategy === "belajar" ? { ...r, learned: L.summary(r.targets.flatMap(resolveModel).map(label)) } : r);
function saveClient(b) {
  const old = b.id && config.clients.find((c) => c.id === b.id);
  if (b.id && !old) throw bad("API key tidak ditemukan");
  const name = String(b.name || "").trim().slice(0, 60);
  if (!name) throw bad("Nama wajib diisi");
  if (config.clients.some((c) => c !== old && c.name.toLowerCase() === name.toLowerCase())) throw bad("Nama itu sudah dipakai API key lain");
  const models = [...new Set((Array.isArray(b.models) ? b.models : []).map(String))];
  const c = { id: old?.id || crypto.randomUUID(), name, key: old?.key || store.newKey(), on: old?.on ?? true, models, created: old?.created || Date.now() };
  if (old) config.clients[config.clients.indexOf(old)] = c; else config.clients.push(c);
  store.save();
  return c;
}
async function testProvider(p, model) {
  const m = model || p.models[0]?.id;
  if (!m) throw bad("Tambahkan model dulu");
  const t0 = Date.now();
  try {
    const r = await fetch(endpoint(p), { method: "POST", headers: headersFor(p, p.keys[0]), signal: AbortSignal.timeout(45000), body: JSON.stringify({ model: m, max_tokens: 16, messages: [{ role: "user", content: "Balas: ok" }] }) });
    const raw = await r.text();
    let failed = !r.ok;
    try { failed ||= !!JSON.parse(raw).error; } catch { failed = true; }
    return { ok: !failed, status: r.status, ms: Date.now() - t0, model: m, error: failed ? errorText(raw) : undefined };
  } catch (e) { return { ok: false, status: 0, ms: Date.now() - t0, model: m, error: e.cause?.code || e.message }; }
}
const tools = { endpoint, headersFor };
// Once a day: new models, new prices, and a look for a newer Lajur.
let looked = 0;
async function housekeeping() {
  if (Date.now() - looked < 864e5) return;
  looked = Date.now();
  await U.check().catch(() => { looked = Date.now() - 20 * 36e5; }); // offline: try again in a few hours
  await Scan.daily(tools, apps.sync).catch((e) => console.error(e.message));
}

async function dashboard(req, res, url) {
  const [, , what, id, action] = url.pathname.split("/").map(decodeURIComponent);
  const find = () => { const p = config.providers.find((x) => x.id === id); if (!p) throw bad("Provider tidak ditemukan"); return p; };
  switch (`${req.method} ${what}${action ? "/" + action : ""}`) {
    case "GET state": return json(res, 200, { app: "lajur", version: U.current(), update: U.pending(), key: config.key, port: config.port, saver: !!config.saver, providers: config.providers.map(publicProvider), routes: config.routes.map(publicRoute), clients: config.clients, names: store.modelNames() });
    case "GET live":
      res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
      res.write(JSON.stringify({ active: [...active.values()] }) + "\n");
      watchers.add(res);
      return res.on("close", () => watchers.delete(res));
    case "GET apps": return json(res, 200, apps.list());
    case "POST apps": { const b = await readJson(req); if (!id) return json(res, 200, { ...apps.connectAll(b.client, b.model), list: apps.list() }); apps.toggle(id, !!b.on, b.model, b.client); return json(res, 200, apps.list()); }
    case "POST provider/switch": { const p = find(); p.enabled = !!(await readJson(req)).on; store.save(); apps.sync(); return json(res, 200, publicProvider(p)); }
    case "POST provider/model": {
      const b = await readJson(req), list = find().models, picked = b.all ? list : list.filter((x) => x.id === b.model);
      if (!picked.length) throw bad("Model tidak ditemukan");
      for (const m of picked) m.on = !!b.on; store.save(); apps.sync(); return json(res, 200, {});
    }
    case "POST client": { const c = saveClient(await readJson(req)); apps.sync(); return json(res, 200, c); }
    case "POST client/switch": { const c = config.clients.find((x) => x.id === id); if (!c) throw bad("API key tidak ditemukan"); c.on = !!(await readJson(req)).on; store.save(); apps.sync(); return json(res, 200, c); }
    case "DELETE client": { const i = config.clients.findIndex((c) => c.id === id); if (i >= 0) config.clients.splice(i, 1); store.save(); apps.sync(); return json(res, 200, {}); }
    case "POST route/forget": { const r = config.routes.find((x) => x.name === id); if (r) L.forget(r.targets.flatMap(resolveModel).map(label)); return json(res, 200, {}); }
    case "POST open": server.emit("lajur-open"); return json(res, 200, {});
    case "POST stop": json(res, 200, {}); server.emit("lajur-stop"); return;
    case "GET usage": {
      const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 1, 1), 3650);
      const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - days + 1);
      return json(res, 200, store.usage(d.getTime(), days));
    }
    case "GET guides": return json(res, 200, require("./guides"));
    case "GET log": return json(res, 200, store.recent(60));
    case "POST provider": {
      const b = await readJson(req), p = saveProvider(b); let scan;
      if (!b.id && !p.models.length) try { scan = await Scan.scan(p.id, tools); } catch (e) { scan = { error: e.message }; } else await Scan.prices(p.id);
      apps.sync();
      return json(res, 200, { ...publicProvider(config.providers.find((x) => x.id === p.id) || p), scan });
    }
    case "POST provider/scan": { const r = await Scan.scan(find().id, tools, true); apps.sync(); return json(res, 200, r); }
    case "GET update": await U.check(); return json(res, 200, { version: U.current(), update: U.pending() });
    case "POST update": { const r = await U.install(); json(res, 200, { version: r?.version || U.current(), changed: !!r }); if (r) server.emit("lajur-restart"); return; }
    case "DELETE provider": config.providers.splice(config.providers.indexOf(find()), 1); store.save(); apps.sync(); return json(res, 200, {});
    case "POST provider/test": return json(res, 200, await testProvider(find(), (await readJson(req)).model));
    case "GET provider/models": { const p = find(); return json(res, 200, (await Scan.readList(endpoint(p, "models"), headersFor(p, p.keys[0]))).map((m) => m.id)); }
    case "POST route": { const r = saveRoute(await readJson(req)); apps.sync(); return json(res, 200, r); }
    case "DELETE route": { const i = config.routes.findIndex((r) => r.name === id); if (i >= 0) config.routes.splice(i, 1); store.save(); apps.sync(); return json(res, 200, {}); }
    case "POST saver": config.saver = !!(await readJson(req)).on; store.save(); return json(res, 200, { saver: config.saver });
    case "POST key": config.key = store.newKey(); store.save(); apps.sync(); return json(res, 200, { key: config.key });
  }
  json(res, 404, { error: { message: "Tidak ada" } });
}

// ---- http ----

function json(res, status, data, extra) {
  if (res.headersSent) return res.end();
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra });
  res.end(JSON.stringify(data));
}
async function readJson(req) {
  const parts = []; let size = 0;
  for await (const p of req) { size += p.length; if (size > MAX_BODY) throw Object.assign(new Error("Permintaan terlalu besar"), { status: 413 }); parts.push(p); }
  let j; try { j = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"); } catch { throw bad("JSON tidak valid"); }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw bad("Isi permintaan harus berupa objek JSON");
  return j;
}
const BUILTIN = { id: "", name: "Bawaan", models: [] };
// Which key is this? Every key is compared in constant time.
function whoIs(req) {
  const given = Buffer.from(String(req.headers["x-api-key"] || (req.headers.authorization || "").replace(/^Bearer\s+/i, "")));
  const same = (k) => { const want = Buffer.from(k); return given.length === want.length && crypto.timingSafeEqual(given, want); };
  return same(config.key) ? BUILTIN : config.clients.find((c) => c.on && same(c.key)) || null;
}
const mayUse = (client, model) => !client.models.length || client.models.some((m) => m.toLowerCase() === String(model).toLowerCase());

const server = http.createServer(async (req, res) => {
  let fmt = "openai", v1 = false;
  try {
    // Only answer to a local name, so a web page cannot reach this server through DNS tricks.
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || "")) return json(res, 403, { error: { message: "Host ditolak" } });
    const url = new URL(req.url, "http://localhost");
    v1 = url.pathname.startsWith("/v1/");
    if (v1) {
      if (url.pathname.startsWith("/v1/messages")) fmt = "anthropic";
      if (url.pathname === "/v1/responses") fmt = "responses";
      const client = whoIs(req);
      if (!client) return apiError(res, fmt, 401, "API key Lajur salah, kosong, atau sedang OFF");
      const k = `${req.method} ${url.pathname}`;
      if (k === "POST /v1/chat/completions" || k === "POST /v1/messages" || k === "POST /v1/responses") return await proxy(req, res, fmt, client);
      if (k === "POST /v1/messages/count_tokens") return json(res, 200, { input_tokens: roughTokens(JSON.stringify(await readJson(req)).length) });
      if (k === "GET /v1/models") {
        const ids = store.modelNames().filter((n) => mayUse(client, n));
        return json(res, 200, { object: "list", data: ids.map((id) => ({ id, object: "model", owned_by: "lajur" })) });
      }
      return apiError(res, fmt, 404, "Endpoint tidak didukung");
    }
    if (url.pathname.startsWith("/api/")) {
      // The custom header forces a CORS preflight, which is never granted to other sites.
      if (req.headers["x-lajur"] !== "1") return json(res, 403, { error: { message: "Ditolak" } });
      return await dashboard(req, res, url);
    }
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "x-frame-options": "DENY", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; form-action 'none'; base-uri 'none'" });
      return res.end(fs.readFileSync(UI));
    }
    json(res, 404, { error: { message: "Tidak ada" } });
  } catch (e) {
    if (!e.status) console.error(e);
    if (v1) apiError(res, fmt, e.status || 500, e.message); else json(res, e.status || 500, { error: { message: e.message } });
  }
});
server.requestTimeout = 0;

const start = (port = config.port) => new Promise((ok, no) => server.once("error", no).listen(port, "127.0.0.1", () => ok(server.address().port)));
module.exports = { server, cooldowns, learned, squeeze, start, housekeeping };
