import { DEFAULT_SETTINGS } from "./lib/agent-core.js";
import { loadSettings, saveSettings, originPatternFor } from "./lib/settings.js";

const $ = (id) => document.getElementById(id);

function show(text, isError = false) {
  $("msg").textContent = text;
  $("msg").classList.toggle("error", isError);
}

async function init() {
  const s = await loadSettings();
  $("baseUrl").value = s.baseUrl || DEFAULT_SETTINGS.baseUrl;
  $("apiKey").value = s.apiKey || "";
  $("model").value = s.model || DEFAULT_SETTINGS.model;
}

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

  await saveSettings({
    baseUrl,
    apiKey: $("apiKey").value,
    model: $("model").value,
  });
  show("已保存");
});

init();
