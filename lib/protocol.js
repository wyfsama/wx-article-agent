// 接口协议：OpenAI Chat Completions 与 Anthropic Messages 的识别、地址拼接和格式转换。
// 与浏览器 API 无关，方便在 Node 里测试。Agent 内部统一使用 OpenAI 形状的 messages / tools / tool_calls，
// 只在这里（客户端边界）转换成 Anthropic 形状。

export const PROTOCOL_CHOICES = ["auto", "openai", "anthropic"];

export const PROTOCOL_LABELS = {
  openai: "OpenAI 兼容（Chat Completions）",
  anthropic: "Anthropic（Messages）",
};

export const ANTHROPIC_VERSION = "2023-06-01";
export const ANTHROPIC_MAX_TOKENS = 8192;

export function normalizeProtocolChoice(value) {
  const v = String(value || "").trim().toLowerCase();
  return PROTOCOL_CHOICES.includes(v) ? v : "auto";
}

function parseUrl(baseUrl) {
  try {
    return new URL(String(baseUrl || "").trim());
  } catch {
    return null;
  }
}

function pathSegments(baseUrl) {
  const u = parseUrl(baseUrl);
  const path = u ? u.pathname : String(baseUrl || "");
  return path.toLowerCase().split("/").filter(Boolean);
}

// 地址本身看起来是不是 Anthropic 格式：主机是 api.anthropic.com，路径里有 anthropic 一段，或以 /messages 结尾。
export function looksLikeAnthropicUrl(baseUrl) {
  const u = parseUrl(baseUrl);
  if (u && u.hostname.toLowerCase() === "api.anthropic.com") return true;
  const segs = pathSegments(baseUrl);
  if (segs.includes("anthropic")) return true;
  return segs.length >= 2 && segs[segs.length - 2] === "v1" && segs[segs.length - 1] === "messages";
}

// 地址本身看起来是不是 OpenAI 格式：以 /chat/completions 结尾。
export function looksLikeOpenAIUrl(baseUrl) {
  const segs = pathSegments(baseUrl);
  return segs.length >= 2 && segs[segs.length - 2] === "chat" && segs[segs.length - 1] === "completions";
}

/**
 * 决定实际使用的协议。
 * 用户明确选了 openai / anthropic 时以用户选择为准；选 auto 时按地址识别，识别不出来按 OpenAI 兼容。
 */
export function resolveProtocol(baseUrl, choice = "auto") {
  const c = normalizeProtocolChoice(choice);
  if (c !== "auto") return c;
  if (looksLikeAnthropicUrl(baseUrl)) return "anthropic";
  return "openai";
}

function trimSlashes(s) {
  return String(s || "").trim().replace(/\/+$/, "");
}

/**
 * 拼出实际请求地址。
 * OpenAI：   base + /chat/completions（base 已经以 /chat/completions 结尾时不再重复拼）
 * Anthropic：base + /v1/messages（base 以 /v1 结尾时只拼 /messages，以 /v1/messages 结尾时原样使用）
 */
export function buildEndpoint(baseUrl, protocol) {
  const base = trimSlashes(baseUrl);
  if (protocol === "anthropic") {
    if (/\/v1\/messages$/i.test(base)) return base;
    if (/\/v1$/i.test(base)) return base + "/messages";
    return base + "/v1/messages";
  }
  if (/\/chat\/completions$/i.test(base)) return base;
  return base + "/chat/completions";
}

export function buildHeaders(protocol, apiKey) {
  const headers = { "Content-Type": "application/json" };
  if (protocol === "anthropic") {
    headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = ANTHROPIC_VERSION;
    // DeepSeek 的 Anthropic 接口同时接受 Authorization: Bearer
    headers.Authorization = "Bearer " + apiKey;
  } else {
    headers.Authorization = "Bearer " + apiKey;
  }
  return headers;
}

function contentToText(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (typeof p === "string" ? p : p?.type === "text" ? p.text || "" : ""))
      .filter(Boolean)
      .join("\n");
  }
  return String(content);
}

function parseArguments(args) {
  if (args == null || args === "") return {};
  if (typeof args === "object") return args;
  try {
    const parsed = JSON.parse(args);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

// OpenAI 工具定义 -> Anthropic 工具定义（客户端工具不带 type 字段）
export function toAnthropicTools(tools = []) {
  return (Array.isArray(tools) ? tools : []).map((t) => {
    const fn = t?.function || t || {};
    const out = {
      name: fn.name,
      input_schema: fn.parameters || fn.input_schema || { type: "object", properties: {} },
    };
    if (fn.description) out.description = fn.description;
    return out;
  });
}

// OpenAI 形状的 messages -> Anthropic 的 system + messages
export function toAnthropicMessages(messages = []) {
  const systemParts = [];
  const out = []; // { role, blocks: [...] }

  const appendUser = (blocks) => {
    const last = out[out.length - 1];
    if (last && last.role === "user") last.blocks.push(...blocks);
    else out.push({ role: "user", blocks: [...blocks] });
  };

  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || !m.role) continue;

    if (m.role === "system") {
      const text = contentToText(m.content).trim();
      if (text) systemParts.push(text);
      continue;
    }

    if (m.role === "tool") {
      appendUser([
        {
          type: "tool_result",
          tool_use_id: m.tool_call_id,
          content: contentToText(m.content),
        },
      ]);
      continue;
    }

    if (m.role === "assistant") {
      // 上一轮 Anthropic 返回的原始内容块（含 thinking 等），原样带回
      if (Array.isArray(m._anthropicContent) && m._anthropicContent.length > 0) {
        out.push({ role: "assistant", blocks: m._anthropicContent });
        continue;
      }
      const blocks = [];
      const text = contentToText(m.content);
      if (text.trim()) blocks.push({ type: "text", text });
      for (const call of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
        const fn = call?.function || {};
        blocks.push({
          type: "tool_use",
          id: call?.id,
          name: fn.name || call?.name,
          input: parseArguments(fn.arguments ?? call?.arguments),
        });
      }
      if (blocks.length === 0) continue; // 空的 assistant 消息不发送
      out.push({ role: "assistant", blocks });
      continue;
    }

    // user 以及其他角色都按 user 处理
    const text = contentToText(m.content);
    appendUser([{ type: "text", text }]);
  }

  const result = out.map(({ role, blocks }) => {
    // tool_result 要排在同一条 user 消息里的普通文字之前
    const ordered =
      role === "user"
        ? [...blocks.filter((b) => b.type === "tool_result"), ...blocks.filter((b) => b.type !== "tool_result")]
        : blocks;
    // 只有一段普通文字时用字符串，更通用
    if (ordered.length === 1 && ordered[0].type === "text") return { role, content: ordered[0].text };
    return { role, content: ordered };
  });

  return { system: systemParts.join("\n\n"), messages: result };
}

export function buildAnthropicBody({ model, messages, tools, temperature = 0.4, maxTokens = ANTHROPIC_MAX_TOKENS }) {
  const converted = toAnthropicMessages(messages);
  const body = {
    model,
    max_tokens: maxTokens,
    messages: converted.messages,
  };
  if (converted.system) body.system = converted.system;
  const aTools = toAnthropicTools(tools);
  if (aTools.length > 0) {
    body.tools = aTools;
    body.tool_choice = { type: "auto" };
  }
  if (typeof temperature === "number") body.temperature = temperature;
  return body;
}

// Anthropic Messages 响应 -> OpenAI 形状的 assistant message
export function fromAnthropicResponse(data) {
  if (!data || typeof data !== "object") return undefined;
  // 有些网关出错时仍返回 200
  if (data.type === "error") return undefined;
  const blocks = Array.isArray(data.content)
    ? data.content
    : typeof data.content === "string"
      ? [{ type: "text", text: data.content }]
      : [];
  const texts = [];
  const toolCalls = [];
  for (const b of blocks) {
    if (!b) continue;
    if (b.type === "text" && b.text) texts.push(b.text);
    if (b.type === "tool_use") {
      toolCalls.push({
        id: b.id,
        type: "function",
        function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
      });
    }
  }
  const message = {
    role: "assistant",
    content: texts.length ? texts.join("") : null,
    _anthropicContent: blocks,
  };
  if (toolCalls.length > 0) message.tool_calls = toolCalls;
  return message;
}

function extractErrorText(body) {
  if (!body) return "";
  try {
    const data = JSON.parse(body);
    const err = data?.error;
    const msg = typeof err === "string" ? err : err?.message || data?.message;
    return msg ? String(msg) : "";
  } catch {
    return String(body);
  }
}

/**
 * 生成给用户看的错误提示。404 时尽量区分是不是协议和地址不匹配。
 */
export function describeHttpError(status, body, { protocol, endpoint, baseUrl, choice } = {}) {
  const snippet = body ? "：" + String(body).slice(0, 200) : "";
  if (status === 401 || status === 403) {
    return "API Key 无效或没有权限（HTTP " + status + "）" + snippet;
  }
  if (status === 429) {
    return "请求过于频繁或额度不足（HTTP 429）" + snippet;
  }
  if (status === 404) {
    const head = "请求的地址不存在（HTTP 404），实际请求：" + endpoint + "。";
    if (protocol === "openai" && looksLikeAnthropicUrl(baseUrl)) {
      return (
        head +
        "接口地址看起来是 Anthropic 格式，但当前按 OpenAI Chat Completions 发送（OpenAI 的路径是 /chat/completions）。请在设置页把“接口协议”改成「自动识别」或「Anthropic（Messages）」。" +
        snippet
      );
    }
    if (protocol === "anthropic" && looksLikeOpenAIUrl(baseUrl)) {
      return (
        head +
        "接口地址看起来是 OpenAI 格式（/chat/completions），但当前按 Anthropic Messages 发送。请在设置页把“接口协议”改成「自动识别」或「OpenAI 兼容」。" +
        snippet
      );
    }
    if (protocol === "anthropic" && !looksLikeAnthropicUrl(baseUrl) && choice !== "anthropic") {
      return head + "请检查接口地址和模型名称，并确认这个服务支持 Anthropic Messages 接口。" + snippet;
    }
    return (
      head +
      "请检查接口地址和模型名称，并确认“接口协议”与该地址的格式一致：OpenAI 兼容地址请求 /chat/completions，Anthropic 地址请求 /v1/messages。" +
      snippet
    );
  }
  const detail = extractErrorText(body);
  return "模型接口返回错误（HTTP " + status + "）" + (detail ? "：" + detail.slice(0, 200) : "");
}
