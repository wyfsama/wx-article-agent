import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { extractArticleFromPage } from "../lib/extract.js";

function withPage(html, url, fn) {
  const { document, window } = parseHTML(html);
  const location = new URL(url);
  globalThis.document = document;
  globalThis.location = location;
  globalThis.Node = window.Node;
  try {
    return fn();
  } finally {
    delete globalThis.document;
    delete globalThis.location;
  }
}

test("能从公众号文章页提取标题、作者、封面和正文", () => {
  const html = readFileSync(new URL("./fixtures/wechat-article.html", import.meta.url), "utf8");
  const article = withPage(html, "https://mp.weixin.qq.com/s/abc", () => extractArticleFromPage());

  assert.equal(article.isWechat, true);
  assert.equal(article.title, "用 AI Agent 改造一个浏览器插件");
  assert.equal(article.author, "前端手记");
  assert.equal(article.cover, "https://mmbiz.qpic.cn/example/cover.jpg");
  assert.match(article.content, /第一段/);
  assert.match(article.content, /第三段/);
  assert.doesNotMatch(article.content, /不应该出现/);
  assert.ok(article.wordCount > 20);
});

test("非公众号页面会标记 isWechat 为 false，并退回 og 标签", () => {
  const html = `<html><head><meta property="og:title" content="普通网页"><meta property="og:image" content="https://e.com/a.png"></head><body><article><p>正文</p></article></body></html>`;
  const article = withPage(html, "https://example.com/post", () => extractArticleFromPage());
  assert.equal(article.isWechat, false);
  assert.equal(article.title, "普通网页");
  assert.equal(article.content, "正文");
});
