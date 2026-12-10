import { DEFAULT_SETTINGS } from "./lib/agent-core.js";
import { loadSettings, saveSettings, originPatternFor } from "./lib/settings.js";
import { resolveProtocol, buildEndpoint, PROTOCOL_LABELS } from "./lib/protocol.js";

const $ = (id) => document.getElementById(id);

function show(text, isError = false) {
  $("msg").textContent = text;
  $("msg").classList.toggle("error", isError);
}

function updatePreview() {
  const baseUrl = $("baseUrl").value.trim() || DEFAULT_SETTINGS.baseUrl;
  const choice = $("apiProtocol").value || "auto";
  const protocol = resolveProtocol(baseUrl, choice);
  const preview = $("preview");
  try {
    new URL(baseUrl);
  } catch {
    preview.textContent = "接口地址格式不正确";
    return;
  }
  const how = choice === "auto" ? "自动识别为" : "已手动指定为";
  preview.textContent = "";
  preview.append(
    how + " " + PROTOCOL_LABELS[protocol] + "，实际请求：",
  );
  const code = document.createElement("code");
  code.textContent = buildEndpoint(baseUrl, protocol);
  preview.append(code);
}

async function init() {
  const s = await loadSettings();
  $("baseUrl").value = s.baseUrl || DEFAULT_SETTINGS.baseUrl;
  $("apiKey").value = s.apiKey || "";
  $("model").value = s.model || DEFAULT_SETTINGS.model;
  $("apiProtocol").value = s.apiProtocol || "auto";
  updatePreview();
}

$("baseUrl").addEventListener("input", updatePreview);
$("apiProtocol").addEventListener("change", updatePreview);

$("save").addEventListener("click", async () => {
  const baseUrl = $("baseUrl").value.trim() || DEFAULT_SETTINGS.baseUrl;
  let pattern;
  try {
    pattern = originPatternFor(baseUrl);
  } catch {
    show("接口地址格式不正确", true);
    return;
  }

  // 申请访问模型接口所在域名的权限
  const granted = await chrome.permissions.request({ origins: [pattern] });
  if (!granted) {
    show("没有获得访问该接口地址的权限，无法调用模型", true);
    return;
  }

  const saved = await saveSettings({
    baseUrl,
    apiKey: $("apiKey").value,
    model: $("model").value,
    apiProtocol: $("apiProtocol").value,
  });
  const protocol = resolveProtocol(saved.baseUrl, saved.apiProtocol);
  show("已保存。将按 " + PROTOCOL_LABELS[protocol] + " 请求 " + buildEndpoint(saved.baseUrl, protocol));
});

init();
