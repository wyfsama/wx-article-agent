import { test } from "node:test";
import assert from "node:assert/strict";
import { runArticleAgent, normalizeAnalysis, normalizeSettings } from "../lib/agent-core.js";
import { createChatClient } from "../lib/llm.js";

const article = {
  title: "测试文章",
  author: "作者",
  description: "",
  content: "这是正文。".repeat(10),
  wordCount: 50,
};

const analysisArgs = {
  summary: "一段摘要",
  key_points: ["要点一", "要点二"],
  suggested_titles: ["标题A", "标题B", "标题C"],
  tags: ["#AI", "插件"],
  audience: "前端开发者",
};

function toolCall(id, name, args = {}) {
  return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

test("标准流程：模型先提取文章，再提交分析结果", async () => {
  const replies = [
    { role: "assistant", content: null, tool_calls: [toolCall("c1", "extract_article")] },
    { role: "assistant", content: null, tool_calls: [toolCall("c2", "submit_analysis", analysisArgs)] },
  ];
  const seen = [];
  const steps = [];
  const result = await runArticleAgent({
    callModel: async (messages) => {
      seen.push(JSON.parse(JSON.stringify(messages)));
      return replies.shift();
    },
    extractArticle: async () => article,
    settings: {},
    onStep: (s) => steps.push(s),
  });

  assert.equal(result.analysis.summary, "一段摘要");
  assert.deepEqual(result.analysis.tags, ["AI", "插件"]);
  assert.deepEqual(steps.map((s) => s.tool), ["extract_article", "submit_analysis"]);
  // 第二次调用模型时，消息里应该带上工具返回的文章内容
  const toolMsg = seen[1].find((m) => m.role === "tool");
  assert.match(toolMsg.content, /测试文章/);
});

test("模型在读取文章前提交结果时，会被要求先提取文章", async () => {
  const replies = [
    { role: "assistant", content: null, tool_calls: [toolCall("c1", "submit_analysis", analysisArgs)] },
    { role: "assistant", content: null, tool_calls: [toolCall("c2", "extract_article")] },
    { role: "assistant", content: null, tool_calls: [toolCall("c3", "submit_analysis", analysisArgs)] },
  ];
  const result = await runArticleAgent({
    callModel: async () => replies.shift(),
    extractArticle: async () => article,
    settings: {},
  });
  assert.equal(result.trace[0].status, "error");
  assert.equal(result.analysis.suggestedTitles.length, 3);
});

test("模型不支持工具调用时，退回到直接输出 JSON", async () => {
  const replies = [
    { role: "assistant", content: "好的" },
    { role: "assistant", content: "```json\n" + JSON.stringify(analysisArgs) + "\n```" },
  ];
  let extracted = 0;
  const result = await runArticleAgent({
    callModel: async () => replies.shift(),
    extractArticle: async () => {
      extracted++;
      return article;
    },
    settings: {},
  });
  assert.equal(extracted, 1);
  assert.equal(result.analysis.summary, "一段摘要");
});

test("超过最大步数会报错", async () => {
  await assert.rejects(
    runArticleAgent({
      callModel: async () => ({ role: "assistant", content: null, tool_calls: [toolCall("x", "extract_article")] }),
      extractArticle: async () => article,
      settings: { maxSteps: 3 },
    }),
    /3 步内没有完成/
  );
});

test("normalizeAnalysis 能处理字符串数组和缺失字段", () => {
  const a = normalizeAnalysis({ summary: "s", key_points: "a，b、c" });
  assert.deepEqual(a.keyPoints, ["a", "b", "c"]);
  assert.deepEqual(a.tags, []);
});

test("normalizeSettings 去掉接口地址末尾的斜杠", () => {
  assert.equal(normalizeSettings({ baseUrl: "https://x.com/v1///" }).baseUrl, "https://x.com/v1");
});

test("没有 API Key 时给出明确提示", async () => {
  const call = createChatClient({ apiKey: "" });
  await assert.rejects(call([], []), /API Key/);
});

test("模型接口返回 401 时提示 Key 无效", async () => {
  const fakeFetch = async () => ({ ok: false, status: 401, text: async () => "unauthorized" });
  const call = createChatClient({ apiKey: "bad" }, fakeFetch);
  await assert.rejects(call([], []), /API Key 无效/);
});
