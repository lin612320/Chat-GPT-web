' 无窗口启动看门狗:开机自启用,双击运行后不弹黑窗
' 需要 node 在 PATH 里
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.Run "cmd /c node watchdog.js", 0, False
