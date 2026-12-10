# 公众号文章 AI Agent

一个 Chrome 浏览器插件（Manifest V3）。打开一篇微信公众号文章，点击插件，Agent 会自己读取文章内容，再调用大模型生成**摘要、核心要点、备选标题和标签**。原来的"一键下载封面图"功能完整保留。

> 本项目由早期的「微信公众号封面获取插件」改造而来：从只能读取封面图，升级为一个会调用工具、分步完成任务的 AI Agent。

## 功能

- **文章提取**：读取标题、作者、封面图、正文，并统计字数
- **Agent 分析**：基于大模型的工具调用（function calling），自动决定先读文章、再提交分析结果
- **结构化输出**：摘要、3 到 5 条核心要点、3 个备选标题、标签、目标读者，每一项都可以一键复制，也可以把整份结果复制成 Markdown
- **执行轨迹**：弹窗里实时显示 Agent 每一步调用了哪个工具、结果如何
- **封面下载**：保留原有的封面预览和下载
- **模型可替换**：同时支持 OpenAI Chat Completions 和 Anthropic Messages 两种接口，可按地址自动识别，也可以在设置页手动指定

## 架构

```mermaid
flowchart LR
    U[用户点击插件] --> P[popup.js<br/>弹窗界面]
    P -- RUN_AGENT --> B[background.js<br/>Service Worker]
    B --> A[lib/agent-core.js<br/>Agent 循环]
    A -- 工具: extract_article --> C[lib/extract.js<br/>注入页面提取文章]
    C -- 标题 / 作者 / 封面 / 正文 --> A
    A -- 对话 + 工具定义 --> L[lib/llm.js<br/>OpenAI / Anthropic 接口]
    L -- tool_calls --> A
    A -- 工具: submit_analysis --> R[结构化结果]
    R --> P
    S[(chrome.storage.local<br/>接口地址 / API Key / 模型 / 接口协议)] --> B
```

## Agent 是怎么工作的

这个项目里的 Agent 指的是一个**由大模型驱动、通过工具调用完成任务的循环**，而不是一次简单的问答：

1. 程序把系统提示词和两个工具的定义发给模型：
   - `extract_article`：读取当前页面的文章
   - `submit_analysis`：提交最终的结构化分析结果
2. 模型决定调用 `extract_article`。程序在页面里执行提取脚本，把文章内容作为工具结果返回给模型。
3. 模型阅读文章，调用 `submit_analysis` 提交摘要、要点、标题和标签。
4. 程序校验并整理结果，显示在弹窗中，同时记录每一步的执行轨迹。

循环里还做了几层保护：

- 模型如果没读文章就提交结果，会被退回并要求先调用 `extract_article`
- 模型不支持工具调用时，自动退回到"程序提取文章 + 让模型直接输出 JSON"
- 超过最大步数（默认 6 步）会停止并提示，避免无限循环
- 正文过长时截断后再交给模型，控制 token 消耗

## 技术栈

- Chrome Extension Manifest V3（Service Worker、`chrome.scripting`、可选主机权限）
- 原生 JavaScript（ES Modules），无前端框架、无打包步骤
- 大模型工具调用：OpenAI 兼容的 Chat Completions 接口、Anthropic Messages 接口
- 测试：Node.js 内置测试运行器 + linkedom（在 Node 中模拟页面 DOM）
- CI：GitHub Actions

## 目录结构

```
├── manifest.json          # 插件清单
├── background.js          # 后台 Service Worker，接收弹窗消息并运行 Agent
├── popup.html/css/js      # 弹窗界面：文章信息、执行轨迹、分析结果
├── options.html/js        # 设置页：接口协议、接口地址、API Key、模型名称
├── LICENSE              # MIT
├── lib/
│   ├── markdown.js        # 把分析结果整理成 Markdown
│   ├── cover.js           # 根据封面地址推断下载文件的扩展名
│   ├── extract.js         # 工具：从页面提取文章
│   ├── agent-core.js      # Agent 循环、工具定义、结果整理（与浏览器无关）
│   ├── llm.js             # 大模型接口调用与错误处理
│   ├── protocol.js        # 接口协议识别、地址拼接、OpenAI / Anthropic 格式转换
│   └── settings.js        # 设置读写
├── test/                  # 单元测试
```

## 接口协议与填写方法

插件同时兼容两种接口，Agent 内部统一使用 OpenAI 形状的对话和工具调用，只在请求发出前和收到响应后做格式转换，所以 `extract_article`、`submit_analysis` 两个工具在两种接口下都能用。

| 接口格式 | 接口地址（以 DeepSeek 为例） | 模型名称 | 实际请求 |
| --- | --- | --- | --- |
| OpenAI 兼容（Chat Completions） | `https://api.deepseek.com` | `deepseek-flash` | `https://api.deepseek.com/chat/completions` |
| Anthropic（Messages） | `https://api.deepseek.com/anthropic` | `deepseek-flash` | `https://api.deepseek.com/anthropic/v1/messages` |

接口协议的判定：

- **自动识别**（默认）：地址路径里有一段是 `anthropic`，或域名是 `api.anthropic.com`，或地址以 `/v1/messages` 结尾时，按 Anthropic 发送；其他地址按 OpenAI 兼容发送
- **OpenAI 兼容 / Anthropic**：在设置页手动指定后，以手动选择为准

Anthropic 请求会带上 `x-api-key`、`anthropic-version` 和 `Authorization: Bearer` 请求头，并设置 `max_tokens`。设置页会实时显示当前识别到的协议和实际请求地址。

## 安装与使用

1. 下载或克隆本仓库
2. 打开 `chrome://extensions/`，开启右上角的"开发者模式"
3. 点击"加载已解压的扩展程序"，选择本项目文件夹
4. 点击插件右上角的 ⚙ 进入设置页，选择接口协议，填写接口地址、API Key 和模型名称并保存（保存时浏览器会询问是否允许访问该接口域名）
5. 打开一篇公众号文章，点击插件图标，再点击"运行 Agent 分析"

运行测试：

```bash
npm install
npm test
```

## 设计取舍

- **为什么 API Key 放在扩展里？** 个人使用的插件不需要额外部署后端，Key 只存在本机的 `chrome.storage.local`。如果要做成多人使用的线上服务，应该加一个后端代理来保管 Key，避免 Key 暴露在客户端。
- **为什么用可选主机权限？** 不同用户使用的模型服务域名不同，用 `optional_host_permissions` 在保存设置时按需申请，而不是一开始就申请访问所有网站。
- **为什么把 Agent 核心和浏览器 API 分开？** `lib/agent-core.js` 不依赖 `chrome.*`，可以直接在 Node 里用模拟的模型进行单元测试，覆盖正常流程、异常顺序和降级逻辑。

## 隐私说明

- 只有在你点击"运行 Agent 分析"时，文章内容才会发送到你自己配置的模型服务
- API Key 只保存在本机浏览器中，不会写入代码仓库

## 许可证

本项目采用 MIT 许可证。
