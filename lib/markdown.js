// 把文章信息和分析结果整理成一份 Markdown，方便一次复制到笔记或文档。

function list(items, ordered) {
  if (!items || items.length === 0) return "（无）";
  return items
    .map((item, i) => (ordered ? (i + 1) + ". " + item : "- " + item))
    .join("\n");
}

export function formatAnalysisMarkdown(article = {}, analysis = {}) {
  const title = (article.title || "未命名文章").trim();
  const parts = ["# " + title];

  const meta = [];
  if (article.author) meta.push("作者：" + article.author);
  if (article.url) meta.push("原文：" + article.url);
  if (meta.length) parts.push(meta.join("\n"));

  parts.push("## 摘要", (analysis.summary || "").trim() || "（无）");
  parts.push("## 核心要点", list(analysis.keyPoints, false));
  parts.push("## 备选标题", list(analysis.suggestedTitles, true));

  const tags = (analysis.tags || []).map((t) => "#" + String(t).replace(/^#+/, ""));
  parts.push("## 标签", tags.length ? tags.join(" ") : "（无）");

  if ((analysis.audience || "").trim()) {
    parts.push("## 目标读者", analysis.audience.trim());
  }

  return parts.join("\n\n") + "\n";
}
