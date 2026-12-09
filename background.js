import { runArticleAgent } from "./lib/agent-core.js";
import { extractArticleFromPage } from "./lib/extract.js";
import { createChatClient } from "./lib/llm.js";
import { loadSettings } from "./lib/settings.js";

async function extractFromTab(tabId) {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: extractArticleFromPage,
  });
  const article = result?.result;
  if (!article) throw new Error("无法读取页面内容");
  if (!article.content && !article.title) throw new Error("页面上没有找到文章内容，请确认打开的是公众号文章页");
  return article;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "EXTRACT_ARTICLE") {
    extractFromTab(message.tabId)
      .then((article) => sendResponse({ ok: true, article }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "RUN_AGENT") {
    (async () => {
      try {
        const settings = await loadSettings();
        const callModel = createChatClient(settings);
        const result = await runArticleAgent({
          callModel,
          extractArticle: () => extractFromTab(message.tabId),
          settings,
          onStep: (step) => {
            chrome.runtime.sendMessage({ type: "AGENT_STEP", step }).catch(() => {});
          },
        });
        sendResponse({ ok: true, ...result });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  return false;
});
