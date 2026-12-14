# ChatGPT Web API

把**网页版 ChatGPT**（chatgpt.com）包装成一个 **OpenAI 兼容的本地 API**。

不需要 API Key，不需要第三方中转，只要一个已登录的 Chrome 和一行 `base_url`，就能让 WorkBuddy、dsh、qoder、Claude Code 这类 Agent 客户端把网页版 ChatGPT 当成模型用——包括流式输出和**模拟工具调用（Tool Call）**。

> 姊妹项目：[gemini-web-api](https://github.com/lin612320/gemini-web-api) —— 同一套架构驱动网页版 Gemini。本项目的 `lib/prompt.js`、`lib/quota.js`、`lib/nudge.js` 与其同源，差异集中在 `lib/engine.js`（页面驱动层）。

---

## 它到底做了什么

```
┌──────────────┐   POST /v1/chat/completions    ┌─────────────────┐
│ WorkBuddy    │ ─────────────────────────────► │ chatgpt-web-api │
│ dsh / qoder  │ ◄───────────────────────────── │   (127.0.0.1:8318)│
│ Claude Code  │   SSE / JSON（OpenAI 格式）     └────────┬────────┘
└──────────────┘                                          │ CDP (9224)
                                                          ▼
                                            ┌──────────────────────────┐
                                            │ 你本机已登录的 Chrome      │
                                            │ C:\chatgpt-chrome-profile │
                                            └────────────┬─────────────┘
                                                         │ 真实的键入/点击
                                                         ▼
                                              https://chatgpt.com/
```

三个关键转换，都在本地完成：

1. **协议转换**：`messages[] + tools[]` → 一段结构化提示词；网页回复 → `choices[].message`。
2. **工具调用模拟**：网页端没有原生 function calling，用 JSON Schema 提示词约束模型输出
   `{"name":"Read","arguments":{...}}`，再由 `lib/prompt.js` 解析成标准 `tool_calls`。
3. **页面驱动**：通过 Chrome DevTools Protocol 接管一个真实的 Chrome 实例，直接
   `insertText` + 点击发送，读取回复容器里的文本流。

因为走的是**真实浏览器**，网页端的登录态、模型选择、搜索/深度研究等开关都由你在页面上手动决定，代理不伪造任何请求。

---

## 特性

| 能力 | 说明 |
| --- | --- |
| OpenAI 兼容 | `POST /v1/chat/completions`，支持 `stream: true`、`tools`、`tool_choice`、图片输入 |
| 工具调用 | JSON 提示词 + 解析层，能识别单个/多个调用、代码块包裹、Windows 反斜杠路径 |
| 防伪收尾 | 识别"我已查看，请告诉我下一步"这类假收尾，自动追加续跑指令重问（`lib/nudge.js`） |
| 长历史压缩 | 90+ 条消息压进 ~2 万字符预算，保留**任务锚点原文**与**已执行步骤摘要** |
| 双通道 | 已登录主通道（9224）+ 未登录游客通道（9225），可分担请求 |
| 自举自检 | 缺 `playwright-core` / 没开调试端口时自己补齐（`lib/selfsetup.js`） |
| 额度计数 | 本地每日计数 + 配额面板（`dailyLimit` 可配） |
| 看门狗 | `watchdog.js` 定时巡检，浏览器或服务掉了自动拉起 |
| 模型别名 | 客户端写死 `gpt-4o` / `gpt-5` 也能直接跑，全部映射到当前网页会话 |

---

## 快速开始

### 0. 前置条件

- Node.js 18+
- 本机有 Chrome 或 Edge
- **一个已登录 ChatGPT 的账号**（在代理拉起的那个 Chrome 窗口里登录一次即可）

### 1. 装依赖

```bash
git clone https://github.com/lin612320/Chat-GPT-web.git chatgpt-web
cd chatgpt-web
npm install
```

### 2. 启动（Windows 双击即可）

```bat
start-all.bat
```

它会依次做：环境自检 → 缺什么补什么（`playwright-core`、调试端口、浏览器）→ 启动 API。

macOS / Linux：

```bash
node lib/selfsetup.js      # 自检 + 拉起调试版 Chrome
node server.js             # 启动 API
```

### 3. 首次登录（只做一次）

自举会拉起一个新的 Chrome 窗口，用户数据目录是 `C:\chatgpt-chrome-profile`（macOS/Linux 在 `data/chrome-profile-9224`）。

**在这个窗口里正常登录 chatgpt.com**，登录态会留在这个 profile 里，之后不用再登。

```bash
curl -s http://127.0.0.1:8318/health
# → lanes.chatgpt-web.loggedIn: true 就对了
```

未登录也能跑纯文本对话（走匿名通道），但没有附件上传、额度也更低。

### 4. 验证

```bash
node test/live.js
```

会依次打一次纯文本、一次工具调用、一次流式，全部通过说明代理链路正常。

---

## 接入客户端

`base_url` 统一填 `http://127.0.0.1:8318/v1`，API Key 随便填（服务端不校验），模型名填 `chatgpt-web`。

- [WorkBuddy 接入](docs/clients/workbuddy.md)
- [dsh 接入](docs/clients/dsh.md)
- [qoder 接入](docs/clients/qoder.md)

客户端里写死 `gpt-4o`、`gpt-5`、`gpt-4.1`、`o3-mini` 之类的名字也没关系，代理会全部路由到主通道。

### 服务保活（切换模型时服务始终在线）

三个客户端都没有"启动模型服务"的钩子，推荐两层配置：

1. **开机自启（推荐）**：把 `startup-vbs/chatgpt-web.vbs` 复制到启动目录
   （`Win+R` → `shell:startup`），改成你的仓库实际路径。登录 Windows 后看门狗
   自动常驻（自动拉起 9224/9225 调试浏览器 + 8318 API，每 45 秒巡检自愈）。
2. **启动前确保**：各客户端运行前先执行 `ensure-running.bat`（检查 8318，
   不在线就拉看门狗）。dsh 可在 PowerShell `$PROFILE` 里包一层 `dsh` 函数
   自动完成；qoder / WorkBuddy 报连接错误时手动双击一次即可。

---

## API

| 端点 | 说明 |
| --- | --- |
| `POST /v1/chat/completions` | 主接口（流式/非流式，支持 tools 与图片） |
| `GET /v1/models` | 模型列表（含全部别名） |
| `GET /health` | 各通道连接状态、是否已登录、额度、自检结果 |
| `GET /v1/capabilities` | 能力清单与自举信息 |
| `POST /v1/selfsetup` | 手动触发装包/拉浏览器（`{"install":["playwright-core"],"startChrome":true}`） |
| `GET /quota` · `/quota/history` | 今日额度 / 历史日期 |
| `GET /` | 浏览器里打开的状态面板 |

请求样例：

```bash
curl http://127.0.0.1:8318/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"chatgpt-web","messages":[{"role":"user","content":"你好"}]}'
```

带工具：

```bash
curl http://127.0.0.1:8318/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "model":"chatgpt-web",
    "messages":[{"role":"user","content":"读取 C:/tmp/a.txt"}],
    "tools":[{"type":"function","function":{
      "name":"Read","description":"读取本地文件",
      "parameters":{"type":"object","properties":{"file_path":{"type":"string"}},"required":["file_path"]}}}]
  }'
# → finish_reason: "tool_calls"
```

---

## 配置（`config.json`）

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `dailyLimit` | 500 | 本地每日计数上限（网页端不公开真实额度，这是自查用的） |
| `promptBudget.totalMax` | 20000 | 单次提示词字符上限，超了按"步骤摘要 + 最近消息"压缩 |
| `engineTimeoutMs` | 120000 | 单轮等待上限，必须小于宿主客户端自己的超时 |
| `nudge.maxRounds` | 1 | 伪收尾续跑次数（每轮 20–40 秒，别调大） |
| `lanes.chatgpt-web.cdp` | 9224 | 主通道调试端口 |
| `lanes.chatgpt-guest.cdp` | 9225 | 游客通道调试端口 |
| `selfsetup.allowedPackages` | `playwright-core` | 允许服务自动 npm install 的白名单 |

---

## 性能基线

本机实测（Windows，Chrome 前台，已登录）：

| 场景 | 耗时 |
| --- | --- |
| 短问答（40 字符提示词） | **5–7 秒** |
| 9 千字符提示词 | ~14 秒 |
| 1.7 万字符 + 6 个工具（模拟 WorkBuddy 重负载） | ~18 秒 |
| 页面就绪开销 | 0.2–1.5 秒 |

调优过程中踩到的两个坑，已写进代码注释，改这块前值得先看一眼：

1. **别按选择器逐个 `waitForSelector`**：每试一个都会把超时等满，三个选择器就是 45 秒。
   现在是一次性联合匹配（`INPUT_SELECTORS.join(',')`）。
2. **别动不动 `page.goto()` 整页重载**：chatgpt.com 资源重，`domcontentloaded` 常要 30 秒以上。
   现在优先在 SPA 里点"新聊天"（路由切换，1 秒内），失败才回退到整页跳转。

---

## 已知限制

- **必须登录才能用完整能力**：未登录只能纯文本，不能传附件、不能出图。
- **单轮有固有延迟**：网页端生成本身就要几秒，代理再叠上填字与轮询，短问答 5 秒起。
- **串行执行**：同一通道的请求排队跑，并发请求会等在队列里（这是刻意的，两个请求同时操作一个页面必然串味）。
- **上下文被压缩**：宿主发来 90+ 条消息、40k system 时，实际进网页端的是压缩版（含任务锚点与步骤摘要）。这是为了绕开网页端"输入越长越慢"的特性。
- **模型不由你选**：用的是你在页面上当前选中的模型。想换模型就在那个 Chrome 窗口里手动切一次。
- **改版即失效**：选择器依赖 chatgpt.com 的 DOM，官方改版可能导致取不到回复，此时跑 `node probe_dom.js` 定位并更新 `lib/engine.js` 里的选择器常量。

---

## 故障排查

| 现象 | 处理 |
| --- | --- |
| `CDP_DOWN` 连不上浏览器 | 跑 `node lib/selfsetup.js`；确认 9224 端口有 Chrome 在跑 |
| `/health` 里 `loggedIn: false` | 在那个 Chrome 窗口里登录一次 chatgpt.com |
| 回复是"（ChatGPT 网页端本次响应超时…）" | 提示词过长或网页端限流，拆小问题或稍后重试 |
| 工具调用返回一段"这一步被拦下了" | 模型编了个不在清单里的函数名，看 `data/requests.log` 的 `parsed` 行 |
| 页面结构变了 / 抓不到回复 | `node probe_dom.js` 打印当前 DOM 特征，对照更新选择器 |
| 改了代码不生效 | `restart.bat`（或 `node watchdog.js --restart`） |

排障文件都在 `data/`：`requests.log`（每轮提示词长度、耗时、解析结果）、`access.log`、`server.out.log`。

---

## 目录结构

```
chatgpt-web/
├── server.js              # OpenAI 兼容入口（8318）
├── watchdog.js            # 看门狗：巡检浏览器与 API
├── config.json            # 端口/预算/通道/白名单
├── lib/
│   ├── engine.js          # ★ 页面驱动层（选择器、填入、流式读取）
│   ├── prompt.js          # messages ↔ 提示词，工具调用解析
│   ├── nudge.js           # 伪收尾识别与续跑
│   ├── quota.js           # 本地额度计数
│   ├── images.js          # 图片落盘与回取
│   └── selfsetup.js       # 自检与自动补齐
├── test/
│   ├── parser.test.js     # 离线单测（不需要浏览器）
│   └── live.js            # 实连自测
├── docs/clients/          # 三个客户端的接入说明
└── probe_dom.js           # DOM 探针，改版时用
```

---

## 免责声明

- 本项目通过**你自己已登录的浏览器**操作网页版 ChatGPT，不破解、不绕过付费墙、不伪造鉴权。
- 网页版是交互产品，自动化使用**可能不符合其服务条款**，账号风险（限流、风控、封禁）由使用者自行承担。
- 仅供个人学习与本地实验，请勿用于对外提供商业服务或大规模分发。

## License

MIT
