# qoder 接入

qoder 的自定义供应商在 `~/.qoder-cn/settings.json` 的 `providers` 里。

## 1. 加一条 provider

在 `providers` 对象里追加（key 用任意唯一 id，格式 `qoder-custom-<uuid>`）：

```json
"qoder-custom-c0a7f2e1-8b3d-4f6a-9c21-7d5e0a4b8f13": {
  "baseUrl": "http://127.0.0.1:8318/v1",
  "apiKey": "sk-chatgpt-web",
  "type": "openai-compatible",
  "protocol": "openai",
  "authType": "bearer",
  "model": "chatgpt-web",
  "models": [
    {
      "model": "chatgpt-web",
      "displayName": "chatgpt-web",
      "contextWindow": 200000,
      "maxOutputTokens": 8192,
      "capabilities": {
        "vision": false,
        "thinking": { "modes": [], "supportsEffort": false, "supportedEffortLevels": [] }
      }
    }
  ]
}
```

注意 JSON 严格：最后一个 provider 后面**不能有逗号**，中间插入要补逗号。

## 2. 图形界面方式（等价）

也可以直接在 qoder 里加自定义模型，四个字段：

| 字段 | 值 |
| --- | --- |
| 供应商类型 | `OpenAI Compatible` |
| API 类型 | `Chat Completions API` |
| Base URL | `http://127.0.0.1:8318/v1` |
| Model ID | `chatgpt-web` |

API Key 随意填。

## 3. 重启 qoder

改完 `settings.json` 需要重启 app 才会重新加载 provider 列表。

## 4. 验证

新建对话，模型选 `chatgpt-web`，问"能调用哪些工具"——它会按 qoder 当前注入的清单如实复述（`Read`/`Write`/`Edit`/`WebSearch` 等）。这份清单是 qoder 每轮塞进提示词的，不是模型编的；如果它复述的清单和 qoder 实际给的一致，说明工具链路是通的。

## 5. 服务保活（重要）

qoder 没有启动钩子，靠两层保障：

1. **开机自启**（推荐）：把 `startup-vbs/chatgpt-web.vbs` 放进启动目录
   （`Win+R` → `shell:startup`），登录后看门狗常驻，切模型时服务一定在线。
2. **手动兜底**：qoder 里报连接错误时，双击项目里的 `ensure-running.bat`
   拉起服务，几秒后重试即可。
