// 文章提取工具：在页面上下文中执行，只能依赖传入的 document。
// 注意：该函数会被 chrome.scripting.executeScript 序列化后注入页面，不能引用外部变量。
export function extractArticleFromPage() {
  const meta = (selector) => document.querySelector(selector)?.getAttribute("content")?.trim() || "";
  const text = (selector) => document.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() || "";

  const isWechat = /(^|\.)weixin\.qq\.com$/.test(location.host);
  const title = text("#activity-name") || meta('meta[property="og:title"]') || document.title.trim();
  const author =
    text("#js_name") ||
    meta('meta[name="author"]') ||
    meta('meta[property="og:article:author"]');
  const cover = meta('meta[property="og:image"]');
  const description = meta('meta[property="og:description"]') || meta('meta[name="description"]');

  const contentEl =
    document.querySelector("#js_content") ||
    document.querySelector("article") ||
    document.querySelector("main");

  let content = "";
  if (contentEl) {
    const clone = contentEl.cloneNode(true);
    clone.querySelectorAll("script, style, noscript").forEach((el) => el.remove());
    // 按块级元素分行，保留段落结构
    clone.querySelectorAll("p, section, h1, h2, h3, h4, li, br").forEach((el) => {
      el.insertAdjacentText("afterend", "\n");
    });
    content = (clone.textContent || "")
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  }

  return {
    url: location.href,
    isWechat,
    title,
    author,
    cover,
    description,
    content,
    wordCount: content.replace(/\s/g, "").length,
  };
}
