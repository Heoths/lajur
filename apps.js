// Switches coding tools over to Lajur and back. Only our own keys are touched, and turning a tool off
// puts the previous values back, so edits made in between survive.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const store = require("./store");
const { config } = store;

const home = () => process.env.LAJUR_USERHOME || os.homedir();
const base = () => `http://127.0.0.1:${config.port}`;
const bad = (message) => Object.assign(new Error(message), { status: 400 });

function which(name) {
  // Lajur starts at logon, so tools installed later can sit in folders its own PATH does not have yet.
  const usual = process.env.LAJUR_USERHOME ? [] : [process.env.APPDATA && path.join(process.env.APPDATA, "npm"), process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Microsoft/WinGet/Links")];
  const dirs = [...(process.env.PATH || "").split(path.delimiter), ...usual, ...[".local/bin", ".opencode/bin", ".bun/bin", "scoop/shims"].map((d) => path.join(home(), d))];
  const exts = process.platform === "win32" ? [".exe", ".cmd"] : [""];
  for (const d of dirs) for (const e of exts) { const f = d && path.join(d, name + e); if (f && fs.existsSync(f)) return f; }
  return null;
}
// The editor extensions read the same settings file as the command line tool.
function extension(prefix) {
  for (const editor of [".vscode", ".cursor", ".windsurf"]) {
    const dir = path.join(home(), editor, "extensions");
    if (prefix && fs.existsSync(dir) && fs.readdirSync(dir).some((n) => n.startsWith(prefix))) return `ekstensi di ${editor.slice(1)}`;
  }
  return null;
}
// A desktop app that shares its settings with the command line tool: known by its Start menu entry or its data.
function desktop(a) {
  if (a.app && process.platform === "win32" && !process.env.LAJUR_USERHOME) for (const root of [process.env.APPDATA, process.env.ProgramData]) {
    const dir = root && path.join(root, "Microsoft/Windows/Start Menu/Programs");
    try { if (fs.readdirSync(dir, { recursive: true }).some((n) => a.app.test(path.basename(String(n))))) return "aplikasi desktop"; } catch {}
  }
  return (a.traces || []).some((t) => fs.existsSync(path.join(home(), t))) ? "aplikasi desktop" : null;
}
const found = (a) => which(a.exe) || extension(a.ext) || desktop(a);
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "") : null);
function write(f, text) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + ".lajur-tmp", text);
  fs.renameSync(f + ".lajur-tmp", f);
}

// ---- JSON settings ----

const getIn = (o, keys) => keys.reduce((x, k) => x?.[k], o);
function setIn(o, keys, v) {
  const last = keys.at(-1), trail = [o];
  for (const k of keys.slice(0, -1)) trail.push((trail.at(-1)[k] ??= {}));
  if (v !== undefined) { trail.at(-1)[last] = v; return; }
  delete trail.at(-1)[last];
  for (let i = trail.length - 1; i > 0 && !Object.keys(trail[i]).length; i--) delete trail[i - 1][keys[i - 1]];
}
function readJson(f) {
  const raw = read(f);
  if (raw == null || !raw.trim()) return {};
  try { return JSON.parse(raw); } catch { throw bad(`${f} berisi komentar atau JSON yang rusak, jadi tidak kuubah. Rapikan dulu berkasnya.`); }
}
// `lists` are arrays shared with the user's own entries: [path, isOurs, entries]. Only ours are replaced.
function jsonOn(f, values, saved, lists = []) {
  const j = readJson(f), created = saved?.created ?? read(f) == null;
  const prev = saved?.prev || values.map(([k]) => [k, getIn(j, k) ?? null]);
  for (const [k, v] of values) setIn(j, k, v);
  for (const [k, ours, items] of lists) setIn(j, k, [...(getIn(j, k) || []).filter((x) => !ours(x)), ...items]);
  write(f, JSON.stringify(j, null, 2) + "\n");
  return { prev, created };
}
function jsonOff(f, saved, lists = []) {
  if (read(f) == null) return;
  const j = readJson(f);
  for (const [k, v] of saved.prev) setIn(j, k, v ?? undefined);
  for (const [k, ours] of lists) { const rest = (getIn(j, k) || []).filter((x) => !ours(x)); setIn(j, k, rest.length ? rest : undefined); }
  if (saved.created && !Object.keys(j).some((k) => k !== "$schema")) fs.rmSync(f); else write(f, JSON.stringify(j, null, 2) + "\n");
}

// ---- text settings (TOML, YAML): our lines sit in marked blocks, the user's own model lines are commented out ----

const OPEN = "# >>> lajur, diatur otomatis\n", CLOSE = "# <<< lajur\n";
const tomlOff = (t) => t.replace(/^# >>> lajur[^\n]*\n[\s\S]*?^# <<< lajur\r?\n?/gm, "").replace(/^#lajur# /gm, "");
function tomlOn(t, model, key = config.key) {
  t = tomlOff(t);
  const cut = t.search(/^[ \t]*\[/m), head = cut < 0 ? t : t.slice(0, cut), rest = cut < 0 ? "" : t.slice(cut);
  const top = `${OPEN}model = ${JSON.stringify(model)}\nmodel_provider = "lajur"\n${CLOSE}`;
  const table = `${OPEN}[model_providers.lajur]\nname = "Lajur"\nbase_url = "${base()}/v1"\nwire_api = "responses"\nexperimental_bearer_token = "${key}"\n${CLOSE}`;
  const body = head.replace(/^([ \t]*model(_provider)?[ \t]*=)/gm, "#lajur# $1") + rest;
  return top + body + (body && !body.endsWith("\n") ? "\n" : "") + table;
}

// Aider: plain "name: value" lines at the top level.
function aiderOn(t, model, key) {
  const body = tomlOff(t).replace(/^(model|openai-api-base|openai-api-key)[ \t]*:/gm, "#lajur# $1:");
  return `${OPEN}model: openai/${model}\nopenai-api-base: ${base()}/v1\nopenai-api-key: ${key}\n${CLOSE}${body}`;
}
// Continue: our entries go to the top of the existing `models:` list, with the indent that list already has.
function continueOn(t, names, key) {
  t = tomlOff(t);
  const at = /^models:[ \t]*\r?\n/m.exec(t), pad = at ? /^([ \t]*)-/m.exec(t.slice(at.index + at[0].length))?.[1] ?? "  " : "  ";
  const items = names.map((m) => [`- name: ${JSON.stringify("Lajur " + m)}`, "  provider: openai", `  model: ${JSON.stringify(m)}`, `  apiBase: ${base()}/v1`, `  apiKey: ${key}`, "  roles: [chat, edit]"].map((l) => pad + l).join("\n")).join("\n") + "\n";
  if (at) { const i = at.index + at[0].length; return t.slice(0, i) + OPEN + items + CLOSE + t.slice(i); }
  if (/^models:/m.test(t)) throw bad("Bagian models di setelan Continue ditulis dengan cara yang tidak kukenal, jadi tidak kuubah.");
  const top = t.trim() ? t + (t.endsWith("\n") ? "" : "\n") : `${OPEN}name: Lajur\nversion: 0.0.1\nschema: v1\n${CLOSE}`;
  return `${top}${OPEN}models:\n${items}${CLOSE}`;
}
const text = (file, make) => ({
  file, off(f, saved) { const t = read(f); if (t == null) return; const o = tomlOff(t); if (saved.created && !o.trim()) fs.rmSync(f); else write(f, o); },
  on(f, model, saved, key, names) { const t = read(f); write(f, make(t || "", model, key, names)); return { created: saved?.created ?? t == null }; },
});
const inHome = (...p) => () => path.join(home(), ...p);

// ---- the tools ----

const { modelNames } = store;
function openCodeFile() {
  const dir = path.join(process.env.XDG_CONFIG_HOME || path.join(home(), ".config"), "opencode");
  const c = path.join(dir, "opencode.jsonc");
  return fs.existsSync(c) ? c : path.join(dir, "opencode.json");
}
function openCodeMajor() {
  const exe = which("opencode") || "", [cmd, args] = exe.endsWith(".cmd") ? ["cmd.exe", ["/d", "/c", exe, "--version"]] : [exe, ["--version"]];
  try { return Number(/(\d+)\./.exec(execFileSync(cmd, args, { timeout: 15000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).toString())?.[1]) || 2; } catch { return 2; }
}
const json = (file, values, lists = () => []) => ({
  file, on: (f, model, saved, key, names) => jsonOn(f, values(model, key, names), saved, lists(names, key)), off: (f, saved) => jsonOff(f, saved, lists([], "")),
});
const APPS = {
  codex: { name: "Codex", exe: "codex", ext: "openai.chatgpt-", app: /^(codex|chatgpt)\.lnk$/i, traces: [".codex/auth.json", ".codex/sessions"], ...text(() => path.join(process.env.CODEX_HOME || path.join(home(), ".codex"), "config.toml"), tomlOn) },
  opencode: {
    name: "OpenCode", exe: "opencode", app: /^opencode.*\.lnk$/i, traces: [".local/share/opencode"], file: openCodeFile, off: jsonOff,
    on(f, model, saved, key, names) {
      const major = saved?.major || openCodeMajor();
      const provider = major >= 2
        ? [["providers", "lajur"], { name: "Lajur", package: "@opencode/ai/providers/openai-compatible", settings: { baseURL: base() + "/v1", apiKey: key }, models: { [model]: { name: model } }, discovery: { format: "openai" } }] // reads the names from Lajur itself; the chosen one is written down, or a first start would quietly use another provider
        : [["provider", "lajur"], { name: "Lajur", npm: "@ai-sdk/openai-compatible", options: { baseURL: base() + "/v1", apiKey: key }, models: Object.fromEntries(names.map((m) => [m, { name: m }])) }];
      return { ...jsonOn(f, [provider, [["model"], "lajur/" + model]], saved), major };
    },
  },
  claude: {
    // A file of its own, passed with --settings. The Claude desktop app reads settings.json too but always talks to
    // Anthropic, so a Lajur model name in there would break it.
    name: "Claude Code", exe: "claude",
    ...json(() => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home(), ".claude"), "lajur.json"),
      (model, key) => [[["env", "ANTHROPIC_BASE_URL"], base()], [["env", "ANTHROPIC_AUTH_TOKEN"], key], [["env", "ANTHROPIC_MODEL"], model], [["env", "ANTHROPIC_DEFAULT_HAIKU_MODEL"], model]]),
  },
  kilo: { name: "Kilo CLI", exe: "kilo", ...json(inHome(".config", "kilo", "kilo.json"), (model, key, names) => [[["provider", "lajur"], { name: "Lajur", npm: "@ai-sdk/openai-compatible", options: { baseURL: base() + "/v1", apiKey: key }, models: Object.fromEntries(names.map((m) => [m, { name: m }])) }], [["model"], "lajur/" + model]]) },
  qwen: { name: "Qwen Code", exe: "qwen", ...json(inHome(".qwen", "settings.json"), (model, key) => [[["security", "auth", "selectedType"], "openai"], [["model", "name"], model], [["env", "LAJUR_API_KEY"], key]],
    (names) => [[["modelProviders", "openai"], (x) => x.envKey === "LAJUR_API_KEY", names.map((m) => ({ id: m, name: m, baseUrl: base() + "/v1", envKey: "LAJUR_API_KEY" }))]]) },
  copilot: { name: "Copilot CLI", exe: "copilot", ...json(inHome(".copilot", "providers.json"), () => [],
    (names, key) => [[["providers"], (x) => x.name === "lajur", key ? [{ name: "lajur", type: "openai", baseUrl: base() + "/v1", apiKey: key }] : []], [["models"], (x) => x.provider === "lajur", names.map((m) => ({ id: m, provider: "lajur" }))]]) },
  droid: { name: "Factory Droid", exe: "droid", ...json(inHome(".factory", "settings.json"), () => [],
    (names, key) => [[["customModels"], (x) => x.displayName?.startsWith("Lajur "), names.map((m) => ({ model: m, displayName: "Lajur " + m, baseUrl: base() + "/v1", apiKey: key, provider: "generic-chat-completion-api", maxOutputTokens: 16384 }))]]) },
  crush: { name: "Crush", exe: "crush", ...json(inHome(".config", "crush", "crush.json"), (model, key, names) => [[["providers", "lajur"], { name: "Lajur", type: "openai-compat", base_url: base() + "/v1", api_key: key, models: names.map((m) => ({ id: m, name: m, context_window: 128000, default_max_tokens: 8192 })) }],
    [["models", "large"], { provider: "lajur", model }], [["models", "small"], { provider: "lajur", model }]]) },
  aider: { name: "Aider", exe: "aider", ...text(inHome(".aider.conf.yml"), aiderOn) },
  continue: { name: "Continue", exe: "cn", ext: "continue.continue-", ...text(inHome(".continue", "config.yaml"), (t, model, key, names) => continueOn(t, [model, ...names.filter((n) => n !== model)], key)) },
};
// Which key a tool uses: "" is the built-in one. The page and the command line may also give a name or the key itself.
const BUILTIN = { id: "", name: "Bawaan", models: [] };
const keyOf = (id) => (id ? config.clients.find((c) => c.id === id) : { ...BUILTIN, key: config.key });
const namesFor = (k) => modelNames().filter((n) => !k.models.length || k.models.includes(n));
function findKey(v) {
  if (!v || v === config.key || String(v).toLowerCase() === "bawaan") return keyOf("");
  const k = config.clients.find((c) => c.id === v || c.key === v || c.name.toLowerCase() === String(v).toLowerCase());
  if (!k) throw bad("API key itu tidak ada di Lajur"); if (!k.on) throw bad(`API key ${k.name} sedang OFF`);
  return k;
}

function list() {
  return Object.entries(APPS).map(([id, a]) => {
    const where = found(a), c = config.apps?.[id];
    // Switched on before it was installed: write the settings again now that its version is known.
    if (c && c.present === false && where) try { const { model, client } = c; toggle(id, false); toggle(id, true, model, client, true); } catch (e) { console.error(`${id}: ${e.message}`); }
    const now = config.apps?.[id], key = now && keyOf(now.client);
    return { id, name: a.name, file: now?.file || a.file(), installed: !!where, found: where, on: !!now, model: now?.model || null, client: now?.client || "",
      missing: !now ? null : !key || (key.id && !key.on) ? "key" : namesFor(key).includes(now.model) ? null : "model" };
  });
}
function toggle(id, on, model, client, force) {
  const a = APPS[id];
  if (!a) throw bad("Aplikasi tidak dikenal. Pilihannya: " + Object.keys(APPS).join(", "));
  config.apps ||= {};
  const saved = config.apps[id];
  if (on) {
    const key = force ? keyOf(client) : findKey(client ?? saved?.client);
    if (!key) return; // its key was deleted: list() says so, and the settings stay until another key is chosen
    const names = namesFor(key);
    model ||= names.includes(saved?.model) ? saved.model : names[0];
    if (!model) throw bad("Belum ada model yang ON di Lajur");
    if (!force && !names.includes(model)) throw bad(`Model ${model} tidak ada, sedang OFF, atau tidak boleh dipakai API key ini`);
    const file = saved?.file || a.file();
    config.apps[id] = { ...a.on(file, model, saved, key.key, names), file, model, client: key.id, present: !!found(a) };
  } else if (saved) { a.off(saved.file, saved); delete config.apps[id]; }
  store.save();
}
// Looks for every tool on this computer and connects the ones it finds.
function connectAll(client, model) {
  if (!modelNames().length) throw bad("Belum ada model yang ON. Tambah provider dulu, modelnya nanti kebaca sendiri.");
  const r = { on: [], failed: [] };
  for (const [id, a] of Object.entries(APPS)) if (found(a)) try { toggle(id, true, model, client); r.on.push({ id, name: a.name, model: config.apps[id].model }); } catch (e) { r.failed.push({ id, name: a.name, error: e.message }); }
  return r;
}
// After a key, a provider, or a route changes, rewrite the tools that are switched on. A model that is gone
// is kept and reported by list(), so a new key still reaches the tool.
function sync() {
  for (const [id, c] of Object.entries(config.apps || {})) try { toggle(id, true, c.model, c.client || "", true); } catch (e) { console.error(`${id}: ${e.message}`); }
}

module.exports = { list, toggle, connectAll, sync, tomlOn, tomlOff };
