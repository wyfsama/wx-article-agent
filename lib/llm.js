import { normalizeSettings } from "./agent-core.js";
import {
  buildEndpoint,
  buildHeaders,
  buildAnthropicBody,
  fromAnthropicResponse,
  resolveProtocol,
  describeHttpError,
} from "./protocol.js";

export class LLMError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "LLMError";
    this.status = status;
  }
}

// 返回一个 callModel(messages, tools) 函数。
// 内部统一使用 OpenAI 形状的 messages / tools，返回 OpenAI 形状的 assistant message；
// 如果实际协议是 Anthropic Messages，在这里做请求和响应的转换。
export function createChatClient(settings, fetchImpl = fetch) {
  const cfg = normalizeSettings(settings);
  const protocol = resolveProtocol(cfg.baseUrl, cfg.apiProtocol);
  const endpoint = buildEndpoint(cfg.baseUrl, protocol);

  const callModel = async function callModel(messages, tools) {
    if (!cfg.apiKey) throw new LLMError("还没有配置 API Key，请先打开设置页填写。");

    const body =
      protocol === "anthropic"
        ? buildAnthropicBody({ model: cfg.model, messages, tools })
        : {
            model: cfg.model,
            messages,
            tools,
            tool_choice: "auto",
            temperature: 0.4,
          };

    let res;
    try {
      res = await fetchImpl(endpoint, {
        method: "POST",
        headers: buildHeaders(protocol, cfg.apiKey),
        body: JSON.stringify(body),
      });
    } catch (err) {
      throw new LLMError("无法连接模型接口：" + err.message);
    }

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new LLMError(
        describeHttpError(res.status, text, {
          protocol,
          endpoint,
          baseUrl: cfg.baseUrl,
          choice: cfg.apiProtocol,
        }),
        res.status
      );
    }

    const data = await res.json();
    if (protocol === "anthropic") {
      const message = fromAnthropicResponse(data);
      if (!message) {
        throw new LLMError("Anthropic 接口返回的内容无法识别：" + JSON.stringify(data).slice(0, 200));
      }
      return message;
    }
    return data?.choices?.[0]?.message;
  };

  callModel.protocol = protocol;
  callModel.endpoint = endpoint;
  return callModel;
}
