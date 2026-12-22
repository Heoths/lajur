// End-to-end tests against fake providers. Uses a temporary LAJUR_HOME, never the real one.
const assert = require("node:assert/strict");
const { test, before, after, beforeEach } = require("node:test");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "lajur-test-"));
process.env.LAJUR_HOME = home;
process.env.LAJUR_USERHOME = path.join(home, "rumah");
for (const k of ["CODEX_HOME", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME"]) delete process.env[k];
const store = require("./store");
const { server, cooldowns, learned, squeeze, start } = require("./server");
const { derivePrices } = require("./import-9router");
const L = require("./learn");
const Scan = require("./scan");
const U = require("./update");
const crypto = require("node:crypto"), zlib = require("node:zlib");

const seen = [];
let port, mock, mockPort, handler;
const sseWrite = (res, events) => { res.writeHead(200, { "content-type": "text/event-stream" }); for (const e of events) res.write(typeof e === "string" ? e : `data: ${JSON.stringify(e)}\n\n`); };
const reply = (res, status, body, headers) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
const chat = (text, usage = { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 40 } }) => ({ id: "x", choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }], usage });
const delta = (d, finish = null) => ({ choices: [{ index: 0, delta: d, finish_reason: finish }] });

const url = (p) => `http://127.0.0.1:${port}${p}`;
const call = (p, body, extra = {}) => fetch(url(p), { method: "POST", headers: { authorization: `Bearer ${store.config.key}`, "content-type": "application/json", ...extra.headers }, body: JSON.stringify(body), signal: extra.signal });
const api = (p, method = "GET", body) => fetch(url("/api/" + p), { method, headers: { "x-lajur": "1" }, body: body && JSON.stringify(body) });
const ask = (model, more) => ({ model, messages: [{ role: "user", content: "halo" }], ...more });
const events = (text) => text.split("\n\n").map((b) => b.split("\n").find((l) => l.startsWith("data: "))?.slice(6)).filter((d) => d && d !== "[DONE]").map((d) => JSON.parse(d));

before(async () => {
  mock = http.createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const r = { path: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : null };
    seen.push(r);
    handler(r, res);
  });
  await new Promise((ok) => mock.listen(0, "127.0.0.1", ok));
  mockPort = mock.address().port;
  Scan.SOURCE.url = `http://127.0.0.1:${mockPort}/daftar-harga`; U.SOURCE.api = `http://127.0.0.1:${mockPort}/rilis`; // never the real internet
  port = await start(0);
});
after(() => { server.closeAllConnections(); server.close(); mock.closeAllConnections(); mock.close(); store.db.close(); fs.rmSync(home, { recursive: true, force: true }); });
beforeEach(() => {
  seen.length = 0; cooldowns.clear(); learned.clear(); store.config.saver = false; store.config.clients = []; L.talks.clear();
  const p = (prefix, type, keys) => ({ id: prefix, name: prefix.toUpperCase(), prefix, type, baseUrl: `http://127.0.0.1:${mockPort}/${prefix}/v1`, keys, enabled: true, timeout: null, headers: {}, models: [{ id: "m", in: 1, out: 2, cached: 0.1 }, { id: "gratis", in: null, out: null, cached: null }] });
  store.config.providers = [p("a", "openai", ["key-a-1"]), p("b", "openai", ["key-b-1"]), p("c", "anthropic", ["key-c-1"])];
  store.config.routes = [{ name: "utama", strategy: "urut", targets: ["a/m", "b/m"] }];
  handler = (r, res) => reply(res, 200, chat("hai"));
});

test("API butuh key, dashboard butuh header dan host lokal", async () => {
  assert.equal((await fetch(url("/v1/models"))).status, 401);
  assert.equal((await call("/v1/chat/completions", ask("a/m"), { headers: { authorization: "Bearer salah" } })).status, 401);
  assert.equal((await fetch(url("/api/state"))).status, 403);
  const status = await new Promise((ok) => http.get({ port, host: "127.0.0.1", path: "/api/state", headers: { host: "jahat.example", "x-lajur": "1" } }, (r) => { r.resume(); ok(r.statusCode); }));
  assert.equal(status, 403);
  assert.doesNotMatch(await (await api("state")).text(), /key-a-1/);
});

test("meneruskan permintaan, mencatat token dan biaya", async () => {
  const r = await call("/v1/chat/completions", ask("a/m"));
  const j = await r.json();
  assert.equal(j.choices[0].message.content, "hai");
  assert.equal(j.model, "a/m");
  assert.equal(seen[0].path, "/a/v1/chat/completions");
  assert.equal(seen[0].headers.authorization, "Bearer key-a-1");
  assert.equal(seen[0].body.model, "m");
  const [row] = store.recent(1);
  assert.deepEqual([row.tin, row.tout, row.cached, row.est, row.status], [100, 10, 40, 0, "ok"]);
  assert.ok(Math.abs(row.cost - (60 * 1 + 40 * 0.1 + 10 * 2) / 1e6) < 1e-12);
});

test("model tanpa harga tidak dihitung nol", async () => {
  await (await call("/v1/chat/completions", ask("a/gratis"))).json();
  assert.equal(store.recent(1)[0].cost, null);
});

test("pindah provider saat gagal, lalu yang gagal diistirahatkan", async () => {
  handler = (r, res) => (r.path.startsWith("/a/") ? reply(res, 503, { error: { message: "penuh" } }) : reply(res, 200, chat("dari b")));
  const r = await call("/v1/chat/completions", ask("utama"));
  assert.equal(r.headers.get("x-lajur-route"), "b/m");
  assert.equal((await r.json()).choices[0].message.content, "dari b");
  assert.deepEqual(store.recent(1)[0].attempts.map((a) => [a.to, a.status]), [["a/m", 503], ["b/m", 200]]);
  seen.length = 0;
  await (await call("/v1/chat/completions", ask("utama"))).json();
  assert.deepEqual(seen.map((s) => s.path.slice(0, 3)), ["/b/"]);
});

test("error di awal stream 200 tetap pindah provider", async () => {
  handler = (r, res) => {
    if (r.path.startsWith("/a/")) { sseWrite(res, [{ error: { message: "overload" } }]); return res.end(); }
    sseWrite(res, [delta({ content: "ok" }), delta({}, "stop"), { choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } }, "data: [DONE]\n\n"]); res.end();
  };
  const text = await (await call("/v1/chat/completions", ask("utama", { stream: true }))).text();
  assert.match(text, /"ok"/);
  assert.doesNotMatch(text, /overload|prompt_tokens/); // usage chunk was not requested by the client
  const [row] = store.recent(1);
  assert.deepEqual([row.tin, row.tout, row.provider], [7, 3, "B"]);
});

test("stream yang putus di tengah dilaporkan, bukan dianggap selesai", async () => {
  handler = (r, res) => { sseWrite(res, [delta({ content: "setengah" })]); res.end(); };
  const text = await (await call("/v1/chat/completions", ask("a/m", { stream: true }))).text();
  assert.match(text, /upstream_error/);
  assert.equal(store.recent(1)[0].status, "putus");
});

test("400 karena stream_options diulang tanpa opsi itu", async () => {
  handler = (r, res) => { if (r.body.stream_options) return reply(res, 400, { error: { message: "unknown field stream_options" } }); sseWrite(res, [delta({ content: "x" }, "stop"), "data: [DONE]\n\n"]); res.end(); };
  assert.equal((await call("/v1/chat/completions", ask("a/m", { stream: true }))).status, 200);
  assert.equal(seen.length, 2);
  assert.equal(store.recent(1)[0].status, "ok");
});

test("satu tujuan: 5xx diulang, 400 tidak", async () => {
  let n = 0;
  handler = (r, res) => (++n < 2 ? reply(res, 500, {}) : reply(res, 200, chat("pulih")));
  assert.equal((await call("/v1/chat/completions", ask("a/m"))).status, 200);
  assert.equal(n, 2);
  n = 5; seen.length = 0;
  handler = (r, res) => reply(res, 400, { error: { message: "salah format" } });
  const r = await call("/v1/chat/completions", ask("a/m"));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error.message, /salah format/);
  assert.equal(seen.length, 1);
});

test("key rusak dilewati, percakapan sama tetap di key yang sama", async () => {
  store.config.providers[0].keys = ["kunci-pertama-aaaa", "kunci-kedua-bbbb", "kunci-ketiga-cccc"];
  const used = async (content) => { seen.length = 0; await (await call("/v1/chat/completions", { model: "a/m", messages: [{ role: "user", content }] })).json(); return seen.map((s) => s.headers.authorization); };
  const first = await used("obrolan 1");
  assert.deepEqual(await used("obrolan 1"), first);
  const all = new Set(); for (let i = 0; i < 30; i++) all.add((await used("obrolan " + i))[0]);
  assert.equal(all.size, 3);
  handler = (r, res) => (r.headers.authorization === first[0] ? reply(res, 401, { error: { message: "key mati" } }) : reply(res, 200, chat("hai")));
  assert.equal((await used("obrolan 1")).length, 2);
  const next = await used("obrolan 1");
  assert.equal(next.length, 1);
  assert.notEqual(next[0], first[0]);
});

test("strategi tercepat memilih jeda terendah", async () => {
  store.config.routes = [{ name: "kilat", strategy: "cepat", targets: ["a/m", "b/m"] }];
  handler = (r, res) => setTimeout(() => reply(res, 200, chat("hai")), r.path.startsWith("/a/") ? 150 : 5);
  for (let i = 0; i < 4; i++) await (await call("/v1/chat/completions", ask("kilat"))).json();
  assert.ok(seen.slice(-2).every((s) => s.path.startsWith("/b/")));
});

test("rute * menangkap model tak dikenal, tanpa itu 404", async () => {
  assert.equal((await call("/v1/chat/completions", ask("entah"))).status, 404);
  store.config.routes.push({ name: "*", strategy: "urut", targets: ["b/m"] });
  assert.equal((await call("/v1/chat/completions", ask("entah"))).status, 200);
});

test("klien Anthropic ke provider OpenAI, termasuk alat dan stream", async () => {
  handler = (r, res) => {
    sseWrite(res, [delta({ role: "assistant", content: "cek" }), delta({ tool_calls: [{ index: 0, id: "t1", function: { name: "baca", arguments: '{"f":' } }] }), delta({ tool_calls: [{ index: 0, function: { arguments: '"a.txt"}' } }] }), delta({}, "tool_calls"), { choices: [], usage: { prompt_tokens: 50, completion_tokens: 5 } }, "data: [DONE]\n\n"]); res.end();
  };
  const body = { model: "a/m", max_tokens: 99, stream: true, system: "sopan", tools: [{ name: "baca", input_schema: { type: "object" } }], messages: [{ role: "user", content: "hai" }, { role: "assistant", content: [{ type: "tool_use", id: "t0", name: "baca", input: { f: "b" } }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t0", content: "isi" }] }] };
  const ev = events(await (await call("/v1/messages", body)).text());
  assert.deepEqual(seen[0].body.messages.map((m) => m.role), ["system", "user", "assistant", "tool"]);
  assert.equal(seen[0].body.tools[0].function.name, "baca");
  assert.equal(ev.filter((e) => e.delta?.type === "input_json_delta").map((e) => e.delta.partial_json).join(""), '{"f":"a.txt"}');
  assert.equal(ev.find((e) => e.type === "message_delta").delta.stop_reason, "tool_use");
  assert.equal(ev.at(-1).type, "message_stop");
});

test("klien OpenAI ke provider Anthropic", async () => {
  handler = (r, res) => reply(res, 200, { content: [{ type: "text", text: "halo" }, { type: "tool_use", id: "z", name: "f", input: { a: 1 } }], stop_reason: "tool_use", usage: { input_tokens: 10, cache_read_input_tokens: 30, output_tokens: 4 } });
  const j = await (await call("/v1/chat/completions", ask("c/m"))).json();
  assert.equal(seen[0].path, "/c/v1/messages");
  assert.equal(seen[0].headers["x-api-key"], "key-c-1");
  assert.equal(j.choices[0].finish_reason, "tool_calls");
  assert.equal(j.choices[0].message.tool_calls[0].function.arguments, '{"a":1}');
  assert.deepEqual([j.usage.prompt_tokens, store.recent(1)[0].cached], [40, 30]);
});

test("klien pergi: permintaan ke provider ikut dihentikan", async () => {
  let closed; const gone = new Promise((ok) => { closed = ok; });
  handler = (r, res) => { sseWrite(res, [delta({ content: "a" })]); res.on("close", closed); };
  const ac = new AbortController();
  const r = await call("/v1/chat/completions", ask("a/m", { stream: true }), { signal: ac.signal });
  await r.body.getReader().read(); ac.abort();
  await gone;
  for (let i = 0; i < 50 && store.recent(1)[0].status !== "batal"; i++) await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(store.recent(1)[0].status, "batal");
});

test("penghemat token hanya menyentuh keluaran alat", async () => {
  assert.equal(squeeze("a\nb\nb\nc"), "a\nb\nb\nc");
  assert.equal(squeeze("\x1b[31mx\x1b[0m\n" + "y\n".repeat(9) + "z"), "x\ny\n[baris di atas berulang 9 kali]\nz");
  store.config.saver = true;
  const long = "sama\n".repeat(20);
  await call("/v1/chat/completions", { model: "a/m", messages: [{ role: "user", content: long }, { role: "tool", tool_call_id: "1", content: long }] });
  assert.equal(seen[0].body.messages[0].content, long);
  assert.ok(seen[0].body.messages[1].content.length < 60);
});

test("dashboard: simpan, ubah, tolak data salah, hapus", async () => {
  const bad = await api("provider", "POST", { name: "X", prefix: "a", baseUrl: "https://x.test/v1" });
  assert.equal(bad.status, 400);
  assert.equal((await api("provider", "POST", { name: "X", prefix: "x", baseUrl: "file:///c:/" })).status, 400);
  const p = await (await api("provider", "POST", { name: "X", prefix: "x", baseUrl: "https://x.test/v1/", addKeys: "satu-kunci-1111\ndua-kunci-2222", models: [{ id: "q", in: "0,5", out: "1", cached: "" }] })).json();
  assert.deepEqual([p.keys, p.models[0].in], [["…1111", "…2222"], 0.5]);
  await api("provider", "POST", { ...p, removeKeys: [0], addKeys: "" });
  assert.deepEqual(store.config.providers.at(-1).keys, ["dua-kunci-2222"]);
  assert.equal((await api("route", "POST", { name: "r", targets: ["hantu/m"] })).status, 400);
  assert.equal((await api("route", "POST", { name: "r", targets: ["x/q"], strategy: "bagi" })).status, 200);
  assert.equal((await api("provider/" + p.id, "DELETE")).status, 200);
  assert.ok(!store.config.providers.some((x) => x.prefix === "x"));
  assert.equal((await fetch(url("/"))).status, 200);
});

test("harga diturunkan dari riwayat, atau kosong kalau tidak cocok", () => {
  const rows = [[1000, 200, 50], [5000, 100, 90], [800, 0, 400], [9000, 8000, 10], [300, 100, 30, 25]].map(([tin, cached, tout, reasoning = 0]) => ({ tin, cached, tout, reasoning, cost: ((tin - cached) * 0.14 + cached * 0.0028 + (tout + reasoning) * 0.28) / 1e6 }));
  assert.deepEqual(derivePrices(rows), { in: 0.14, cached: 0.0028, out: 0.28 });
  assert.equal(derivePrices(rows.map((r, i) => ({ ...r, cost: r.cost * (1 + i) }))), null);
});

// ---- reasoning, smart routing, Codex, app switches ----

test("penalaran diteruskan dua arah dan blok asing tidak sampai ke Anthropic", async () => {
  handler = (r, res) => { sseWrite(res, [delta({ reasoning_content: "pikir" }), delta({ content: "jawab" }), delta({}, "stop"), { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } }, "data: [DONE]\n\n"]); res.end(); };
  const ev = events(await (await call("/v1/messages", { ...ask("a/m"), max_tokens: 50, stream: true, output_config: { effort: "max" } })).text());
  assert.equal(seen[0].body.reasoning_effort, "xhigh");
  assert.deepEqual(ev.filter((e) => e.type === "content_block_start").map((e) => e.content_block.type), ["thinking", "text"]);
  assert.equal(ev.find((e) => e.delta?.type === "signature_delta").delta.signature, "lajur");
  assert.equal(ev.filter((e) => e.type === "content_block_stop").length, 2);

  seen.length = 0;
  handler = (r, res) => reply(res, 200, { content: [{ type: "thinking", thinking: "hm", signature: "s" }, { type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } });
  const history = [{ role: "user", content: "x" }, { role: "assistant", content: [{ type: "thinking", thinking: "t", signature: "lajur" }, { type: "text", text: "y" }] }, { role: "user", content: "z" }];
  await (await call("/v1/messages", { model: "c/m", max_tokens: 9, messages: history })).json();
  assert.deepEqual(seen[0].body.messages[1].content.map((b) => b.type), ["text"]);
  const j = await (await call("/v1/chat/completions", ask("c/m", { reasoning_effort: "high" }))).json();
  assert.deepEqual(seen[1].body.output_config, { effort: "high" });
  assert.equal(j.choices[0].message.reasoning_content, "hm");
});

test("field yang ditolak provider diperbaiki sendiri lalu diingat", async () => {
  handler = (r, res) => (r.body.reasoning_effort === "xhigh" ? reply(res, 400, { error: { message: "reasoning_effort must be low, medium or high" } })
    : r.body.temperature !== undefined ? reply(res, 400, { error: { message: "temperature is not supported" } }) : reply(res, 200, chat("ok")));
  const body = ask("a/m", { reasoning_effort: "xhigh", temperature: 0.2 });
  assert.equal((await call("/v1/chat/completions", body)).status, 200);
  assert.equal(seen.length, 3);
  assert.equal(seen[2].body.reasoning_effort, "high");
  seen.length = 0;
  await (await call("/v1/chat/completions", body)).json();
  assert.equal(seen.length, 1);
  assert.deepEqual([seen[0].body.reasoning_effort, seen[0].body.temperature], ["high", undefined]);
});

test("rute pintar: tugas berat ke model teratas, ringan ke terbawah", async () => {
  store.config.routes = [{ name: "otak", strategy: "pintar", effort: "auto", targets: ["a/m", "b/m"] }];
  const go = async (content, more) => { seen.length = 0; await (await call("/v1/chat/completions", { model: "otak", messages: [{ role: "user", content }], ...more })).json(); return [seen[0].path.slice(1, 2), seen[0].body.reasoning_effort]; };
  assert.deepEqual(await go("halo, terjemahkan: good morning"), ["b", "low"]);
  assert.deepEqual(await go("Debug race condition ini, cari akar masalah, lalu refactor arsitekturnya"), ["a", "high"]);
  assert.match(store.recent(1)[0].note, /tugas berat, penalaran high/);
  assert.deepEqual(await go("halo", { reasoning_effort: "medium" }), ["b", "medium"]); // the app's own choice wins over auto
  store.config.routes[0].effort = "high";
  assert.deepEqual(await go("halo", { reasoning_effort: "low" }), ["b", "high"]);
});

const codex = { model: "a/m", instructions: "sopan", stream: true, store: false, reasoning: { effort: "medium" },
  tools: [{ type: "function", name: "shell", parameters: { type: "object" } }, { type: "custom", name: "apply_patch", format: { type: "grammar", definition: "G" } }, { type: "namespace", name: "mcp", tools: [{ type: "function", name: "cari" }] }, { type: "web_search" }],
  input: [{ type: "message", role: "developer", content: [{ type: "input_text", text: "aturan" }] }, { type: "message", role: "user", content: [{ type: "input_text", text: "hai" }] },
    { type: "reasoning", summary: [{ type: "summary_text", text: "lalu" }] }, { type: "function_call", call_id: "c1", name: "shell", arguments: "{}" }, { type: "custom_tool_call", call_id: "c2", name: "apply_patch", input: "P" },
    { type: "function_call_output", call_id: "c1", output: "isi" }, { type: "custom_tool_call_output", call_id: "c2", output: [{ type: "input_text", text: "beres" }] }] };

test("Codex: Responses API dengan alat, penalaran, dan stream", async () => {
  handler = (r, res) => {
    sseWrite(res, [delta({ reasoning_content: "p" }), delta({ content: "ha" }), delta({ content: "lo" }), delta({ tool_calls: [{ index: 0, id: "t1", function: { name: "apply_patch", arguments: '{"input":' } }] }), delta({ tool_calls: [{ index: 0, function: { arguments: '"X"}' } }] }),
      delta({ tool_calls: [{ index: 1, id: "t2", function: { name: "mcp__cari", arguments: "{}" } }] }), delta({}, "tool_calls"), { choices: [], usage: { prompt_tokens: 9, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 3 } } }, "data: [DONE]\n\n"]); res.end();
  };
  const ev = events(await (await call("/v1/responses", codex)).text()), sent = seen[0].body;
  assert.deepEqual(sent.messages.map((m) => m.role), ["system", "user", "assistant", "tool", "tool"]);
  assert.equal(sent.messages[0].content, "sopan\n\naturan");
  assert.equal(sent.messages[2].reasoning_content, "lalu");
  assert.equal(sent.messages[2].tool_calls[1].function.arguments, '{"input":"P"}');
  assert.deepEqual([sent.tools.map((t) => t.function.name), sent.reasoning_effort], [["shell", "apply_patch", "mcp__cari"], "medium"]);
  const items = ev.filter((e) => e.type === "response.output_item.done").map((e) => e.item);
  assert.deepEqual(items.map((i) => i.type), ["reasoning", "message", "custom_tool_call", "function_call"]);
  assert.deepEqual([items[1].content[0].text, items[2].input, items[3].namespace, items[3].name], ["halo", "X", "mcp", "cari"]);
  const done = ev.at(-1);
  assert.deepEqual([done.type, done.response.usage.input_tokens, done.response.usage.input_tokens_details.cached_tokens, done.response.output.length], ["response.completed", 9, 3, 4]);
  assert.deepEqual(ev.map((e) => e.sequence_number), ev.map((_, i) => i));
});

test("Codex lewat provider Anthropic, tanpa stream, dan saat putus", async () => {
  handler = (r, res) => { sseWrite(res, [{ type: "message_start", message: { usage: { input_tokens: 4 } } }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hey" } }, { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } }, { type: "message_stop" }]); res.end(); };
  const last = events(await (await call("/v1/responses", { ...codex, model: "c/m" })).text()).at(-1);
  assert.deepEqual([last.type, last.response.output[0].content[0].text, last.response.usage.total_tokens], ["response.completed", "hey", 6]);
  handler = (r, res) => reply(res, 200, chat("biasa"));
  const j = await (await call("/v1/responses", { model: "a/m", input: "hai" })).json();
  assert.deepEqual([j.status, j.output[0].content[0].text], ["completed", "biasa"]);
  handler = (r, res) => { sseWrite(res, [delta({ content: "a" })]); res.end(); };
  assert.equal(events(await (await call("/v1/responses", codex)).text()).at(-1).type, "response.failed");
});

test("saklar aplikasi: ON mengarahkan, OFF mengembalikan yang lama", async () => {
  const f = (...p) => path.join(process.env.LAJUR_USERHOME, ...p), readF = (p) => fs.readFileSync(p, "utf8");
  const toml = f(".codex", "config.toml"), claude = f(".claude", "lajur.json"), oc = f(".config", "opencode", "opencode.json");
  fs.mkdirSync(path.dirname(toml), { recursive: true }); fs.mkdirSync(path.dirname(claude), { recursive: true });
  const tomlAsli = 'model = "gpt"\napproval_policy = "never"\n\n[profiles.x]\nmodel = "lain"\n';
  fs.writeFileSync(toml, tomlAsli); fs.writeFileSync(claude, JSON.stringify({ theme: "dark", env: { ANTHROPIC_MODEL: "lama" } }));
  assert.equal((await api("apps/codex", "POST", { on: true, model: "hantu" })).status, 400);
  for (const a of ["codex", "claude", "opencode"]) assert.equal((await api("apps/" + a, "POST", { on: true, model: "utama" })).status, 200, a);
  let t = readF(toml);
  assert.match(t, /^# >>> lajur[^\n]*\nmodel = "utama"\nmodel_provider = "lajur"\n/);
  assert.match(t, /#lajur# model = "gpt"/); assert.match(t, /\[profiles\.x\]\nmodel = "lain"/); assert.match(t, /wire_api = "responses"/);
  assert.equal(JSON.parse(readF(claude)).env.ANTHROPIC_MODEL, "utama");
  const o = JSON.parse(readF(oc)); assert.equal(o.model, "lajur/utama"); assert.equal(o.providers.lajur.discovery.format, "openai"); // OpenCode reads the names itself
  await api("key", "POST", {}); // a new key reaches every tool that is on
  assert.ok([toml, claude, oc].every((x) => readF(x).includes(store.config.key)));
  const edited = JSON.parse(readF(claude)); edited.baru = 1; fs.writeFileSync(claude, JSON.stringify(edited));
  for (const a of ["codex", "claude", "opencode"]) await api("apps/" + a, "POST", { on: false });
  assert.equal(readF(toml), tomlAsli);
  assert.deepEqual(JSON.parse(readF(claude)), { theme: "dark", env: { ANTHROPIC_MODEL: "lama" }, baru: 1 });
  assert.equal(fs.existsSync(oc), false);
});

test("provider bisa dimatikan, dan pantauan langsung mengabarkan permintaan", async () => {
  const r = await api("live"), reader = r.body.getReader(), dec = new TextDecoder();
  assert.deepEqual(JSON.parse(dec.decode((await reader.read()).value)).active, []);
  await api("provider/a/switch", "POST", { on: false });
  handler = (q, res) => setTimeout(() => reply(res, 200, chat("dari b")), 150);
  const wait = call("/v1/chat/completions", ask("utama"));
  const line = JSON.parse(dec.decode((await reader.read()).value));
  assert.equal(line.active[0].to, "b/m");
  await (await wait).json();
  assert.ok(seen.every((s) => s.path.startsWith("/b/")));
  assert.deepEqual(JSON.parse(dec.decode((await reader.read()).value)).active, []);
  await reader.cancel();
});

// ---- API keys, model switches, the learning route ----

test("API key sendiri: dibuat, dibatasi modelnya, dimatikan, dihapus, dan tercatat", async () => {
  const c = await (await api("client", "POST", { name: "Bot", models: ["utama"] })).json();
  assert.match(c.key, /^sk-lajur-[0-9a-f]{48}$/);
  assert.equal((await api("client", "POST", { name: "bot" })).status, 400);
  const as = (model) => call("/v1/chat/completions", ask(model), { headers: { authorization: `Bearer ${c.key}` } });
  assert.equal((await as("utama")).status, 200);
  assert.equal(store.recent(1)[0].client, c.id);
  assert.equal((await as("a/m")).status, 403);
  const list = await (await fetch(url("/v1/models"), { headers: { authorization: `Bearer ${c.key}` } })).json();
  assert.deepEqual(list.data.map((m) => m.id), ["utama"]);
  await api("route", "POST", { ...store.config.routes[0], oldName: "utama", name: "inti" }); // a renamed route keeps its keys working
  assert.equal((await as("inti")).status, 200);
  await api(`client/${c.id}/switch`, "POST", { on: false });
  assert.equal((await as("inti")).status, 401);
  await api(`client/${c.id}/switch`, "POST", { on: true });
  await api("client/" + c.id, "DELETE");
  assert.equal((await as("inti")).status, 401);
});

test("model OFF hilang dari daftar dan ditolak, juga setelah provider disimpan ulang", async () => {
  const names = async () => (await (await fetch(url("/v1/models"), { headers: { authorization: `Bearer ${store.config.key}` } })).json()).data.map((m) => m.id);
  assert.ok((await names()).includes("a/m"));
  await api("provider/a/model", "POST", { model: "m", on: false });
  assert.ok(!(await names()).includes("a/m"));
  assert.equal((await call("/v1/chat/completions", ask("a/m"))).status, 404);
  await (await call("/v1/chat/completions", ask("utama"))).json();
  assert.ok(seen.every((s) => s.path.startsWith("/b/")));
  await api("provider", "POST", { id: "a", name: "A", prefix: "a", baseUrl: store.config.providers[0].baseUrl, models: [{ id: "m", in: 1, out: 2 }] });
  assert.equal(store.config.providers[0].models[0].on, false);
});

test("isi permintaan yang aneh dijawab 400, bukan 500", async () => {
  for (const b of [null, [], 5, { model: "a/m" }, { model: "a/m", messages: "halo" }]) assert.equal((await call("/v1/chat/completions", b)).status, 400, JSON.stringify(b));
});

test("event terakhir tanpa baris kosong tetap terbaca, retry-after diteruskan", async () => {
  handler = (r, res) => { sseWrite(res, [delta({ content: "ok" }), 'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}']); res.end(); };
  await (await call("/v1/chat/completions", ask("a/m", { stream: true }))).text();
  assert.equal(store.recent(1)[0].status, "ok");
  handler = (r, res) => reply(res, 429, { error: { message: "pelan" } }, { "retry-after": "7" });
  const r = await call("/v1/chat/completions", ask("a/m"));
  assert.deepEqual([r.status, r.headers.get("retry-after")], [429, "7"]);
});

test("rute berganti nama: aplikasi yang ON ikut, model yang hilang dilaporkan", async () => {
  await api("apps/codex", "POST", { on: true, model: "utama" });
  await api("route", "POST", { ...store.config.routes[0], oldName: "utama", name: "inti" });
  const f = path.join(process.env.LAJUR_USERHOME, ".codex", "config.toml");
  assert.match(fs.readFileSync(f, "utf8"), /model = "inti"/);
  await api("route/inti", "DELETE");
  await api("key", "POST", {});
  assert.ok(fs.readFileSync(f, "utf8").includes(store.config.key)); // the key still reaches it
  assert.equal((await (await api("apps")).json()).find((a) => a.id === "codex").missing, "model");
  await api("apps/codex", "POST", { on: false });
});

test("rute belajar: keluhan menaikkan model, dan pelajarannya diingat", async () => {
  store.config.routes = [{ name: "guru", strategy: "belajar", targets: ["a/m", "b/m"] }];
  L.forget(["a/m", "b/m"]);
  let n = 0;
  const talk = () => { const msgs = []; const id = ++n; return async (text) => { msgs.push({ role: "user", content: msgs.length ? text : `${text} nomor ${id}` }); seen.length = 0; await (await call("/v1/chat/completions", { model: "guru", messages: msgs })).json(); msgs.push({ role: "assistant", content: "hai" }); return seen[0].path.slice(1, 2); }; };
  const one = talk();
  assert.equal(await one("halo"), "b");
  assert.equal(await one("terima kasih"), "b");
  assert.equal(await one("masih salah"), "a"); // moves up inside this conversation
  assert.match(store.recent(1)[0].note, /naik kelas/);
  const two = talk(); await two("halo"); await two("ini salah");
  assert.equal(await talk()("halo"), "a"); // new conversations start higher now
  const [r] = (await (await api("state")).json()).routes;
  assert.deepEqual([r.learned[0].level, r.learned[0].pick], ["ringan", "a/m"]);
  assert.deepEqual([r.learned[0].good, r.learned[0].bad], [1, 2]);
  await api("route/guru/forget", "POST", {});
  assert.equal(await talk()("halo"), "b");
});

test("keluhan dikenali, kalimat biasa tidak", () => {
  for (const t of ["masih error", "Salah, bukan begitu", "ga jalan", "that's not what I asked", "still broken"]) assert.ok(L.complains(t), t);
  for (const t of ["terima kasih, lanjut ke langkah dua", "bagus", "now add a test", "tambahkan tombol simpan"]) assert.ok(!L.complains(t), t);
});

test("panduan aplikasi lengkap dan hanya memakai isian yang dikenal", async () => {
  const list = await (await api("guides")).json();
  assert.ok(list.length >= 25); assert.equal(new Set(list.map((g) => g.id)).size, list.length);
  for (const g of list) {
    assert.ok(g.name && g.about && (g.steps?.length || g.code) && /^https:\/\//.test(g.docs), g.id);
    const text = g.code || g.steps.map((s) => [s.code, s.win, s.unix].join("\n")).join("\n");
    assert.match(text, /\{(URL|HOST)\}/, g.id + " tidak menyebut alamat Lajur");
    assert.match(text, /\{KEY\}|keys set/, g.id + " tidak menyebut API key");
    for (const m of text.match(/\{[A-Z]+\}/g)) assert.ok(["{URL}", "{HOST}", "{KEY}", "{MODEL}"].includes(m), g.id + " " + m);
    if (g.file?.endsWith(".json")) JSON.parse(g.code);
    for (const s of g.steps || []) { assert.equal(!!s.win, !!s.unix, g.id); if (s.file?.endsWith(".json") && s.code.startsWith("{")) JSON.parse(s.code); }
    assert.doesNotMatch(text, /npm install|pip install/);
  }
  assert.deepEqual(list.filter((g) => g.auto).map((g) => g.auto).sort(), (await (await api("apps")).json()).map((a) => a.id).sort());
});

test("aliran langsung memberi tahu permintaan berjalan lalu selesai", async () => {
  const stop = new AbortController(), r = await fetch(url("/api/live"), { headers: { "x-lajur": "1" }, signal: stop.signal }), rd = r.body.getReader(), lines = [];
  let buf = "";
  const until = async (ok) => { while (!lines.some(ok)) { const { value, done } = await rd.read(); if (done) break; buf += Buffer.from(value); const l = buf.split("\n"); buf = l.pop(); lines.push(...l.filter(Boolean).map((x) => JSON.parse(x))); } };
  handler = (q, res) => reply(res, 200, chat("ya"));
  const sent = call("/v1/chat/completions", ask("a/m")).then((x) => x.text());
  await until((x) => x.done?.length); await sent; stop.abort();
  const d = lines.flatMap((x) => x.done || [])[0];
  assert.equal(d.requested, "a/m"); assert.equal(d.to, "a/m"); assert.equal(d.status, "ok"); assert.ok(d.ms >= 0);
});

test("pemakaian dibandingkan dengan rentang sebelumnya", () => {
  const now = Date.now(), H = 36e5, row = (ts) => ({ ts, requested: "banding", provider: "Z", model: "z", tin: 1, tout: 1, cached: 0, cost: 1, status: "ok", ms: 5, ttft: 2, attempts: [] });
  const old = store.usage(now - 7 * 24 * H, 7).before.n;
  store.record(row(now - 8 * 24 * H)); store.record(row(now - 9 * 24 * H));
  assert.equal(store.usage(now - 7 * 24 * H, 7).before.n, old + 2);
  assert.equal(store.usage(0, 9999).before, null);
});

test("sambung: sepuluh aplikasi, key pilihan, isi milik pengguna tetap utuh", async () => {
  const h = process.env.LAJUR_USERHOME, file = (...p) => path.join(h, ...p), put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }, get = (f) => fs.readFileSync(f, "utf8");
  const own = {
    kilo: [file(".config", "kilo", "kilo.json"), { model: "punyaku", provider: { lain: { name: "Lain" } } }],
    qwen: [file(".qwen", "settings.json"), { ui: { theme: "x" }, modelProviders: { openai: [{ id: "lama", envKey: "KEY_LAIN" }] } }],
    copilot: [file(".copilot", "providers.json"), { providers: [{ name: "lain" }], models: [{ id: "z", provider: "lain" }] }],
    droid: [file(".factory", "settings.json"), { customModels: [{ model: "z", displayName: "Punyaku" }] }],
    crush: [file(".config", "crush", "crush.json"), { models: { large: { provider: "lain", model: "z" } } }],
  };
  const teks = {
    aider: [file(".aider.conf.yml"), "# catatanku\nmodel: gpt\ndark-mode: true\n"],
    continue: [file(".continue", "config.yaml"), "name: Aku\nversion: 1.0.0\nmodels:\n    - name: lama\n      provider: ollama\nrules: []\n"],
  };
  for (const [f, j] of Object.values(own)) put(f, JSON.stringify(j)); for (const [f, t] of Object.values(teks)) put(f, t);
  const c = await (await api("client", "POST", { name: "Laptop", models: ["a/m", "utama"] })).json(), all = [...Object.keys(own), ...Object.keys(teks)];
  for (const a of all) assert.equal((await api("apps/" + a, "POST", { on: true, client: "laptop", model: "a/m" })).status, 200, a);
  for (const [a, [f]] of Object.entries({ ...own, ...teks })) { const t = get(f); assert.ok(t.includes(c.key), a); assert.ok(t.includes("a/m"), a); assert.ok(!t.includes(store.config.key), a); }
  assert.match(get(teks.continue[0]), /^models:\n# >>> lajur[^\n]*\n {4}- name: "Lajur a\/m"/m); assert.match(get(teks.continue[0]), / {4}- name: lama/);
  assert.equal(JSON.parse(get(own.droid[0])).customModels.length, 3); assert.equal(JSON.parse(get(own.qwen[0])).modelProviders.openai[0].id, "lama");
  // a model that goes OFF disappears from every tool; a deleted key is reported and nothing is rewritten
  await api("client", "POST", { id: c.id, name: "Laptop", models: ["a/m"] });
  assert.equal(JSON.parse(get(own.droid[0])).customModels.length, 2);
  await api("client/" + c.id, "DELETE");
  assert.ok((await (await api("apps")).json()).filter((x) => all.includes(x.id)).every((x) => x.missing === "key"));
  assert.equal((await api("apps/kilo", "POST", { on: true, client: "tidak ada" })).status, 400);
  for (const a of all) await api("apps/" + a, "POST", { on: false });
  for (const [f, j] of Object.values(own)) assert.deepEqual(JSON.parse(get(f)), j); for (const [f, t] of Object.values(teks)) assert.equal(get(f), t);
});

test("sepuluh panggilan bareng: tidak antre dan jawabannya tidak tertukar", async () => {
  const provider = (prefix, n) => ({ id: prefix, name: prefix.toUpperCase(), prefix, type: "openai", baseUrl: `http://127.0.0.1:${mockPort}/${prefix}/v1`, keys: ["k"], enabled: true, timeout: null, headers: {}, models: Array.from({ length: n }, (_, i) => ({ id: `model${i + 1}`, in: 1, out: 1, cached: null })) });
  const abc = "abcdefghij".split("");
  store.config.providers = abc.map((x) => provider(x, 10));
  for (const [label, models] of [["beda provider", abc.map((x, i) => `${x}/model${i + 1}`)], ["satu provider beda model", abc.map((_, i) => `a/model${i + 1}`)], ["satu model yang sama", abc.map(() => "a/model1")]])
    for (const stream of [false, true]) {
      const held = []; // the provider answers nobody until all ten have arrived
      handler = (r, res) => {
        held.push(() => { const text = `${r.path.split("/")[1]}/${r.body.model}#${r.body.messages[0].content}`; stream ? (sseWrite(res, [delta({ content: text }), delta({}, "stop"), "data: [DONE]\n\n"]), res.end()) : reply(res, 200, chat(text)); });
        if (held.length === 10) held.reverse().forEach((go) => go());
      };
      const got = await Promise.all(models.map(async (model, i) => { const t = await (await call("/v1/chat/completions", { model, stream, messages: [{ role: "user", content: "nomor " + i }] }, { signal: AbortSignal.timeout(5000) })).text(); return stream ? events(t).map((e) => e.choices?.[0]?.delta?.content || "").join("") : JSON.parse(t).choices[0].message.content; }));
      assert.deepEqual(got, models.map((m, i) => `${m}#nomor ${i}`), `${label}, stream ${stream}`);
    }
  // one failing model does not hold back the other nine
  handler = (r, res) => (r.body.model === "model3" ? reply(res, 429, { error: { message: "penuh" } }) : reply(res, 200, chat("ok")));
  const status = await Promise.all(abc.map((_, i) => call("/v1/chat/completions", { model: `a/model${i + 1}`, messages: [{ role: "user", content: "x" }] }).then((r) => r.status)));
  assert.deepEqual(status.map((x) => x === 200), abc.map((_, i) => i !== 2));
});

test("catatan alat dibuang dari pesan, dan teks jahat tidak memperlambat", () => {
  const plain = require("./plain"), A = "<system-reminder>", B = "</system-reminder>";
  assert.equal(plain(`${A}x${B} halo ${A}y\nz${B}dunia`), "halo dunia");
  assert.equal(plain(`halo ${A}tidak ditutup`), `halo ${A}tidak ditutup`);
  assert.equal(plain(""), "");
  const t = performance.now(); plain(A.repeat(200000)); assert.ok(performance.now() - t < 500);
});

const BOOK = { openai: { models: { "gpt-9": { cost: { input: 2, output: 8, cache_read: 0.2 } } } }, anthropic: { models: { "claude-x-4-7": { cost: { input: 5, output: 25 } } } }, toko: { api: "https://api.toko.test/v1", models: { "gpt-9": { cost: { input: 1, output: 4 } } } } };
test("pindai: cukup alamat dan key, nama, model, dan harga terisi sendiri", async () => {
  handler = (r, res) => {
    if (r.path === "/daftar-harga") return reply(res, 200, BOOK);
    if (r.path === "/z/v1/models") return r.headers.authorization === "Bearer kunci-z" ? reply(res, 200, { data: [{ id: "gpt-9" }, { id: "punya-harga", pricing: { prompt: "0.000003", completion: "0.000015", input_cache_read: "0.0000003" } }, { id: "text-embed-3" }, { id: "entah" }] }) : reply(res, 401, { error: "x" });
    if (r.path === "/z/models") return reply(res, 404, {});
    reply(res, 200, chat("hai"));
  };
  store.record({ ts: Date.now(), provider: "Lokal", model: "gpt-9", tin: 1000, tout: 100, cached: 0, status: "ok" });
  const p = await (await api("provider", "POST", { baseUrl: `127.0.0.1:${mockPort}/z`, addKeys: "kunci-z" })).json();
  assert.deepEqual([p.name, p.prefix, p.type, p.baseUrl], ["Lokal", "lokal", "openai", `http://127.0.0.1:${mockPort}/z/v1`]);
  assert.deepEqual(p.scan, { added: 4, total: 4, on: 3, priced: 2 });
  const by = Object.fromEntries(p.models.map((m) => [m.id, m]));
  assert.deepEqual([by["gpt-9"].in, by["gpt-9"].out, by["gpt-9"].src], [2, 8, "umum"]);
  assert.deepEqual([by["punya-harga"].in, by["punya-harga"].out, by["punya-harga"].cached, by["punya-harga"].src], [3, 15, 0.3, "provider"]);
  assert.equal(by["text-embed-3"].on, false); assert.equal(by.entah.in, null);
  assert.ok(Math.abs(store.recent(1)[0].cost - (1000 * 2 + 100 * 8) / 1e6) < 1e-12, "biaya lama ikut dihitung");
  // removed by hand stays away, a typed price is kept, and a full rescan brings everything back
  await api("provider", "POST", { ...p, keys: undefined, addKeys: "", models: p.models.filter((m) => m.id !== "entah").map((m) => (m.id === "gpt-9" ? { ...m, in: 9 } : m)) });
  const own = store.config.providers.find((x) => x.id === p.id);
  assert.deepEqual(own.skip, ["entah"]); assert.equal(own.models.find((m) => m.id === "gpt-9").src, undefined);
  const r = await (await api(`provider/${p.id}/scan`, "POST", {})).json();
  assert.equal(r.added, 1); assert.equal(store.config.providers.find((x) => x.id === p.id).models.find((m) => m.id === "gpt-9").in, 9);
  await api(`provider/${p.id}/model`, "POST", { all: true, on: false });
  assert.ok(!store.modelNames().some((n) => n.startsWith("lokal/")));
  // a wrong key is saved but says so
  const s = await (await api("provider", "POST", { baseUrl: `http://127.0.0.1:${mockPort}/z/v1`, addKeys: "salah" })).json();
  assert.equal(s.prefix, "lokal-2"); assert.match(s.scan.error, /API key ditolak/);
});

test("nama provider dan harga dari daftar", () => {
  for (const [host, name] of [["api.deepseek.com", "Deepseek"], ["openrouter.ai", "Openrouter"], ["dashscope-intl.aliyuncs.com", "Aliyuncs"], ["api.toko.co.id", "Toko"], ["localhost:11434", "Lokal"]]) assert.equal(Scan.nameFrom(host), name);
  const b = Scan.digest(BOOK);
  assert.deepEqual(Scan.listPrice(b, "api.toko.test", "gpt-9"), [1, 4, null], "harga provider itu sendiri didahulukan");
  assert.deepEqual(Scan.listPrice(b, "lain.test", "vendor/GPT-9"), [2, 8, 0.2]);
  assert.deepEqual(Scan.listPrice(b, "lain.test", "claude-x-4.7-20260101"), [5, 25, null]);
  assert.deepEqual(Scan.listPrice(b, "localhost:11434", "apa-saja"), [0, 0, 0]);
  assert.equal(Scan.listPrice(b, "lain.test", "tidak-dikenal"), null);
});

test("sambung semua: hanya aplikasi yang ada di laptop", async () => {
  const rumah = process.env.LAJUR_USERHOME, bin = path.join(rumah, ".local", "bin"), lama = process.env.PATH; fs.mkdirSync(bin, { recursive: true }); process.env.PATH = "";
  fs.writeFileSync(path.join(bin, process.platform === "win32" ? "crush.exe" : "crush"), ""); fs.mkdirSync(path.join(rumah, ".codex", "sessions"), { recursive: true });
  try {
    const r = await (await api("apps", "POST", { on: true })).json();
    assert.ok(["codex", "crush"].every((x) => r.on.some((y) => y.id === x))); assert.ok(!r.on.some((x) => x.id === "aider")); assert.deepEqual(r.failed, []);
    for (const x of r.on) await api("apps/" + x.id, "POST", { on: false });
    store.config.providers = []; store.config.routes = [];
    assert.equal((await api("apps", "POST", { on: true })).status, 400);
  } finally { process.env.PATH = lama; }
});

const tar = (files) => zlib.gzipSync(Buffer.concat([...Object.entries(files).flatMap(([n, d]) => { const b = Buffer.from(d), hd = Buffer.alloc(512); hd.write("package/" + n); hd.write(b.length.toString(8).padStart(11, "0"), 124); hd.write("0", 156); return [hd, b, Buffer.alloc((512 - (b.length % 512)) % 512)]; }), Buffer.alloc(1024)]));
test("update dari dalam: dicek dulu, diganti, dan gagal dengan aman", async () => {
  const dir = path.join(home, "terpasang"); fs.mkdirSync(path.join(dir, "lib"), { recursive: true });
  const put = (n, d) => fs.writeFileSync(path.join(dir, n), d), get = (n) => fs.readFileSync(path.join(dir, n), "utf8");
  put("package.json", '{"name":"lajur","version":"3.1.0"}'); put("ui.html", "lama"); put("cli.js", "lama"); put("lib/x.dll", "milik-ms");
  const good = { "package.json": '{"name":"lajur","version":"3.2.0","engines":{"node":">=22.13"}}', "cli.js": "//baru", "ui.html": "baru", "server.js": "", "desktop.js": "", "apps.js": "", "update.js": "", "docs/x.txt": "isi", "../kabur.txt": "x", "lib/x.dll": "palsu" };
  let data, digest, version = "3.2.0";
  const serve = (files) => { data = tar(files); digest = "sha256:" + crypto.createHash("sha256").update(data).digest("hex"); };
  handler = (r, res) => { if (r.path === "/rilis") return reply(res, 200, { tag_name: "v" + version, body: "- Baru", assets: [{ name: "lajur.tgz", digest, browser_download_url: `http://127.0.0.1:${mockPort}/unduh/lajur.tgz` }] }); res.end(data); };
  const was = { ...U.HERE, files: U.SOURCE.files }; U.HERE.dir = dir; U.SOURCE.files = `http://127.0.0.1:${mockPort}/unduh/`;
  let restarted = 0; server.on("lajur-restart", () => restarted++);
  try {
    serve(good); const real = digest; digest = "sha256:" + "0".repeat(64);
    assert.equal((await api("update", "POST", {})).status, 502); assert.equal(get("ui.html"), "lama");
    serve({ ...good, "server.js": "throw new Error('rusak')" });
    assert.match((await (await api("update", "POST", {})).json()).error.message, /gagal dicoba/); assert.equal(get("ui.html"), "lama"); assert.equal(restarted, 0);
    serve(good); assert.equal(digest, real);
    assert.equal((await (await api("update")).json()).update.version, "3.2.0");
    assert.deepEqual(await (await api("update", "POST", {})).json(), { version: "3.2.0", changed: true });
    assert.deepEqual([get("ui.html"), get("cli.js"), get("docs/x.txt"), get("lib/x.dll"), restarted], ["baru", "//baru", "isi", "milik-ms", 1]);
    assert.ok(!fs.existsSync(path.join(home, "kabur.txt")));
    assert.deepEqual(await (await api("update", "POST", {})).json(), { version: "3.2.0", changed: false });
    version = "3.1.9"; assert.equal((await (await api("update")).json()).update, null, "tidak pernah turun versi");
  } finally { U.HERE.dir = was.dir; U.SOURCE.files = was.files; server.removeAllListeners("lajur-restart"); }
});
