import { DEFAULT_SETTINGS, normalizeSettings } from "./agent-core.js";

export async function loadSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return normalizeSettings(stored);
}

export async function saveSettings(settings) {
  const cfg = normalizeSettings(settings);
  await chrome.storage.local.set({
    baseUrl: cfg.baseUrl,
    apiKey: cfg.apiKey,
    model: cfg.model,
    apiProtocol: cfg.apiProtocol,
  });
  return cfg;
}

// 根据接口地址申请访问权限（MV3 可选主机权限）
export function originPatternFor(baseUrl) {
  const u = new URL(baseUrl);
  return `${u.protocol}//${u.host}/*`;
}
