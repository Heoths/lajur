// Converts between the OpenAI Chat Completions and Anthropic Messages formats.
const crypto = require("node:crypto");
const id = (p) => p + crypto.randomBytes(12).toString("hex");
const text = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b.type === "text").map((b) => b.text).join("\n") : "");
const parse = (s) => { try { return JSON.parse(s || "{}"); } catch { return {}; } };
const clean = (o) => JSON.parse(JSON.stringify(o)); // drops undefined fields

const STOP_TO_A = { stop: "end_turn", length: "max_tokens", tool_calls: "tool_use", function_call: "tool_use", content_filter: "refusal" };
const STOP_TO_O = { end_turn: "stop", stop_sequence: "stop", max_tokens: "length", tool_use: "tool_calls", refusal: "content_filter" };

// Normalised usage: `tin` is the full prompt, cached tokens included.
function readUsage(u) {
  if (!u) return null;
  if (u.prompt_tokens != null) return { tin: u.prompt_tokens, tout: u.completion_tokens || 0, cached: u.prompt_tokens_details?.cached_tokens || u.cached_tokens || 0 };
  if (u.input_tokens != null || u.output_tokens != null) {
    const cached = u.cache_read_input_tokens || 0;
    return { tin: (u.input_tokens || 0) + cached + (u.cache_creation_input_tokens || 0), tout: u.output_tokens || 0, cached };
  }
  return null;
}
// Reasoning effort travels between formats; a thinking budget is mapped to the closest level.
const effortToO = (b) => {
  const e = b.output_config?.effort, n = b.thinking?.type === "enabled" ? b.thinking.budget_tokens : 0;
  return e ? (e === "max" ? "xhigh" : e) : n ? (n <= 4096 ? "low" : n <= 16000 ? "medium" : "high") : undefined;
};
const effortToA = (e) => (!e || e === "none" ? undefined : { effort: e === "minimal" ? "low" : e });
const thoughtOf = (m) => m?.reasoning_content || (typeof m?.reasoning === "string" ? m.reasoning : "");
// Marks thinking blocks that came from a non-Anthropic model, so they are never sent to Anthropic.
const FOREIGN = "lajur";
function dropForeignThinking(b) {
  if (!(b.messages || []).some((m) => Array.isArray(m.content) && m.content.some((x) => x.signature === FOREIGN))) return b;
  return { ...b, messages: b.messages.map((m) => (Array.isArray(m.content) ? { ...m, content: m.content.filter((x) => x.signature !== FOREIGN) } : m)).filter((m) => m.content.length) };
}
const usageO = (u) => ({ prompt_tokens: u.tin, completion_tokens: u.tout, total_tokens: u.tin + u.tout, prompt_tokens_details: { cached_tokens: u.cached } });
const usageA = (u) => ({ input_tokens: u.tin - u.cached, cache_read_input_tokens: u.cached, cache_creation_input_tokens: 0, output_tokens: u.tout });
const NONE = { tin: 0, tout: 0, cached: 0 };

function imageToO(b) {
  const s = b.source || {};
  return { type: "image_url", image_url: { url: s.type === "base64" ? `data:${s.media_type};base64,${s.data}` : s.url } };
}
function imageToA(p) {
  const url = p.image_url?.url || "";
  const m = /^data:([^;]+);base64,(.*)$/s.exec(url);
  return { type: "image", source: m ? { type: "base64", media_type: m[1], data: m[2] } : { type: "url", url } };
}

function requestToOpenAI(b) {
  const messages = [];
  const system = text(b.system);
  if (system) messages.push({ role: "system", content: system });
  for (const m of b.messages || []) {
    if (typeof m.content === "string") { messages.push({ role: m.role, content: m.content }); continue; }
    const blocks = m.content || [];
    if (m.role === "assistant") {
      const calls = blocks.filter((x) => x.type === "tool_use").map((x) => ({ id: x.id, type: "function", function: { name: x.name, arguments: JSON.stringify(x.input ?? {}) } }));
      const t = text(blocks), thought = calls.length ? blocks.filter((x) => x.type === "thinking").map((x) => x.thinking).join("\n") : "";
      if (t || calls.length) messages.push({ role: "assistant", content: t || null, ...(thought && { reasoning_content: thought }), ...(calls.length && { tool_calls: calls }) });
      continue;
    }
    const parts = [];
    for (const x of blocks) {
      if (x.type === "tool_result") {
        const body = text(x.content);
        messages.push({ role: "tool", tool_call_id: x.tool_use_id, content: x.is_error ? `Error: ${body}` : body });
        if (Array.isArray(x.content)) parts.push(...x.content.filter((y) => y.type === "image").map(imageToO));
      } else if (x.type === "text") parts.push({ type: "text", text: x.text });
      else if (x.type === "image") parts.push(imageToO(x));
    }
    if (parts.length) messages.push({ role: m.role, content: parts.every((p) => p.type === "text") ? parts.map((p) => p.text).join("\n") : parts });
  }
  const out = { model: b.model, messages, max_tokens: b.max_tokens, temperature: b.temperature, top_p: b.top_p, stop: b.stop_sequences, stream: b.stream, reasoning_effort: effortToO(b) };
  const tools = (b.tools || []).filter((t) => t.input_schema);
  if (tools.length) {
    out.tools = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } }));
    const c = b.tool_choice;
    if (c) out.tool_choice = c.type === "any" ? "required" : c.type === "tool" ? { type: "function", function: { name: c.name } } : c.type;
  }
  return clean(out);
}

function requestToAnthropic(b) {
  const system = [];
  const messages = [];
  const push = (role, blocks) => {
    if (!blocks.length) return;
    const last = messages.at(-1);
    if (last?.role === role) last.content.push(...blocks); else messages.push({ role, content: blocks });
  };
  for (const m of b.messages || []) {
    if (m.role === "system" || m.role === "developer") system.push(text(m.content));
    else if (m.role === "tool") push("user", [{ type: "tool_result", tool_use_id: m.tool_call_id, content: text(m.content) }]);
    else {
      const blocks = typeof m.content === "string" ? (m.content ? [{ type: "text", text: m.content }] : [])
        : (m.content || []).flatMap((p) => (p.type === "text" ? (p.text ? [{ type: "text", text: p.text }] : []) : p.type === "image_url" ? [imageToA(p)] : []));
      for (const c of m.tool_calls || []) blocks.push({ type: "tool_use", id: c.id, name: c.function.name, input: parse(c.function.arguments) });
      push(m.role === "assistant" ? "assistant" : "user", blocks);
    }
  }
  const out = {
    model: b.model, messages, max_tokens: b.max_completion_tokens || b.max_tokens || 32000, temperature: b.temperature, top_p: b.top_p,
    stop_sequences: b.stop == null ? undefined : [].concat(b.stop), stream: b.stream, system: system.join("\n\n") || undefined, output_config: effortToA(b.reasoning_effort),
  };
  if (b.tools?.length && b.tool_choice !== "none") {
    out.tools = b.tools.filter((t) => t.function).map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters || { type: "object", properties: {} } }));
    const c = b.tool_choice;
    if (c === "required") out.tool_choice = { type: "any" };
    else if (c?.function) out.tool_choice = { type: "tool", name: c.function.name };
  }
  return clean(out);
}

function responseToAnthropic(r, model) {
  const c = r.choices?.[0] || {};
  const content = [];
  const t = text(c.message?.content), thought = thoughtOf(c.message);
  if (thought) content.push({ type: "thinking", thinking: thought, signature: FOREIGN });
  if (t) content.push({ type: "text", text: t });
  for (const x of c.message?.tool_calls || []) content.push({ type: "tool_use", id: x.id || id("toolu_"), name: x.function.name, input: parse(x.function.arguments) });
  return { id: id("msg_"), type: "message", role: "assistant", model, content, stop_reason: STOP_TO_A[c.finish_reason] || "end_turn", stop_sequence: null, usage: usageA(readUsage(r.usage) || NONE) };
}
function responseToOpenAI(r, model) {
  const blocks = r.content || [];
  const calls = blocks.filter((x) => x.type === "tool_use").map((x) => ({ id: x.id, type: "function", function: { name: x.name, arguments: JSON.stringify(x.input ?? {}) } }));
  const t = blocks.filter((x) => x.type === "text").map((x) => x.text).join(""), thought = blocks.filter((x) => x.type === "thinking").map((x) => x.thinking).join("\n");
  return {
    id: id("chatcmpl-"), object: "chat.completion", created: Math.floor(Date.now() / 1000), model,
    choices: [{ index: 0, message: { role: "assistant", content: t || null, ...(thought && { reasoning_content: thought }), ...(calls.length && { tool_calls: calls }) }, finish_reason: STOP_TO_O[r.stop_reason] || "stop" }],
    usage: usageO(readUsage(r.usage) || NONE),
  };
}

// Stream converters: push(json) returns SSE text for one upstream event, end(usage) returns the closing text.
function streamToAnthropic(model) {
  const ev = (type, d) => `event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`;
  const tools = new Map();
  let started = false, next = 0, open = null, stop = null;
  const start = () => {
    if (started) return "";
    started = true;
    return ev("message_start", { message: { id: id("msg_"), type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } });
  };
  const close = () => {
    if (!open) return "";
    const { kind, index } = open;
    open = null;
    return (kind === "thinking" ? ev("content_block_delta", { index, delta: { type: "signature_delta", signature: FOREIGN } }) : "") + ev("content_block_stop", { index });
  };
  const say = (kind, delta) => {
    let out = "";
    if (open?.kind !== kind) { out = close(); open = { kind, index: next++ }; out += ev("content_block_start", { index: open.index, content_block: { type: kind, [kind]: "" } }); }
    return out + ev("content_block_delta", { index: open.index, delta });
  };
  return {
    push(j) {
      let out = start();
      const c = j.choices?.[0];
      if (!c) return out;
      const d = c.delta || {};
      const thought = thoughtOf(d);
      if (thought) out += say("thinking", { type: "thinking_delta", thinking: thought });
      if (d.content) out += say("text", { type: "text_delta", text: d.content });
      for (const t of d.tool_calls || []) {
        const k = t.index ?? 0;
        if (!tools.has(k)) {
          out += close();
          tools.set(k, next++);
          out += ev("content_block_start", { index: tools.get(k), content_block: { type: "tool_use", id: t.id || id("toolu_"), name: t.function?.name || "", input: {} } });
        }
        if (t.function?.arguments) out += ev("content_block_delta", { index: tools.get(k), delta: { type: "input_json_delta", partial_json: t.function.arguments } });
      }
      if (c.finish_reason) stop = c.finish_reason;
      return out;
    },
    end(u) {
      let out = start() + close();
      for (const i of tools.values()) out += ev("content_block_stop", { index: i });
      const reason = tools.size && (!stop || stop === "stop") ? "tool_use" : STOP_TO_A[stop] || "end_turn";
      return out + ev("message_delta", { delta: { stop_reason: reason, stop_sequence: null }, usage: usageA(u) }) + ev("message_stop", {});
    },
  };
}
function streamToOpenAI(model, includeUsage) {
  const cid = id("chatcmpl-"), created = Math.floor(Date.now() / 1000);
  const line = (choices, extra) => `data: ${JSON.stringify({ id: cid, object: "chat.completion.chunk", created, model, choices, ...extra })}\n\n`;
  const chunk = (delta, finish = null) => line([{ index: 0, delta, finish_reason: finish }]);
  const tools = new Map();
  let stop = null;
  return {
    push(j) {
      if (j.type === "message_start") return chunk({ role: "assistant", content: "" });
      if (j.type === "content_block_start" && j.content_block?.type === "tool_use") {
        const n = tools.size;
        tools.set(j.index, n);
        return chunk({ tool_calls: [{ index: n, id: j.content_block.id, type: "function", function: { name: j.content_block.name, arguments: "" } }] });
      }
      if (j.type === "content_block_delta") {
        if (j.delta?.type === "text_delta") return chunk({ content: j.delta.text });
        if (j.delta?.type === "thinking_delta") return chunk({ reasoning_content: j.delta.thinking });
        if (j.delta?.type === "input_json_delta") return chunk({ tool_calls: [{ index: tools.get(j.index) ?? 0, function: { arguments: j.delta.partial_json } }] });
      }
      if (j.type === "message_delta") stop = j.delta?.stop_reason || stop;
      return "";
    },
    end: (u) => chunk({}, STOP_TO_O[stop] || "stop") + (includeUsage ? line([], { usage: usageO(u) }) : "") + "data: [DONE]\n\n",
  };
}

module.exports = { readUsage, dropForeignThinking, requestToOpenAI, requestToAnthropic, responseToAnthropic, responseToOpenAI, streamToAnthropic, streamToOpenAI };
