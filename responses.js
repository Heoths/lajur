// OpenAI Responses API (used by Codex) on top of Chat Completions.
const crypto = require("node:crypto");
const id = (p) => p + crypto.randomBytes(12).toString("hex");
const parse = (s) => { try { return JSON.parse(s || "{}"); } catch { return {}; } };
const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text || "").filter(Boolean).join("\n") : "");

function contentToChat(c) {
  if (typeof c === "string") return c;
  const parts = (c || []).flatMap((p) => (p.type === "input_image" && p.image_url ? [{ type: "image_url", image_url: { url: p.image_url } }] : p.text ? [{ type: "text", text: p.text }] : []));
  return parts.every((p) => p.type === "text") ? parts.map((p) => p.text).join("\n") : parts;
}

// Returns the chat request, plus `names`: flattened tool name -> how the client knows that tool.
function requestToChat(b) {
  const names = new Map(), tools = [];
  const flat = (ns, name) => (ns ? `${ns}__${name}` : name);
  const add = (t, ns) => {
    if (t.type === "namespace") return (t.tools || []).forEach((x) => add(x, t.name));
    if (t.type !== "function" && t.type !== "custom") return; // hosted tools only exist at OpenAI
    const name = flat(ns, t.name), custom = t.type === "custom";
    names.set(name, { name: t.name, namespace: ns, custom });
    const description = custom && t.format?.definition ? `${t.description || ""}\n\nFormat input:\n${t.format.definition}` : t.description;
    const parameters = custom ? { type: "object", properties: { input: { type: "string" } }, required: ["input"] } : t.parameters || { type: "object", properties: {} };
    tools.push({ type: "function", function: { name, description, parameters } });
  };
  (b.tools || []).forEach((t) => add(t));

  const messages = [];
  const system = (t) => { if (!t) return; const m = messages.at(-1); if (messages.length === 1 && m.role === "system") m.content += "\n\n" + t; else messages.push({ role: "system", content: t }); };
  let thought = "";
  const assistant = () => {
    let m = messages.at(-1);
    if (m?.role !== "assistant") messages.push((m = { role: "assistant", content: null }));
    return m;
  };
  system(b.instructions);
  for (const x of typeof b.input === "string" ? [{ role: "user", content: b.input }] : b.input || []) {
    const type = x.type || "message";
    if (type === "reasoning") thought = textOf(x.content) || textOf(x.summary);
    else if (type === "message") {
      if (x.role === "system" || x.role === "developer") system(textOf(x.content));
      else if (x.role === "assistant") { const m = assistant(); m.content = [m.content, textOf(x.content)].filter(Boolean).join("\n"); }
      else { thought = ""; messages.push({ role: "user", content: contentToChat(x.content) }); }
    } else if (type === "function_call" || type === "custom_tool_call") {
      const m = assistant();
      if (thought) { m.reasoning_content = thought; thought = ""; }
      (m.tool_calls ||= []).push({ id: x.call_id, type: "function", function: { name: flat(x.namespace, x.name), arguments: type === "function_call" ? x.arguments || "{}" : JSON.stringify({ input: x.input || "" }) } });
    } else if (type === "function_call_output" || type === "custom_tool_call_output") {
      messages.push({ role: "tool", tool_call_id: x.call_id, content: typeof x.output === "string" ? x.output : textOf(x.output) });
    }
  }
  const f = b.text?.format, c = b.tool_choice;
  const chat = {
    model: b.model, messages, stream: b.stream, temperature: b.temperature, top_p: b.top_p, max_tokens: b.max_output_tokens ?? undefined,
    reasoning_effort: b.reasoning?.effort && b.reasoning.effort !== "none" ? b.reasoning.effort : undefined,
    response_format: f?.type === "json_schema" ? { type: "json_schema", json_schema: { name: f.name, schema: f.schema, strict: f.strict } } : f?.type === "json_object" ? f : undefined,
    ...(tools.length && { tools, parallel_tool_calls: b.parallel_tool_calls, tool_choice: c?.name ? { type: "function", function: { name: c.name } } : typeof c === "string" ? c : undefined }),
  };
  return { chat: JSON.parse(JSON.stringify(chat)), names };
}

// push(chat chunk) returns SSE text, end(usage) closes the response, `response` is the finished object.
function stream(model, names) {
  const response = { id: id("resp_"), object: "response", created_at: Math.floor(Date.now() / 1000), status: "in_progress", model, output: [], usage: null, error: null, incomplete_details: null };
  let seq = 0, started = false, open = null, finish = null;
  const ev = (type, d) => `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: seq++, ...d })}\n\n`;
  const begin = () => { if (started) return ""; started = true; return ev("response.created", { response }) + ev("response.in_progress", { response }); };
  const add = (item, extra) => { open = { item, at: response.output.length, text: "", ...extra }; response.output.push(item); return ev("response.output_item.added", { output_index: open.at, item }); };
  function close() {
    if (!open) return "";
    const { item, at, text, kind, known } = open, ref = { item_id: item.id, output_index: at };
    open = null;
    let out = "";
    if (kind === "text") {
      const part = { type: "output_text", text, annotations: [] };
      item.content = [part];
      out = ev("response.output_text.done", { ...ref, content_index: 0, text }) + ev("response.content_part.done", { ...ref, content_index: 0, part });
    } else if (kind === "thought") {
      const part = { type: "summary_text", text };
      item.summary = [part];
      out = ev("response.reasoning_summary_text.done", { ...ref, summary_index: 0, text }) + ev("response.reasoning_summary_part.done", { ...ref, summary_index: 0, part });
    } else if (known?.custom) {
      item.input = parse(text).input ?? text;
      out = ev("response.custom_tool_call_input.done", { ...ref, input: item.input });
    } else {
      item.arguments = text || "{}";
      out = ev("response.function_call_arguments.done", { ...ref, arguments: item.arguments });
    }
    if (item.status) item.status = "completed";
    return out + ev("response.output_item.done", { output_index: at, item });
  }
  return {
    response,
    push(j) {
      let out = begin();
      const c = j.choices?.[0];
      if (!c) return out;
      const d = c.delta || {}, thought = d.reasoning_content || (typeof d.reasoning === "string" ? d.reasoning : "");
      const ref = () => ({ item_id: open.item.id, output_index: open.at });
      if (thought) {
        if (open?.kind !== "thought") out += close() + add({ type: "reasoning", id: id("rs_"), summary: [] }, { kind: "thought" }) + ev("response.reasoning_summary_part.added", { ...ref(), summary_index: 0, part: { type: "summary_text", text: "" } });
        open.text += thought;
        out += ev("response.reasoning_summary_text.delta", { ...ref(), summary_index: 0, delta: thought });
      }
      if (d.content) {
        if (open?.kind !== "text") out += close() + add({ type: "message", id: id("msg_"), role: "assistant", status: "in_progress", content: [] }, { kind: "text" }) + ev("response.content_part.added", { ...ref(), content_index: 0, part: { type: "output_text", text: "", annotations: [] } });
        open.text += d.content;
        out += ev("response.output_text.delta", { ...ref(), content_index: 0, delta: d.content });
      }
      for (const t of d.tool_calls || []) {
        const key = t.index ?? 0;
        if (open?.kind !== "tool" || open.key !== key) {
          const known = names.get(t.function?.name) || { name: t.function?.name || "" };
          const base = { id: id("fc_"), call_id: t.id || id("call_"), name: known.name, ...(known.namespace && { namespace: known.namespace }), status: "in_progress" };
          out += close() + add(known.custom ? { type: "custom_tool_call", ...base, input: "" } : { type: "function_call", ...base, arguments: "" }, { kind: "tool", key, known });
        }
        const piece = t.function?.arguments || "";
        open.text += piece;
        if (piece && !open.known.custom) out += ev("response.function_call_arguments.delta", { ...ref(), delta: piece });
      }
      if (c.finish_reason) finish = c.finish_reason;
      return out;
    },
    end(u) {
      const out = begin() + close(), cut = finish === "length";
      response.status = cut ? "incomplete" : "completed";
      if (cut) response.incomplete_details = { reason: "max_output_tokens" };
      response.usage = { input_tokens: u.tin, input_tokens_details: { cached_tokens: u.cached }, output_tokens: u.tout, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: u.tin + u.tout };
      return out + ev(cut ? "response.incomplete" : "response.completed", { response });
    },
    fail: (message) => begin() + ev("response.failed", { response: { ...response, status: "failed", error: { code: "server_error", message } } }),
  };
}

function fromChat(j, model, names, usage) {
  const s = stream(model, names), c = j.choices?.[0] || {}, m = c.message || {};
  s.push({ choices: [{ delta: { reasoning_content: m.reasoning_content, content: m.content, tool_calls: m.tool_calls?.map((t, index) => ({ ...t, index })) }, finish_reason: c.finish_reason }] });
  s.end(usage);
  return s.response;
}

module.exports = { requestToChat, stream, fromChat };
