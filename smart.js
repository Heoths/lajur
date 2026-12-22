// How hard is this request, how much reasoning should it get, and what did each provider refuse before.
const EFFORTS = ["low", "medium", "high", "max"];
const LEVELS = ["ringan", "sedang", "berat"];

const HARD = /\b(debug|refactor\w*|arsitektur|architect\w*|optimi\w+|algorit\w+|buktikan|prove|analisis|analy[sz]\w+|rancang\w*|migra\w+|keamanan|security|race condition|deadlock|memory leak|root cause|akar masalah|bandingkan|trade-?offs?)\b/gi;
const EASY = /\b(terjemah\w*|translate|ringkas\w*|summar\w+|judul|title|salam|halo|hai|hello|hi|format|rename|ganti nama|perbaiki ejaan|typo)\b/i;

function scoreText(t) {
  t = t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  if (!t) return 0;
  let s = Math.min(new Set((t.match(HARD) || []).map((w) => w.toLowerCase())).size, 3);
  if (t.length > 1200) s++;
  if (t.length > 6000) s++;
  if (/```|\bat .+:\d+|Traceback|Exception|error TS\d+/.test(t)) s++;
  if (t.length < 300 && EASY.test(t)) s -= 2;
  return s;
}
// The hardest user message so far decides, so a conversation can move up but never flips back and forth.
function difficulty(body) {
  let top = -9;
  for (const m of body.messages || []) {
    if (m.role !== "user") continue;
    const t = typeof m.content === "string" ? m.content : (m.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
    if (t) top = Math.max(top, scoreText(t));
  }
  return top <= 0 ? "ringan" : top < 3 ? "sedang" : "berat";
}
// Targets are listed strongest first: hard work starts at the top, light work at the bottom.
const startOf = (level, n) => (level === "berat" ? 0 : level === "sedang" ? Math.floor((n - 1) / 2) : n - 1);
function orderBy(level, targets, start = startOf(level, targets.length)) {
  return targets.map((t, i) => ({ t, i })).sort((a, b) => Math.abs(a.i - start) - Math.abs(b.i - start) || a.i - b.i).map((x) => x.t);
}
const effortFor = (level) => ({ ringan: "low", sedang: "medium", berat: "high" })[level];

const effortOf = (body) => body.reasoning_effort || body.output_config?.effort || null;
function setEffort(out, type, effort) {
  if (type === "anthropic") out.output_config = { ...out.output_config, effort };
  else out.reasoning_effort = effort === "max" ? "xhigh" : effort;
}

const drop = (o, k) => (o[k] === undefined ? false : delete o[k]);
function dropEffort(o) {
  const a = drop(o, "reasoning_effort"), b = o.output_config?.effort !== undefined;
  if (b) { const { effort, ...rest } = o.output_config; if (Object.keys(rest).length) o.output_config = rest; else delete o.output_config; }
  return a || b;
}
function lowerEffort(o) {
  if (o.reasoning_effort === "xhigh" || o.reasoning_effort === "max") { o.reasoning_effort = "high"; return true; }
  if (["xhigh", "max"].includes(o.output_config?.effort)) { o.output_config = { ...o.output_config, effort: "high" }; return true; }
  return false;
}
const eachAssistant = (o, fn) => { let hit = false; o.messages = o.messages.map((m) => { const n = m.role === "assistant" ? fn(m) : m; if (n !== m) hit = true; return n; }); return hit; };

// A 400 that names an optional field is fixed by changing that field and asking again. Each fix returns
// false when it has nothing to change. The server remembers the fixes that worked, per provider and model.
const FIXES = {
  pikirKembali: [/reasoning_content.*(passed back|must|required|missing)/i, (o) => eachAssistant(o, (m) => (m.tool_calls && m.reasoning_content === undefined ? { ...m, reasoning_content: "" } : m))],
  buangPikir: [/reasoning_content/i, (o) => eachAssistant(o, (m) => { if (m.reasoning_content === undefined) return m; const { reasoning_content, ...rest } = m; return rest; })],
  turunkan: [/effort|xhigh|reasoning/i, lowerEffort],
  tanpaEffort: [/effort|output_config|reasoning/i, dropEffort],
  tanpaThinking: [/thinking/i, (o) => drop(o, "thinking")],
  tanpaUsage: [/stream_options|include_usage/i, (o) => drop(o, "stream_options")],
  maxBaru: [/max_completion_tokens/i, (o) => { if (o.max_tokens == null) return false; o.max_completion_tokens = o.max_tokens; return delete o.max_tokens; }],
  tanpaSuhu: [/temperature/i, (o) => drop(o, "temperature")],
  tanpaTopP: [/top_p/i, (o) => drop(o, "top_p")],
  tanpaParalel: [/parallel_tool_calls/i, (o) => drop(o, "parallel_tool_calls")],
};
function repair(out, message, tried) {
  for (const [name, [pattern, fix]] of Object.entries(FIXES)) if (!tried.has(name) && pattern.test(message) && fix(out)) return name;
  return null;
}
const applyKnown = (out, known) => { for (const name of known || []) FIXES[name][1](out); };

module.exports = { EFFORTS, LEVELS, difficulty, startOf, orderBy, effortFor, effortOf, setEffort, repair, applyKnown };
