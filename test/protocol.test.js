import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveProtocol,
  buildEndpoint,
  buildHeaders,
  toAnthropicTools,
  toAnthropicMessages,
  buildAnthropicBody,
  fromAnthropicResponse,
  describeHttpError,
} from "../lib/protocol.js";
import { createChatClient } from "../lib/llm.js";
import { runArticleAgent, normalizeSettings, TOOL_DEFINITIONS } from "../lib/agent-core.js";
import { saveSettings, loadSettings } from "../lib/settings.js";

const article = { title: "测试文章", author: "作者", description: "", content: "这是正文。".repeat(10), wordCount: 50 };
const analysisArgs = {
  summary: "一段摘要",
  key_points: ["要点一", "要点二"],
  suggested_titles: ["标题A", "标题B", "标题C"],
  tags: ["AI", "插件"],
  audience: "前端开发者",
};

// ---------- 协议识别 ----------

test("自动识别：路径含 /anthropic 或主机是 api.anthropic.com 时用 Anthropic", () => {
  assert.equal(resolveProtocol("https://api.deepseek.com/anthropic", "auto"), "anthropic");
  assert.equal(resolveProtocol("https://api.deepseek.com/anthropic/", "auto"), "anthropic");
  assert.equal(resolveProtocol("https://api.anthropic.com", "auto"), "anthropic");
  assert.equal(resolveProtocol("https://api.anthropic.com/v1", undefined), "anthropic");
});

test("自动识别：其他地址按 OpenAI 兼容", () => {
  assert.equal(resolveProtocol("https://api.deepseek.com", "auto"), "openai");
  assert.equal(resolveProtocol("https://api.openai.com/v1", "auto"), "openai");
  assert.equal(resolveProtocol("https://example.com/anthropic-proxy/v1", "auto"), "openai");
});

test("手动指定的协议优先于地址识别", () => {
  assert.equal(resolveProtocol("https://api.deepseek.com/anthropic", "openai"), "openai");
  assert.equal(resolveProtocol("https://api.deepseek.com", "anthropic"), "anthropic");
  assert.equal(resolveProtocol("https://api.deepseek.com/anthropic", "bogus"), "anthropic");
});

// ---------- URL 拼接 ----------

test("OpenAI 地址拼接 /chat/completions", () => {
  assert.equal(buildEndpoint("https://api.deepseek.com", "openai"), "https://api.deepseek.com/chat/completions");
  assert.equal(buildEndpoint("https://api.openai.com/v1/", "openai"), "https://api.openai.com/v1/chat/completions");
  assert.equal(
    buildEndpoint("https://api.deepseek.com/chat/completions", "openai"),
    "https://api.deepseek.com/chat/completions"
  );
});

test("Anthropic 地址拼接 /v1/messages", () => {
  assert.equal(
    buildEndpoint("https://api.deepseek.com/anthropic", "anthropic"),
    "https://api.deepseek.com/anthropic/v1/messages"
  );
  assert.equal(buildEndpoint("https://api.anthropic.com", "anthropic"), "https://api.anthropic.com/v1/messages");
  assert.equal(buildEndpoint("https://api.anthropic.com/v1", "anthropic"), "https://api.anthropic.com/v1/messages");
  assert.equal(
    buildEndpoint("https://api.anthropic.com/v1/messages/", "anthropic"),
    "https://api.anthropic.com/v1/messages"
  );
});

test("请求头：Anthropic 带 x-api-key、anthropic-version 和 Bearer，OpenAI 只带 Bearer", () => {
  const a = buildHeaders("anthropic", "k");
  assert.equal(a["x-api-key"], "k");
  assert.equal(a["anthropic-version"], "2023-06-01");
  assert.equal(a.Authorization, "Bearer k");
  const o = buildHeaders("openai", "k");
  assert.equal(o.Authorization, "Bearer k");
  assert.equal(o["x-api-key"], undefined);
});

// ---------- 请求体转换 ----------

test("工具定义转换成 Anthropic 格式（不带 type）", () => {
  const tools = toAnthropicTools(TOOL_DEFINITIONS);
  assert.deepEqual(tools.map((t) => t.name), ["extract_article", "submit_analysis"]);
  assert.equal(tools[0].type, undefined);
  assert.equal(tools[1].input_schema.type, "object");
  assert.deepEqual(tools[1].input_schema.required, ["summary", "key_points", "suggested_titles", "tags"]);
});

test("OpenAI 形状的对话转换成 Anthropic messages：system 提出来，tool 结果变成 tool_result", () => {
  const messages = [
    { role: "system", content: "系统提示" },
    { role: "user", content: "请分析" },
    {
      role: "assistant",
      content: null,
      tool_calls: [{ id: "c1", type: "function", function: { name: "extract_article", arguments: "{}" } }],
    },
    { role: "tool", tool_call_id: "c1", content: '{"title":"测试文章"}' },
  ];
  const { system, messages: out } = toAnthropicMessages(messages);
  assert.equal(system, "系统提示");
  assert.deepEqual(out, [
    { role: "user", content: "请分析" },
    { role: "assistant", content: [{ type: "tool_use", id: "c1", name: "extract_article", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: '{"title":"测试文章"}' }] },
  ]);
});

test("同一轮多个工具结果合并进一条 user 消息，且排在文字之前", () => {
  const { messages: out } = toAnthropicMessages([
    { role: "user", content: "开始" },
    {
      role: "assistant",
      content: "我先看看",
      tool_calls: [
        { id: "a", type: "function", function: { name: "extract_article", arguments: "{}" } },
        { id: "b", type: "function", function: { name: "submit_analysis", arguments: "not json" } },
      ],
    },
    { role: "tool", tool_call_id: "a", content: "r1" },
    { role: "tool", tool_call_id: "b", content: "r2" },
    { role: "user", content: "继续" },
  ]);
  assert.equal(out.length, 3);
  assert.deepEqual(out[1].content[0], { type: "text", text: "我先看看" });
  assert.deepEqual(out[1].content[2].input, {});
  assert.deepEqual(out[2].content.map((b) => b.type), ["tool_result", "tool_result", "text"]);
});

test("Anthropic 请求体带 max_tokens、system、tools 和 tool_choice", () => {
  const body = buildAnthropicBody({
    model: "deepseek-flash",
    messages: [
      { role: "system", content: "s" },
      { role: "user", content: "u" },
    ],
    tools: TOOL_DEFINITIONS,
  });
  assert.equal(body.model, "deepseek-flash");
  assert.ok(body.max_tokens > 0);
  assert.equal(body.system, "s");
  assert.equal(body.tools.length, 2);
  assert.deepEqual(body.tool_choice, { type: "auto" });
});

// ---------- 响应转换 ----------

test("Anthropic 响应的 text 和 tool_use 转换成 OpenAI 形状的 assistant message", () => {
  const msg = fromAnthropicResponse({
    type: "message",
    role: "assistant",
    content: [
      { type: "thinking", thinking: "想一想" },
      { type: "text", text: "好的" },
      { type: "tool_use", id: "toolu_1", name: "extract_article", input: {} },
    ],
    stop_reason: "tool_use",
  });
  assert.equal(msg.role, "assistant");
  assert.equal(msg.content, "好的");
  assert.deepEqual(msg.tool_calls, [
    { id: "toolu_1", type: "function", function: { name: "extract_article", arguments: "{}" } },
  ]);
  assert.equal(msg._anthropicContent.length, 3);
});

test("Anthropic 错误对象不会被当成回复", () => {
  assert.equal(fromAnthropicResponse({ type: "error", error: { message: "x" } }), undefined);
});

// ---------- 客户端：mock fetch ----------

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return handler(url, init, calls.length);
  };
  fn.calls = calls;
  return fn;
}

function jsonResponse(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => data, text: async () => JSON.stringify(data) };
}

test("Anthropic 客户端：请求地址、请求头、请求体正确，响应转回 OpenAI 形状", async () => {
  const fetchImpl = mockFetch(async () =>
    jsonResponse({
      type: "message",
      role: "assistant",
      content: [{ type: "tool_use", id: "toolu_1", name: "extract_article", input: {} }],
    })
  );
  const call = createChatClient(
    { baseUrl: "https://api.deepseek.com/anthropic", apiKey: "test-key", model: "deepseek-flash" },
    fetchImpl
  );
  assert.equal(call.protocol, "anthropic");
  const reply = await call(
    [
      { role: "system", content: "sys" },
      { role: "user", content: "hi" },
    ],
    TOOL_DEFINITIONS
  );

  const req = fetchImpl.calls[0];
  assert.equal(req.url, "https://api.deepseek.com/anthropic/v1/messages");
  assert.equal(req.init.headers["x-api-key"], "test-key");
  assert.equal(req.init.headers["anthropic-version"], "2023-06-01");
  assert.equal(req.body.system, "sys");
  assert.deepEqual(req.body.messages, [{ role: "user", content: "hi" }]);
  assert.equal(req.body.tools[0].name, "extract_article");
  assert.ok(req.body.max_tokens > 0);
  assert.equal(reply.tool_calls[0].function.name, "extract_article");
});

test("OpenAI 客户端：DeepSeek OpenAI 地址请求 /chat/completions", async () => {
  const fetchImpl = mockFetch(async () =>
    jsonResponse({ choices: [{ message: { role: "assistant", content: "ok" } }] })
  );
  const call = createChatClient({ baseUrl: "https://api.deepseek.com", apiKey: "test-key", model: "deepseek-flash" }, fetchImpl);
  assert.equal(call.protocol, "openai");
  const reply = await call([{ role: "user", content: "hi" }], TOOL_DEFINITIONS);
  assert.equal(fetchImpl.calls[0].url, "https://api.deepseek.com/chat/completions");
  assert.equal(fetchImpl.calls[0].init.headers["x-api-key"], undefined);
  assert.equal(fetchImpl.calls[0].body.tool_choice, "auto");
  assert.equal(reply.content, "ok");
});

test("设置里手动选 Anthropic 时，即使地址不含 /anthropic 也走 Messages", async () => {
  const fetchImpl = mockFetch(async () => jsonResponse({ type: "message", content: [{ type: "text", text: "x" }] }));
  const call = createChatClient(
    { baseUrl: "https://gateway.example.com", apiKey: "k", model: "m", apiProtocol: "anthropic" },
    fetchImpl
  );
  await call([{ role: "user", content: "hi" }], []);
  assert.equal(fetchImpl.calls[0].url, "https://gateway.example.com/v1/messages");
});

// ---------- 404 提示 ----------

test("404 且地址是 Anthropic 格式、却按 OpenAI 发送时，提示协议不匹配", async () => {
  const fetchImpl = mockFetch(async () =>
    jsonResponse({ error: { message: "Not Found", type: "not_found_error" } }, 404)
  );
  const call = createChatClient(
    { baseUrl: "https://api.deepseek.com/anthropic", apiKey: "k", model: "deepseek-flash", apiProtocol: "openai" },
    fetchImpl
  );
  await assert.rejects(call([], []), (err) => {
    assert.match(err.message, /Anthropic 格式/);
    assert.match(err.message, /chat\/completions/);
    assert.match(err.message, /https:\/\/api\.deepseek\.com\/anthropic\/chat\/completions/);
    assert.doesNotMatch(err.message, /^接口地址或模型名称不对/);
    return true;
  });
});

test("普通 404 提示实际请求地址，并说明两种协议的路径", () => {
  const msg = describeHttpError(404, "",
    {
      protocol: "openai",
      endpoint: "https://x.com/v1/chat/completions",
      baseUrl: "https://x.com/v1",
      choice: "auto",
    }
  );
  assert.match(msg, /实际请求：https:\/\/x\.com\/v1\/chat\/completions/);
  assert.match(msg, /\/v1\/messages/);
});

test("401 仍然提示 Key 问题", async () => {
  const fetchImpl = mockFetch(async () => jsonResponse({}, 401));
  const call = createChatClient({ baseUrl: "https://api.deepseek.com/anthropic", apiKey: "k" }, fetchImpl);
  await assert.rejects(call([], []), /API Key 无效/);
});

// ---------- Agent 端到端（mock Anthropic 服务） ----------

test("Agent 通过 Anthropic 接口完成工具调用流程，并原样带回 thinking 块", async () => {
  const thinking = { type: "thinking", thinking: "先读文章", signature: "sig" };
  const fetchImpl = mockFetch(async (url, init, n) => {
    if (n === 1) {
      return jsonResponse({
        type: "message",
        content: [thinking, { type: "tool_use", id: "toolu_1", name: "extract_article", input: {} }],
      });
    }
    if (n === 2) {
      return jsonResponse({
        type: "message",
        content: [{ type: "tool_use", id: "toolu_2", name: "submit_analysis", input: analysisArgs }],
      });
    }
    return jsonResponse({}, 500);
  });
  const settings = { baseUrl: "https://api.deepseek.com/anthropic", apiKey: "k", model: "deepseek-flash" };
  const result = await runArticleAgent({
    callModel: createChatClient(settings, fetchImpl),
    extractArticle: async () => article,
    settings,
  });

  assert.equal(result.analysis.summary, "一段摘要");
  assert.deepEqual(result.trace.map((s) => s.tool), ["extract_article", "submit_analysis"]);

  const second = fetchImpl.calls[1].body;
  assert.equal(fetchImpl.calls[1].url, "https://api.deepseek.com/anthropic/v1/messages");
  const assistant = second.messages.find((m) => m.role === "assistant");
  assert.deepEqual(assistant.content[0], thinking);
  const toolResultMsg = second.messages[second.messages.length - 1];
  assert.equal(toolResultMsg.role, "user");
  assert.equal(toolResultMsg.content[0].type, "tool_result");
  assert.equal(toolResultMsg.content[0].tool_use_id, "toolu_1");
  assert.match(toolResultMsg.content[0].content, /测试文章/);
});

test("Anthropic 模型不调用工具时，保留降级逻辑", async () => {
  const fence = "`".repeat(3);
  const fetchImpl = mockFetch(async (url, init, n) =>
    jsonResponse({
      type: "message",
      content: [
        {
          type: "text",
          text: n === 1 ? "好的" : fence + "json\n" + JSON.stringify(analysisArgs) + "\n" + fence,
        },
      ],
    })
  );
  const settings = { baseUrl: "https://api.deepseek.com/anthropic", apiKey: "k", model: "deepseek-flash" };
  let extracted = 0;
  const result = await runArticleAgent({
    callModel: createChatClient(settings, fetchImpl),
    extractArticle: async () => {
      extracted++;
      return article;
    },
    settings,
  });
  assert.equal(extracted, 1);
  assert.equal(result.analysis.summary, "一段摘要");
  const second = fetchImpl.calls[1].body;
  assert.deepEqual(second.messages.map((m) => m.role), ["user", "assistant", "user"]);
});

// ---------- 设置保存协议 ----------

function installChromeStorage() {
  const store = {};
  globalThis.chrome = {
    storage: {
      local: {
        get: async (keys) => Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]])),
        set: async (obj) => Object.assign(store, obj),
      },
    },
  };
  return store;
}

test("设置保存并读取接口协议", async () => {
  const store = installChromeStorage();
  const saved = await saveSettings({
    baseUrl: "https://api.deepseek.com/anthropic/",
    apiKey: "k",
    model: "deepseek-flash",
    apiProtocol: "anthropic",
  });
  assert.equal(saved.apiProtocol, "anthropic");
  assert.equal(store.apiProtocol, "anthropic");
  assert.equal(store.baseUrl, "https://api.deepseek.com/anthropic");
  const loaded = await loadSettings();
  assert.equal(loaded.apiProtocol, "anthropic");
});

test("没有保存过协议或值不合法时默认为自动识别", async () => {
  installChromeStorage();
  assert.equal((await loadSettings()).apiProtocol, "auto");
  assert.equal(normalizeSettings({ apiProtocol: "claude" }).apiProtocol, "auto");
  assert.equal(normalizeSettings({ apiProtocol: "OpenAI" }).apiProtocol, "openai");
});
