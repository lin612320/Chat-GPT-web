' ============================================================
' 开机自启 ChatGPT Web API 看门狗
' 用法:把本文件复制到启动目录(Win+R -> shell:startup),
'      并把下面的路径改成你实际放置 chatgpt-web 仓库的目录。
' 效果:登录 Windows 后自动拉起调试浏览器(9224/9225)与 API(8318),
'      看门狗每 45 秒巡检自愈,任何客户端(WorkBuddy/qoder/dsh)
'      切换到 chatgpt-web 模型时服务始终在线。
' ============================================================
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "C:\path\to\chatgpt-web"
sh.Run "cmd /c node watchdog.js", 0, False
