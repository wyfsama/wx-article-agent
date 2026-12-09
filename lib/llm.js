import { normalizeSettings } from "./agent-core.js";

export class LLMError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "LLMError";
    this.status = status;
  }
}

// 返回一个 callModel(messages, tools) 函数，兼容 OpenAI Chat Completions 格式的接口。
export function createChatClient(settings, fetchImpl = fetch) {
  const cfg = normalizeSettings(settings);
  return async function callModel(messages, tools) {
    if (!cfg.apiKey) throw new LLMError("还没有配置 API Key，请先打开设置页填写。");

    let res;
    try {
      res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model,
          messages,
          tools,
          tool_choice: "auto",
          temperature: 0.4,
        }),
      });
    } catch (err) {
      throw new LLMError(`无法连接模型接口：${err.message}`);
    }

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const hint =
        res.status === 401 ? "API Key 无效或已过期" :
        res.status === 404 ? "接口地址或模型名称不对" :
        res.status === 429 ? "请求过于频繁或额度不足" :
        "模型接口返回错误";
      throw new LLMError(`${hint}（HTTP ${res.status}）${body ? "：" + body.slice(0, 200) : ""}`, res.status);
    }

    const data = await res.json();
    return data?.choices?.[0]?.message;
  };
}
