// Agent 核心：与浏览器 API 无关，方便在 Node 里测试。

export const DEFAULT_SETTINGS = {
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  model: "gpt-4o-mini",
  // 接口协议：auto（按地址自动识别）/ openai（Chat Completions）/ anthropic（Messages）
  apiProtocol: "auto",
  maxSteps: 6,
  maxContentChars: 12000,
};

export const TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "extract_article",
      description: "读取当前浏览器标签页中的公众号文章，返回标题、作者、封面图地址和正文。分析之前必须先调用一次。",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "submit_analysis",
      description: "提交最终分析结果并结束任务。所有字段都要填写，内容使用中文。",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string", description: "150 字以内的文章摘要" },
          key_points: {
            type: "array",
            items: { type: "string" },
            description: "3 到 5 条核心要点",
          },
          suggested_titles: {
            type: "array",
            items: { type: "string" },
            description: "3 个备选标题，风格各不相同",
          },
          tags: {
            type: "array",
            items: { type: "string" },
            description: "3 到 6 个标签，不带 # 号",
          },
          audience: { type: "string", description: "文章面向的读者群体" },
        },
        required: ["summary", "key_points", "suggested_titles", "tags"],
        additionalProperties: false,
      },
    },
  },
];

const SYSTEM_PROMPT = `你是一个公众号文章分析 Agent。你可以使用两个工具：
1. extract_article：读取当前页面的文章内容。
2. submit_analysis：提交最终的结构化分析结果。

工作流程：先调用 extract_article 获取文章；阅读后整理摘要、核心要点、备选标题和标签；最后调用 submit_analysis 提交结果。
不要凭空编造文章里没有的内容。不要直接用文字回复，必须通过 submit_analysis 提交。`;

export function normalizeSettings(raw = {}) {
  const s = { ...DEFAULT_SETTINGS, ...raw };
  s.baseUrl = String(s.baseUrl || DEFAULT_SETTINGS.baseUrl).trim().replace(/\/+$/, "");
  s.apiKey = String(s.apiKey || "").trim();
  s.model = String(s.model || DEFAULT_SETTINGS.model).trim();
  s.apiProtocol = ["auto", "openai", "anthropic"].includes(String(s.apiProtocol || "").trim().toLowerCase())
    ? String(s.apiProtocol).trim().toLowerCase()
    : "auto";
  s.maxSteps = Math.min(Math.max(Number(s.maxSteps) || DEFAULT_SETTINGS.maxSteps, 2), 12);
  return s;
}

function toStringArray(value, limit) {
  const arr = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,，、\n]/) : [];
  return arr
    .map((v) => String(v).replace(/^#+\s*/, "").trim())
    .filter(Boolean)
    .slice(0, limit);
}

export function normalizeAnalysis(input) {
  let data = input;
  if (typeof data === "string") {
    const cleaned = data.replace(/```(?:json)?/gi, "").trim();
    try {
      data = JSON.parse(cleaned);
    } catch {
      const match = cleaned.match(/\{[\s\S]*\}/);
      try {
        data = match ? JSON.parse(match[0]) : { summary: cleaned };
      } catch {
        data = { summary: cleaned };
      }
    }
  }
  data = data && typeof data === "object" ? data : {};
  return {
    summary: String(data.summary || "").trim(),
    keyPoints: toStringArray(data.key_points ?? data.keyPoints, 6),
    suggestedTitles: toStringArray(data.suggested_titles ?? data.suggestedTitles, 5),
    tags: toStringArray(data.tags, 8),
    audience: String(data.audience || "").trim(),
  };
}

// 记录 assistant 消息；Anthropic 客户端附带的原始内容块（如 thinking）原样保留，下一轮再带回
function assistantMessage(reply, content) {
  const msg = { role: "assistant", content };
  if (Array.isArray(reply?._anthropicContent)) msg._anthropicContent = reply._anthropicContent;
  return msg;
}

function articleForModel(article, maxChars) {
  const content = article.content || "";
  const truncated = content.length > maxChars;
  return {
    title: article.title,
    author: article.author,
    description: article.description,
    word_count: article.wordCount,
    truncated,
    content: truncated ? content.slice(0, maxChars) : content,
  };
}

/**
 * 运行 Agent 循环。
 * @param {object} deps
 * @param {(messages: any[], tools: any[]) => Promise<any>} deps.callModel 调用大模型，返回 assistant message
 * @param {() => Promise<object>} deps.extractArticle 提取当前页面文章
 * @param {object} deps.settings
 * @param {(step: object) => void} [deps.onStep] 每一步的回调，用于界面展示执行轨迹
 */
export async function runArticleAgent({ callModel, extractArticle, settings, onStep = () => {} }) {
  const cfg = normalizeSettings(settings);
  const trace = [];
  let article = null;

  const record = (step) => {
    trace.push(step);
    onStep(step);
  };

  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: "请分析当前页面上的公众号文章，并提交分析结果。" },
  ];

  for (let i = 1; i <= cfg.maxSteps; i++) {
    const reply = await callModel(messages, TOOL_DEFINITIONS);
    if (!reply) throw new Error("模型没有返回内容");

    const toolCalls = Array.isArray(reply.tool_calls) ? reply.tool_calls : [];

    // 模型不支持或没有使用工具调用时，把文字回复当作最终结果
    if (toolCalls.length === 0) {
      if (!article) {
        article = await extractArticle();
        record({ step: i, tool: "extract_article", status: "ok", detail: `提取到《${article.title || "未命名"}》，约 ${article.wordCount} 字（模型未调用工具，由程序补做）` });
        messages.push(assistantMessage(reply, reply.content || ""));
        messages.push({
          role: "user",
          content:
            "文章内容如下：\n" +
            JSON.stringify(articleForModel(article, cfg.maxContentChars)) +
            "\n请输出 JSON，字段为 summary、key_points、suggested_titles、tags、audience。",
        });
        continue;
      }
      record({ step: i, tool: "final_answer", status: "ok", detail: "模型直接返回了结果" });
      return { article, analysis: normalizeAnalysis(reply.content), trace };
    }

    messages.push({ ...assistantMessage(reply, reply.content ?? null), tool_calls: toolCalls });

    for (const call of toolCalls) {
      const name = call.function?.name;
      let args = {};
      try {
        args = call.function?.arguments ? JSON.parse(call.function.arguments) : {};
      } catch {
        args = {};
      }

      if (name === "extract_article") {
        try {
          article = await extractArticle();
          const payload = articleForModel(article, cfg.maxContentChars);
          record({
            step: i,
            tool: name,
            status: "ok",
            detail: `提取到《${article.title || "未命名"}》，约 ${article.wordCount} 字${payload.truncated ? "（正文过长，已截断后交给模型）" : ""}`,
          });
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(payload) });
        } catch (err) {
          record({ step: i, tool: name, status: "error", detail: err.message });
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: err.message }) });
        }
        continue;
      }

      if (name === "submit_analysis") {
        if (!article) {
          record({ step: i, tool: name, status: "error", detail: "还没有读取文章，要求模型先调用 extract_article" });
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify({ error: "尚未读取文章，请先调用 extract_article" }),
          });
          continue;
        }
        record({ step: i, tool: name, status: "ok", detail: "已提交分析结果" });
        return { article, analysis: normalizeAnalysis(args), trace };
      }

      record({ step: i, tool: name || "unknown", status: "error", detail: "未知工具" });
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify({ error: `未知工具 ${name}` }),
      });
    }
  }

  throw new Error(`Agent 在 ${cfg.maxSteps} 步内没有完成分析`);
}
