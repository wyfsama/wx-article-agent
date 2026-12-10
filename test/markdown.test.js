import { test } from "node:test";
import assert from "node:assert/strict";
import { formatAnalysisMarkdown } from "../lib/markdown.js";

test("把文章信息和分析结果导出为一份 Markdown", () => {
  const md = formatAnalysisMarkdown(
    {
      title: "用 AI Agent 改造一个浏览器插件",
      author: "前端手记",
      url: "https://mp.weixin.qq.com/s/abc",
    },
    {
      summary: "一段摘要",
      keyPoints: ["要点一", "要点二"],
      suggestedTitles: ["标题A", "标题B"],
      tags: ["AI", "#插件"],
      audience: "前端开发者",
    }
  );

  assert.equal(
    md,
    [
      "# 用 AI Agent 改造一个浏览器插件",
      "",
      "作者：前端手记",
      "原文：https://mp.weixin.qq.com/s/abc",
      "",
      "## 摘要",
      "",
      "一段摘要",
      "",
      "## 核心要点",
      "",
      "- 要点一",
      "- 要点二",
      "",
      "## 备选标题",
      "",
      "1. 标题A",
      "2. 标题B",
      "",
      "## 标签",
      "",
      "#AI #插件",
      "",
      "## 目标读者",
      "",
      "前端开发者",
      "",
    ].join("\n")
  );
});

test("缺少字段时用占位说明，不输出空的目标读者", () => {
  const md = formatAnalysisMarkdown({}, {});
  assert.match(md, /^# 未命名文章/);
  assert.match(md, /## 摘要\n\n（无）/);
  assert.doesNotMatch(md, /目标读者/);
});
