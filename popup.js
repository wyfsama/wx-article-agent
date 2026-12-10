import { formatAnalysisMarkdown } from "./lib/markdown.js";
const $ = (id) => document.getElementById(id);

const state = { tabId: null, article: null, analysis: null };

function setStatus(text, isError = false) {
  const el = $("status");
  el.textContent = text || "";
  el.classList.toggle("error", Boolean(isError));
}

function renderArticle(article) {
  state.article = article;
  $("articleTitle").textContent = article.title || "未命名文章";
  const parts = [];
  if (article.author) parts.push(article.author);
  if (article.wordCount) parts.push(`约 ${article.wordCount} 字`);
  if (!article.isWechat) parts.push("当前页面不是公众号文章，结果可能不准确");
  $("articleInfo").textContent = parts.join(" · ");

  const cover = $("coverImage");
  if (article.cover) {
    cover.src = article.cover;
    cover.hidden = false;
    $("downloadCover").disabled = false;
  } else {
    cover.hidden = true;
    $("downloadCover").disabled = true;
  }
}

function addTrace(step) {
  $("traceCard").hidden = false;
  const li = document.createElement("li");
  if (step.status === "error") li.classList.add("error");
  const dot = document.createElement("span");
  dot.className = "dot";
  const body = document.createElement("span");
  const code = document.createElement("code");
  code.textContent = step.tool;
  body.append(code, document.createTextNode("  " + (step.detail || "")));
  li.append(dot, body);
  $("traceList").appendChild(li);
}

function fillList(id, items) {
  const ul = $(id);
  ul.innerHTML = "";
  items.forEach((item) => {
    const li = document.createElement("li");
    li.textContent = item;
    ul.appendChild(li);
  });
}

function renderAnalysis(analysis) {
  state.analysis = analysis;
  $("resultCard").hidden = false;
  $("summary").textContent = analysis.summary || "（无）";
  fillList("keyPoints", analysis.keyPoints);
  fillList("suggestedTitles", analysis.suggestedTitles);

  const tags = $("tags");
  tags.innerHTML = "";
  analysis.tags.forEach((t) => {
    const span = document.createElement("span");
    span.className = "tag";
    span.textContent = "#" + t;
    tags.appendChild(span);
  });
  $("audience").textContent = analysis.audience ? "目标读者：" + analysis.audience : "";
}

function copyTextFor(key) {
  const a = state.analysis;
  if (!a) return "";
  if (key === "summary") return a.summary;
  if (key === "tags") return a.tags.map((t) => "#" + t).join(" ");
  return (a[key] || []).map((v, i) => `${i + 1}. ${v}`).join("\n");
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "AGENT_STEP") addTrace(message.step);
});

async function init() {
  const tab = await getActiveTab();
  if (!tab?.id) {
    $("articleTitle").textContent = "未找到活动标签页";
    return;
  }
  state.tabId = tab.id;

  const res = await chrome.runtime.sendMessage({ type: "EXTRACT_ARTICLE", tabId: tab.id });
  if (res?.ok) {
    renderArticle(res.article);
    $("runAgent").disabled = false;
  } else {
    $("articleTitle").textContent = "无法读取当前页面";
    setStatus(res?.error || "请刷新页面后重试", true);
  }

  const { apiKey } = await chrome.storage.local.get("apiKey");
  if (!apiKey) {
    setStatus("还没有配置大模型 API Key，点击右上角 ⚙ 设置后即可运行 Agent。");
  }
}

$("runAgent").addEventListener("click", async () => {
  $("traceList").innerHTML = "";
  $("traceCard").hidden = true;
  $("resultCard").hidden = true;
  $("runAgent").disabled = true;
  $("runAgent").textContent = "Agent 运行中…";
  setStatus("Agent 正在读取文章并调用模型…");

  const res = await chrome.runtime.sendMessage({ type: "RUN_AGENT", tabId: state.tabId });

  $("runAgent").disabled = false;
  $("runAgent").textContent = "运行 Agent 分析";

  if (res?.ok) {
    if (res.article) renderArticle(res.article);
    renderAnalysis(res.analysis);
    setStatus(`分析完成，共 ${res.trace.length} 步。`);
  } else {
    setStatus(res?.error || "运行失败", true);
  }
});

$("downloadCover").addEventListener("click", () => {
  const url = state.article?.cover;
  if (!url) return;
  const safeTitle = (state.article.title || "cover").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
  chrome.downloads.download({ url, filename: `${safeTitle}.jpg`, saveAs: true }, () => {
    if (chrome.runtime.lastError) setStatus("下载失败：" + chrome.runtime.lastError.message, true);
  });
});

$("openOptions").addEventListener("click", () => chrome.runtime.openOptionsPage());

$("copyMarkdown").addEventListener("click", async () => {
  if (!state.analysis) return;
  await navigator.clipboard.writeText(formatAnalysisMarkdown(state.article || {}, state.analysis));
  const btn = $("copyMarkdown");
  const old = btn.textContent;
  btn.textContent = "已复制";
  setTimeout(() => (btn.textContent = old), 1200);
});

document.querySelectorAll(".copy").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const text = copyTextFor(btn.dataset.copy);
    if (!text) return;
    await navigator.clipboard.writeText(text);
    const old = btn.textContent;
    btn.textContent = "已复制";
    setTimeout(() => (btn.textContent = old), 1200);
  });
});

init();
