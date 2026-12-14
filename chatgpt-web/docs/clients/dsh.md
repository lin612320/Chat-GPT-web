# dsh 接入

dsh 的供应商配置在 `~/.dsh/settings.yaml`，密钥引用在 `~/.dsh/.credentials.yaml`。

## 1. 加供应商

找到 `llm-deepseek:` 下面的 `providers:`，在它下面追加一个同级条目（缩进 **4 空格**，和 `gemini-web` 对齐）：

```yaml
    chatgpt-web:
      displayName: ChatGPT 网页版（本地代理 8318）
      api: openai-completions
      baseURL: http://127.0.0.1:8318/v1
      apiKeyEnv: CHATGPT_WEB_API_KEY
      models:
        - id: chatgpt-web
          name: ChatGPT (Web 代理)
          contextWindow: 16000
          maxTokens: 4096
        - id: chatgpt-guest
          name: ChatGPT 游客版（匿名，不绑账号）
          contextWindow: 16000
          maxTokens: 4096
        - id: gpt-4o
          name: GPT-4o (Web 别名，行为同 chatgpt-web)
          contextWindow: 16000
          maxTokens: 4096
```

`contextWindow` 给 16000 就够：代理实际进网页端的是压缩后的 ~2 万字符提示词，写太大反而会让 dsh 一股脑把超长历史塞过来。

## 2. 登记密钥

`.credentials.yaml` 的 `refs:` 下加一行：

```yaml
  CHATGPT_WEB_API_KEY: sk-chatgpt-web
```

服务端不校验 key，这里只是为了让 dsh 有一个非空值可发。

## 3. 切换

重启 dsh 后在 `/model` 里选 **ChatGPT (Web 代理)**。状态栏会显示 `chatgpt-web/chatgpt-web`，说明注入生效。

## 4. 服务保活（重要）

API 服务挂了 dsh 会直接报错。两层保障：

1. **开机自启**：把仓库里的 `startup-vbs/chatgpt-web.vbs` 放进
   `shell:startup`（`Win+R` 输入 `shell:startup`）启动目录，登录后看门狗自动运行
   （自动拉起调试浏览器 + API，45 秒巡检自愈）。
2. **启动前确保**：PowerShell profile 里加 `dsh` 包装函数（见仓库
   `docs/clients/dsh.md` 示例），每次运行 dsh 前自动执行 `ensure-running.bat`
   确保服务在线：

```powershell
# $PROFILE（不存在就新建）
function dsh {
  cmd /c "<chatgpt-web 目录>\ensure-running.bat"
  & "$env:APPDATA\npm\dsh.cmd" @args
}
```

服务异常时手动跑一次 `ensure-running.bat` 即可恢复。
