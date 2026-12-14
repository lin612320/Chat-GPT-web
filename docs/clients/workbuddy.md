# WorkBuddy 接入

WorkBuddy 的自定义模型写在 `~/.workbuddy/models.json`（Windows：`C:\Users\<你>\.workbuddy\models.json`）。

## 1. 加一条模型记录

在数组里追加（已有条目不要删）：

```json
{
  "id": "chatgpt-web",
  "name": "ChatGPT (Web 代理)",
  "vendor": "OpenAI",
  "apiKey": "sk-chatgpt-web",
  "maxInputTokens": 32000,
  "maxOutputTokens": 8192,
  "url": "http://127.0.0.1:8318/v1/chat/completions",
  "temperature": 0.7,
  "supportsToolCall": true,
  "supportsImages": true,
  "supportsReasoning": false,
  "local": false,
  "useCustomProtocol": false
}
```

想同时挂游客通道就再加一条，把 `id` 换成 `chatgpt-guest`、`supportsImages` 设为 `false`。

> `url` 直接写到 `/chat/completions`（WorkBuddy 不是用 `base_url` 拼路径的那种客户端）。

## 2. 重启 WorkBuddy

模型列表是启动时读的，改完必须重启。

## 3. 确认

模型选择器里出现 `ChatGPT (Web 代理)` 即可。先问一句"你现在是什么模型"，能正常有回复就通了。

## 4. 排障

| 现象 | 原因 |
| --- | --- |
| 一直转圈不结束 | 看 `chatgpt-web/data/server.out.log`；多半是浏览器没开或没登录 |
| 回复是"（ChatGPT 网页端本次响应超时…）" | 这一轮提示词太长，调大 `config.json` 的 `engineTimeoutMs` 或拆小问题 |
| 工具调不动 | WorkBuddy 发的工具清单太大被压缩了，看 `config.json` 的 `promptBudget.toolsMax` |

WorkBuddy 单次请求可能带来 90+ 条消息、40k 字符 system、20+ 个工具，代理会压到 ~2 万字符——这是刻意的，不压会卡死网页端。
